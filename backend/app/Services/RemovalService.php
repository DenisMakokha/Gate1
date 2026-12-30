<?php

namespace App\Services;

use App\Jobs\RemoveStoredClips;
use App\Models\AuditLog;
use App\Models\Backup;
use App\Models\BackupDrive;
use App\Models\DeviceMediaCopy;
use App\Models\Media;
use App\Models\RemovalRequest;
use App\Models\RemovalRequestItem;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use RuntimeException;
use Throwable;

/**
 * Removal requests (docs/upgrade/07-delivery-plan.md, 6.5; 06, S-18; 02, invariant 8). A clip
 * leaves the server only when an administrator asks for it with a reason and a second
 * administrator approves. The master, its preview and its picture are removed by a job; the
 * clip is `removed` from then on: in no count, in no list, never uploaded again. Its copies on
 * the computers go by the cleanup plan at once (6.4, `why: removed`), whatever the policy says;
 * its copies on the backup disks are erased when each disk is next plugged in at a desk.
 */
class RemovalService
{
    /** At most this many clips in one request: a decision is taken knowing what it covers */
    public const MAX_CLIPS = 200;

    public function __construct(private readonly MediaStorageService $storage, private readonly NotificationService $notifications, private readonly BackupService $backup)
    {
    }

    // ---------------------------------------------------------------- before anything is asked

    /**
     * What the keys name, before a request is made: each with the clip it names, or why
     * that clip cannot go. A key is a clip's id, or its tag.
     *
     * @param string[] $keys
     */
    public function lookUp(array $keys): array
    {
        $out = [];

        foreach (array_values(array_unique(array_filter(array_map(fn ($key) => trim((string) $key), $keys), fn ($key) => $key !== ''))) as $key) {
            $out[] = ['key' => $key] + $this->found($key);
        }

        return $out;
    }

    /** The clip a key names and whether it may be asked for, or why not. A clip's tag is unique, so it names one clip as its id does. @return array{media_id?: ?string, clip_tag?: ?string, filename?: ?string, editor?: ?array{id: int, name: string}, event?: ?array{id: int, code: string, name: string}, bytes?: int, consent_status?: ?string, may_request?: bool, why?: string, on_computer?: int, on_disks?: int} */
    private function found(string $key): array
    {
        $clip = Media::where('media_id', $key)->first() ?? Media::where('clip_tag', $key)->first();

        if ($clip === null) {
            return ['why' => 'not_found'];
        }

        $shown = [
            'media_id' => $clip->media_id,
            'clip_tag' => $clip->clip_tag,
            'filename' => $clip->display_filename ?: ($clip->original_filename ?: $clip->filename),
            'editor' => ['id' => (int) $clip->editor_id, 'name' => (string) ($clip->editor?->name ?? '')],
            'event' => ['id' => (int) $clip->event_id, 'code' => (string) ($clip->event?->code ?? ''), 'name' => (string) ($clip->event?->name ?? '')],
            'bytes' => (int) $clip->size_bytes,
            'consent_status' => $clip->consent_status,
            'on_computer' => $this->copiesOnComputers([$clip->id])[(int) $clip->id] ?? 0,
            'on_disks' => Backup::query()->where('media_id', $clip->id)->whereNull('erased_at')->count(),
        ];

        $why = $this->whyNot($clip);

        return $why === null ? $shown + ['may_request' => true] : $shown + ['may_request' => false, 'why' => $why];
    }

    /** Why a clip cannot be asked for, or null when it can. */
    private function whyNot(Media $clip): ?string
    {
        return match (true) {
            $clip->isLegacy() => 'legacy',
            $clip->removed_from_storage_at !== null || $clip->storage_state === Media::STORAGE_REMOVED => 'removed',
            $clip->removal_requested_at !== null => 'requested',
            $clip->storage_state !== Media::STORAGE_STORED => 'not_stored',
            default => null,
        };
    }

