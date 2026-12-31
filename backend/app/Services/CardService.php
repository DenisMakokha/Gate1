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
use App\Models\SystemSetting;
use App\Models\User;
use App\Support\Settings;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * Cards as an editor's computer meets them: which card this is, what it is
 * called, and where it has been. docs/upgrade/03-api.md, section 3.
 *
 * A card is known by its volume id, the id of its filesystem and its capacity
 * together: the same card is the same card whatever letter it is mounted on,
 * and a card formatted again is another volume. Its label is what people call
 * it. A label seen on a volume that is not the one it was registered with is a
 * card that was formatted in a camera, and the person is asked before the two
 * are joined again.
 *
 * Every move is a custody event (02, section 4.3): written once, never changed.
 */
class CardService
{
    /** What a computer says of a card itself; the rest the server writes as copying goes. */
    public const SAID_BY_A_COMPUTER = [CustodyEvent::RECEIVED, CustodyEvent::REMOVED, CustodyEvent::LOST];

    /** The states a card is in when it comes to a computer with nothing under way on it. */
    private const ARRIVES_FROM = [
        SdCard::REGISTERED, SdCard::RELINKED, SdCard::REMOVED, SdCard::CLEARED, SdCard::LOST, SdCard::QUARANTINED,
    ];

    /**
     * Which card a volume is. Nothing is registered here: a card nobody has
     * named is asked about first.
     *
     * @return array{status: string, body: array}
     */
    public function seen(Agent $device, User $editor, array $seen): array
    {
        $volumeId = $this->text($seen['volume_id'] ?? null);
        $label = $this->text($seen['label'] ?? null);

        $card = $volumeId !== null ? SdCard::where('volume_id', $volumeId)->first() : null;
        $candidate = null;

        if ($card === null && $label !== null) {
            $candidate = $this->named($label);

            // The same volume the candidate has is the card itself, seen by its label
            if ($candidate !== null && $candidate->volume_id === $volumeId) {
                $card = $candidate;
                $candidate = null;
            }
        }

        $session = $card !== null ? $this->openSession($card) : null;

        if ($card !== null) {
            DB::transaction(function () use ($device, $editor, $card, $seen, $session) {
                $card->fill([
                    'last_seen_at' => now(),
                    'last_agent_id' => $device->id,
                    'last_editor_id' => $editor->id,
                    'current_event_id' => $this->activeMeeting()?->id,
                    'capacity_bytes' => $seen['capacity_bytes'] ?? $card->capacity_bytes,
                ]);

                // It has come to this computer, and nothing is being copied from it: said once
                $latest = $card->custodyEvents()->latest('id')->first();

                if ($session === null && $latest?->type !== CustodyEvent::RECEIVED) {
                    $this->record($card, CustodyEvent::RECEIVED, $device, $editor, [
                        'mount' => $seen['mount'] ?? null,
                        'free_bytes' => $seen['free_bytes'] ?? null,
                    ]);

                    if (in_array($card->card_status, self::ARRIVES_FROM, true)) {
                        $card->card_status = SdCard::RECEIVED;
                    }
                }

                $card->save();
            });
        }

        return [
            'status' => 200,
            'body' => [
                'status' => $card !== null ? 'known' : ($candidate !== null ? 'relink_suggested' : 'unknown'),
                'card' => $card !== null ? $this->describe($card) : null,
                'relink_candidate' => $candidate !== null ? $this->describe($candidate) : null,
                'open_session' => $session !== null ? $this->describeSession($session) : null,
            ],
        ];
    }

