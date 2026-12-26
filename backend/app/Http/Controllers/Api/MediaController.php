<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Models\CameraSession;
use App\Models\Media;
use App\Models\SdCard;
use App\Models\User;
use App\Support\ClipName;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Validator;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use Throwable;

class MediaController extends Controller
{
    public function sync(Request $request): JsonResponse
    {
        $input = $request->validate(self::CONTEXT_RULES + self::FILE_RULES);

        $result = $this->syncFile($this->context($input), $input['file'], auth('api')->user());

        if ($result['status'] === 'duplicate') {
            return response()->json([
                'status' => 'duplicate',
                'message' => $result['message'],
                'existing_media_id' => $result['existing_media_id'],
            ], 409);
        }

        return response()->json($result);
    }

    public function batchSync(Request $request): JsonResponse
    {
        $input = $request->validate(self::CONTEXT_RULES + [
            'files' => 'required|array|min:1|max:' . self::MAX_BATCH_FILES,
        ]);

        $editor = auth('api')->user();

        // One transaction for the batch, one savepoint per file: a record that
        // cannot be saved is reported on its own and does not take the other
        // files with it.
        // Each result says whether the server now has that file on record
        $results = DB::transaction(function () use ($input, $editor) {
            return array_map(
                fn ($item) => $this->syncFileIsolated($this->context($input), $item, $editor),
                $input['files'],
            );
        });

        $count = fn (string $status) => count(array_filter($results, fn ($result) => $result['status'] === $status));

        return response()->json([
            'synced' => $count('synced'),
            'warnings' => $count('warning'),
            'errors' => $count('error'),
            'duplicates' => $count('duplicate'),
            'results' => $results,
        ]);
    }

    /**
     * The copy a file belongs to, as sent with every sync request.
     */
    private const CONTEXT_RULES = [
        'agent_id' => 'required|string',
        'device_id' => 'required|string',
        'event_id' => 'required|exists:events,id',
        'camera_session_id' => 'nullable|exists:camera_sessions,id',
        'camera_number' => 'nullable|integer',
        'sd_card_id' => 'nullable|exists:sd_cards,id',
    ];

    /**
     * Rules for one file record. The lengths match the columns they are stored
     * in, so an oversized value is reported for that file instead of failing
     * the query.
     */
    private const FILE_RULES = [
        'file' => 'required|array',
        'file.filename' => 'required|string|max:255',
        'file.original_path' => 'required|string|max:255',
        'file.type' => 'required|in:before,after',
        'file.size_bytes' => 'required|integer|min:0',
        'file.checksum' => 'nullable|string|max:255',
        'file.created_at' => 'nullable|date',
    ];

    /**
     * Upper bound for one batch. The agent sends at most 20 files per request.
     */
    private const MAX_BATCH_FILES = 200;

    private function context(array $input): array
    {
        return Arr::only($input, array_keys(self::CONTEXT_RULES));
    }

    /**
     * Save one file of a batch, whatever the other files of that batch did.
     */
    private function syncFileIsolated(array $context, mixed $item, User $editor): array
    {
        $file = is_array($item) ? ($item['file'] ?? $item) : null;
        $filename = is_array($file) ? (string) ($file['filename'] ?? '') : '';

        try {
            return DB::transaction(
                fn () => $this->syncFile($context, $file ?? [], $editor),
                1,
            );
        } catch (ValidationException $e) {
            return [
                'filename' => $filename,
                'status' => 'error',
                'recorded' => false,
                'message' => 'The file record is incomplete or invalid.',
                'issues' => $this->issuesFrom($e->errors()),
            ];
        } catch (Throwable $e) {
            report($e);

            return [
                'filename' => $filename,
                'status' => 'error',
                'recorded' => false,
                'message' => 'The file could not be recorded.',
            ];
        }
    }