    // ---------------------------------------------------------------- the decisions

    /**
     * An administrator asks that clips leave the server. Every key is read first and the ones
     * that cannot go are said; nothing is kept unless at least one can.
     *
     * @param string[] $keys
     * @return array{ok: bool, status?: int, error?: string, message?: string, refused?: array<int, array{key: string, reason: string}>, request?: array}
     */
    public function request(User $by, string $reason, array $keys): array
    {
        $reason = trim($reason);

        if (mb_strlen($reason) < 3) {
            return ['ok' => false, 'status' => 422, 'error' => 'reason_required', 'message' => 'Say why the clips should leave the server.'];
        }

        $found = $this->lookUp($keys);
        $refused = [];
        $wanted = [];

        foreach ($found as $one) {
            if (($one['may_request'] ?? false) === true) {
                $wanted[] = $one['media_id'];
            } else {
                $refused[] = ['key' => $one['key'], 'reason' => $one['why'] ?? 'not_found', 'media_id' => $one['media_id'] ?? null];
            }
        }

        if ($wanted === []) {
            return ['ok' => false, 'status' => 422, 'error' => 'nothing_to_remove', 'message' => 'None of these clips can be asked for.', 'refused' => $refused];
        }

        $clips = Media::whereIn('media_id', $wanted)->orderBy('id')->get();

        $request = DB::transaction(function () use ($by, $reason, $clips) {
            // Read again, held, so that two requests at once cannot both take a clip
            $held = Media::query()->whereIn('id', $clips->pluck('id')->all())->orderBy('id')->lockForUpdate()->get()->filter(fn (Media $clip) => $this->whyNot($clip) === null)->values();

            if ($held->isEmpty()) {
                return null;
            }

            $now = now();
            $eventIds = $held->pluck('event_id')->unique()->all();
            $request = RemovalRequest::create([
                'code' => 'RR-'.now()->format('ymd').'-0',
                'event_id' => count($eventIds) === 1 ? (int) $held->first()->event_id : null,
                'reason' => $reason,
                'state' => RemovalRequest::REQUESTED,
                'requested_by' => $by->id,
                'requested_at' => $now,
                'clips' => $held->count(),
                'bytes' => (int) $held->sum('size_bytes'),
            ]);

            $request->forceFill(['code' => sprintf('RR-%04d', $request->id)])->save();

            foreach ($held as $clip) {
                RemovalRequestItem::create([
                    'removal_request_id' => $request->id, 'media_id' => $clip->id, 'state' => RemovalRequestItem::PENDING,
                    'storage_path' => $clip->storage_path, 'proxy_path' => $clip->proxy_path, 'bytes' => (int) $clip->size_bytes,
                ]);

                $clip->forceFill(['removal_requested_at' => $now])->save();
            }

            return $request;
        });

        if ($request === null) {
            return ['ok' => false, 'status' => 422, 'error' => 'nothing_to_remove', 'message' => 'None of these clips can be asked for any more.', 'refused' => $refused];
        }

        AuditLog::log('removal.requested', $by, 'RemovalRequest', $request->id, null, [
            'code' => $request->code, 'reason' => $reason, 'clips' => $clips->pluck('media_id')->values()->all(), 'count' => (int) $request->clips, 'bytes' => (int) $request->bytes,
        ]);

        // Whoever may approve is told: a second administrator is needed before anything goes
        $what = $this->whatOf($request->fresh());
        $refusedKeys = array_column($refused, 'key');

        foreach ($this->administrators() as $person) {
            if ((int) $person->id === (int) $by->id) {
                continue;
            }

            $this->notifications->tell($person, 'removal', 'warning', 'A removal request waits for a second administrator', "{$request->code}: {$what}, asked for by {$by->name}.", ['removal' => true, 'id' => $request->id, 'event_id' => $request->event_id]);
        }

        $this->notifications->tell($by, 'removal', 'info', "Removal request {$request->code} is asked for", $refusedKeys === [] ? "{$what}. Nothing goes until a second administrator approves." : "{$what}. Nothing goes until a second administrator approves. Not asked for: ".implode(', ', $refusedKeys).'.', ['removal' => true, 'id' => $request->id, 'event_id' => $request->event_id]);

        return ['ok' => true, 'request' => $this->describe($request->fresh(), $by)] + ($refused === [] ? [] : ['refused' => $refused]);
    }