    /**
     * Names a card. The label is what people say, so it is unique whatever its case.
     *
     * @return array{status: int, body: array}
     */
    public function register(Agent $device, User $editor, array $info): array
    {
        $label = $this->text($info['label'] ?? null);
        $volumeId = $this->text($info['volume_id'] ?? null);

        if ($this->named($label) !== null) {
            return $this->refuse(409, 'label_taken', 'Another card is already called this.');
        }

        if ($volumeId !== null && SdCard::where('volume_id', $volumeId)->exists()) {
            return $this->refuse(409, 'volume_taken', 'This card is registered under another name.');
        }

        $card = DB::transaction(function () use ($device, $editor, $info, $label, $volumeId) {
            // A camera is read from the label when none is given (SD-014 is camera 14's card)
            $number = $info['camera_number'] ?? (preg_match('/(\d+)\s*$/', (string) $label, $found) === 1 ? (int) $found[1] : 0);

            $card = new SdCard([
                // The column every card has had; a card with a volume is named by it
                'hardware_id' => $volumeId ?? ('VOL-'.strtoupper(Str::random(16))),
                'fs_uuid' => $volumeId,
                'sd_label' => $label,
                'camera_number' => $number,
                'capacity_bytes' => $info['capacity_bytes'] ?? null,
                'status' => 'active',
                'volume_id' => $volumeId,
                'card_status' => SdCard::REGISTERED,
                'last_seen_at' => now(),
                'last_agent_id' => $device->id,
                'last_editor_id' => $editor->id,
                'current_event_id' => $this->activeMeeting()?->id,
            ]);

            $card->save();

            $this->record($card, CustodyEvent::REGISTERED, $device, $editor, ['label' => $label, 'volume_id' => $volumeId]);

            return $card;
        });

        AuditLog::log('card.register', $editor, 'SdCard', $card->id, null, ['label' => $label, 'volume_id' => $volumeId]);

        return ['status' => 201, 'body' => ['card' => $this->describe($card)]];
    }

    /**
     * Joins a known label to a new volume: the card was formatted again.
     *
     * @return array{status: int, body: array}
     */
    public function relink(SdCard $card, Agent $device, User $editor, array $info): array
    {
        $volumeId = $this->text($info['volume_id'] ?? null);

        if ($volumeId === null) {
            return $this->refuse(422, 'volume_required', 'Say which volume the card is now.');
        }

        if ($card->volume_id === $volumeId) {
            return ['status' => 200, 'body' => ['card' => $this->describe($card), 'changed' => false]];
        }

        $other = SdCard::where('volume_id', $volumeId)->first();

        if ($other !== null) {
            return $this->refuse(409, 'volume_taken', 'This volume is already the card '.$other->sd_label.'.');
        }

        if ($this->openSession($card) !== null) {
            return $this->refuse(409, 'card_in_use', 'A copy is under way on this card.');
        }

        $before = $card->volume_id;

        DB::transaction(function () use ($card, $device, $editor, $info, $volumeId, $before) {
            $card->fill([
                'volume_id' => $volumeId,
                'fs_uuid' => $volumeId,
                'card_status' => SdCard::RELINKED,
                'capacity_bytes' => $info['capacity_bytes'] ?? $card->capacity_bytes,
                'last_seen_at' => now(),
                'last_agent_id' => $device->id,
                'last_editor_id' => $editor->id,
                'current_event_id' => $this->activeMeeting()?->id,
            ]);

            $card->save();

            $this->record($card, CustodyEvent::RELINKED, $device, $editor, ['from' => $before, 'to' => $volumeId]);
        });

        AuditLog::log('card.relink', $editor, 'SdCard', $card->id, ['volume_id' => $before], ['volume_id' => $volumeId]);

        return ['status' => 200, 'body' => ['card' => $this->describe($card), 'changed' => true]];
    }

