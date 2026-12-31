<?php

namespace App\Services;

use App\Models\Agent;
use App\Models\AuditLog;
use App\Models\CameraSession;
use App\Models\CustodyEvent;
use App\Models\DeviceMediaCopy;
use App\Models\Event;
use App\Models\Media;
use App\Models\SdCard;
use App\Models\User;
use App\Support\TagForm;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * A copy session: a card's clips as a computer brings them in, one by one, and
 * says so. docs/upgrade/03-api.md, section 4.
 *
 * The server keeps the truth of what it was told and never guesses it. A clip
 * is verified here only when the computer says it was copied, hashed and read
 * back; a session is complete only when every clip of it was, whatever the
 * computer called it. Whether the card may then be cleared is not decided here
 * at all: that is the release check of section 4, written with 2.5.
 */
class IngestService
{
    /** Reasons a computer gives for a clip it could not bring in. */
    private const FAILED_AS = [Media::INGEST_COPY_FAILED, Media::INGEST_UNREADABLE];

    /** Sessions nothing more can be said of. */
    private const CLOSED_AS = [CameraSession::STATE_COMPLETED, CameraSession::STATE_PARTIAL, CameraSession::STATE_CANCELLED, CameraSession::STATE_FAILED];

    /**
     * Starts a session for a card and makes a record for every file on it.
     *
     * @return array{status: int, body: array}
     */
    public function start(Agent $device, User $editor, array $asked): array
    {
        $card = SdCard::find($asked['sd_card_id']);

        if ($card === null) {
            return $this->refuse(404, 'card_not_found', 'This card is not registered.');
        }

        if ($this->openSession($card) !== null) {
            return $this->refuse(409, 'session_open', 'A copy is already under way on this card.');
        }

        $meeting = $this->activeMeeting();

        if ($meeting === null) {
            return $this->refuse(409, 'no_active_event', 'There is no meeting to copy into. Ask an administrator to open one.');
        }

        $files = $asked['files'];
        $bytes = array_sum(array_column($files, 'size'));

        $made = DB::transaction(function () use ($device, $editor, $card, $meeting, $files, $bytes) {
            $session = CameraSession::create([
                'session_id' => $this->sessionId($card),
                'event_id' => $meeting->id,
                'sd_card_id' => $card->id,
                'camera_number' => $card->camera_number,
                'editor_id' => $editor->id,
                'device_id' => $device->device_id,
                'agent_id' => $device->id,
                'files_detected' => count($files),
                'total_size_bytes' => $bytes,
                'files_copied' => 0,
                'files_pending' => count($files),
                'status' => 'active',
                'removal_decision' => 'pending',
                'started_at' => now(),
                'state' => CameraSession::STATE_ACTIVE,
                'bytes_total' => $bytes,
                'bytes_copied' => 0,
                'files_verified' => 0,
                'files_failed' => 0,
                'files_unreadable' => 0,
            ]);

            $clips = [];

            foreach ($files as $file) {
                // The same file of the same card, brought in by this computer before: not again
                $before = $this->copiedBefore($card, $device, $file);

                if ($before !== null) {
                    $clips[] = $this->describe($before, true);
                    $session->files_pending--;

                    continue;
                }

                $mediaId = 'MED-'.Str::random(8);

                $clip = Media::create([
                    'media_id' => $mediaId,
                    'clip_tag' => substr($mediaId, 4),
                    'filename' => $file['name'],
                    'original_filename' => $file['name'],
                    'file_path' => $file['path'],
                    'size_bytes' => $file['size'],
                    'type' => 'before',
                    'event_id' => $meeting->id,
                    'editor_id' => $editor->id,
                    'camera_session_id' => $session->id,
                    'camera_number' => $card->camera_number,
                    'sd_card_id' => $card->id,
                    'status' => 'indexed',
                    'ingest_state' => Media::INGEST_DISCOVERED,
                    'source_path' => $file['path'],
                    'source_mtime' => $file['mtime'] ?? null,
                    'device_id' => $device->agent_id,
                ]);

                $clips[] = $this->describe($clip, false);
            }

            $session->save();

            $this->record($card, CustodyEvent::COPY_STARTED, $device, $editor, $meeting, ['session_id' => $session->id], count($files), $bytes);

            $card->fill(['card_status' => SdCard::COPYING, 'last_seen_at' => now(), 'last_agent_id' => $device->id, 'last_editor_id' => $editor->id, 'current_event_id' => $meeting->id]);
            $card->save();

            return [$session, $clips];
        });

        [$session, $clips] = $made;

        return [
            'status' => 201,
            'body' => [
                'session' => $this->describeSession($session),
                // Where the computer keeps the copies: under the meeting's code and the card's name
                'event' => ['id' => $meeting->id, 'code' => $meeting->code, 'name' => $meeting->name],
                'clips' => $clips,
            ],
        ];
    }