    /** A second administrator approves: the job removes the files. Whoever asked cannot approve their own request. */
    public function approve(User $by, RemovalRequest $request, ?string $note): array
    {
        if (! $request->isOpen()) {
            return ['ok' => false, 'status' => 409, 'error' => 'not_open', 'message' => "This request is {$request->state}; it cannot be approved now."];
        }

        if ((int) $request->requested_by === (int) $by->id) {
            return ['ok' => false, 'status' => 409, 'error' => 'own_request', 'message' => 'A second administrator approves a removal request. Ask another administrator.'];
        }

        return $this->reviewed($by, $request, RemovalRequest::APPROVED, $note, 'removal.approved', function () use ($request, $by) {
            RemoveStoredClips::dispatch($request->id);

            $requester = $request->requestedBy;

            if ($requester !== null) {
                $this->notifications->tell($requester, 'removal', 'info', "Removal request {$request->code} is approved", "Approved by {$by->name}. The clips are being removed from the server.", ['removal' => true, 'id' => $request->id, 'event_id' => $request->event_id]);
            }
        });
    }

    /** A second administrator refuses it: the clips stay, and are no longer asked for. */
    public function refuse(User $by, RemovalRequest $request, string $note): array
    {
        if (! $request->isOpen()) {
            return ['ok' => false, 'status' => 409, 'error' => 'not_open', 'message' => "This request is {$request->state}; it cannot be refused now."];
        }

        if ((int) $request->requested_by === (int) $by->id) {
            return ['ok' => false, 'status' => 409, 'error' => 'own_request', 'message' => 'Take the request back instead; refusing it is for another administrator.'];
        }

        $note = trim($note);

        if (mb_strlen($note) < 2) {
            return ['ok' => false, 'status' => 422, 'error' => 'note_required', 'message' => 'Say why it is refused, for whoever asked.'];
        }

        $answer = $this->reviewed($by, $request, RemovalRequest::REFUSED, $note, 'removal.refused', function () use ($request, $by, $note) {
            $this->noLongerAskedFor($request);
            $requester = $request->requestedBy;

            if ($requester !== null) {
                $this->notifications->tell($requester, 'removal', 'warning', "Removal request {$request->code} is refused", "Refused by {$by->name}: {$note}", ['removal' => true, 'id' => $request->id, 'event_id' => $request->event_id]);
            }
        });

        return $answer;
    }

    /** Whoever asked takes it back before it is approved. */
    public function cancel(User $by, RemovalRequest $request): array
    {
        if (! $request->isOpen()) {
            return ['ok' => false, 'status' => 409, 'error' => 'not_open', 'message' => "This request is {$request->state}; it cannot be taken back now."];
        }

        if ((int) $request->requested_by !== (int) $by->id) {
            return ['ok' => false, 'status' => 409, 'error' => 'not_yours', 'message' => 'Only whoever asked for a removal takes it back.'];
        }

        return $this->reviewed($by, $request, RemovalRequest::CANCELLED, null, 'removal.cancelled', function () use ($request) {
            $this->noLongerAskedFor($request);
        });
    }