    /**
     * Record one copied file and return its outcome. Throws a
     * ValidationException when the record is incomplete.
     */
    private function syncFile(array $context, array $file, User $editor): array
    {
        $file = Validator::make(['file' => $file], self::FILE_RULES)
            ->setAttributeNames(collect(self::FILE_RULES)
                ->mapWithKeys(fn ($rules, $field) => [$field => str_replace('_', ' ', Str::afterLast($field, '.'))])
                ->all())
            ->validate()['file'];

        $result = ['filename' => $file['filename'], 'recorded' => true];

        // A recording copied twice into the same meeting is indexed once
        if (!empty($file['checksum'])) {
            $existing = Media::where('event_id', $context['event_id'])
                ->where('checksum', $file['checksum'])
                ->where('size_bytes', $file['size_bytes'])
                ->first();

            if ($existing) {
                return $result + [
                    'status' => 'duplicate',
                    'message' => 'File already indexed',
                    'existing_media_id' => $existing->media_id,
                ];
            }
        }

        // The person's details are read from the file name here rather than
        // taken from the caller, so that every client stores the same values
        // for the same name
        $details = ClipName::read($file['filename']);
        $parseResult = ClipName::review($file['filename']);

        $media = Media::create([
            'media_id' => 'MED-' . Str::random(8),
            'filename' => $file['filename'],
            'original_filename' => $file['filename'],
            'file_path' => $file['original_path'],
            'checksum' => $file['checksum'] ?? null,
            'size_bytes' => $file['size_bytes'],
            'type' => $file['type'],
            'full_name' => $details['full_name'],
            'age' => $details['age'],
            'condition' => $details['condition'],
            'region' => $details['region'],
            'event_id' => $context['event_id'],
            'editor_id' => $editor->id,
            'camera_session_id' => $context['camera_session_id'] ?? null,
            'camera_number' => $context['camera_number'] ?? null,
            'sd_card_id' => $context['sd_card_id'] ?? null,
            'status' => 'synced',
            'parse_status' => $parseResult['status'],
            'parse_issues' => $parseResult['issues'],
            'device_id' => $context['device_id'],
        ]);

        // Count the file on its session; an editor's counter can only be moved
        // by that editor or by staff who run the meeting
        if ($context['camera_session_id'] ?? null) {
            CameraSession::whereKey($context['camera_session_id'])
                ->when(!$editor->hasOperationalAccess(), fn ($query) => $query->where('editor_id', $editor->id))
                ->increment('files_copied');
        }

        AuditLog::log('media.sync', $editor, 'Media', $media->id);

        $result['media_id'] = $media->media_id;

        if ($parseResult['status'] === 'error' || $parseResult['status'] === 'warning') {
            return $result + ['status' => $parseResult['status'], 'issues' => $parseResult['issues']];
        }

        return $result + ['status' => 'synced'];
    }

    /**
     * Validation errors, in the same shape as the filename issues.
     */
    private function issuesFrom(array $errors): array
    {
        $issues = [];

        foreach ($errors as $field => $messages) {
            foreach ($messages as $message) {
                $issues[] = ['field' => $field, 'message' => $message];
            }
        }

        return $issues;
    }

    public function status(Request $request, string $mediaId): JsonResponse
    {
        $media = Media::where('media_id', $mediaId)->firstOrFail();

        return response()->json([
            'media_id' => $media->media_id,
            'status' => $media->status,
            'parse_status' => $media->parse_status,
            'is_backed_up' => $media->isBackedUp(),
            'has_issues' => $media->hasIssues(),
        ]);
    }

