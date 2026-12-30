<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Models\Backup;
use App\Models\CameraSession;
use App\Models\Event;
use App\Models\Group;
use App\Models\HealingCase;
use App\Models\Issue;
use App\Models\Media;
use App\Models\User;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;

/**
 * The Reports page (03, the reports): the day in numbers, the meeting in numbers, and the
 * downloads in CSV. Until 30 December 2026 the day in numbers answered a server error on
 * PostgreSQL (its comparisons were written in MySQL's words), the clips and the second copy's
 * downloads asked the models for relations they do not have, the issues download ignored the
 * meeting, the meeting's code read a column that is not there, and the coordinator, who reads
 * the pages, was refused three of the downloads.
 */
class ExportController extends Controller
{
    /** What the signed-in person may read and take, by the rules of the routes: the page shows these and no others */
    public function index(): JsonResponse
    {
        $user = auth('api')->user();

        if (! $user->hasOperationalAccess() && ! $user->isGroupLeader()) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        $reports = ['day', 'meeting', 'editors'];
        $downloads = ['editors', 'issues', 'cases'];

        if ($user->hasOperationalAccess()) {
            $downloads[] = 'clips';
        }
        if ($user->isAdmin()) {
            $downloads[] = 'record';
        }
        if ($user->isAdmin() || $user->isBackupTeam() || $user->isBackupLead()) {
            $downloads[] = 'backups';
        }

        return response()->json([
            'reports' => $reports,
            'downloads' => $downloads,
            'generated_at' => now()->toIso8601String(),
        ]);
    }

    /** The day in numbers, for the meeting when one is named; a group leader reads their own editors' rows */
    public function dailySummary(Request $request): JsonResponse
    {
        $user = auth('api')->user();

        if (! $user->hasOperationalAccess() && ! $user->isGroupLeader()) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        $date = $request->get('date', today()->toDateString());
        $eventId = $request->get('event_id');
        $editorIds = $user->editorsSeen()->all();
        $theirOwn = ! $user->hasOperationalAccess();
        // What is keyed by a clip is the meeting's by its clip, and a leader's by their editors' clips
        $ofClips = fn ($q) => $q->whereHas('media', fn ($m) => $m
            ->when($eventId, fn ($e) => $e->where('event_id', $eventId))
            ->when($theirOwn, fn ($e) => $e->whereIn('editor_id', $editorIds)));

        $copyStats = CameraSession::whereDate('created_at', $date)
            ->when($eventId, fn ($q) => $q->where('event_id', $eventId))
            ->whereIn('editor_id', $editorIds)
            ->selectRaw('COUNT(*) as sessions, SUM(files_detected) as files_detected, SUM(files_copied) as files_copied, SUM(CASE WHEN status = ? THEN 1 ELSE 0 END) as completed_sessions', ['completed'])
            ->first();

        $mediaStats = Media::whereDate('created_at', $date)
            ->when($eventId, fn ($q) => $q->where('event_id', $eventId))
            ->whereIn('editor_id', $editorIds)
            ->selectRaw('COUNT(*) as total, SUM(size_bytes) as total_bytes, SUM(CASE WHEN parse_status = ? THEN 1 ELSE 0 END) as valid, SUM(CASE WHEN parse_status = ? THEN 1 ELSE 0 END) as warnings, SUM(CASE WHEN parse_status = ? THEN 1 ELSE 0 END) as errors', ['valid', 'warning', 'error'])
            ->first();

        $backupStats = Backup::whereDate('created_at', $date)
            ->when($eventId || $theirOwn, $ofClips)
            ->selectRaw('COUNT(*) as total, SUM(CASE WHEN is_verified THEN 1 ELSE 0 END) as verified, SUM(bytes) as total_bytes')
            ->first();

        $issueStats = Issue::whereDate('created_at', $date)
            ->when($eventId || $theirOwn, $ofClips)
            ->selectRaw('COUNT(*) as reported, SUM(CASE WHEN severity = ? THEN 1 ELSE 0 END) as critical', ['critical'])
            ->first();

        $resolvedIssues = Issue::whereDate('resolved_at', $date)
            ->when($eventId || $theirOwn, $ofClips)
            ->count();

        $editorPerformance = User::whereIn('id', $editorIds)
            ->get()
            ->map(function ($editor) use ($date, $eventId) {
                $sessions = CameraSession::where('editor_id', $editor->id)
                    ->whereDate('created_at', $date)
                    ->when($eventId, fn ($q) => $q->where('event_id', $eventId))
                    ->get();

                $media = Media::where('editor_id', $editor->id)
                    ->whereDate('created_at', $date)
                    ->when($eventId, fn ($q) => $q->where('event_id', $eventId))
                    ->get();

                return [
                    'name' => $editor->name,
                    'sessions_completed' => $sessions->where('status', 'completed')->count(),
                    'files_copied' => $sessions->sum('files_copied'),
                    'media_synced' => $media->count(),
                    'errors' => $media->where('parse_status', 'error')->count(),
                ];
            })
            ->filter(fn ($e) => $e['files_copied'] > 0 || $e['media_synced'] > 0)
            ->sortByDesc('files_copied')
            ->values();

        return response()->json([
            'date' => $date,
            'copy_stats' => [
                'sessions' => (int) ($copyStats->sessions ?? 0),
                'completed_sessions' => (int) ($copyStats->completed_sessions ?? 0),
                'files_detected' => (int) ($copyStats->files_detected ?? 0),
                'files_copied' => (int) ($copyStats->files_copied ?? 0),
            ],
            'media_stats' => [
                'total' => (int) ($mediaStats->total ?? 0),
                'total_size' => $this->formatBytes($mediaStats->total_bytes ?? 0),
                'valid' => (int) ($mediaStats->valid ?? 0),
                'warnings' => (int) ($mediaStats->warnings ?? 0),
                'errors' => (int) ($mediaStats->errors ?? 0),
                'error_rate' => ($mediaStats->total ?? 0) > 0
                    ? round(((($mediaStats->warnings ?? 0) + ($mediaStats->errors ?? 0)) / $mediaStats->total) * 100, 2)
                    : 0,
            ],
            'backup_stats' => [
                'total' => (int) ($backupStats->total ?? 0),
                'verified' => (int) ($backupStats->verified ?? 0),
                'total_size' => $this->formatBytes($backupStats->total_bytes ?? 0),
            ],
            'issue_stats' => [
                'reported' => (int) ($issueStats->reported ?? 0),
                'critical' => (int) ($issueStats->critical ?? 0),
                'resolved' => $resolvedIssues,
            ],
            'editor_performance' => $editorPerformance,
            'generated_at' => now()->toIso8601String(),
        ]);
    }