    /**
     * Files a person put in the working folder themselves, brought in as clips like any other
     * (04, section 9): the computer hashed each in full, so each is a verified copy from here,
     * with no card behind it and no session. The same bytes this computer brought in before are
     * not a second clip. A file not said whole refuses the request: the agent sends only what it
     * saw whole, and sends the rest when it has.
     *
     * @return array{status: int, body: array}
     */
    public function manualCopies(Agent $device, User $editor, array $asked): array
    {
        $meeting = $this->activeMeeting();

        if ($meeting === null) {
            return $this->refuse(409, 'no_active_event', 'There is no meeting to copy into. Ask an administrator to open one.');
        }

        $clips = array_map(fn (array $file) => $this->manualCopy($device, $editor, $meeting, $file), $asked['files']);

        return [
            'status' => 201,
            'body' => [
                'event' => ['id' => $meeting->id, 'code' => $meeting->code, 'name' => $meeting->name],
                'clips' => $clips,
            ],
        ];
    }

    /**
     * A file brought in named as the tag form names a clip (since 31 December 2026; 02, section 3) is recognised by its name:
     * the values the name carries are proposed for the editor to confirm, and the tag the name carries is the clip's own when
     * nobody has it, so that the file is already named rightly and is not renamed after the save. A tag that is this editor's
     * clip in this meeting, with no copy on this computer yet, is that clip's: the file is taken as its copy, not a second clip.
     *
     * @return array{media_id: string, already_copied: bool, path: string, size_bytes: int, sha256: string, attached?: bool, proposed?: array, tag_kept?: bool, error?: string, message?: string}
     */
    private function manualCopy(Agent $device, User $editor, Event $meeting, array $file): array
    {
        $sha256 = strtolower($file['sha256']);

        // The same bytes, brought in by this computer before: not a second clip
        $before = DeviceMediaCopy::where('agent_id', $device->id)->where('sha256', $sha256)->whereIn('state', [DeviceMediaCopy::PRESENT, DeviceMediaCopy::RENAMED])->first();

        if ($before !== null) {
            return ['media_id' => (string) $before->media->media_id, 'already_copied' => true, 'path' => (string) $before->path, 'size_bytes' => (int) $before->size_bytes, 'sha256' => $sha256];
        }

        $read = TagForm::current()->readName($file['name']);
        $tag = $read['clip_tag'] ?? null;
        $proposed = $read === null ? null : array_filter([
            'full_name' => $read['full_name'] !== '' ? $read['full_name'] : null,
            'age' => $read['age'],
            'condition' => $read['condition'] !== '' ? $read['condition'] : null,
            'region' => $read['region'] !== '' ? $read['region'] : null,
        ], fn ($value) => $value !== null);

        try {
            // A tag that is this editor's clip in this meeting, with no copy on this computer: the file is that clip's copy
            $owner = $tag === null ? null : Media::where('clip_tag', $tag)->where('event_id', $meeting->id)->first();
            $attached = $owner !== null && (int) $owner->editor_id === (int) $editor->id && $owner->tag_status !== Media::TAG_DISCARDED
                && ! DeviceMediaCopy::where('media_id', $owner->id)->where('agent_id', $device->id)->exists();

            if ($attached) {
                $now = now();

                DB::transaction(function () use ($device, $editor, $meeting, $file, $sha256, $owner, $now) {
                    DeviceMediaCopy::create([
                        'media_id' => $owner->id, 'agent_id' => $device->id, 'event_id' => $meeting->id, 'editor_id' => $editor->id,
                        'path' => $file['path'], 'sha256' => $sha256, 'size_bytes' => $file['size_bytes'], 'state' => DeviceMediaCopy::PRESENT,
                        'verified_at' => $now, 'last_seen_at' => $now,
                    ]);

                    AuditLog::log('media.manual_copy', $editor, 'Media', $owner->id, null, ['path' => $file['path'], 'size_bytes' => $file['size_bytes'], 'sha256' => $sha256, 'attached' => true]);
                });

                return ['media_id' => (string) $owner->media_id, 'already_copied' => false, 'attached' => true, 'path' => $file['path'], 'size_bytes' => $file['size_bytes'], 'sha256' => $sha256, 'proposed' => $proposed, 'tag_kept' => true, 'ingest_state' => Media::INGEST_LOCAL_VERIFIED];
            }

            $clip = DB::transaction(function () use ($device, $editor, $meeting, $file, $sha256, $tag) {
                // The tag the name carries, when nobody has it; otherwise a new one, and the file takes it on the save
                $mediaId = $tag !== null && Media::where('clip_tag', $tag)->doesntExist() && Media::where('media_id', 'MED-'.$tag)->doesntExist() ? 'MED-'.$tag : 'MED-'.Str::random(8);
                $now = now();

                $clip = Media::create([
                    'media_id' => $mediaId,
                    'clip_tag' => substr($mediaId, 4),
                    'filename' => $file['name'],
                    'original_filename' => $file['name'],
                    'file_path' => $file['path'],
                    'size_bytes' => $file['size_bytes'],
                    'type' => 'before',
                    'event_id' => $meeting->id,
                    'editor_id' => $editor->id,
                    'camera_session_id' => null,
                    'camera_number' => null,
                    'sd_card_id' => null,
                    'status' => 'indexed',
                    'ingest_state' => Media::INGEST_LOCAL_VERIFIED,
                    'local_verified_at' => $now,
                    'source_path' => $file['path'],
                    'source_mtime' => $file['mtime'] ?? null,
                    'device_id' => $device->agent_id,
                ]);

                DeviceMediaCopy::create([
                    'media_id' => $clip->id, 'agent_id' => $device->id, 'event_id' => $meeting->id, 'editor_id' => $editor->id,
                    'path' => $file['path'], 'sha256' => $sha256, 'size_bytes' => $file['size_bytes'], 'state' => DeviceMediaCopy::PRESENT,
                    'verified_at' => $now, 'last_seen_at' => $now,
                ]);

                AuditLog::log('media.manual_copy', $editor, 'Media', $clip->id, null, ['path' => $file['path'], 'size_bytes' => $file['size_bytes'], 'sha256' => $sha256]);

                return $clip;
            });
        } catch (\Throwable $e) {
            report($e);

            return ['media_id' => '', 'already_copied' => false, 'path' => $file['path'], 'size_bytes' => $file['size_bytes'], 'sha256' => $sha256, 'error' => 'not_taken_in', 'message' => 'The server could not take this file in. It will be tried again.'];
        }

        return ['media_id' => $clip->media_id, 'already_copied' => false, 'path' => $file['path'], 'size_bytes' => $file['size_bytes'], 'sha256' => $sha256, 'proposed' => $proposed, 'tag_kept' => $tag !== null && strcasecmp($tag, (string) $clip->clip_tag) === 0, 'ingest_state' => Media::INGEST_LOCAL_VERIFIED];
    }