    /**
     * A move a computer saw: the card was taken out, or is gone.
     *
     * @return array{status: int, body: array}
     */
    public function custody(SdCard $card, Agent $device, User $editor, string $type, ?array $extra): array
    {
        DB::transaction(function () use ($card, $device, $editor, $type, $extra) {
            $this->record($card, $type, $device, $editor, $extra ?? []);

            $card->fill(match ($type) {
                CustodyEvent::REMOVED => ['card_status' => SdCard::REMOVED],
                CustodyEvent::LOST => ['card_status' => SdCard::LOST],
                default => in_array($card->card_status, self::ARRIVES_FROM, true) ? ['card_status' => SdCard::RECEIVED] : [],
            });

            $card->save();
        });

        if ($type === CustodyEvent::LOST) {
            AuditLog::log('card.lost', $editor, 'SdCard', $card->id, null, $extra ?? []);
        }

        return ['status' => 200, 'body' => ['card' => $this->describe($card)]];
    }

    /**
     * A card that cannot be read. Nothing is copied from it; what was seen is kept.
     *
     * @return array{status: int, body: array}
     */
    public function quarantine(SdCard $card, Agent $device, User $editor, array $seen): array
    {
        DB::transaction(function () use ($card, $device, $editor, $seen) {
            $card->fill(['card_status' => SdCard::QUARANTINED, 'last_seen_at' => now(), 'last_agent_id' => $device->id, 'last_editor_id' => $editor->id]);

            $card->save();

            $this->record($card, CustodyEvent::QUARANTINED, $device, $editor, [
                'symptoms' => $seen['symptoms'],
                'error_code' => $seen['error_code'] ?? null,
                'mount' => $seen['mount'] ?? null,
            ]);
        });

        AuditLog::log('card.quarantine', $editor, 'SdCard', $card->id, null, ['symptoms' => $seen['symptoms']]);

        return ['status' => 200, 'body' => ['card' => $this->describe($card)]];
    }

    /**
     * Which files of a card may be cleared here, and why the rest may not
     * (04, section 6). A file may go only when this computer holds a verified
     * copy of it: one verified on another computer leaves the editor here
     * without the footage. Nothing is decided while a copy is under way.
     *
     * @return array{status: int, body: array}
     */
    public function releaseCheck(Agent $device, User $editor, SdCard $card): array
    {
        if ($this->switchedOff()) {
            return $this->switchedOffAnswer();
        }

        if ($this->openSession($card) !== null) {
            return $this->refuse(409, 'session_open', 'A copy is under way on this card.');
        }

        [$eligible, $blocked] = $this->clearable($device, $card);
        $eligible = collect($eligible);
        $blocked = collect($blocked);
        $allClear = $eligible->isNotEmpty() && $blocked->isEmpty();

        if ($allClear && $card->card_status !== SdCard::CLEAR_READY) {
            $card->fill(['card_status' => SdCard::CLEAR_READY]);
            $card->save();

            CustodyEvent::create([
                'sd_card_id' => $card->id,
                'event_id' => $this->activeMeeting()?->id,
                'user_id' => $editor->id,
                'agent_id' => $device->id,
                'type' => CustodyEvent::CLEAR_READY,
                'files_count' => count($eligible),
                'bytes' => (int) $eligible->sum('size'),
                'created_at' => now(),
            ]);
        } elseif (! $allClear && $card->card_status === SdCard::CLEAR_READY) {
            // Said ready a moment ago, and not now: a clip was found on it since
            $card->fill(['card_status' => SdCard::COPYING]);
            $card->save();
        }

        return [
            'status' => 200,
            'body' => [
                'all_clear' => $allClear,
                ...($eligible->isEmpty() && $blocked->isEmpty() ? ['reason' => 'nothing_to_clear'] : []),
                'card' => $this->describe($card),
                'eligible' => $eligible->pluck('media_id')->values()->all(),
                'blocked' => $blocked->values()->all(),
                // What was found at discovery and where this computer said its copy is, for the checks the agent makes just before deleting
                'files' => $eligible->map(fn (array $file) => array_diff_key($file, ['id' => true]))->values()->all(),
            ],
        ];
    }

