<?php

namespace App\Services;

use App\Models\Agent;
use App\Models\AuditLog;
use App\Models\Media;
use App\Models\MediaUpload;
use App\Jobs\ProcessStoredClip;
use App\Support\UploadPolicy;
use Carbon\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use RuntimeException;
use Throwable;

/**
 * The upload of one clip, in pieces that can stop and continue.
 * docs/upgrade/03-api.md, section 6, has the calls and their answers;
 * 02-data-model.md, section 4.5, has the states of an upload.
 *
 * What this keeps true:
 * - a clip is "stored" only after the server has hashed the file it holds
 *   and found it equal to the hash the clip is expected to have;
 * - the offset is never ahead of what is on disk;
 * - a device gets no more than its share of the upload capacity;
 * - slots are counted from the upload records, so they are right again by
 *   themselves after any restart.
 */
class UploadService
{
    /** Number of the database lock that lets one request at a time hand out upload slots. */
    private const SLOTS_LOCK_KEY = 4021977002;

    /** An upload left half-checked for this long is picked up again by the sweeper. */
    private const VERIFY_STALE_MINUTES = 30;

    /** The most copies of one name that are placed side by side before the server gives up. */
    /** Seconds a device is told to wait when the server's storage is unavailable. */
    private const STORAGE_RETRY_AFTER = 120;

    /** Seconds the record of a device's bandwidth is kept. */
    private const BANDWIDTH_TTL_SECONDS = 3600;

    private const ACTIVE = [MediaUpload::INITIALIZED, MediaUpload::UPLOADING];

    public function __construct(private readonly MediaStorageService $storage)
    {
    }

    /** @return array{status: int, body: array} */
    public function initiate(Agent $device, Media $clip, int $sizeBytes, string $sha256): array
    {
        if ((int) $clip->editor_id !== (int) $device->user_id) {
            return $this->refuse(403, 'not_your_clip', 'Only the editor of a clip uploads it.');
        }

        if ($clip->tag_status === Media::TAG_DISCARDED) {
            return $this->refuse(409, 'clip_discarded', 'A discarded clip is not uploaded.');
        }

        // A renamed clip, or one an administrator kept without a name (05, section 6)
        if ($clip->isLegacy() || ! in_array($clip->tag_status, [Media::TAG_TAGGED, Media::TAG_UNTAGGED], true)) {
            return $this->refuse(409, 'clip_not_tagged', 'Only a renamed clip is uploaded.');
        }

        if ($clip->storage_state === Media::STORAGE_STORED) {
            return $this->reply(200, $this->stored($clip, $clip));
        }

        // Removed from the server by a request two administrators decided (6.5): never uploaded again, and its copy on the computer is erased by the cleanup
        if ($clip->storage_state === Media::STORAGE_REMOVED) {
            return $this->refuse(409, 'clip_removed', 'This clip was removed from the server by a removal request. Its copy on this computer is erased.');
        }

        $sha256 = strtolower($sha256);

        // From here on the checksum is what the stored file must hash to
        if ($clip->checksum !== null && strcasecmp($clip->checksum, $sha256) !== 0) {
            return $this->refuse(409, 'file_changed_since_copy', 'The file no longer matches the copy that was verified.');
        }

        if (($twin = $this->storedClipWithHash($sha256, (int) $clip->id)) !== null) {
            $this->storeLike($clip, $twin);

            AuditLog::log('media.upload_skipped_duplicate', $device->user, 'Media', $clip->id, null, [
                'duplicate_of' => $twin->media_id,
                'sha256' => $sha256,
            ]);

            return $this->reply(200, $this->stored($clip->fresh(), $twin));
        }

        if (! $this->storage->landingAccepts($sizeBytes)) {
            return $this->storageUnavailable();
        }

        $policy = UploadPolicy::current();
        $token = Str::random(48);

        return DB::transaction(function () use ($device, $clip, $sizeBytes, $sha256, $policy, $token) {
            // The clip first, then its upload: every method takes them in this order
            $clip = Media::whereKey($clip->id)->lockForUpdate()->firstOrFail();
            $upload = MediaUpload::where('media_id', $clip->id)->lockForUpdate()->first();

            if ($upload !== null && $upload->isActive() && (int) $upload->agent_id !== (int) $device->id) {
                return $this->refuse(409, 'upload_in_progress', 'Another device is uploading this clip.');
            }

            // The same device asking again continues where it left off, with a new token
            $resumable = $upload !== null
                && $upload->isActive()
                && (int) $upload->total_bytes === $sizeBytes
                && strcasecmp((string) $clip->checksum, $sha256) === 0;

            if ($upload !== null && ! $resumable) {
                $this->storage->remove($upload->part_path);
                $upload->delete();
                $upload = null;
            }

            $values = [
                'agent_id' => $device->id,
                'editor_id' => $clip->editor_id,
                'token' => hash('sha256', $token),
                'total_bytes' => $sizeBytes,
                'chunk_size' => $policy->chunkBytes,
                'priority' => (int) $clip->upload_priority,
                'expires_at' => $this->expiry(),
                'error' => null,
            ];

            if ($upload === null) {
                $upload = new MediaUpload($values + [
                    'media_id' => $clip->id,
                    'part_path' => '',
                    'offset' => 0,
                    'state' => MediaUpload::INITIALIZED,
                ]);
                $upload->save();

                // The part file is named after the upload, so its name is known only now
                $upload->part_path = $this->storage->partPath($upload);
            } else {
                $upload->fill($values);

                if ((int) $upload->offset > 0) {
                    // Every byte may be there, with the check half done. The device asks to finish again.
                    $upload->state = MediaUpload::UPLOADING;
                }
            }

            $clip->fill([
                'storage_state' => Media::STORAGE_QUEUED,
                'storage_error' => null,
                'checksum' => $clip->checksum ?? $sha256,
                'upload_queued_at' => now(),
            ])->save();

            $waiting = $this->ensureSlot($upload, $policy);

            $upload->save();

            return $this->reply(201, [
                'media_id' => $clip->media_id,
                'upload_id' => (int) $upload->id,
                'token' => $token,
                'offset' => (int) $upload->offset,
                'chunk_bytes' => (int) $upload->chunk_size,
                'waiting' => $waiting,
            ]);
        });
    }