    /** Bytes and files so far; the clip named is the one being copied. */
    public function progress(Agent $device, CameraSession $session, array $report): array
    {
        $refusal = $this->yours($device, $session);

        if ($refusal !== null) {
            return $refusal;
        }

        DB::transaction(function () use ($session, $report) {
            $session->fill(array_filter([
                'bytes_copied' => $report['bytes_copied'] ?? null,
                'files_verified' => $report['files_verified'] ?? null,
                'files_failed' => $report['files_failed'] ?? null,
            ], fn ($value) => $value !== null));

            $session->save();

            if (isset($report['current_media_id'])) {
                Media::where('camera_session_id', $session->id)
                    ->where('media_id', $report['current_media_id'])
                    ->where('ingest_state', Media::INGEST_DISCOVERED)
                    ->update(['ingest_state' => Media::INGEST_COPYING]);
            }
        });

        return ['status' => 204, 'body' => null];
    }

    /**
     * A clip is on the computer, hashed as it was copied and read back the same.
     * Said twice, it is the same clip.
     *
     * @return array{status: int, body: array}
     */
    public function copied(Agent $device, string $mediaId, array $report): array
    {
        $clip = Media::where('media_id', $mediaId)->first();

        if ($clip === null) {
            return $this->refuse(404, 'clip_not_found', 'This clip is not known.');
        }

        // Only a clip of a session this computer started, so that no copy is vouched for by another
        $session = $clip->cameraSession;

        if ($session === null || (int) $session->agent_id !== (int) $device->id) {
            return $this->refuse(403, 'not_your_clip', 'This clip is not being copied by this computer.');
        }

        if ($session->state !== CameraSession::STATE_ACTIVE) {
            return $this->refuse(409, 'session_not_active', 'The copy on this card is not under way.');
        }

        if ((int) $report['size_bytes'] !== (int) $clip->size_bytes) {
            return $this->refuse(422, 'size_mismatch', 'The file on the computer is not the size it was on the card.');
        }

        DB::transaction(function () use ($device, $clip, $session, $report) {
            DeviceMediaCopy::updateOrCreate(
                ['media_id' => $clip->id, 'agent_id' => $device->id],
                [
                    'event_id' => $clip->event_id,
                    'editor_id' => $clip->editor_id,
                    'path' => $report['local_path'],
                    'sha256' => strtolower($report['sha256']),
                    'size_bytes' => $report['size_bytes'],
                    'state' => DeviceMediaCopy::PRESENT,
                    'verified_at' => now(),
                    'last_seen_at' => now(),
                ],
            );

            $wasVerified = $clip->ingest_state === Media::INGEST_LOCAL_VERIFIED;

            $clip->fill(['ingest_state' => Media::INGEST_LOCAL_VERIFIED, 'local_verified_at' => $clip->local_verified_at ?? now(), 'ingest_error' => null]);
            $clip->save();

            if (! $wasVerified) {
                $session->fill(['files_verified' => $session->files_verified + 1, 'files_pending' => max(0, $session->files_pending - 1)]);
                $session->save();
            }
        });

        return [
            'status' => 200,
            'body' => ['media_id' => $clip->media_id, 'ingest_state' => Media::INGEST_LOCAL_VERIFIED, 'confirmed' => true],
        ];
    }

