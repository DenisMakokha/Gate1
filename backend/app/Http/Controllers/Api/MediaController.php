<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Models\CameraSession;
use App\Models\Media;
use App\Models\SdCard;
use App\Models\User;
use App\Support\ClipName;
use App\Services\BackupService;
use App\Services\ClipSearch;
use App\Services\ClipFileService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\Cache;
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

        $mediaId = 'MED-' . Str::random(8);

        $media = Media::create([
            'media_id' => $mediaId,
            // The short tag every later file name of this clip ends with
            'clip_tag' => strtoupper(substr($mediaId, 4)),
            // Indexed by an agent that does not upload files: it stays out of the counts of the upload flow
            'ingest_state' => Media::LEGACY,
            'tag_status' => Media::LEGACY,
            'storage_state' => Media::LEGACY,
            'proxy_state' => Media::PROXY_NOT_NEEDED,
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

    /** An issue still standing, as the review queue counts one */
    private const STANDING = ['open', 'acknowledged', 'in_progress', 'escalated'];

    /**
     * Finding clips (03, section 7; 08, section 11): by whom they are about, by their code, the
     * camera, the card, the editor or the group, by what is wrong with them and by the day they came
     * in. Whoever runs the meeting and QA find every clip, of the meeting named or of every
     * meeting; a group leader finds their own editors' and reads no value of a person. A clip
     * removed from the server is in no list unless the removed are asked for (the Media library
     * asks). The answer counts what there is of each standing, whole, before anything is narrowed.
     * Until 30 December 2026 a leader's search was a server
     * error (the clip was asked for a group it does not have), QA was answered only clips with an
     * issue, the age asked for was ignored, and every answer carried whole clip and issue rows, a
     * server's path among them.
     */
    public function search(Request $request): JsonResponse
    {
        $request->validate([
            'event_id' => 'nullable|integer|exists:events,id',
            'q' => 'nullable|string|max:200',
            'full_name' => 'nullable|string|max:200',
            'condition' => 'nullable|string|max:200',
            'region' => 'nullable|string|max:200',
            'age' => 'nullable|integer|min:0|max:130',
            'camera_number' => 'nullable|integer|min:0',
            'card' => 'nullable|string|max:50',
            'sd_label' => 'nullable|string|max:50',
            'editor' => 'nullable|string|max:200',
            'editor_id' => 'nullable|integer|exists:users,id',
            'group' => 'nullable|string|max:200',
            'group_id' => 'nullable|integer|exists:groups,id',
            'issue' => 'nullable|in:any,open',
            'issue_type' => 'nullable|in:no_audio,low_audio,blurry,shaky,cut_interview,filename_error,duplicate,other',
            'issue_status' => 'nullable|in:open,acknowledged,in_progress,escalated,resolved,closed',
            'date_from' => 'nullable|date',
            'date_to' => 'nullable|date',
            // Where a clip stands, as the Media library asks (1 or 0)
            'named' => 'nullable|boolean',
            'on_server' => 'nullable|boolean',
            'backed_up' => 'nullable|boolean',
            'flagged' => 'nullable|boolean',
            'removed' => 'nullable|boolean',
            'per_page' => 'nullable|integer|min:1|max:100',
            'page' => 'nullable|integer|min:1',
        ]);

        $user = auth('api')->user();

        // Whoever does not run the meeting names it: their clips are one meeting's
        if (! $user->hasOperationalAccess() && ! $request->filled('event_id')) {
            return response()->json(['error' => 'event_id is required'], 422);
        }

        // One letter is nearly every clip (App\Services\ClipSearch); the page asks from two
        if ($request->filled('q') && ClipSearch::tooShort($request->input('q'))) {
            return response()->json(['message' => 'The given data was invalid.', 'errors' => ['q' => ['Type at least two letters.']]], 422);
        }

        $word = fn (string $field) => '%' . $request->input($field) . '%';
        // A clip is on a disk as the Backup page counts it: a copy whose hash matched, on a disk in service (6.3). A copy on a disk that is lost or retired covers nothing
        $inService = app(BackupService::class)->inServiceDiskIds();
        $onDisk = fn ($b) => $b->where('is_verified', true)->whereIn('backup_drive_id', $inService);
        $named = [Media::TAG_TAGGED, Media::LEGACY];
        $standing = $this->findable($user)->when($request->filled('event_id'), fn ($q) => $q->where('event_id', $request->integer('event_id')));

        // What there is of each standing in the meeting, whole, before anything is narrowed: the library's numbers and tabs.
        // Still to name is a clip nobody has decided on; one kept without a name and one set aside are decided (08, section 11)
        $kept = fn ($q) => $q->where('storage_state', '!=', Media::STORAGE_REMOVED);
        // Eight counts over the whole scope; held five seconds per scope and meeting, since a search typed is many asks of the same numbers
        $scope = $this->ownClipsOnly($user) ? md5(implode(',', $user->editorsSeen()->pluck('id')->sort()->all())) : 'all';
        $counts = Cache::remember('media-counts:'.($request->filled('event_id') ? $request->integer('event_id') : 'all').':'.$scope, 5, fn () => [
            'all' => $kept(clone $standing)->count(),
            'named' => $kept(clone $standing)->whereIn('tag_status', $named)->count(),
            'to_name' => $kept(clone $standing)->where('tag_status', Media::TAG_PENDING)->count(),
            'on_server' => $kept(clone $standing)->where('storage_state', Media::STORAGE_STORED)->count(),
            'backed_up' => $kept(clone $standing)->whereHas('backups', $onDisk)->count(),
            'open_issue' => $kept(clone $standing)->whereHas('issues', fn ($i) => $i->whereIn('status', self::STANDING))->count(),
            'flagged' => $kept(clone $standing)->where('broadcast_flagged', true)->count(),
            'removed' => (clone $standing)->where('storage_state', Media::STORAGE_REMOVED)->count(),
        ]);

        $filtered = $standing
            // A removed clip is in no list unless the removed are asked for
            ->when($request->boolean('removed'), fn ($q) => $q->where('storage_state', Media::STORAGE_REMOVED), $kept)
            ->when($request->has('named'), fn ($q) => $request->boolean('named') ? $q->whereIn('tag_status', $named) : $q->where('tag_status', Media::TAG_PENDING))
            ->when($request->has('on_server'), fn ($q) => $q->where('storage_state', $request->boolean('on_server') ? '=' : '!=', Media::STORAGE_STORED))
            ->when($request->has('backed_up'), fn ($q) => $q->{$request->boolean('backed_up') ? 'whereHas' : 'whereDoesntHave'}('backups', $onDisk))
            ->when($request->has('flagged'), fn ($q) => $q->where('broadcast_flagged', $request->boolean('flagged')))
            ->when($request->filled('full_name'), fn ($q) => $q->where('full_name', 'ilike', $word('full_name')))
            ->when($request->filled('condition'), fn ($q) => $q->where('condition', 'ilike', $word('condition')))
            ->when($request->filled('region'), fn ($q) => $q->where('region', 'ilike', $word('region')))
            ->when($request->filled('age'), fn ($q) => $q->where('age', $request->integer('age')))
            ->when($request->filled('camera_number'), fn ($q) => $q->where('camera_number', $request->integer('camera_number')))
            ->when($request->filled('card') || $request->filled('sd_label'), fn ($q) => $q->whereHas('sdCard', fn ($card) => $card->where('sd_label', 'ilike', $word($request->filled('card') ? 'card' : 'sd_label'))))
            ->when($request->filled('editor'), fn ($q) => $q->whereHas('editor', fn ($who) => $who->where('name', 'ilike', $word('editor'))))
            ->when($request->filled('editor_id'), fn ($q) => $q->where('editor_id', $request->integer('editor_id')))
            // A clip has no group; a group's clips are its members'
            ->when($request->filled('group') || $request->filled('group_id'), fn ($q) => $q->whereHas('editor.groups', fn ($g) => $g
                ->when($request->filled('group'), fn ($g) => $g->where(fn ($w) => $w->where('groups.group_code', 'ilike', $word('group'))->orWhere('groups.name', 'ilike', $word('group'))))
                ->when($request->filled('group_id'), fn ($g) => $g->where('groups.id', $request->integer('group_id')))))
            ->when($request->input('issue') === 'any', fn ($q) => $q->has('issues'))
            ->when($request->input('issue') === 'open', fn ($q) => $q->whereHas('issues', fn ($i) => $i->whereIn('status', self::STANDING)))
            ->when($request->filled('issue_type'), fn ($q) => $q->whereHas('issues', fn ($i) => $i->where('type', $request->input('issue_type'))))
            ->when($request->filled('issue_status'), fn ($q) => $q->whereHas('issues', fn ($i) => $i->where('status', $request->input('issue_status'))))
            ->when($request->filled('date_from'), fn ($q) => $q->whereDate('created_at', '>=', $request->input('date_from')))
            ->when($request->filled('date_to'), fn ($q) => $q->whereDate('created_at', '<=', $request->input('date_to')))
            ->with($this->withOf('list'));

        // The words, by the search service, best first; without them the newest first, as the Media library lists
        $search = app(ClipSearch::class);
        $near = false;

        if ($request->filled('q')) {
            $page = $search->narrow(clone $filtered, $request->input('q'))->paginate($request->integer('per_page', 50));

            // Nothing has every word: people whose names are close are offered, and the answer says so
            if ($page->total() === 0) {
                $page = $search->nearly(clone $filtered, $request->input('q'))->paginate($request->integer('per_page', 50));
                $near = $page->total() > 0;
            }
        } else {
            $page = $filtered->orderByDesc('created_at')->orderByDesc('id')->paginate($request->integer('per_page', 50));
        }

        // Who looked for whom is the record this system exists to keep
        AuditLog::log('media.search', $user, null, null, null, ['filters' => $request->only(['q', 'full_name', 'condition', 'region', 'event_id'])]);

        return response()->json([
            'event_id' => $request->filled('event_id') ? $request->integer('event_id') : null,
            'clips' => $this->describe($page->getCollection(), $user),
            // True when nothing had every word and people close to it were offered instead
            'near' => $near,
            'counts' => $counts,
            'person' => ! $this->ownClipsOnly($user),
            'page' => $page->currentPage(),
            'per_page' => $page->perPage(),
            'pages' => $page->lastPage(),
            'total' => $page->total(),
            'generated_at' => now()->toIso8601String(),
        ]);
    }

    /**
     * One clip by its code, as a page opens it from a list or from a notice: the same row as the
     * search, under the same scope, so another group's clip is `404`. Every issue of the clip is
     * said, the standing first; a clip removed from the server is found and says so.
     */
    public function show(string $mediaId): JsonResponse
    {
        $user = auth('api')->user();
        $clip = $this->findable($user)->with(array_merge($this->withOf('all'), ['event:id,code,name']))->where('media_id', $mediaId)->firstOrFail();

        AuditLog::log('media.view', $user, 'Media', $clip->id);

        $row = $this->describe(collect([$clip]), $user)[0];
        $row['meeting'] = $clip->event ? ['id' => $clip->event->id, 'code' => $clip->event->code, 'name' => $clip->event->name] : null;

        return response()->json(['clip' => $row]);
    }

    /** The clips this person may find: every one for whoever runs the meeting and for QA; a group leader's, their own editors' */
    private function findable(User $user)
    {
        return Media::query()->when($this->ownClipsOnly($user), fn ($q) => $q->whereIn('editor_id', $user->editorsSeen()->all()));
    }

    private function ownClipsOnly(User $user): bool
    {
        return $user->isGroupLeader() && ! $user->hasOperationalAccess() && ! $user->isQA() && ! $user->isQALead();
    }

    /** What is read with each clip: for a list the issues still standing, newest first; for one clip, every issue */
    private function withOf(string $of): array
    {
        $issues = $of === 'all'
            ? fn ($i) => $i->orderByRaw("case status when 'escalated' then 0 when 'open' then 1 when 'acknowledged' then 2 when 'in_progress' then 3 else 4 end, created_at desc, id desc")
            : fn ($i) => $i->whereIn('status', self::STANDING)->orderByDesc('created_at')->orderByDesc('id');

        return ['editor:id,name', 'sdCard:id,sd_label', 'issues' => $issues, 'issues.reporter:id,name', 'backups' => fn ($b) => $b->where('is_verified', true)->select('id', 'media_id', 'backup_drive_id')];
    }

    /**
     * What a page needs of each clip, and no more: its code and its file, never a path; the person's
     * values for whoever runs the meeting and for QA, and none of them for a group leader.
     *
     * @param  \Illuminate\Support\Collection<Media>  $clips
     * @return array<int, array<string, mixed>>
     */
    private function describe($clips, User $user): array
    {
        $shown = ! $this->ownClipsOnly($user);
        $editorIds = $clips->map(fn (Media $clip) => $clip->editor_id)->filter()->unique()->values();
        $inService = app(BackupService::class)->inServiceDiskIds();

        // Each editor's group, in one question of the records
        $groups = $editorIds->isEmpty() ? collect() : DB::table('group_members as gm')->join('groups as g', 'g.id', '=', 'gm.group_id')
            ->whereIn('gm.user_id', $editorIds->all())->orderBy('gm.group_id')->get(['gm.user_id', 'g.id', 'g.group_code', 'g.name'])
            ->groupBy('user_id')->map(fn ($rows) => $rows->first());

        $said = fn ($issue) => ['issue_id' => $issue->issue_id, 'type' => $issue->type, 'severity' => $issue->severity, 'status' => $issue->status, 'description' => $issue->description, 'reported_by' => $issue->reporter ? ['id' => $issue->reporter->id, 'name' => $issue->reporter->name] : null, 'reported_at' => $issue->created_at?->toIso8601String()];

        return $clips->map(function (Media $clip) use ($shown, $groups, $said, $inService): array {
            $editor = $clip->editor;
            $group = $groups->get($clip->editor_id);
            $standing = $clip->issues->filter(fn ($issue) => in_array($issue->status, self::STANDING, true))->values();

            return [
                'media_id' => $clip->media_id,
                'clip_tag' => $clip->clip_tag,
                'file' => $clip->display_filename !== null && $clip->display_filename !== '' ? $clip->display_filename : $clip->filename,
                'camera_number' => $clip->camera_number,
                'card' => $clip->sdCard?->sd_label,
                'editor' => $editor ? ['id' => $editor->id, 'name' => $editor->name] : null,
                'group' => $group ? ['id' => $group->id, 'group_code' => $group->group_code, 'name' => $group->name] : null,
                'person' => $shown ? ['full_name' => $clip->full_name, 'age' => $clip->age, 'condition' => $clip->condition, 'region' => $clip->region, 'consent' => $clip->consent_status] : null,
                'named' => in_array($clip->tag_status, [Media::TAG_TAGGED, Media::LEGACY], true),
                // How the clip stands in naming, in the design's four words: named, still to name (nobody has decided), kept without a name, set aside (08, section 11)
                'naming' => match ($clip->tag_status) {
                    Media::TAG_PENDING => 'to_name',
                    Media::TAG_DISCARDED => 'set_aside',
                    Media::TAG_UNTAGGED => 'kept_unnamed',
                    default => 'named',
                },
                'on_server' => $clip->storage_state === Media::STORAGE_STORED,
                'removed' => $clip->storage_state === Media::STORAGE_REMOVED,
                // A copy whose hash matched, on a disk in service, as the Backup page counts a clip on a disk
                'backed_up' => $clip->backups->contains(fn ($copy) => in_array((int) $copy->backup_drive_id, $inService, true)),
                'flagged' => (bool) $clip->broadcast_flagged,
                'consent_no' => $clip->consent_status === Media::CONSENT_NO,
                'watching' => match (true) {
                    $clip->storage_state === Media::STORAGE_REMOVED => 'removed',
                    $clip->storage_state !== Media::STORAGE_STORED => 'offline',
                    $clip->proxy_state === Media::PROXY_FAILED => 'failed',
                    $clip->proxy_state === Media::PROXY_READY => 'ready',
                    default => 'preparing',
                },
                'issues' => ['open' => $standing->count(), 'list' => $clip->issues->map($said)->values()->all()],
                'brought_in' => $clip->created_at?->toIso8601String(),
                'size_bytes' => $clip->size_bytes !== null ? (int) $clip->size_bytes : null,
            ];
        })->values()->all();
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

        // Who watched which clip is the record this system exists to keep
        AuditLog::log('media.playback', $user, 'Media', $media->id, null, [
            'media_id' => $media->media_id,
            'filename' => $media->filename,
            'source' => $request->input('source', $request->input('source_type', 'unknown')),
            'reason' => $request->input('reason', 'oversight'),
        ]);

        return response()->json(['status' => 'logged', 'timestamp' => now()->toIso8601String()]);
    }

    /**
     * The path the dashboard's players call. The answer is that of
     * /clips/{media}/stream-url, with the "source" they read next to it,
     * so that they keep working until they read the new fields (Phase 5).
     */
    public function getPlaybackSource(string $mediaId, ClipFileService $files): JsonResponse
    {
        $clip = Media::where('media_id', $mediaId)->firstOrFail();

        $result = $files->streamUrl($clip, auth('api')->user());

        if ($result['status'] !== 200) {
            return response()->json($result['body'], $result['status']);
        }

        $source = match (true) {
            $result['body']['proxy_url'] !== null => ['type' => 'server_proxy', 'label' => 'Preview from the server', 'url' => $result['body']['proxy_url'], 'available' => true],
            $clip->storage_state === Media::STORAGE_REMOVED => ['type' => 'removed', 'label' => 'Removed from the server by a removal request', 'url' => null, 'available' => false],
            $clip->storage_state !== Media::STORAGE_STORED => ['type' => 'offline', 'label' => "Only on the editor's machine", 'url' => null, 'available' => false],
            $clip->proxy_state === Media::PROXY_FAILED => ['type' => 'failed', 'label' => 'The preview could not be made', 'url' => null, 'available' => false],
            default => ['type' => 'preparing', 'label' => 'The preview is being made', 'url' => null, 'available' => false],
        };

        return response()->json($result['body'] + [
            'source' => $source,
            'media' => [
                'media_id' => $clip->media_id,
                'filename' => $clip->filename,
                'has_issues' => $clip->hasIssues(),
                'backup_verified' => $clip->isBackedUp(),
            ],
        ]);
    }
}