    public function search(Request $request): JsonResponse
    {
        $user = auth('api')->user();

        $canFullSearch = $user->hasOperationalAccess();
        $isQaRole = $user->isQA() || $user->isQALead();
        $isGroupLeader = $user->isGroupLeader();

        if (!$canFullSearch && !$isQaRole && !$isGroupLeader) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        // Non-operational roles must be scoped to an event
        if (!$canFullSearch && !$request->filled('event_id')) {
            return response()->json(['error' => 'event_id is required'], 422);
        }

        $query = Media::query()->with(['editor', 'issues', 'sdCard']);

        // QA: issue-only search
        if ($isQaRole && !$canFullSearch) {
            $query->whereHas('issues');
        }

        // Group leader: restrict to their groups if requested (frontend uses my_groups=true)
        if ($isGroupLeader && !$canFullSearch && filter_var($request->get('my_groups'), FILTER_VALIDATE_BOOLEAN)) {
            $groupIds = $user->ledGroups()->pluck('id');
            $query->whereIn('group_id', $groupIds);
        }

        if ($request->filled('full_name')) {
            $query->where('full_name', 'like', '%' . $request->full_name . '%');
        }

        if ($request->filled('condition')) {
            $query->where('condition', 'like', '%' . $request->condition . '%');
        }

        if ($request->filled('region')) {
            $query->where('region', 'like', '%' . $request->region . '%');
        }

        if ($request->filled('event_id')) {
            $query->where('event_id', $request->event_id);
        }

        if ($request->filled('camera_number')) {
            $query->where('camera_number', $request->camera_number);
        }

        if ($request->filled('sd_label')) {
            $sdLabel = $request->sd_label;
            $query->whereHas('sdCard', fn($q) => $q->where('sd_label', 'like', "%{$sdLabel}%"));
        }

        if ($request->filled('issue_type')) {
            $query->whereHas('issues', fn($q) => $q->where('type', $request->issue_type));
        }

        if ($request->filled('issue_status')) {
            $query->whereHas('issues', fn($q) => $q->where('status', $request->issue_status));
        }

        if ($request->filled('status')) {
            $query->where('status', $request->status);
        }

        if ($request->filled('type')) {
            $query->where('type', $request->type);
        }

        if ($request->filled('editor_id')) {
            $query->where('editor_id', $request->editor_id);
        }

        if ($request->filled('date_from')) {
            $query->whereDate('created_at', '>=', $request->date_from);
        }

        if ($request->filled('date_to')) {
            $query->whereDate('created_at', '<=', $request->date_to);
        }

        $media = $query->orderBy('created_at', 'desc')
            ->paginate($request->get('per_page', 20));

        AuditLog::log('media.search', $user, null, null, null, [
            'filters' => $request->only(['full_name', 'condition', 'region', 'event_id']),
        ]);

        // Mask sensitive fields for restricted roles (QA/group-leader)
        if (!$canFullSearch) {
            $media->setCollection(
                $media->getCollection()->map(fn($m) => [
                    'media_id' => $m->media_id,
                    'filename' => $m->filename,
                    'type' => $m->type,
                    'status' => $m->status,
                    'created_at' => $m->created_at,
                    'camera_number' => $m->camera_number,
                    'sd_label' => $m->sdCard?->sd_label,
                    'issues' => $m->issues,
                    'has_issues' => $m->issues->count() > 0,
                ])
            );
        }

        return response()->json($media);
    }

    public function uploadThumbnail(Request $request): JsonResponse
    {
        $request->validate([
            'media_id' => 'required|string|exists:media,media_id',
            'thumbnail_base64' => 'required|string',
        ]);

        $user = auth('api')->user();
        $media = Media::where('media_id', $request->media_id)->firstOrFail();

        // An editor changes only their own clips
        if ($media->editor_id !== $user->id && ! $user->hasOperationalAccess()) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        // Save thumbnail (in production, save to storage)
        $thumbnailPath = 'thumbnails/' . $media->media_id . '.jpg';
        $media->update(['thumbnail_path' => $thumbnailPath]);

        return response()->json(['status' => 'uploaded']);
    }

    /**
     * Log playback action - audit trail per blueprint
     */
    public function logPlayback(Request $request, string $mediaId): JsonResponse
    {
        $user = auth('api')->user();
        $media = Media::where('media_id', $mediaId)->first();

        if (!$media) {
            return response()->json(['error' => 'Media not found'], 404);
        }

        $request->validate([
            'source' => 'nullable|string',
            'reason' => 'nullable|string',
        ]);

        // Create audit log entry
        AuditLog::create([
            'user_id' => $user->id,
            'action' => 'media_playback',
            'entity_type' => 'media',
            'entity_id' => $media->id,
            'details' => [
                'media_id' => $media->media_id,
                'filename' => $media->filename,
                'source' => $request->input('source', 'unknown'),
                'reason' => $request->input('reason', 'oversight'),
                'user_role' => $user->roles->first()?->name ?? 'unknown',
            ],
            'ip_address' => $request->ip(),
            'user_agent' => $request->userAgent(),
        ]);

        return response()->json(['status' => 'logged', 'timestamp' => now()->toIso8601String()]);
    }