    /**
     * The card was taken out, or put back.
     *
     * @return array{status: int, body: array}
     */
    public function setPaused(Agent $device, CameraSession $session, bool $paused): array
    {
        $refusal = $this->yours($device, $session);

        if ($refusal !== null) {
            return $refusal;
        }

        if (in_array($session->state, self::CLOSED_AS, true)) {
            return $this->refuse(409, 'session_closed', 'The copy on this card is over.');
        }

        $state = $paused ? CameraSession::STATE_PAUSED_CARD_REMOVED : CameraSession::STATE_ACTIVE;

        DB::transaction(function () use ($device, $session, $state, $paused) {
            $card = $session->sdCard;
            $meeting = Event::find($session->event_id);
            $editor = User::find($session->editor_id);

            if ($card !== null && $session->state !== $state) {
                $this->record($card, $paused ? CustodyEvent::COPY_PAUSED : CustodyEvent::COPY_RESUMED, $device, $editor, $meeting, ['session_id' => $session->id]);
            }

            $session->fill(['state' => $state]);
            $session->save();
        });

        return ['status' => 200, 'body' => ['session' => $this->describeSession($session)]];
    }

    /**
     * The person stopped the copy. What was verified stays verified; the clips not
     * brought in are neither failed nor unreadable: they were not tried, or not
     * whole. The card is back where it was before the copy began, and may be
     * copied again.
     *
     * @return array{status: int, body: array}
     */
    public function cancel(Agent $device, CameraSession $session): array
    {
        $refusal = $this->yours($device, $session);

        if ($refusal !== null) {
            return $refusal;
        }

        if (in_array($session->state, self::CLOSED_AS, true)) {
            return $this->refuse(409, 'session_closed', 'The copy on this card is over.');
        }

        $card = DB::transaction(function () use ($device, $session) {
            $verified = Media::where('camera_session_id', $session->id)->where('ingest_state', Media::INGEST_LOCAL_VERIFIED)->count();

            // A clip that was being copied when the person stopped is back to waiting
            Media::where('camera_session_id', $session->id)->where('ingest_state', Media::INGEST_COPYING)->update(['ingest_state' => Media::INGEST_DISCOVERED]);

            $session->fill([
                'state' => CameraSession::STATE_CANCELLED,
                'status' => 'error',
                'files_verified' => $verified,
                'files_copied' => $verified,
                'files_pending' => $session->files_detected - $verified,
                'ended_at' => now(),
            ]);
            $session->save();

            $card = $session->sdCard;
            $meeting = Event::find($session->event_id);
            $editor = User::find($session->editor_id);

            if ($card !== null) {
                $this->record($card, CustodyEvent::COPY_CANCELLED, $device, $editor, $meeting, ['session_id' => $session->id], $verified, (int) $session->bytes_total, 'Stopped by the editor');
                $card->fill(['card_status' => SdCard::RECEIVED]);
                $card->save();
            }

            return $card;
        });

        return [
            'status' => 200,
            'body' => [
                'session' => $this->describeSession($session),
                'card' => $card !== null ? (new CardService)->describe($card) : null,
            ],
        ];
    }