    /** The job gave up, or a file would not go: the clips that are still on the server are asked for again. */
    public function retry(User $by, RemovalRequest $request): array
    {
        $left = (int) $request->items()->where(fn ($query) => $query->where('state', RemovalRequestItem::PENDING)->orWhere('state', RemovalRequestItem::FAILED))->count();

        if (! in_array($request->state, [RemovalRequest::APPROVED, RemovalRequest::DONE, RemovalRequest::FAILED], true) || $left === 0) {
            return ['ok' => false, 'status' => 409, 'error' => 'nothing_to_retry', 'message' => 'Nothing of this request is left to remove.'];
        }

        $request->items()->whereIn('state', [RemovalRequestItem::PENDING, RemovalRequestItem::FAILED])->update(['state' => RemovalRequestItem::PENDING, 'error' => null]);
        $request->forceFill(['state' => RemovalRequest::APPROVED, 'error' => null])->save();

        AuditLog::log('removal.retried', $by, 'RemovalRequest', $request->id, null, ['clips' => $left]);

        RemoveStoredClips::dispatch($request->id);

        return ['ok' => true, 'request' => $this->describe($request->fresh(), $by)];
    }

    private function reviewed(User $by, RemovalRequest $request, string $state, ?string $note, string $action, callable $then): array
    {
        DB::transaction(function () use ($by, $request, $state, $note, $action, $then) {
            $request = RemovalRequest::query()->whereKey($request->id)->lockForUpdate()->firstOrFail();

            $request->forceFill(['state' => $state, 'reviewed_by' => $by->id, 'reviewed_at' => now(), 'review_note' => $note !== null && trim($note) !== '' ? trim($note) : null])->save();

            AuditLog::log($action, $by, 'RemovalRequest', $request->id, ['state' => RemovalRequest::REQUESTED], ['state' => $state, 'note' => $request->review_note]);

            $then($request);
        });

        return ['ok' => true, 'request' => $this->describe($request->fresh(), $by)];
    }

    /** The clips of a request that was refused or taken back are no longer asked for. */
    private function noLongerAskedFor(RemovalRequest $request): void
    {
        Media::query()->whereIn('id', $request->items()->select('media_id'))->whereNotNull('removal_requested_at')->update(['removal_requested_at' => null]);
    }

    // ---------------------------------------------------------------- carried out