    /** Where an upload stands, so that a device that starts again can continue. */
    public function status(Agent $device, Media $clip): array
    {
        $policy = UploadPolicy::current();

        return DB::transaction(function () use ($device, $clip, $policy) {
            $clip = Media::whereKey($clip->id)->lockForUpdate()->firstOrFail();
            $upload = MediaUpload::where('media_id', $clip->id)->lockForUpdate()->first();

            if ($upload === null || ! $upload->isActive()) {
                return $this->refuse(404, 'no_upload', 'This clip has no upload in progress.');
            }

            if ((int) $upload->agent_id !== (int) $device->id) {
                return $this->refuse(409, 'upload_in_progress', 'Another device is uploading this clip.');
            }

            // An upload that is being checked needs no slot
            $waiting = $upload->state === MediaUpload::VERIFYING ? null : $this->ensureSlot($upload, $policy);
            $upload->save();

            return $this->reply(200, [
                'media_id' => $clip->media_id,
                'upload_id' => (int) $upload->id,
                'state' => $upload->state,
                'offset' => (int) $upload->offset,
                'total_bytes' => (int) $upload->total_bytes,
                'chunk_bytes' => (int) $upload->chunk_size,
                'waiting' => $waiting,
            ]);
        });
    }

    public function chunk(Agent $device, Media $clip, string $token, int $offset, string $content): array
    {
        $refusal = $this->refusalFor(MediaUpload::where('media_id', $clip->id)->first(), $device, $token);
        if ($refusal !== null) {
            return $refusal;
        }

        return DB::transaction(function () use ($device, $clip, $token, $offset, $content) {
            // The clip first, then its upload: every method takes them in this order
            $clip = Media::whereKey($clip->id)->lockForUpdate()->firstOrFail();
            $upload = MediaUpload::where('media_id', $clip->id)->lockForUpdate()->first();

            // Checked again under the lock, where no other request can be between
            $refusal = $this->refusalFor($upload, $device, $token);
            if ($refusal !== null) {
                return $refusal;
            }

            if (! $upload->isActive()) {
                return $this->refuse(409, 'upload_not_active', 'This upload has ended. Ask to upload again.');
            }

            $length = strlen($content);
            $total = (int) $upload->total_bytes;

            if ($length === 0) {
                return $this->refuse(422, 'empty_chunk', 'A chunk has bytes in it.');
            }

            if ($length > (int) $upload->chunk_size) {
                return $this->refuse(422, 'chunk_too_large', 'A chunk is at most ' . $upload->chunk_size . ' bytes.');
            }

            // The file is the truth about what arrived. With a power cut or a
            // replaced volume the end of it can be gone while the record
            // still counts it, so the record is set right first.
            $onDisk = $this->partSize($upload->part_path);

            if ($onDisk < (int) $upload->offset) {
                $upload->offset = $onDisk;
                $upload->save();

                return $this->refuse(409, 'offset_mismatch', 'Part of what was received is gone. Continue from here.', [
                    'offset' => $onDisk,
                ]);
            }

            if ((int) $upload->offset !== $offset) {
                return $this->refuse(409, 'offset_mismatch', 'The server holds a different number of bytes.', [
                    'offset' => (int) $upload->offset,
                ]);
            }

            if ($offset + $length > $total) {
                return $this->refuse(422, 'chunk_exceeds_size', 'This chunk would make the file larger than it was said to be.');
            }

            $policy = UploadPolicy::current();

            $waiting = $this->ensureSlot($upload, $policy);

            if ($waiting !== null) {
                return $this->refuse(429, 'upload_busy', 'Every upload slot is taken.', ['reason' => 'no_slot'] + $waiting);
            }

            $wait = $this->takeBandwidth($device, $length, $policy);

            if ($wait > 0) {
                return $this->refuse(429, 'upload_busy', 'This device is sending faster than it may.', [
                    'reason' => 'bandwidth',
                    'retry_after' => $wait,
                ]);
            }

            if (! $this->storage->landingAccepts($length) || $this->append($upload->part_path, $offset, $content) !== $length) {
                return $this->storageUnavailable();
            }

            $upload->offset = $offset + $length;
            $upload->state = MediaUpload::UPLOADING;
            $upload->last_chunk_at = now();
            $upload->expires_at = $this->expiry();
            $upload->save();

            if ($clip->storage_state !== Media::STORAGE_UPLOADING) {
                $clip->fill(['storage_state' => Media::STORAGE_UPLOADING, 'storage_error' => null])->save();
            }

            return $this->reply(200, ['offset' => (int) $upload->offset]);
        });
    }