    /**
     * Closes a session as it went. Complete only if every clip of it is verified.
     *
     * @return array{status: int, body: array}
     */
    public function finish(Agent $device, CameraSession $session, array $report): array
    {
        $refusal = $this->yours($device, $session);

        if ($refusal !== null) {
            return $refusal;
        }

        if (in_array($session->state, self::CLOSED_AS, true)) {
            return $this->refuse(409, 'session_closed', 'This copy is over already.');
        }

        $closed = DB::transaction(function () use ($device, $session, $report) {
            foreach ($report['failed'] ?? [] as $failed) {
                Media::where('camera_session_id', $session->id)
                    ->where('media_id', $failed['media_id'])
                    ->where('ingest_state', '!=', Media::INGEST_LOCAL_VERIFIED)
                    ->update(['ingest_state' => $failed['reason'], 'ingest_error' => $failed['error'] ?? null]);
            }

            // What is true is what the clips say, not what the report calls it
            $verified = Media::where('camera_session_id', $session->id)->where('ingest_state', Media::INGEST_LOCAL_VERIFIED)->count();
            $failed = Media::where('camera_session_id', $session->id)->whereIn('ingest_state', self::FAILED_AS)->count();
            $left = Media::where('camera_session_id', $session->id)->whereIn('ingest_state', [Media::INGEST_DISCOVERED, Media::INGEST_COPYING])->count();
            $everyOne = $verified + $failed + $left;

            $state = $verified === $everyOne && $everyOne > 0 ? CameraSession::STATE_COMPLETED : CameraSession::STATE_PARTIAL;

            $session->fill([
                'state' => $state,
                // The column the screens that predate the states read: a session that was not whole went wrong
                'status' => $state === CameraSession::STATE_COMPLETED ? 'completed' : 'error',
                'files_verified' => $verified,
                'files_failed' => $failed,
                'files_unreadable' => Media::where('camera_session_id', $session->id)->where('ingest_state', Media::INGEST_UNREADABLE)->count(),
                'files_copied' => $verified,
                'files_pending' => $left,
                'ended_at' => now(),
                'completed_at' => now(),
            ]);

            $session->save();

            $card = $session->sdCard;
            $meeting = Event::find($session->event_id);
            $editor = User::find($session->editor_id);

            if ($card !== null) {
                $this->record(
                    $card,
                    $state === CameraSession::STATE_COMPLETED ? CustodyEvent::COPY_COMPLETED : CustodyEvent::PARTIAL,
                    $device,
                    $editor,
                    $meeting,
                    [
                        'session_id' => $session->id,
                        'failed' => Media::where('camera_session_id', $session->id)->whereIn('ingest_state', self::FAILED_AS)->pluck('media_id')->all(),
                    ],
                    $verified,
                    (int) $session->bytes_total,
                    $state === CameraSession::STATE_COMPLETED ? null : sprintf('%d of %d clips were not verified', $everyOne - $verified, $everyOne),
                );

                // Only a copy in which every clip was verified leaves the card copied
                if ($state === CameraSession::STATE_COMPLETED) {
                    $card->fill(['card_status' => SdCard::COPIED]);
                    $card->save();
                }
            }

            return $card;
        });

        return [
            'status' => 200,
            'body' => [
                'session' => $this->describeSession($session),
                'card' => $closed !== null ? (new CardService)->describe($closed) : null,
            ],
        ];
    }