    /**
     * Removes the files of every clip of an approved request, one by one, and says what became
     * of each. A file another clip is stored by stays; a file that is not there any more is said
     * so, and the clip is removed all the same. A file that will not go leaves its clip as it
     * was, said why, and the request may be asked again.
     */
    public function carryOut(RemovalRequest $request): void
    {
        if (! $request->isDecided()) {
            return;
        }

        $gone = [];
        $counts = [RemovalRequestItem::REMOVED => 0, RemovalRequestItem::ALREADY_GONE => 0, RemovalRequestItem::FAILED => 0];

        foreach ($request->items()->whereIn('state', [RemovalRequestItem::PENDING, RemovalRequestItem::FAILED])->with('media')->get() as $item) {
            $clip = $item->media;

            try {
                if ($clip === null) {
                    throw new RuntimeException('The record of the clip is gone.');
                }

                $now = now();
                [$outcome, $keptFor] = $this->removeFiles($clip, $request);
                $before = ['storage_state' => $clip->storage_state, 'storage_path' => $clip->storage_path, 'proxy_path' => $clip->proxy_path, 'thumbnail_path' => $clip->thumbnail_path];

                $clip->forceFill(['storage_state' => Media::STORAGE_REMOVED, 'removed_from_storage_at' => $clip->removed_from_storage_at ?? $now, 'proxy_state' => Media::PROXY_NOT_NEEDED])->save();

                $item->forceFill([
                    'state' => $outcome, 'removed_at' => $now, 'storage_path' => $clip->storage_path, 'proxy_path' => $clip->proxy_path,
                    'bytes' => (int) $clip->size_bytes, 'error' => null,
                ])->save();

                $gone[] = (int) $clip->id;
                $counts[$outcome]++;

                AuditLog::log('media.removed_from_storage', $request->reviewedBy, 'Media', $clip->id, $before, [
                    'storage_state' => $clip->storage_state, 'removed_from_storage_at' => $clip->removed_from_storage_at->toISOString(), 'request' => $request->code,
                    'approved_by' => $request->reviewed_by, 'outcome' => $outcome, 'file_kept_for' => $keptFor, 'sha256' => $clip->storage_sha256, 'bytes' => (int) $clip->size_bytes,
                ]);
            } catch (Throwable $e) {
                $counts[RemovalRequestItem::FAILED]++;
                $item->forceFill(['state' => RemovalRequestItem::FAILED, 'error' => mb_substr($e->getMessage(), 0, 500)])->save();
            }
        }

        // The copies on the disks of the clips that are gone are asked to be erased: each when its disk is next at a desk
        $disks = collect();

        if ($gone !== []) {
            $disks = Backup::query()->whereIn('media_id', $gone)->whereNull('erased_at')->get();

            foreach ($disks as $copy) {
                $copy->forceFill(['erase_asked_at' => now(), 'is_verified' => false, 'problem' => 'removed'])->save();
            }
        }

        $failed = $counts[RemovalRequestItem::FAILED];
        $request->forceFill(['state' => RemovalRequest::DONE, 'done_at' => now(), 'error' => $failed > 0 ? "{$failed} of {$request->clips} clips could not be removed." : null])->save();

        AuditLog::log('removal.carried_out', null, 'RemovalRequest', $request->id, ['state' => RemovalRequest::APPROVED], [
            'code' => $request->code, 'removed' => $counts[RemovalRequestItem::REMOVED], 'already_gone' => $counts[RemovalRequestItem::ALREADY_GONE], 'failed' => $failed,
            'disks_asked' => $disks->count(), 'disk_ids' => $disks->pluck('backup_drive_id')->unique()->values()->all(),
        ]);

        foreach ($request->event_id !== null ? [$request->event_id] : $request->items()->with('media')->get()->map(fn (RemovalRequestItem $item) => $item->media?->event_id)->filter()->unique()->values()->all() as $eventId) {
            $this->backup->forgetCoverage((int) $eventId);
        }

        $what = $failed > 0 ? "{$failed} could not be removed and are still on the server" : 'every clip is gone from the server';
        $onDisks = $disks->count();

        foreach (collect([$request->requestedBy, $request->reviewedBy])->filter()->unique('id') as $person) {
            $this->notifications->tell($person, 'removal', $failed > 0 ? 'warning' : 'info', "Removal request {$request->code} is carried out", "{$what}.".($onDisks > 0 ? " {$onDisks} copies on backup disks are erased when each disk is next plugged in at a desk." : ''), ['removal' => true, 'id' => $request->id, 'event_id' => $request->event_id]);
        }
    }

    /**
     * Removes the master, the preview and the picture of a clip. The master stays when another
     * clip that is not in this request is stored by the same file.
     *
     * @return array{string, ?string} the outcome, and the clip the file was kept for
     */
    private function removeFiles(Media $clip, RemovalRequest $request): array
    {
        $outcome = RemovalRequestItem::REMOVED;
        $keptFor = null;
        $relative = (string) $clip->storage_path;

        if ($relative !== '' && ! str_contains($relative, '..') && ! str_starts_with($relative, '/')) {
            $path = $this->storage->mastersPath().'/'.$relative;

            if (is_file($path)) {
                $shared = Media::query()->whereKeyNot($clip->id)->where('storage_state', Media::STORAGE_STORED)->where('storage_path', $relative)
                    ->whereNotExists(fn ($query) => $query->selectRaw('1')->from('removal_request_items')->whereColumn('removal_request_items.media_id', 'media.id')->where('removal_request_items.removal_request_id', $request->id))
                    ->orderBy('id')->first();

                if ($shared !== null) {
                    $keptFor = $shared->media_id;
                } else {
                    $this->storage->remove($path);

                    if (is_file($path)) {
                        throw new RuntimeException("The stored file would not go: {$relative}");
                    }
                }
            } elseif (RemovalRequestItem::query()->where('removal_request_id', $request->id)->where('media_id', '<>', $clip->id)->whereIn('state', [RemovalRequestItem::REMOVED, RemovalRequestItem::ALREADY_GONE])->where('storage_path', $relative)->exists()) {
                // The same file as a clip removed a moment ago in this request: it went with that one
            } else {
                $outcome = RemovalRequestItem::ALREADY_GONE;
            }
        } else {
            $outcome = RemovalRequestItem::ALREADY_GONE;
        }

        foreach ([['proxy_path', $this->storage->proxiesPath()], ['thumbnail_path', $this->storage->thumbsPath()]] as [$column, $root]) {
            $file = (string) $clip->{$column};

            if ($file !== '' && ! str_contains($file, '..') && ! str_starts_with($file, '/')) {
                $this->storage->remove($root.'/'.$file);
            }
        }

        return [$outcome, $keptFor];
    }