    public function complete(Agent $device, Media $clip, string $token): array
    {
        $upload = MediaUpload::where('media_id', $clip->id)->first();

        $refusal = $this->refusalFor($upload, $device, $token);
        if ($refusal !== null) {
            return $refusal;
        }

        return $this->finish($upload);
    }

    /** The device gives up on this upload for now. The clip goes back to the queue. */
    public function cancel(Agent $device, Media $clip, string $token): array
    {
        return DB::transaction(function () use ($device, $clip, $token) {
            // The clip first, then its upload: every method takes them in this order
            $clip = Media::whereKey($clip->id)->lockForUpdate()->firstOrFail();
            $upload = MediaUpload::where('media_id', $clip->id)->lockForUpdate()->first();

            $refusal = $this->refusalFor($upload, $device, $token);
            if ($refusal !== null) {
                return $refusal;
            }

            if (! $upload->isActive()) {
                return $this->refuse(409, 'upload_not_active', 'This upload has ended. Ask to upload again.');
            }

            $this->storage->remove($upload->part_path);

            $upload->fill([
                'state' => MediaUpload::CANCELLED,
                'slot_acquired_at' => null,
                'error' => null,
            ])->save();

            if ($clip->storage_state !== Media::STORAGE_STORED) {
                $clip->fill(['storage_state' => Media::STORAGE_QUEUED, 'storage_error' => null])->save();
            }

            return $this->reply(200, [
                'media_id' => $clip->media_id,
                'storage_state' => $clip->storage_state,
            ]);
        });
    }