    /**
     * Log download action - audit trail per blueprint
     */
    public function logDownload(Request $request, string $mediaId): JsonResponse
    {
        $user = auth('api')->user();
        $media = Media::where('media_id', $mediaId)->first();

        if (!$media) {
            return response()->json(['error' => 'Media not found'], 404);
        }

        // Only Admin and Team Lead can download
        if (!$user->hasOperationalAccess()) {
            return response()->json(['error' => 'Download not permitted'], 403);
        }

        // Create audit log entry
        AuditLog::create([
            'user_id' => $user->id,
            'action' => 'media_download',
            'entity_type' => 'media',
            'entity_id' => $media->id,
            'details' => [
                'media_id' => $media->media_id,
                'filename' => $media->filename,
                'source' => $request->input('source', 'unknown'),
                'user_role' => $user->roles->first()?->name ?? 'unknown',
            ],
            'ip_address' => $request->ip(),
            'user_agent' => $request->userAgent(),
        ]);

        return response()->json(['status' => 'logged', 'timestamp' => now()->toIso8601String()]);
    }

    /**
     * Get download URL for media - Admin/Team Lead only
     */
    public function getDownloadUrl(string $mediaId): JsonResponse
    {
        $user = auth('api')->user();
        $media = Media::where('media_id', $mediaId)->first();

        if (!$media) {
            return response()->json(['error' => 'Media not found'], 404);
        }

        // Only Admin and Team Lead can download
        if (!$user->hasOperationalAccess()) {
            return response()->json(['error' => 'Download not permitted'], 403);
        }

        // Determine best source for download
        $url = null;
        $source = 'unavailable';

        // Priority 1: Verified backup
        $verifiedBackup = $media->backups()->where('is_verified', true)->first();
        if ($verifiedBackup) {
            $url = $verifiedBackup->download_url ?? $media->file_path;
            $source = 'verified_backup';
        }
        // Priority 2: Editor stream (if online)
        elseif ($media->editor && $media->editor->is_online) {
            $url = $media->file_path; // Would be streamed from editor
            $source = 'editor_stream';
        }

        if (!$url) {
            return response()->json([
                'error' => 'Source offline',
                'message' => 'No download source currently available'
            ], 404);
        }

        return response()->json([
            'url' => $url,
            'source' => $source,
            'filename' => $media->filename,
        ]);
    }

    /**
     * Get playback source info - determines best source per blueprint priority
     */
    public function getPlaybackSource(string $mediaId): JsonResponse
    {
        $user = auth('api')->user();

        // Same rule as the proxied stream: footage is watched by staff who review it, not by every account
        if (! $user->hasOperationalAccess() && ! $user->isQA() && ! $user->isQALead() && ! $user->isGroupLeader()) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        $media = Media::with(['backups', 'editor', 'issues'])->where('media_id', $mediaId)->first();

        if (!$media) {
            return response()->json(['error' => 'Media not found'], 404);
        }

        $source = [
            'type' => 'offline',
            'label' => 'Source Offline',
            'url' => null,
            'available' => false,
        ];

        // Priority 1: Verified backup
        $verifiedBackup = $media->backups()->where('is_verified', true)->first();
        if ($verifiedBackup) {
            $source = [
                'type' => 'verified_backup',
                'label' => 'Verified Backup',
                'url' => $verifiedBackup->stream_url ?? $media->preview_url,
                'available' => true,
            ];
        }
        // Priority 2: Editor stream
        elseif ($media->editor && $media->editor->is_online && $media->editor->last_seen_at?->gte(now()->subMinutes(5))) {
            $source = [
                'type' => 'editor_stream',
                'label' => 'Editor Stream (Live)',
                'url' => url("/api/media/{$media->media_id}/proxy-stream"),
                'available' => true,
            ];
        }
        // Priority 3: QA cache
        elseif ($media->qa_cache_available) {
            $source = [
                'type' => 'qa_cache',
                'label' => 'QA Review Cache',
                'url' => $media->qa_cache_url,
                'available' => true,
            ];
        }

        return response()->json([
            'source' => $source,
            'media' => [
                'media_id' => $media->media_id,
                'filename' => $media->filename,
                'has_issues' => $media->issues->count() > 0,
                'backup_verified' => $verifiedBackup !== null,
            ],
        ]);
    }
}