    // ---------------------------------------------------------------- the board

    /**
     * Every request, the open ones first, as the viewer may act on them.
     *
     * @return array{requests: array<int, array>, open: int, waiting: int, carried_out: int, failed: int}
     */
    public function board(User $viewer): array
    {
        $rank = [RemovalRequest::REQUESTED => 0, RemovalRequest::APPROVED => 1, RemovalRequest::FAILED => 2, RemovalRequest::DONE => 3, RemovalRequest::CANCELLED => 4, RemovalRequest::REFUSED => 5];

        $requests = RemovalRequest::query()->limit(200)->get()
            ->sortBy(fn (RemovalRequest $request) => [$rank[$request->state] ?? 9, -1 * (int) $request->id])->values()->take(100);

        return [
            'requests' => $requests->map(fn (RemovalRequest $request) => $this->describe($request, $viewer))->values()->all(),
            'open' => (int) $requests->where('state', RemovalRequest::REQUESTED)->count(),
            'waiting' => (int) $requests->where('state', RemovalRequest::REQUESTED)->where('requested_by', '!=', $viewer->id)->count(),
            'carried_out' => (int) RemovalRequest::query()->whereIn('state', [RemovalRequest::DONE, RemovalRequest::FAILED])->count(),
            'failed' => (int) $requests->where('state', RemovalRequest::FAILED)->count(),
        ];
    }