    /**
     * Checks a finished upload and stores it. The device asks for this, and
     * the sweeper calls it for an upload that was left half-checked when the
     * server stopped. Asking twice is harmless: the second call sees it done.
     *
     * @return array{status: int, body: array}
     */
    public function finish(MediaUpload $upload): array
    {
        $upload = $upload->fresh();

        if ($upload === null) {
            return $this->refuse(409, 'upload_not_active', 'This upload has ended. Ask to upload again.');
        }

        $clip = Media::withTrashed()->find($upload->media_id);

        // Asked again after the answer was lost
        if ($upload->state === MediaUpload::COMPLETED && $clip !== null) {
            return $this->reply(200, $this->stored($clip, null));
        }

        if (! $upload->isActive()) {
            return $this->refuse(409, 'upload_not_active', 'This upload has ended. Ask to upload again.');
        }

        if ($clip === null || $clip->trashed()) {
            return $this->abandon($upload);
        }

        DB::transaction(function () use ($upload) {
            $fresh = MediaUpload::whereKey($upload->id)->lockForUpdate()->first();

            // Written down first, so that the sweeper finds it if the server stops here
            if ($fresh !== null && $fresh->isActive()) {
                $fresh->fill([
                    'state' => MediaUpload::VERIFYING,
                    'slot_acquired_at' => null,
                    'expires_at' => $this->expiry(),
                ])->save();
            }
        });

        $part = $upload->part_path;
        $total = (int) $upload->total_bytes;
        $onDisk = $this->partSize($part);

        if ((int) $upload->offset !== $total || $onDisk !== $total) {
            $this->backToUploading($upload);

            return $this->refuse(422, 'upload_incomplete', 'Not all of the file has arrived yet.', [
                'offset' => min($onDisk, (int) $upload->offset),
                'total_bytes' => $total,
            ]);
        }

        try {
            $this->storage->sync($part);
            $hash = MediaStorageService::hash($part);
        } catch (Throwable $e) {
            // Another request may have finished and moved the file in the meantime
            $done = $upload->fresh()?->state === MediaUpload::COMPLETED ? $clip->fresh() : null;

            if ($done !== null) {
                return $this->reply(200, $this->stored($done, null));
            }

            report($e);
            $this->backToUploading($upload);

            return $this->storageUnavailable();
        }

        if ($clip->checksum === null || ! hash_equals(strtolower($clip->checksum), $hash)) {
            $this->fail($upload, $clip, 'hash_mismatch');

            AuditLog::log('media.upload_failed', $clip->editor, 'Media', $clip->id, null, [
                'upload_id' => (int) $upload->id,
                'error' => 'hash_mismatch',
                'received_sha256' => $hash,
            ]);

            return $this->refuse(422, 'hash_mismatch', 'The file that arrived is not the file that was expected. Upload it again.');
        }

        $storedHere = false;

        $outcome = DB::transaction(function () use ($upload, $clip, $part, $hash, $total, &$storedHere) {
            // The clip first, then its upload: every method takes them in this order
            $clip = Media::whereKey($clip->id)->lockForUpdate()->firstOrFail();
            $upload = MediaUpload::whereKey($upload->id)->lockForUpdate()->first();

            // Ended by another request while this one was hashing
            if ($upload === null || ! $upload->isActive()) {
                return $upload?->state ?? 'gone';
            }

            $target = $this->freeMasterPath($clip);

            $this->storage->store($part, $target);

            $upload->fill(['state' => MediaUpload::COMPLETED, 'slot_acquired_at' => null, 'error' => null])->save();

            $clip->fill([
                'storage_state' => Media::STORAGE_STORED,
                'storage_path' => $this->storage->relativeToMasters($target),
                'storage_sha256' => $hash,
                'storage_bytes' => $total,
                'storage_verified_at' => now(),
                'storage_error' => null,
            ])->save();

            $storedHere = true;

            return MediaUpload::COMPLETED;
        });

        if ($outcome !== MediaUpload::COMPLETED) {
            return $this->refuse(409, 'upload_not_active', 'This upload has ended. Ask to upload again.');
        }

        $clip = $clip->fresh();

        if ($storedHere) {
            AuditLog::log('media.upload_completed', $clip->editor, 'Media', $clip->id, null, [
                'upload_id' => (int) $upload->id,
                'bytes' => $total,
                'sha256' => $hash,
            ]);
        }

        if ($storedHere) {
            // Reading the clip, its picture for the lists and its preview; not in the way of the upload
            ProcessStoredClip::dispatch((int) $clip->id)->onQueue('media');
        }

        if ($storedHere) {
            // A copy on a backup disk whose hash is not the stored master's is not a copy (07, 6.3)
            app(BackupService::class)->reconcile($clip);
        }

        return $this->reply(200, $this->stored($clip, null));
    }

