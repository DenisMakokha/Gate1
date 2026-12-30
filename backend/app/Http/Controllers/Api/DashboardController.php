<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Agent;
use App\Models\AuditLog;
use App\Models\Backup;
use App\Models\CameraSession;
use App\Models\Event;
use App\Models\Group;
use App\Models\Issue;
use App\Models\Media;
use App\Models\User;
use App\Services\OversightService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class DashboardController extends Controller
{
    /**
     * An editor's own day (the Home page, 08 section 3: *My day*), counted exactly as the board
     * counts it: their numbers, their card, what to act on, the close-out as it stands for them and
     * the open issues on their clips, for the meeting in progress; `meeting` is null without one.
     * Until 30 December 2026 the editor's Home read the `editor` route, which counted the day's
     * clips as "indexed", asked a card of every copy (one that has none failed the whole answer)
     * and was offered to the agent's board in words it could not use.
     */
    public function myDay(Request $request): JsonResponse
    {
        $user = auth('api')->user();
        $meeting = Event::where('status', 'active')->orderByDesc('start_date')->first();

        if (! $meeting) {
            return response()->json(['meeting' => null, 'counts' => null, 'card' => null, 'alerts' => [], 'closeout' => null, 'issues' => [], 'generated_at' => now()->toIso8601String()]);
        }

        $board = app(OversightService::class)->mine($user, $meeting);

        // The issues still open on their clips of this meeting, the newest first
        $issues = Issue::query()
            ->whereHas('media', fn ($q) => $q->where('editor_id', $user->id)->where('event_id', $meeting->id))
            ->whereIn('status', ['open', 'acknowledged', 'in_progress'])
            ->with('media:id,media_id,filename,original_filename')
            ->orderByDesc('created_at')
            ->limit(20)
            ->get()
            ->map(fn (Issue $issue) => [
                'id' => $issue->id,
                'issue_id' => $issue->issue_id,
                'type' => $issue->type,
                'severity' => $issue->severity,
                'status' => $issue->status,
                'file' => $issue->media?->filename ?: $issue->media?->original_filename,
                'created_at' => $issue->created_at->toIso8601String(),
            ])->values();

        return response()->json([
            'meeting' => ['id' => $meeting->id, 'code' => $meeting->code, 'name' => $meeting->name, 'start_date' => $meeting->start_date?->toDateString()],
            'updated_at' => $board['updated_at'],
            'counts' => $board['counts'],
            'card' => $board['card'],
            'alerts' => $board['alerts'],
            'presence' => $board['presence'],
            'last_seen_at' => $board['last_seen_at'],
            'disk' => $board['disk'],
            'closeout' => $board['closeout'],
            'issues' => $issues,
            'generated_at' => now()->toIso8601String(),
        ]);
    }

    public function analyticsOverview(Request $request): JsonResponse
    {
        $user = auth('api')->user();

        if (!$user->hasOperationalAccess()) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        $today = now()->startOfDay();
        $thisWeek = now()->startOfWeek();
        $thisMonth = now()->startOfMonth();
        $lastMonth = now()->subMonth()->startOfMonth();

        return response()->json([
            'media' => [
                'total' => Media::count(),
                'today' => Media::where('created_at', '>=', $today)->count(),
                'this_week' => Media::where('created_at', '>=', $thisWeek)->count(),
                'this_month' => Media::where('created_at', '>=', $thisMonth)->count(),
                'last_month' => Media::whereBetween('created_at', [$lastMonth, $thisMonth])->count(),
                'growth' => $this->calculateGrowth(
                    Media::whereBetween('created_at', [$lastMonth, $thisMonth])->count(),
                    Media::where('created_at', '>=', $thisMonth)->count()
                ),
            ],
            'issues' => [
                'total' => Issue::count(),
                'open' => Issue::whereIn('status', ['open', 'acknowledged', 'in_progress'])->count(),
                'resolved_today' => Issue::where('status', 'resolved')->where('resolved_at', '>=', $today)->count(),
                'resolved_this_week' => Issue::where('status', 'resolved')->where('resolved_at', '>=', $thisWeek)->count(),
                'avg_resolution_time' => Issue::where('status', 'resolved')
                    ->whereNotNull('resolved_at')
                    ->selectRaw('AVG(TIMESTAMPDIFF(HOUR, created_at, resolved_at)) as avg_hours')
                    ->value('avg_hours') ?? 0,
            ],
            'users' => [
                'total' => \App\Models\User::count(),
                'active' => \App\Models\User::where('is_active', true)->count(),
                'pending_approval' => \App\Models\User::where('approval_status', 'pending')->count(),
                'online_agents' => Agent::where('status', 'active')
                    ->where('last_seen_at', '>', now()->subMinutes(5))->count(),
            ],
            'backups' => [
                'total_media' => Media::count(),
                'backed_up' => Media::whereHas('backups', fn($q) => $q->where('is_verified', true))->count(),
                'coverage_percent' => Media::count() > 0 
                    ? round((Media::whereHas('backups', fn($q) => $q->where('is_verified', true))->count() / Media::count()) * 100, 1)
                    : 0,
            ],
            'events' => [
                'total' => Event::count(),
                'active' => Event::where('status', 'active')->count(),
            ],
            'groups' => [
                'total' => Group::count(),
                'with_issues' => Group::whereHas('issues', fn($q) => $q->whereIn('status', ['open', 'acknowledged']))->count(),
            ],
        ]);
    }

    public function mediaTrends(Request $request): JsonResponse
    {
        $user = auth('api')->user();

        if (!$user->hasOperationalAccess()) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        $days = $request->get('days', 30);
        $startDate = now()->subDays($days)->startOfDay();

        // Daily media count
        $dailyMedia = Media::where('created_at', '>=', $startDate)
            ->selectRaw('DATE(created_at) as date, COUNT(*) as count')
            ->groupBy('date')
            ->orderBy('date')
            ->get()
            ->keyBy('date');

        // Fill in missing dates
        $trends = [];
        for ($i = $days; $i >= 0; $i--) {
            $date = now()->subDays($i)->format('Y-m-d');
            $trends[] = [
                'date' => $date,
                'count' => $dailyMedia[$date]->count ?? 0,
            ];
        }

        // By editor (top 10)
        $byEditor = Media::where('created_at', '>=', $startDate)
            ->selectRaw('editor_id, COUNT(*) as count')
            ->groupBy('editor_id')
            ->with('editor:id,name')
            ->orderByDesc('count')
            ->limit(10)
            ->get();

        // By event
        $byEvent = Media::where('created_at', '>=', $startDate)
            ->selectRaw('event_id, COUNT(*) as count')
            ->groupBy('event_id')
            ->with('event:id,name')
            ->orderByDesc('count')
            ->get();

        return response()->json([
            'daily' => $trends,
            'by_editor' => $byEditor,
            'by_event' => $byEvent,
            'total' => Media::where('created_at', '>=', $startDate)->count(),
        ]);
    }

    public function issuesTrends(Request $request): JsonResponse
    {
        $user = auth('api')->user();

        if (!$user->hasOperationalAccess()) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        $days = $request->get('days', 30);
        $startDate = now()->subDays($days)->startOfDay();

        // Daily issues created vs resolved
        $dailyCreated = Issue::where('created_at', '>=', $startDate)
            ->selectRaw('DATE(created_at) as date, COUNT(*) as count')
            ->groupBy('date')
            ->get()
            ->keyBy('date');

        $dailyResolved = Issue::where('resolved_at', '>=', $startDate)
            ->selectRaw('DATE(resolved_at) as date, COUNT(*) as count')
            ->groupBy('date')
            ->get()
            ->keyBy('date');

        $trends = [];
        for ($i = $days; $i >= 0; $i--) {
            $date = now()->subDays($i)->format('Y-m-d');
            $trends[] = [
                'date' => $date,
                'created' => $dailyCreated[$date]->count ?? 0,
                'resolved' => $dailyResolved[$date]->count ?? 0,
            ];
        }

        // By type
        $byType = Issue::where('created_at', '>=', $startDate)
            ->selectRaw('type, COUNT(*) as count')
            ->groupBy('type')
            ->orderByDesc('count')
            ->get();

        // By severity
        $bySeverity = Issue::where('created_at', '>=', $startDate)
            ->selectRaw('severity, COUNT(*) as count')
            ->groupBy('severity')
            ->get();

        // By group (top 10)
        $byGroup = Issue::where('created_at', '>=', $startDate)
            ->selectRaw('group_id, COUNT(*) as count')
            ->groupBy('group_id')
            ->with('group:id,group_code,name')
            ->orderByDesc('count')
            ->limit(10)
            ->get();

        return response()->json([
            'daily' => $trends,
            'by_type' => $byType,
            'by_severity' => $bySeverity,
            'by_group' => $byGroup,
            'total_created' => Issue::where('created_at', '>=', $startDate)->count(),
            'total_resolved' => Issue::where('resolved_at', '>=', $startDate)->count(),
        ]);
    }

    public function userActivity(Request $request): JsonResponse
    {
        $user = auth('api')->user();

        if (!$user->hasOperationalAccess()) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        $days = $request->get('days', 7);
        $startDate = now()->subDays($days)->startOfDay();

        // Active users by day
        $dailyActive = AuditLog::where('created_at', '>=', $startDate)
            ->selectRaw('DATE(created_at) as date, COUNT(DISTINCT user_id) as count')
            ->groupBy('date')
            ->orderBy('date')
            ->get();

        // Top active users
        $topUsers = AuditLog::where('created_at', '>=', $startDate)
            ->selectRaw('user_id, COUNT(*) as action_count')
            ->groupBy('user_id')
            ->with('user:id,name,email')
            ->orderByDesc('action_count')
            ->limit(10)
            ->get();

        // Activity by action type
        $byAction = AuditLog::where('created_at', '>=', $startDate)
            ->selectRaw('action, COUNT(*) as count')
            ->groupBy('action')
            ->orderByDesc('count')
            ->limit(15)
            ->get();

        // Login activity
        $loginActivity = AuditLog::where('action', 'user.login')
            ->where('created_at', '>=', $startDate)
            ->selectRaw('DATE(created_at) as date, COUNT(*) as count')
            ->groupBy('date')
            ->orderBy('date')
            ->get();

        return response()->json([
            'daily_active_users' => $dailyActive,
            'top_users' => $topUsers,
            'by_action' => $byAction,
            'login_activity' => $loginActivity,
        ]);
    }

    protected function calculateGrowth($previous, $current): float
    {
        if ($previous == 0) {
            return $current > 0 ? 100 : 0;
        }
        return round((($current - $previous) / $previous) * 100, 1);
    }

    /**
     * Time-Based Analytics - Processing speed, efficiency, bottlenecks
     */
    public function timeAnalytics(Request $request): JsonResponse
    {
        $user = auth('api')->user();

        if (!$user->hasOperationalAccess() && !$user->isGroupLeader()) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        $eventId = $request->get('event_id');
        $editorIds = $this->editorsSeenBy($user);

        // Average session duration
        $completedSessions = CameraSession::where('status', 'completed')
            ->when($eventId, fn($q) => $q->where('event_id', $eventId))
            ->whereIn('editor_id', $editorIds)
            ->whereNotNull('ended_at')
            ->get();

        $avgSessionMinutes = $completedSessions->count() > 0
            ? $completedSessions->avg(fn($s) => $s->started_at->diffInMinutes($s->ended_at))
            : 0;

        // Average files per session
        $avgFilesPerSession = $completedSessions->avg('files_detected') ?? 0;

        // Files processed per hour (last 24 hours)
        $last24Hours = Media::when($eventId, fn($q) => $q->where('event_id', $eventId))
            ->whereIn('editor_id', $editorIds)
            ->where('created_at', '>=', now()->subHours(24))
            ->count();
        $filesPerHour = round($last24Hours / 24, 1);

        // Editor efficiency (files per hour per editor)
        $editorEfficiency = User::whereIn('id', $editorIds)
            ->get()
            ->map(function ($editor) use ($eventId) {
                $filesLast8Hours = Media::where('editor_id', $editor->id)
                    ->when($eventId, fn($q) => $q->where('event_id', $eventId))
                    ->where('created_at', '>=', now()->subHours(8))
                    ->count();
                
                $sessionsLast8Hours = CameraSession::where('editor_id', $editor->id)
                    ->when($eventId, fn($q) => $q->where('event_id', $eventId))
                    ->where('created_at', '>=', now()->subHours(8))
                    ->count();

                return [
                    'id' => $editor->id,
                    'name' => $editor->name,
                    'files_last_8h' => $filesLast8Hours,
                    'sessions_last_8h' => $sessionsLast8Hours,
                    'files_per_hour' => round($filesLast8Hours / 8, 1),
                    'is_online' => $editor->is_online && $editor->last_seen_at?->gte(now()->subMinutes(5)),
                ];
            })
            ->sortByDesc('files_per_hour')
            ->values();

        // Hourly breakdown (last 12 hours)
        $hourlyBreakdown = [];
        for ($i = 11; $i >= 0; $i--) {
            $hourStart = now()->subHours($i)->startOfHour();
            $hourEnd = now()->subHours($i)->endOfHour();
            
            $filesCount = Media::when($eventId, fn($q) => $q->where('event_id', $eventId))
                ->whereIn('editor_id', $editorIds)
                ->whereBetween('created_at', [$hourStart, $hourEnd])
                ->count();

            $hourlyBreakdown[] = [
                'hour' => $hourStart->format('H:i'),
                'files' => $filesCount,
            ];
        }

        // Peak hours analysis (which hours have most activity)
        $peakHours = Media::when($eventId, fn($q) => $q->where('event_id', $eventId))
            ->whereIn('editor_id', $editorIds)
            ->where('created_at', '>=', now()->subDays(7))
            // The hour of the day, as PostgreSQL names it (the MySQL HOUR() this used never answered on this database)
            ->selectRaw('EXTRACT(HOUR FROM created_at) AS hour, COUNT(*) AS count')
            ->groupBy('hour')
            ->orderByDesc('count')
            ->limit(5)
            ->get()
            ->map(fn($r) => [
                'hour' => sprintf('%02d:00', (int) $r->hour),
                'avg_files' => round($r->count / 7, 1),
            ]);

        // Bottleneck detection - sessions with slow progress
        $slowSessions = CameraSession::where('status', 'active')
            ->when($eventId, fn($q) => $q->where('event_id', $eventId))
            ->whereIn('editor_id', $editorIds)
            ->where('started_at', '<', now()->subMinutes(30))
            ->whereColumn('files_copied', '<', 'files_detected')
            ->with(['editor', 'sdCard'])
            ->get()
            ->map(fn($s) => [
                'session_id' => $s->session_id,
                'editor' => $s->editor->name,
                'camera' => $s->camera_number,
                'files_detected' => $s->files_detected,
                'files_copied' => $s->files_copied,
                'progress' => $s->copy_progress,
                'duration_minutes' => $s->started_at->diffInMinutes(now()),
                'status' => $s->copy_progress < 50 ? 'critical' : 'warning',
            ]);

        return response()->json([
            'summary' => [
                'avg_session_minutes' => round($avgSessionMinutes, 1),
                'avg_files_per_session' => round($avgFilesPerSession, 1),
                'files_per_hour_24h' => $filesPerHour,
                'total_files_24h' => $last24Hours,
            ],
            'editor_efficiency' => $editorEfficiency,
            'hourly_breakdown' => $hourlyBreakdown,
            'peak_hours' => $peakHours,
            'bottlenecks' => $slowSessions,
            'generated_at' => now()->toIso8601String(),
        ]);
    }

    /**
     * What went wrong over the last days (the Analytics page, Incidents): clips deleted on a
     * computer, cards taken out early, naming issues. Since 30 December 2026 whoever looks after the
     * meeting reads it, the deletions are the meeting's, and nobody is named a repeat offender.
     */
    public function incidents(Request $request): JsonResponse
    {
        $user = auth('api')->user();

        if (!$user->hasOperationalAccess() && !$user->isGroupLeader()) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        $eventId = $request->get('event_id');
        $days = min(max((int) $request->get('days', 7), 1), 90);
        $since = now()->subDays($days);
        $editorIds = $user->editorsSeen()->all();
        // What is keyed by a clip is the meeting's by its clip
        $ofClips = fn ($q) => $q->when($eventId, fn ($m) => $m->where('event_id', $eventId))->whereIn('editor_id', $editorIds);

        // Clips deleted on a computer: the record's rows, of the meeting's clips
        $deletionsAsked = AuditLog::with('user:id,name')
            ->where('action', 'media.deleted_locally')
            ->where('created_at', '>=', $since)
            ->whereIn('user_id', $editorIds)
            ->when($eventId, fn ($q) => $q->where('target_type', 'Media')->whereIn('target_id', Media::where('event_id', $eventId)->select('id')));
        $deletionsCount = (clone $deletionsAsked)->count();
        $deletions = $deletionsAsked->orderByDesc('created_at')->limit(100)->get()
            ->map(fn ($log) => [
                'id' => $log->id,
                'user' => $log->user?->name ?? 'Unknown',
                'file' => basename((string) ($log->new_values['path'] ?? '')) ?: null,
                'created_at' => $log->created_at->toIso8601String(),
            ])->values();

        // Cards taken out early
        $earlyRemovalsAsked = CameraSession::with(['editor:id,name', 'sdCard:id,sd_label'])
            ->where('removal_decision', 'early_confirmed')
            ->when($eventId, fn ($q) => $q->where('event_id', $eventId))
            ->whereIn('editor_id', $editorIds)
            ->where('ended_at', '>=', $since);
        $earlyRemovalsCount = (clone $earlyRemovalsAsked)->count();
        $earlyRemovals = $earlyRemovalsAsked->orderByDesc('ended_at')->limit(100)->get()
            ->map(fn ($s) => [
                'id' => $s->id,
                'user' => $s->editor?->name,
                'card' => $s->sdCard?->sd_label,
                'camera' => $s->camera_number,
                'files_pending' => $s->files_pending,
                'created_at' => $s->ended_at->toIso8601String(),
            ])->values();

        // Naming issues on the editors' clips (whoever reported them)
        $filenameIssuesAsked = Issue::with(['reporter:id,name', 'media:id,filename,original_filename'])
            ->where('type', 'filename_error')
            ->whereHas('media', $ofClips)
            ->where('created_at', '>=', $since);
        $filenameIssuesCount = (clone $filenameIssuesAsked)->count();
        $filenameIssues = $filenameIssuesAsked->orderByDesc('created_at')->limit(100)->get()
            ->map(fn ($i) => [
                'id' => $i->id,
                'issue_id' => $i->issue_id,
                'user' => $i->reporter?->name,
                'file' => $i->media?->filename ?: $i->media?->original_filename,
                'description' => $i->description,
                'status' => $i->status,
                'created_at' => $i->created_at->toIso8601String(),
            ])->values();

        return response()->json([
            'summary' => [
                'deletions' => $deletionsCount,
                'early_removals' => $earlyRemovalsCount,
                'filename_issues' => $filenameIssuesCount,
                'total' => $deletionsCount + $earlyRemovalsCount + $filenameIssuesCount,
            ],
            'deletions' => $deletions,
            'early_removals' => $earlyRemovals,
            'filename_issues' => $filenameIssues,
            'period_days' => $days,
            'generated_at' => now()->toIso8601String(),
        ]);
    }

    /**
     * SD Card Lifecycle - Usage, health, turnaround
     */
    public function sdCardLifecycle(Request $request): JsonResponse
    {
        $user = auth('api')->user();

        if (!$user->hasOperationalAccess() && !$user->isGroupLeader()) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        $eventId = $request->get('event_id');

        // The cards of the meeting when one is named: those seen in it, or copied from in it
        // The relation is cameraSessions (this asked for `sessions`, which the model never had, and failed on every call)
        // A group leader reads the cards their own editors used, as they read their own editors' rows everywhere
        $everyCard = $user->hasOperationalAccess();
        $editorIds = $everyCard ? [] : $this->editorsSeenBy($user);

        $sdCards = \App\Models\SdCard::withCount([
            'cameraSessions',
            'cameraSessions as active_sessions_count' => fn($q) => $q->where('status', 'active'),
            'cameraSessions as completed_sessions_count' => fn($q) => $q->where('status', 'completed'),
            'cameraSessions as early_removal_count' => fn($q) => $q->where('removal_decision', 'early_confirmed'),
        ])
            ->with(['cameraSessions' => fn($q) => $q->latest()->limit(1), 'lastEditor:id,name'])
            ->when($eventId, fn($q) => $q->where(fn($w) => $w
                ->where('current_event_id', $eventId)
                ->orWhereHas('cameraSessions', fn($sq) => $sq->where('event_id', $eventId))))
            ->when(! $everyCard, fn($q) => $q->where(fn($w) => $w
                ->where(fn($c) => $c->when($eventId, fn($e) => $e->where('current_event_id', $eventId))->whereIn('last_editor_id', $editorIds))
                ->orWhereHas('cameraSessions', fn($sq) => $sq->when($eventId, fn($e) => $e->where('event_id', $eventId))->whereIn('editor_id', $editorIds))))
            ->get()
        ->map(function ($sd) {
            $lastSession = $sd->cameraSessions->first();
            $avgSessionDuration = CameraSession::where('sd_card_id', $sd->id)
                ->where('status', 'completed')
                ->whereNotNull('ended_at')
                ->get()
                ->avg(fn($s) => $s->started_at->diffInMinutes($s->ended_at));

            $totalFilesProcessed = CameraSession::where('sd_card_id', $sd->id)
                ->sum('files_copied');

            return [
                'id' => $sd->id,
                'hardware_id' => $sd->hardware_id,
                'camera_number' => $sd->camera_number,
                'sd_label' => $sd->sd_label,
                // How the card stands, as the cards page and the board say it
                'card_status' => $sd->card_status,
                'last_seen_at' => $sd->last_seen_at?->toIso8601String(),
                'last_editor' => $sd->lastEditor?->name,
                'total_sessions' => $sd->camera_sessions_count,
                'completed_sessions' => $sd->completed_sessions_count,
                'active_sessions' => $sd->active_sessions_count,
                'early_removals' => $sd->early_removal_count,
                'reliability_score' => $sd->camera_sessions_count > 0
                    ? round((1 - ($sd->early_removal_count / $sd->camera_sessions_count)) * 100, 1)
                    : 100,
                'total_files_processed' => $totalFilesProcessed,
                'avg_session_minutes' => round($avgSessionDuration ?? 0, 1),
                'last_used' => $lastSession?->started_at?->toIso8601String(),
                'status' => $sd->active_sessions_count > 0 ? 'in_use' : 'available',
            ];
        })
        ->sortBy('sd_label')
        ->values();

        // Cards with issues (high early removal rate)
        $problematicCards = $sdCards->filter(fn($sd) => $sd['reliability_score'] < 80 && $sd['total_sessions'] >= 3);

        // Currently in use
        $inUseCards = $sdCards->where('status', 'in_use');

        // Summary
        $summary = [
            'total_cards' => $sdCards->count(),
            'in_use' => $inUseCards->count(),
            'available' => $sdCards->where('status', 'available')->count(),
            'problematic' => $problematicCards->count(),
            'total_sessions_all_time' => $sdCards->sum('total_sessions'),
            'avg_reliability' => round($sdCards->avg('reliability_score'), 1),
        ];

        return response()->json([
            'summary' => $summary,
            'cards' => $sdCards,
            'problematic_cards' => $problematicCards->values(),
            'in_use' => $inUseCards->values(),
            'generated_at' => now()->toIso8601String(),
        ]);
    }

    /**
     * The meeting over the last days: by day, by group and by editor (the Analytics page). Since
     * 30 December 2026 whoever looks after the meeting reads it, and nothing here is ranked: the
     * editors are by name and the groups by code; a day's second copies are those made that day,
     * not those of the clips brought in that day, as this counted them until then.
     */
    public function comparativeAnalytics(Request $request): JsonResponse
    {
        $user = auth('api')->user();

        if (!$user->hasOperationalAccess() && !$user->isGroupLeader()) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        $eventId = $request->get('event_id');
        $editorIds = $user->editorsSeen()->all();
        $today = today();
        // The clips of some people, of the meeting when one is named
        $clipsOf = fn (array $ids) => Media::whereIn('editor_id', $ids)->when($eventId, fn ($q) => $q->where('event_id', $eventId));
        $onDay = fn ($ids, $day) => $clipsOf($ids)->whereDate('created_at', $day)->count();

        $editors = User::whereIn('id', $editorIds)->orderBy('name')->get()
            ->map(fn ($editor) => [
                'id' => $editor->id,
                'name' => $editor->name,
                'files_today' => $onDay([$editor->id], $today),
                'files_yesterday' => $onDay([$editor->id], $today->copy()->subDay()),
                'files_this_week' => $clipsOf([$editor->id])->where('created_at', '>=', $today->copy()->startOfWeek())->count(),
            ])->values();

        $groups = Group::query()
            ->when($eventId, fn ($q) => $q->where('event_id', $eventId))
            ->when(!$user->hasOperationalAccess(), fn ($q) => $q->whereIn('id', $user->ledGroups()->pluck('id')))
            ->with('members:id')
            ->orderBy('group_code')
            ->get()
            ->map(function ($group) use ($clipsOf, $onDay, $today) {
                $members = $group->members->pluck('id')->all();
                $total = $members ? $clipsOf($members)->count() : 0;
                $onDisks = $members ? $clipsOf($members)->whereHas('backups', fn ($q) => $q->where('is_verified', true))->count() : 0;

                return [
                    'id' => $group->id,
                    'group_code' => $group->group_code,
                    'name' => $group->name,
                    'member_count' => count($members),
                    'files_today' => $members ? $onDay($members, $today) : 0,
                    'files_yesterday' => $members ? $onDay($members, $today->copy()->subDay()) : 0,
                    'files_this_week' => $members ? $clipsOf($members)->where('created_at', '>=', $today->copy()->startOfWeek())->count() : 0,
                    'on_disks' => $onDisks,
                    'backup_percentage' => $total > 0 ? round(($onDisks / $total) * 100, 1) : 0,
                ];
            })->values();

        // By day: the clips brought in, and the second copies made
        $byDay = [];
        for ($i = 6; $i >= 0; $i--) {
            $date = $today->copy()->subDays($i);
            $backups = Backup::whereDate('created_at', $date)
                ->whereHas('media', fn ($q) => $q->when($eventId, fn ($e) => $e->where('event_id', $eventId))->whereIn('editor_id', $editorIds))
                ->count();

            $byDay[] = [
                'date' => $date->toDateString(),
                'files' => $onDay($editorIds, $date),
                'backups' => $backups,
            ];
        }

        return response()->json([
            'editors' => $editors,
            'groups' => $groups,
            'by_day' => $byDay,
            'generated_at' => now()->toIso8601String(),
        ]);
    }

    /**
     * Planning: the work waiting, the pace and the editors at their computers (the Analytics page).
     * Since 30 December 2026 whoever looks after the meeting reads it, and a day without a pace is
     * called quiet or stalled, not overstaffed, as it was when nothing had come in for four hours.
     */
    public function predictiveMetrics(Request $request): JsonResponse
    {
        $user = auth('api')->user();

        if (!$user->hasOperationalAccess() && !$user->isGroupLeader()) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        $eventId = $request->get('event_id');
        $editorIds = $user->editorsSeen()->all();

        // The work waiting
        $pendingCopies = CameraSession::where('status', 'active')
            ->when($eventId, fn($q) => $q->where('event_id', $eventId))
            ->whereIn('editor_id', $editorIds)
            ->sum('files_pending');

        $pendingBackups = Media::when($eventId, fn($q) => $q->where('event_id', $eventId))
            ->whereIn('editor_id', $editorIds)
            ->whereDoesntHave('backups')
            ->count();

        $pendingVerification = Media::when($eventId, fn($q) => $q->where('event_id', $eventId))
            ->whereIn('editor_id', $editorIds)
            ->whereHas('backups', fn($q) => $q->where('is_verified', false))
            ->count();

        // The pace: clips an hour over the last four hours
        $filesLast4Hours = Media::when($eventId, fn($q) => $q->where('event_id', $eventId))
            ->whereIn('editor_id', $editorIds)
            ->where('created_at', '>=', now()->subHours(4))
            ->count();
        $processingRate = $filesLast4Hours / 4;

        // How long the waiting work takes at that pace
        $etaCopiesMinutes = $processingRate > 0 ? round(($pendingCopies / $processingRate) * 60) : null;
        $etaBackupsMinutes = $processingRate > 0 ? round(($pendingBackups / $processingRate) * 60) : null;

        // Who is at their computer
        $onlineEditors = User::whereIn('id', $editorIds)
            ->where('is_online', true)
            ->where('last_seen_at', '>=', now()->subMinutes(5))
            ->count();

        $workloadPerEditor = $onlineEditors > 0
            ? round(($pendingCopies + $pendingBackups) / $onlineEditors, 1)
            : null;

        // The editors who would finish the waiting work in two hours at this pace
        $recommendedEditors = $processingRate > 0
            ? ceil(($pendingCopies + $pendingBackups) / ($processingRate * 2))
            : null;

        $resourceStatus = 'optimal';
        if ($processingRate <= 0) {
            $resourceStatus = ($pendingCopies + $pendingBackups) > 0 ? 'stalled' : 'quiet';
        } elseif ($onlineEditors < $recommendedEditors) {
            $resourceStatus = 'understaffed';
        } elseif ($onlineEditors > $recommendedEditors * 1.5) {
            $resourceStatus = 'overstaffed';
        }

        // The waiting copies per editor, the most loaded first, so that work can be moved
        $editorWorkload = User::whereIn('id', $editorIds)
            ->get()
            ->map(function ($editor) use ($eventId) {
                $pending = CameraSession::where('editor_id', $editor->id)
                    ->where('status', 'active')
                    ->when($eventId, fn($q) => $q->where('event_id', $eventId))
                    ->sum('files_pending');

                $isOnline = $editor->is_online && $editor->last_seen_at?->gte(now()->subMinutes(5));

                return [
                    'id' => $editor->id,
                    'name' => $editor->name,
                    'is_online' => $isOnline,
                    'pending_files' => $pending,
                    'status' => !$isOnline ? 'offline' : ($pending > 50 ? 'overloaded' : ($pending > 0 ? 'busy' : 'available')),
                ];
            })
            ->sortByDesc('pending_files')
            ->values();

        return response()->json([
            'pending_work' => [
                'copies' => $pendingCopies,
                'backups' => $pendingBackups,
                'verification' => $pendingVerification,
                'total' => $pendingCopies + $pendingBackups + $pendingVerification,
            ],
            'processing_rate' => [
                'files_per_hour' => round($processingRate, 1),
                'files_last_4h' => $filesLast4Hours,
            ],
            'eta' => [
                'copies_minutes' => $etaCopiesMinutes,
                'copies_formatted' => $etaCopiesMinutes ? $this->formatMinutes($etaCopiesMinutes) : null,
                'backups_minutes' => $etaBackupsMinutes,
                'backups_formatted' => $etaBackupsMinutes ? $this->formatMinutes($etaBackupsMinutes) : null,
            ],
            'resources' => [
                'online_editors' => $onlineEditors,
                'recommended_editors' => $recommendedEditors,
                'workload_per_editor' => $workloadPerEditor,
                'status' => $resourceStatus,
            ],
            'editor_workload' => $editorWorkload,
            'generated_at' => now()->toIso8601String(),
        ]);
    }

    /**
     * The editors whose rows a reader sees on these routes: every editor for whoever looks after
     * the meeting, and for a group leader the editors of the groups they lead, never another group's.
     */
    private function editorsSeenBy(User $user): array
    {
        return $user->editorsSeen()->all();
    }

    /**
     * Real-time Alerts Dashboard
     */
    public function alerts(Request $request): JsonResponse
    {
        $user = auth('api')->user();

        if (!$user->hasOperationalAccess() && !$user->isGroupLeader()) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        $eventId = $request->get('event_id');
        $editorIds = $this->editorsSeenBy($user);

        $alerts = collect();

        // Critical: File deletions (last 24h); since 30 December 2026 of the meeting, as the other kinds are
        $deletions = AuditLog::where('action', 'like', '%delete%')
            ->where('created_at', '>=', now()->subHours(24))
            ->when($eventId, fn($q) => $q->where('target_type', 'Media')->whereIn('target_id', Media::where('event_id', $eventId)->pluck('id')))
            ->whereIn('user_id', $editorIds)
            ->with('user')
            ->get()
            ->map(fn($log) => [
                'type' => 'deletion',
                'severity' => 'critical',
                'title' => 'File Deleted',
                'message' => "File deleted by {$log->user?->name}",
                'user' => $log->user?->name,
                'created_at' => $log->created_at->toIso8601String(),
                'time_ago' => $log->created_at->diffForHumans(),
            ]);
        $alerts = $alerts->merge($deletions);

        // Critical: Early SD removals (last 24h)
        $earlyRemovals = CameraSession::where('removal_decision', 'early_confirmed')
            ->when($eventId, fn($q) => $q->where('event_id', $eventId))
            ->whereIn('editor_id', $editorIds)
            ->where('ended_at', '>=', now()->subHours(24))
            ->with('editor')
            ->get()
            ->map(fn($s) => [
                'type' => 'early_removal',
                'severity' => $s->files_pending > 10 ? 'critical' : 'warning',
                'title' => 'Early SD Removal',
                'message' => "{$s->files_pending} files not copied - Camera {$s->camera_number}",
                'user' => $s->editor->name,
                'created_at' => $s->ended_at->toIso8601String(),
                'time_ago' => $s->ended_at->diffForHumans(),
            ]);
        $alerts = $alerts->merge($earlyRemovals);

        // Warning: Stalled sessions (no progress for 30+ min)
        $stalledSessions = CameraSession::where('status', 'active')
            ->when($eventId, fn($q) => $q->where('event_id', $eventId))
            ->whereIn('editor_id', $editorIds)
            ->where('updated_at', '<', now()->subMinutes(30))
            ->whereColumn('files_copied', '<', 'files_detected')
            ->with('editor')
            ->get()
            ->map(fn($s) => [
                'type' => 'stalled_session',
                'severity' => 'warning',
                'title' => 'Stalled Session',
                'message' => "No progress for " . $s->updated_at->diffInMinutes(now()) . " min - {$s->files_pending} files pending",
                'user' => $s->editor->name,
                'created_at' => $s->updated_at->toIso8601String(),
                'time_ago' => $s->updated_at->diffForHumans(),
            ]);
        $alerts = $alerts->merge($stalledSessions);

        // Warning: Editors offline with active sessions
        $offlineWithSessions = CameraSession::where('status', 'active')
            ->when($eventId, fn($q) => $q->where('event_id', $eventId))
            ->whereIn('editor_id', $editorIds)
            ->whereHas('editor', fn($q) => $q->where(function ($q2) {
                $q2->where('is_online', false)
                    ->orWhere('last_seen_at', '<', now()->subMinutes(10));
            }))
            ->with('editor')
            ->get()
            ->map(fn($s) => [
                'type' => 'offline_editor',
                'severity' => 'warning',
                'title' => 'Editor Offline',
                'message' => "{$s->editor->name} went offline with active session",
                'user' => $s->editor->name,
                'created_at' => $s->editor->last_seen_at?->toIso8601String() ?? now()->toIso8601String(),
                'time_ago' => $s->editor->last_seen_at?->diffForHumans() ?? 'Unknown',
            ]);
        $alerts = $alerts->merge($offlineWithSessions);

        // Info: Critical issues unacknowledged; of the editors whose rows this one reads, since 30 December 2026
        $criticalIssues = Issue::where('severity', 'critical')
            ->where('status', 'open')
            ->whereHas('media', fn($m) => $m
                ->when($eventId, fn($q) => $q->where('event_id', $eventId))
                ->whereIn('editor_id', $editorIds))
            ->with('reporter')
            ->get()
            ->map(fn($i) => [
                'type' => 'critical_issue',
                'severity' => 'critical',
                'title' => 'Critical Issue Open',
                'message' => $i->description ?? "Issue #{$i->issue_id} needs attention",
                'user' => $i->reporter?->name,
                'created_at' => $i->created_at->toIso8601String(),
                'time_ago' => $i->created_at->diffForHumans(),
            ]);
        $alerts = $alerts->merge($criticalIssues);

        // Sort by severity and time
        $severityOrder = ['critical' => 0, 'warning' => 1, 'info' => 2];
        $sortedAlerts = $alerts->sortBy([
            fn($a, $b) => ($severityOrder[$a['severity']] ?? 3) <=> ($severityOrder[$b['severity']] ?? 3),
            fn($a, $b) => $b['created_at'] <=> $a['created_at'],
        ])->values();

        // Summary
        $summary = [
            'total' => $alerts->count(),
            'critical' => $alerts->where('severity', 'critical')->count(),
            'warning' => $alerts->where('severity', 'warning')->count(),
            'info' => $alerts->where('severity', 'info')->count(),
        ];

        return response()->json([
            'summary' => $summary,
            'alerts' => $sortedAlerts->take(50),
            'generated_at' => now()->toIso8601String(),
        ]);
    }

    /**
     * Format minutes to human readable
     */
    private function formatMinutes($minutes): string
    {
        if ($minutes < 60) {
            return "{$minutes} min";
        }
        $hours = floor($minutes / 60);
        $mins = $minutes % 60;
        return $mins > 0 ? "{$hours}h {$mins}m" : "{$hours}h";
    }

}