    /**
     * What the computer deleted from the card and what it kept. Only a file
     * that may be cleared is taken; each deletion is one audit row.
     *
     * @return array{status: int, body: array}
     */
    public function cleared(Agent $device, User $editor, SdCard $card, array $report): array
    {
        // The switch is the server's as much as the computer's (06, S-11): a computer that asks anyway is refused
        if ($this->switchedOff()) {
            return $this->switchedOffAnswer();
        }

        if ($this->openSession($card) !== null) {
            return $this->refuse(409, 'session_open', 'A copy is under way on this card.');
        }

        [$eligible, $blocked] = $this->clearable($device, $card);

        $allowed = collect($eligible)->keyBy('media_id');

        foreach ($report['deleted'] ?? [] as $deleted) {
            if (! $allowed->has($deleted['media_id'])) {
                return $this->refuse(422, 'not_eligible', "The file {$deleted['media_id']} may not be cleared by this computer.");
            }
        }

        $kept = array_values($report['kept'] ?? []);
        $deleted = array_values($report['deleted'] ?? []);
        $bytes = 0;

        DB::transaction(function () use ($card, $device, $editor, $allowed, $deleted, $kept, &$bytes) {
            $ids = [];

            foreach ($deleted as $file) {
                $found = $allowed->get($file['media_id']);
                $clip = Media::findOrFail($found['id']);

                $clip->fill(['cleared_from_card_at' => now()]);
                $clip->save();
                $bytes += (int) $clip->size_bytes;
                $ids[] = $clip->media_id;

                AuditLog::log('card.clip_cleared', $editor, 'Media', $clip->id, null, ['path' => $file['path'] ?? $clip->source_path]);
            }

            CustodyEvent::create([
                'sd_card_id' => $card->id,
                'event_id' => $this->activeMeeting()?->id,
                'user_id' => $editor->id,
                'agent_id' => $device->id,
                'type' => CustodyEvent::CLEARED,
                'files_count' => count($ids),
                'bytes' => $bytes,
                'note' => count($kept) > 0 ? sprintf('%d of %d files were kept on the card', count($kept), count($ids) + count($kept)) : null,
                'metadata' => ['deleted' => $ids, 'kept' => $kept] ?: null,
                'created_at' => now(),
            ]);

            // With a file kept the card still has footage on it: it stays ready to be cleared
            $card->fill(['card_status' => count($kept) === 0 ? SdCard::CLEARED : SdCard::CLEAR_READY, 'last_seen_at' => now(), 'last_agent_id' => $device->id]);
            $card->save();
        });

        return ['status' => 200, 'body' => ['card' => $this->describe($card)]];
    }

    public function describe(SdCard $card): array
    {
        return [
            'id' => $card->id,
            'label' => $card->sd_label,
            'card_status' => $card->card_status,
            'camera_number' => $card->camera_number,
            'volume_id' => $card->volume_id,
            'capacity_bytes' => $card->capacity_bytes,
            'last_seen_at' => $card->last_seen_at?->toISOString(),
            'last_editor' => $card->lastEditor !== null ? ['id' => $card->lastEditor->id, 'name' => $card->lastEditor->name] : null,
            'current_event_id' => $card->current_event_id,
        ];
    }

    /** The card a label names, whatever the case it was typed in. */
    private function named(string $label): ?SdCard
    {
        return SdCard::whereRaw('LOWER(sd_label) = ?', [mb_strtolower($label)])->orderBy('id')->first();
    }

    private function openSession(SdCard $card): ?CameraSession
    {
        return $card->cameraSessions()
            ->whereIn('state', [CameraSession::STATE_ACTIVE, CameraSession::STATE_PAUSED_CARD_REMOVED])
            ->latest('id')
            ->first();
    }