    /**
     * Housekeeping, run every minute: uploads that stopped, uploads left
     * half-checked, and part files that belong to no upload.
     *
     * @return array{expired: int, finished: int, removed: int}
     */
    public function sweep(): array
    {
        $count = ['expired' => 0, 'finished' => 0, 'removed' => 0];

        $stale = MediaUpload::whereIn('state', [...self::ACTIVE, MediaUpload::VERIFYING])
            ->where('expires_at', '<', now())
            ->orderBy('id')
            ->get();

        foreach ($stale as $upload) {
            $expired = DB::transaction(function () use ($upload) {
                // The clip first, then its upload: every method takes them in this order
                $clip = Media::withTrashed()->whereKey($upload->media_id)->lockForUpdate()->first();
                $upload = MediaUpload::whereKey($upload->id)->lockForUpdate()->first();

                // It moved again, or was finished, between the list and the lock
                if ($upload === null || ! $upload->isActive() || $upload->expires_at->gte(now())) {
                    return false;
                }

                $this->storage->remove($upload->part_path);

                $upload->fill(['state' => MediaUpload::EXPIRED, 'slot_acquired_at' => null, 'error' => 'expired'])->save();

                // Nothing is lost: the clip waits for the device to ask again
                if ($clip !== null && ! $clip->trashed() && $clip->storage_state !== Media::STORAGE_STORED) {
                    $clip->fill(['storage_state' => Media::STORAGE_QUEUED])->save();
                }

                return true;
            });

            if ($expired) {
                $count['expired']++;
            }
        }

        $stuck = MediaUpload::where('state', MediaUpload::VERIFYING)
            ->where('updated_at', '<', now()->subMinutes(self::VERIFY_STALE_MINUTES))
            ->orderBy('id')
            ->get();

        foreach ($stuck as $upload) {
            $this->finish($upload);
            $count['finished']++;
        }

        $inUse = MediaUpload::whereIn('state', [...self::ACTIVE, MediaUpload::VERIFYING])
            ->pluck('part_path')
            ->map(fn ($path) => basename((string) $path))
            ->all();

        foreach ($this->storage->partFiles() as $file) {
            if (! in_array(basename($file), $inUse, true)) {
                $this->storage->remove($file);
                $count['removed']++;
            }
        }

        return $count;
    }

    /**
     * Makes sure the upload holds a slot. Slots are counted from the upload
     * records under one database lock, so two uploads cannot be given the
     * last slot at the same moment. Must be called inside a transaction.
     *
     * @return array|null What to tell the device while it has no slot
     */
    private function ensureSlot(MediaUpload $upload, UploadPolicy $policy): ?array
    {
        if ($this->holdsSlot($upload)) {
            return null;
        }

        DB::select('SELECT pg_advisory_xact_lock(?)', [self::SLOTS_LOCK_KEY]);

        $cutoff = now()->subSeconds((int) config('gate1.upload.slot_idle_seconds'));

        // Uploads that hold a slot now. One whose device has sent nothing for
        // a while has lost it, and does not count.
        $holders = MediaUpload::query()
            ->whereKeyNot($upload->id)
            ->whereIn('state', self::ACTIVE)
            ->where('slot_acquired_at', '>=', $cutoff)
            ->where(fn ($query) => $query->whereNull('last_chunk_at')->orWhere('last_chunk_at', '>=', $cutoff));

        $full = (clone $holders)->count() >= $policy->slots
            || (clone $holders)->where('agent_id', $upload->agent_id)->count() >= $policy->parallelPerEditor;

        if ($full) {
            return [
                'queue_position' => 1 + $this->aheadOf($upload),
                'retry_after' => (int) config('gate1.upload.retry_after_seconds'),
            ];
        }

        $upload->slot_acquired_at = now();

        return null;
    }