    /** The meeting in numbers; a group leader reads their own groups and editors */
    public function eventReport(Request $request, int $eventId): JsonResponse
    {
        $user = auth('api')->user();

        if (! $user->hasOperationalAccess() && ! $user->isGroupLeader()) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        $event = Event::findOrFail($eventId);
        $editorIds = $user->editorsSeen()->all();
        $theirOwn = ! $user->hasOperationalAccess();
        $groupIds = $user->ledGroups()->pluck('id');
        $clips = Media::where('event_id', $eventId)->when($theirOwn, fn ($q) => $q->whereIn('editor_id', $editorIds));
        $ofClips = fn ($q) => $q->whereHas('media', fn ($m) => $m->where('event_id', $eventId)->when($theirOwn, fn ($e) => $e->whereIn('editor_id', $editorIds)));

        $totalMedia = (clone $clips)->count();
        $totalSize = (clone $clips)->sum('size_bytes');
        $backedUpMedia = (clone $clips)->whereHas('backups', fn ($q) => $q->where('is_verified', true))->count();
        $verifiedBackups = Backup::where('is_verified', true)->when($theirOwn, $ofClips)->whereHas('media', fn ($q) => $q->where('event_id', $eventId))->count();

        $sessions = CameraSession::where('event_id', $eventId)->when($theirOwn, fn ($q) => $q->whereIn('editor_id', $editorIds))->get();
        $completedSessions = $sessions->where('status', 'completed')->count();

        $totalIssues = Issue::where($ofClips)->count();
        $resolvedIssues = Issue::where($ofClips)->where('status', 'resolved')->count();

        $parseStats = (clone $clips)
            ->selectRaw('parse_status, COUNT(*) as count')
            ->groupBy('parse_status')
            ->pluck('count', 'parse_status')
            ->toArray();

        // A group's clips are its members' clips (a clip has no group of its own); this asked the model for a relation it does not have
        $groupStats = Group::query()
            ->when($theirOwn, fn ($q) => $q->whereIn('id', $groupIds))
            ->get()
            ->map(fn ($g) => ['group_code' => $g->group_code, 'media_count' => Media::where('event_id', $eventId)->whereIn('editor_id', $g->members()->pluck('users.id'))->count()])
            ->filter(fn ($g) => $g['media_count'] > 0)
            ->sortByDesc('media_count')
            ->values();

        $editorStats = User::whereIn('id', $editorIds)
            ->withCount(['media as media_count' => fn ($q) => $q->where('event_id', $eventId)])
            ->get()
            ->filter(fn ($e) => $e->media_count > 0)
            ->map(fn ($e) => ['name' => $e->name, 'media_count' => $e->media_count])
            ->sortByDesc('media_count')
            ->values();

        return response()->json([
            'event' => [
                'id' => $event->id,
                'name' => $event->name,
                'code' => $event->code,
                'status' => $event->status,
                'start_date' => $event->start_date,
                'end_date' => $event->end_date,
            ],
            'summary' => [
                'total_media' => $totalMedia,
                'total_size' => $this->formatBytes($totalSize),
                'backed_up_media' => $backedUpMedia,
                'backup_coverage' => $totalMedia > 0 ? round(($backedUpMedia / $totalMedia) * 100, 1) : 0,
                'verified_backups' => $verifiedBackups,
                'total_sessions' => $sessions->count(),
                'completed_sessions' => $completedSessions,
                'total_issues' => $totalIssues,
                'resolved_issues' => $resolvedIssues,
            ],
            'quality' => [
                'valid' => (int) ($parseStats['valid'] ?? 0),
                'warnings' => (int) ($parseStats['warning'] ?? 0),
                'errors' => (int) ($parseStats['error'] ?? 0),
                'error_rate' => $totalMedia > 0
                    ? round(((($parseStats['warning'] ?? 0) + ($parseStats['error'] ?? 0)) / $totalMedia) * 100, 2)
                    : 0,
            ],
            'by_group' => $groupStats,
            'by_editor' => $editorStats,
            'generated_at' => now()->toIso8601String(),
        ]);
    }