    /** One request as the page shows it: who decided, what became of each clip, and where its copies still are. */
    public function describe(RemovalRequest $request, User $viewer): array
    {
        $items = $request->items()->with(['media.editor', 'media.event'])->get();
        $ids = $items->map(fn (RemovalRequestItem $item) => (int) $item->media_id)->all();
        $onComputer = $this->copiesOnComputers($ids);
        // By the disk and the copy, so that a request's disks always come in the same order
        $copies = $ids === [] ? collect() : Backup::query()->whereIn('media_id', $ids)->orderBy('backup_drive_id')->orderBy('id')->get();
        $disks = BackupDrive::query()->whereIn('id', $copies->pluck('backup_drive_id')->unique()->all())->get()->keyBy('id');
        $perDisk = [];

        foreach ($copies->groupBy('backup_drive_id') as $driveId => $mine) {
            $drive = $disks->get($driveId);
            $perDisk[] = [
                'id' => (int) $driveId, 'label' => (string) ($drive?->display_label ?? "Disk {$driveId}"),
                'state' => $drive === null ? 'gone' : ($drive->lost_at !== null ? 'lost' : ($drive->status === BackupDrive::RETIRED ? 'retired' : (! $drive->marked() ? 'unmarked' : 'in_service'))),
                'copies' => $mine->count(), 'erased' => (int) $mine->where('erased_at', '!=', null)->count(),
            ];
        }

        $gone = $items->whereIn('state', [RemovalRequestItem::REMOVED, RemovalRequestItem::ALREADY_GONE]);
        $admin = $viewer->roles->pluck('slug')->contains('admin');

        return [
            'id' => $request->id,
            'code' => $request->code,
            'state' => $request->state,
            'reason' => $request->reason,
            'event' => $request->event_id !== null ? ['id' => (int) $request->event_id, 'code' => (string) ($request->event?->code ?? ''), 'name' => (string) ($request->event?->name ?? '')] : null,
            'requested_by' => ['id' => (int) $request->requested_by, 'name' => (string) ($request->requestedBy?->name ?? '')],
            'requested_at' => $request->requested_at->toISOString(),
            'reviewed_by' => $request->reviewed_by !== null ? ['id' => (int) $request->reviewed_by, 'name' => (string) ($request->reviewedBy?->name ?? '')] : null,
            'reviewed_at' => $request->reviewed_at?->toISOString(),
            'review_note' => $request->review_note,
            'done_at' => $request->done_at?->toISOString(),
            'error' => $request->error,
            'clips' => (int) $request->clips,
            'bytes' => (int) $request->bytes,
            'removed' => $gone->count(),
            'failed' => (int) $items->where('state', RemovalRequestItem::FAILED)->count(),
            'pending' => (int) $items->where('state', RemovalRequestItem::PENDING)->count(),
            // What is left elsewhere: copies on computers (gone by the cleanup plan, at once) and on disks (erased when next plugged in)
            'left' => [
                'computers' => (int) $gone->sum(fn (RemovalRequestItem $item) => $onComputer[(int) $item->media_id] ?? 0),
                'disks' => (int) $copies->where('erased_at', '===', null)->count(),
            ],
            'disks' => $perDisk,
            'items' => $items->map(fn (RemovalRequestItem $item) => [
                'media_id' => $item->media?->media_id, 'clip_tag' => $item->media?->clip_tag,
                'filename' => $item->media?->display_filename ?: ($item->media?->original_filename ?: $item->media?->filename),
                'editor' => $item->media?->editor?->name, 'state' => $item->state, 'bytes' => (int) $item->bytes, 'error' => $item->error,
                'on_computer' => $onComputer[(int) $item->media_id] ?? 0,
            ])->all(),
            'may_approve' => $admin && $request->isOpen() && (int) $request->requested_by !== (int) $viewer->id,
            'may_refuse' => $admin && $request->isOpen() && (int) $request->requested_by !== (int) $viewer->id,
            'may_cancel' => $admin && $request->isOpen() && (int) $request->requested_by === (int) $viewer->id,
            'may_retry' => $admin && in_array($request->state, [RemovalRequest::APPROVED, RemovalRequest::DONE, RemovalRequest::FAILED], true) && ((int) $items->whereIn('state', [RemovalRequestItem::PENDING, RemovalRequestItem::FAILED])->count() > 0),
        ];
    }

    /** Copies still on computers, per clip: on the computer, renamed, or in its trash. @param int[] $ids @return array<int, int> */
    private function copiesOnComputers(array $ids): array
    {
        if ($ids === []) {
            return [];
        }

        $out = [];

        foreach (DB::table('device_media_copies')->whereIn('media_id', $ids)->whereIn('state', [DeviceMediaCopy::PRESENT, DeviceMediaCopy::RENAMED, DeviceMediaCopy::TRASHED])
            ->selectRaw('media_id, count(*) AS n')->groupBy('media_id')->get() as $row) {
            $out[(int) $row->media_id] = (int) $row->n;
        }

        return $out;
    }

    private function whatOf(RemovalRequest $request): string
    {
        $what = ((int) $request->clips).' clip'.((int) $request->clips === 1 ? '' : 's');

        return $request->event_id !== null ? "{$what} of {$request->event?->name}" : $what.' of several meetings';
    }

    /** The administrators, oldest account first. @return User[] */
    private function administrators(): array
    {
        return User::query()->whereHas('roles', fn ($query) => $query->where('slug', 'admin'))->whereNull('deleted_at')->orderBy('users.id')->get()->all();
    }
}