    private function holdsSlot(MediaUpload $upload): bool
    {
        if ($upload->slot_acquired_at === null || ! $upload->isActive()) {
            return false;
        }

        $cutoff = now()->subSeconds((int) config('gate1.upload.slot_idle_seconds'));
        $lastSeen = $upload->last_chunk_at ?? $upload->slot_acquired_at;

        return $upload->slot_acquired_at->gte($cutoff) && $lastSeen->gte($cutoff);
    }

    /**
     * Uploads in progress that come before this one: flagged clips first,
     * then the oldest. Two created in the same second still get a place each,
     * because ids grow with time and never repeat.
     */
    private function aheadOf(MediaUpload $upload): int
    {
        return MediaUpload::query()
            ->whereKeyNot($upload->id)
            ->whereIn('state', self::ACTIVE)
            ->where(fn ($query) => $query
                ->where('priority', '>', $upload->priority)
                ->orWhere(fn ($query) => $query
                    ->where('priority', $upload->priority)
                    ->where('id', '<', $upload->id)))
            ->count();
    }

    /**
     * Takes the bytes out of the device's allowance. Returns how many seconds
     * the device must wait before the chunk fits, or 0 when it does.
     */
    private function takeBandwidth(Agent $device, int $bytes, UploadPolicy $policy): int
    {
        if ($policy->perEditorBytesPerSecond === 0) {
            return 0;
        }

        $rate = $policy->perEditorBytesPerSecond;
        // A chunk always fits at once, whatever the rate; otherwise nothing could ever be sent
        $capacity = max($policy->chunkBytes, $rate * 2);
        $now = now()->getPreciseTimestamp(3) / 1000;

        $bucket = Cache::get('upload-rate:' . $device->id, ['tokens' => $capacity, 'at' => $now]);
        $bucket['tokens'] = min($capacity, $bucket['tokens'] + max(0, $now - $bucket['at']) * $rate);
        $bucket['at'] = $now;

        if ($bucket['tokens'] >= $bytes) {
            $bucket['tokens'] -= $bytes;
            $wait = 0;
        } else {
            $wait = (int) ceil(($bytes - $bucket['tokens']) / $rate);
        }

        Cache::put('upload-rate:' . $device->id, $bucket, self::BANDWIDTH_TTL_SECONDS);

        return $wait;
    }

    /**
     * The path a clip will be stored at. A file that is already there is
     * never overwritten: the next free number is added to the name instead.
     */
    private function freeMasterPath(Media $clip): string
    {
        $event = $clip->event ?? throw new RuntimeException("Clip {$clip->media_id} has no meeting.");

        // A clip kept without a name goes under the meeting's untagged folder by the camera's own name for the file
        if ($clip->tag_status === Media::TAG_UNTAGGED) {
            $original = (string) ($clip->original_filename !== null && $clip->original_filename !== '' ? $clip->original_filename : $clip->filename);

            return $this->storage->freeName(dirname($this->storage->untaggedPath($event, $original, (string) $clip->clip_tag, $original)), basename($this->storage->untaggedPath($event, $original, (string) $clip->clip_tag, $original)));
        }

        $name = (string) ($clip->display_filename !== null && $clip->display_filename !== '' ? $clip->display_filename : $clip->filename);

        // A name without an ending gets the ending of the file it came from
        $path = $this->storage->masterPath($event, (int) $clip->editor_id, $name, (string) $clip->clip_tag, (string) $clip->filename);

        return $this->storage->freeName(dirname($path), basename($path));
    }

    private function append(string $path, int $offset, string $content): int
    {
        $handle = @fopen($path, 'c+b');

        if ($handle === false) {
            return 0;
        }

        try {
            // Bytes a request wrote without recording them are cut off here
            if (fseek($handle, $offset) !== 0 || ! ftruncate($handle, $offset)) {
                return 0;
            }

            $written = (int) fwrite($handle, $content);

            fflush($handle);

            // Started but not finished: the file stays as the record says it is
            if ($written !== strlen($content)) {
                ftruncate($handle, $offset);

                return 0;
            }

            return $written;
        } finally {
            fclose($handle);
        }
    }

    private function partSize(string $path): int
    {
        return is_file($path) ? (int) filesize($path) : 0;
    }