    /** Every clip of the meeting, for whoever looks after the meeting (the Media library is theirs) */
    public function exportMedia(Request $request): Response
    {
        $user = auth('api')->user();

        if (! $user->hasOperationalAccess()) {
            abort(403, 'Unauthorized');
        }

        $query = Media::with(['editor:id,name', 'event:id,code,name'])->orderByDesc('created_at');

        if ($request->filled('event_id')) {
            $query->where('event_id', $request->integer('event_id'));
        }
        if ($request->filled('from_date')) {
            $query->whereDate('created_at', '>=', $request->from_date);
        }
        if ($request->filled('to_date')) {
            $query->whereDate('created_at', '<=', $request->to_date);
        }

        $media = $query->get();

        $csv = $this->generateCsv($media, [
            'media_id' => 'Clip ID',
            'filename' => 'File',
            'original_filename' => 'Original file',
            'type' => 'Type',
            'duration_seconds' => 'Duration (s)',
            'size_bytes' => 'Size (bytes)',
            'tag_status' => 'Naming',
            'editor.name' => 'Editor',
            'event.code' => 'Meeting',
            'created_at' => 'Brought in at',
        ]);

        AuditLog::log('media_exported', $user, 'Media', null, null, ['count' => $media->count()]);

        return $this->csvFile($csv, 'media_export_'.date('Y-m-d').'.csv');
    }

    /** The issues of the meeting when one is named; QA and whoever looks after the meeting reads them, a leader their own groups' */
    public function exportIssues(Request $request): Response
    {
        $user = auth('api')->user();

        if (! $this->mayReadIssues($user)) {
            abort(403, 'Unauthorized');
        }

        $query = Issue::with(['reporter:id,name', 'assignee:id,name', 'group:id,group_code', 'media:id,media_id'])->orderByDesc('created_at');

        if ($request->filled('event_id')) {
            $query->whereHas('media', fn ($q) => $q->where('event_id', $request->integer('event_id')));
        }
        if ($user->isGroupLeader() && ! $user->hasOperationalAccess()) {
            $editorIds = $user->editorsSeen()->all();
            $groupIds = $user->ledGroups()->pluck('id');

            $query->where(fn ($q) => $q->whereIn('group_id', $groupIds)->orWhereHas('media', fn ($m) => $m->whereIn('editor_id', $editorIds)));
        }
        if ($request->filled('status')) {
            $query->where('status', $request->status);
        }
        if ($request->filled('severity')) {
            $query->where('severity', $request->severity);
        }
        if ($request->filled('from_date')) {
            $query->whereDate('created_at', '>=', $request->from_date);
        }
        if ($request->filled('to_date')) {
            $query->whereDate('created_at', '<=', $request->to_date);
        }

        $issues = $query->get();

        $csv = $this->generateCsv($issues, [
            'issue_id' => 'Issue ID',
            'type' => 'Type',
            'severity' => 'Severity',
            'status' => 'Status',
            'description' => 'Description',
            'reporter.name' => 'Reported By',
            'assignee.name' => 'Assigned To',
            'group.group_code' => 'Group',
            'media.media_id' => 'Clip ID',
            'created_at' => 'Created At',
            'resolved_at' => 'Resolved At',
        ]);

        AuditLog::log('issues_exported', $user, 'Issue', null, null, ['count' => $issues->count()]);

        return $this->csvFile($csv, 'issues_export_'.date('Y-m-d').'.csv');
    }