    /**
     * The clips of a card still on it, each with whether this computer holds it.
     *
     * @return array{0: array<int, array>, 1: array<int, array>}
     */
    private function clearable(Agent $device, SdCard $card): array
    {
        $clips = Media::where('sd_card_id', $card->id)
            ->whereNull('cleared_from_card_at')
            ->where('ingest_state', '!=', Media::LEGACY)
            ->orderBy('id')
            ->get();

        $held = DeviceMediaCopy::where('agent_id', $device->id)
            ->whereIn('media_id', $clips->pluck('id'))
            ->whereIn('state', [DeviceMediaCopy::PRESENT, DeviceMediaCopy::RENAMED])
            ->get()
            ->keyBy('media_id');

        $eligible = [];
        $blocked = [];

        foreach ($clips as $clip) {
            $copy = $held->get($clip->id);

            if ($clip->ingest_state === Media::INGEST_LOCAL_VERIFIED && $copy !== null) {
                $eligible[] = [
                    'id' => $clip->id,
                    'media_id' => $clip->media_id,
                    'path' => $clip->source_path,
                    'size' => (int) $clip->size_bytes,
                    'mtime' => $clip->source_mtime !== null ? (int) $clip->source_mtime : null,
                    'local_path' => $copy->path,
                    'sha256' => $copy->sha256,
                ];

                continue;
            }

            $blocked[] = [
                'media_id' => $clip->media_id,
                'path' => $clip->source_path,
                'reason' => match ($clip->ingest_state) {
                    Media::INGEST_COPY_FAILED => 'copy_failed',
                    Media::INGEST_UNREADABLE => 'unreadable',
                    Media::INGEST_LOCAL_VERIFIED => 'verified_on_other_device',
                    default => 'not_copied',
                },
            ];
        }

        return [$eligible, $blocked];
    }

    private function describeSession(CameraSession $session): array
    {
        return [
            'id' => $session->id,
            'session_id' => $session->session_id,
            'state' => $session->state,
            'started_at' => $session->started_at?->toISOString(),
        ];
    }

    private function record(SdCard $card, string $type, Agent $device, User $editor, array $metadata): CustodyEvent
    {
        return CustodyEvent::create([
            'sd_card_id' => $card->id,
            'event_id' => $this->activeMeeting()?->id,
            'user_id' => $editor->id,
            'agent_id' => $device->id,
            'type' => $type,
            'metadata' => array_filter($metadata, fn ($value) => $value !== null) ?: null,
            'created_at' => now(),
        ]);
    }

    private function activeMeeting(): ?Event
    {
        return Event::where('status', 'active')->orderByDesc('start_date')->first();
    }

    /** A string with nothing but air around it is no string */
    private function text(mixed $value): ?string
    {
        $value = trim((string) ($value ?? ''));

        return $value === '' ? null : $value;
    }

    private function refuse(int $status, string $error, string $message): array
    {
        return ['status' => $status, 'body' => ['error' => $error, 'message' => $message]];
    }

    /** Whether the clearing of cards is on: so until an administrator switches it off (06, S-11). */
    public function clearingEnabled(): bool
    {
        return (bool) (SystemSetting::get('clear_card.enabled') ?? true);
    }

    /** An administrator switches the clearing of cards on or off for everyone, for the record. */
    public function saveClearingEnabled(User $by, bool $enabled): array
    {
        $before = $this->clearingEnabled();

        if ($before === $enabled) {
            return ['ok' => true, 'enabled' => $enabled];
        }

        SystemSetting::set('clear_card.enabled', $enabled ? '1' : '0', 'boolean', Settings::of('clear_card.enabled')['group']);
        AuditLog::log('settings.clear_card', $by, null, null, ['enabled' => $before], ['enabled' => $enabled]);

        return ['ok' => true, 'enabled' => $enabled];
    }

    private function switchedOff(): bool
    {
        return ! $this->clearingEnabled();
    }

    private function switchedOffAnswer(): array
    {
        return $this->refuse(403, 'clearing_disabled', 'Clearing cards is switched off for everyone by an administrator. No card is cleared until it is on again.');
    }
}