    /**
     * Why a request about this upload is refused, or null if it stands.
     *
     * @return array{status: int, body: array}|null
     */
    private function refusalFor(?MediaUpload $upload, Agent $device, string $token): ?array
    {
        if ($upload === null || ! ($upload->isActive() || $upload->state === MediaUpload::COMPLETED)) {
            return $this->refuse(409, 'upload_not_active', 'This clip has no upload in progress. Ask to upload again.');
        }

        if ((int) $upload->agent_id !== (int) $device->id) {
            return $this->refuse(409, 'upload_in_progress', 'Another device is uploading this clip.');
        }

        if (! hash_equals((string) $upload->token, hash('sha256', $token))) {
            return $this->refuse(403, 'upload_token_rejected', 'The upload token does not match.');
        }

        return null;
    }

    /** A clip already stored whose file has exactly these contents, if there is one. */
    private function storedClipWithHash(string $sha256, int $exceptId): ?Media
    {
        $twin = Media::query()
            ->whereNotLegacy()
            ->where('storage_state', Media::STORAGE_STORED)
            ->where('storage_sha256', $sha256)
            ->whereKeyNot($exceptId)
            ->orderBy('id')
            ->first();

        // It only counts while the file is where the record says
        if ($twin !== null && ! is_file($this->storage->mastersPath() . '/' . $twin->storage_path)) {
            return null;
        }

        return $twin;
    }

    private function storeLike(Media $clip, Media $stored): void
    {
        $clip->fill([
            'storage_state' => Media::STORAGE_STORED,
            'storage_path' => $stored->storage_path,
            'storage_sha256' => $stored->storage_sha256,
            'storage_bytes' => $stored->storage_bytes,
            'storage_verified_at' => now(),
            'storage_error' => null,
        ])->save();
    }

    private function fail(MediaUpload $upload, Media $clip, string $error): void
    {
        DB::transaction(function () use ($upload, $clip, $error) {
            // The clip first, then its upload: every method takes them in this order
            $clip = Media::whereKey($clip->id)->lockForUpdate()->firstOrFail();
            $upload = MediaUpload::whereKey($upload->id)->lockForUpdate()->firstOrFail();

            $this->storage->remove($upload->part_path);

            $upload->fill(['state' => MediaUpload::FAILED, 'slot_acquired_at' => null, 'error' => $error])->save();

            $clip->fill(['storage_state' => Media::STORAGE_FAILED, 'storage_error' => $error, 'storage_failed_at' => now()])->save();
        });
    }

    private function backToUploading(MediaUpload $upload): void
    {
        MediaUpload::whereKey($upload->id)->where('state', MediaUpload::VERIFYING)->update([
            'state' => MediaUpload::UPLOADING,
            'expires_at' => $this->expiry(),
        ]);
    }

    /** A clip that no longer exists: its part file goes and nothing is stored. */
    private function abandon(MediaUpload $upload): array
    {
        $this->storage->remove($upload->part_path);

        MediaUpload::whereKey($upload->id)->update([
            'state' => MediaUpload::CANCELLED,
            'slot_acquired_at' => null,
            'error' => 'clip_removed',
        ]);

        return $this->refuse(409, 'upload_not_active', 'This clip no longer exists.');
    }

    private function storageUnavailable(): array
    {
        return $this->refuse(503, 'storage_unavailable', 'The server cannot take uploads right now.', [
            'retry_after' => self::STORAGE_RETRY_AFTER,
        ]);
    }

    private function stored(Media $clip, ?Media $twin): array
    {
        return [
            'media_id' => $clip->media_id,
            // Set when nothing was uploaded because these bytes are stored already
            'duplicate_of' => $twin?->media_id,
            'storage_state' => Media::STORAGE_STORED,
            'storage_path' => $clip->storage_path,
            'sha256' => $clip->storage_sha256,
            'size_bytes' => (int) $clip->storage_bytes,
        ];
    }

    private function expiry(): Carbon
    {
        return now()->addHours((int) config('gate1.upload.expire_hours'));
    }

    /** @return array{status: int, body: array} */
    private function reply(int $status, array $body): array
    {
        return ['status' => $status, 'body' => $body];
    }

    /** An error in the shape every route uses: a code, a sentence for people, and what is known. */
    private function refuse(int $status, string $error, string $message, array $extra = []): array
    {
        return ['status' => $status, 'body' => ['error' => $error, 'message' => $message] + $extra];
    }
}