    /** The record, for an administrator */
    public function exportAuditLogs(Request $request): Response
    {
        $user = auth('api')->user();

        if (! $user->isAdmin()) {
            abort(403, 'Unauthorized');
        }

        $query = AuditLog::with('user:id,name');

        if ($request->filled('action')) {
            $query->where('action', $request->action);
        }
        if ($request->filled('from_date')) {
            $query->whereDate('created_at', '>=', $request->from_date);
        }
        if ($request->filled('to_date')) {
            $query->whereDate('created_at', '<=', $request->to_date);
        }

        $logs = $query->orderByDesc('created_at')->limit(10000)->get();

        $csv = $this->generateCsv($logs, [
            'id' => 'ID',
            'action' => 'Action',
            'entity_type' => 'Entity Type',
            'entity_id' => 'Entity ID',
            'user.name' => 'User',
            'ip_address' => 'IP Address',
            'created_at' => 'Timestamp',
        ]);

        return $this->csvFile($csv, 'audit_logs_export_'.date('Y-m-d').'.csv');
    }

    /** The healing cases of the meeting when one is named, as the page shows them: a group leader their own groups' and those of no group */
    public function exportHealingCases(Request $request): Response
    {
        $user = auth('api')->user();

        if (! $user->hasOperationalAccess() && ! $user->isGroupLeader()) {
            abort(403, 'Unauthorized');
        }

        $query = HealingCase::with(['event:id,code,name', 'group:id,group_code'])->visibleTo($user);

        if ($request->filled('status')) {
            $query->withStatus($request->status);
        }
        if ($request->filled('event_id')) {
            $query->where('event_id', $request->integer('event_id'));
        }

        $cases = $query->orderByRaw('healing_date desc nulls last')->orderByDesc('created_at')->get();

        $csv = $this->generateCsv($cases, [
            'case_id' => 'Case ID',
            'person_name' => 'Person Name',
            'age' => 'Age',
            'condition' => 'Condition',
            'region' => 'Region',
            'description' => 'Description',
            'healing_date' => 'Healing Date',
            'status' => 'Status',
            'verification_status' => 'Verification',
            'event.code' => 'Meeting',
            'group.group_code' => 'Group',
            'created_at' => 'Created At',
        ]);

        AuditLog::log('healing_cases_exported', $user, 'HealingCase', null, null, ['count' => $cases->count()]);

        return $this->csvFile($csv, 'healing_cases_export_'.date('Y-m-d').'.csv');
    }