    public function describe(Media $clip, bool $alreadyCopied): array
    {
        return [
            'media_id' => $clip->media_id,
            'clip_tag' => $clip->clip_tag,
            'source_path' => $clip->source_path,
            'ingest_state' => $clip->ingest_state,
            'already_copied' => $alreadyCopied,
        ];
    }

    private function describeSession(CameraSession $session): array
    {
        return [
            'id' => $session->id,
            'session_id' => $session->session_id,
            'state' => $session->state,
            'bytes_total' => (int) $session->bytes_total,
            'bytes_copied' => (int) $session->bytes_copied,
            'files_detected' => (int) $session->files_detected,
            'files_verified' => (int) $session->files_verified,
            'files_failed' => (int) $session->files_failed,
            'files_unreadable' => (int) $session->files_unreadable,
        ];
    }

    private function openSession(SdCard $card): ?CameraSession
    {
        return $card->cameraSessions()
            ->whereIn('state', [CameraSession::STATE_ACTIVE, CameraSession::STATE_PAUSED_CARD_REMOVED])
            ->latest('id')
            ->first();
    }

    /** The record of this file, brought in by this computer before and verified, and still on its card */
    private function copiedBefore(SdCard $card, Agent $device, array $file): ?Media
    {
        return Media::where('sd_card_id', $card->id)
            ->where('source_path', $file['path'])
            // A camera numbers its files from the beginning again after a format
            ->whereNull('cleared_from_card_at')
            ->where('ingest_state', Media::INGEST_LOCAL_VERIFIED)
            ->whereHas('deviceMediaCopies', fn ($query) => $query->where('agent_id', $device->id))
            ->latest('id')
            ->first();
    }

    /** A session is a computer's own, or it may say nothing of it. */
    private function yours(Agent $device, CameraSession $session): ?array
    {
        if ((int) $session->agent_id !== (int) $device->id) {
            return $this->refuse(403, 'not_your_session', 'This copy is not this computer\'s.');
        }

        return null;
    }

    private function sessionId(SdCard $card): string
    {
        return 'SESS-'.Str::upper(Str::slug($card->sd_label)).'-'.now()->format('Y').'-'.Str::upper(Str::random(4));
    }

    private function record(SdCard $card, string $type, Agent $device, ?User $editor, ?Event $meeting, array $extra, ?int $files = null, ?int $bytes = null, ?string $note = null): CustodyEvent
    {
        return CustodyEvent::create([
            'sd_card_id' => $card->id,
            'event_id' => $meeting?->id,
            'user_id' => $editor?->id,
            'agent_id' => $device->id,
            'type' => $type,
            'files_count' => $files,
            'bytes' => $bytes,
            'note' => $note,
            'metadata' => array_filter($extra, fn ($value) => $value !== null && $value !== []) ?: null,
            'created_at' => now(),
        ]);
    }

    private function activeMeeting(): ?Event
    {
        return Event::where('status', 'active')->orderByDesc('start_date')->first();
    }

    private function refuse(int $status, string $error, string $message): array
    {
        return ['status' => $status, 'body' => ['error' => $error, 'message' => $message]];
    }
}