    /** How the editors did over days, for an administrator over everyone and a group leader over their own */
    public function editorPerformanceReport(Request $request): Response
    {
        $user = auth('api')->user();

        if (! $user->isAdmin() && ! $user->isGroupLeader() && ! $user->isTeamLead()) {
            abort(403, 'Unauthorized');
        }

        $eventId = $request->get('event_id');
        $fromDate = $request->get('from_date', now()->subDays(7)->toDateString());
        $toDate = $request->get('to_date', today()->toDateString());
        $editorIds = $user->editorsSeen()->all();

        $editors = User::whereIn('id', $editorIds)->with('groups:id,group_code')->get();

        $data = $editors->map(function ($editor) use ($eventId, $fromDate, $toDate) {
            $sessions = CameraSession::where('editor_id', $editor->id)
                ->when($eventId, fn ($q) => $q->where('event_id', $eventId))
                ->whereBetween('created_at', [$fromDate, $toDate.' 23:59:59'])
                ->get();

            $media = Media::where('editor_id', $editor->id)
                ->when($eventId, fn ($q) => $q->where('event_id', $eventId))
                ->whereBetween('created_at', [$fromDate, $toDate.' 23:59:59'])
                ->get();

            $totalMedia = $media->count();
            $errors = $media->whereIn('parse_status', ['warning', 'error'])->count();

            return [
                'editor_id' => $editor->id,
                'name' => $editor->name,
                'email' => $editor->email,
                'groups' => $editor->groups->pluck('group_code')->implode(', '),
                'sessions_completed' => $sessions->where('status', 'completed')->count(),
                'files_copied' => $sessions->sum('files_copied'),
                'media_synced' => $totalMedia,
                'total_size_bytes' => $media->sum('size_bytes'),
                'errors' => $errors,
                'error_rate' => $totalMedia > 0 ? round(($errors / $totalMedia) * 100, 2) : 0,
            ];
        })->filter(fn ($e) => $e['files_copied'] > 0 || $e['media_synced'] > 0);

        $csv = $this->generateCsv($data, [
            'name' => 'Editor Name',
            'email' => 'Email',
            'groups' => 'Groups',
            'sessions_completed' => 'Sessions Completed',
            'files_copied' => 'Files Copied',
            'media_synced' => 'Media Synced',
            'total_size_bytes' => 'Total Size (bytes)',
            'errors' => 'Errors',
            'error_rate' => 'Error Rate (%)',
        ]);

        AuditLog::log('editor_performance_exported', $user, 'Report', null, null, [
            'from_date' => $fromDate,
            'to_date' => $toDate,
        ]);

        return $this->csvFile($csv, 'editor_performance_'.$fromDate.'_to_'.$toDate.'.csv');
    }

    /** The second copy, copy by copy, for the backup team and an administrator */
    public function backupReport(Request $request): Response
    {
        $user = auth('api')->user();

        if (! $user->isAdmin() && ! $user->isBackupTeam() && ! $user->isBackupLead()) {
            abort(403, 'Unauthorized');
        }

        $eventId = $request->get('event_id');

        $backups = Backup::with(['media.editor:id,name', 'media.event:id,name', 'backupDrive:id,label'])
            ->when($eventId, fn ($q) => $q->whereHas('media', fn ($m) => $m->where('event_id', $eventId)))
            ->orderByDesc('created_at')
            ->get();

        $csv = $this->generateCsv($backups, [
            'id' => 'Backup ID',
            'media.filename' => 'Filename',
            'media.editor.name' => 'Editor',
            'media.event.name' => 'Event',
            'backupDrive.label' => 'Disk',
            'bytes' => 'Size (bytes)',
            'is_verified' => 'Verified',
            'verified_at' => 'Verified At',
            'created_at' => 'Created At',
        ]);

        return $this->csvFile($csv, 'backup_report_'.date('Y-m-d').'.csv');
    }

    /** QA reads every issue, and so does whoever looks after the meeting; a leader reads their own groups' */
    private function mayReadIssues(User $user): bool
    {
        return $user->isAdmin() || $user->isQA() || $user->isQALead() || $user->hasOperationalAccess() || $user->isGroupLeader();
    }

    private function csvFile(string $csv, string $filename): Response
    {
        return response($csv, 200, [
            'Content-Type' => 'text/csv',
            'Content-Disposition' => 'attachment; filename="'.$filename.'"',
        ]);
    }

    private function generateCsv($data, array $columns): string
    {
        $output = fopen('php://temp', 'r+');

        fputcsv($output, array_values($columns));

        foreach ($data as $row) {
            $csvRow = [];
            foreach (array_keys($columns) as $key) {
                $value = $this->getNestedValue($row, $key);
                $csvRow[] = is_string($value) ? $value : (string) $value;
            }
            fputcsv($output, $csvRow);
        }

        rewind($output);
        $csv = stream_get_contents($output);
        fclose($output);

        return $csv;
    }

    private function getNestedValue($object, string $key)
    {
        $keys = explode('.', $key);
        $value = $object;

        foreach ($keys as $k) {
            if (is_array($value)) {
                $value = $value[$k] ?? null;
            } elseif (is_object($value)) {
                $value = $value->{$k} ?? null;
            } else {
                return null;
            }
        }

        return $value;
    }

    private function formatBytes($bytes): string
    {
        if ($bytes == 0) {
            return '0 B';
        }

        $units = ['B', 'KB', 'MB', 'GB', 'TB'];
        $i = 0;
        while ($bytes >= 1024 && $i < count($units) - 1) {
            $bytes /= 1024;
            $i++;
        }

        return round($bytes, 2).' '.$units[$i];
    }
}
