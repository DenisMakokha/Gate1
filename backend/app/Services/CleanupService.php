<?php

namespace App\Services;

use App\Models\Agent;
use App\Models\AuditLog;
use App\Models\Backup;
use App\Models\BackupDrive;
use App\Models\DeviceMediaCopy;
use App\Models\Event;
use App\Models\Media;
use App\Models\SystemSetting;
use App\Models\User;
use App\Support\CleanupPolicy;
use Carbon\Carbon;
use Illuminate\Support\Facades\DB;

/**
 * Cleaning the editors' computers after a meeting closes (07, 6.4; 06, S-19).
 *
 * The server is the one record: it says what a computer may clean, and when, and
 * the computer does it and says what became of each copy. A copy that somebody
 * kept leaves a computer only when its clip is on the server and on a backup disk
 * with the server's hash: said when the copy goes to the computer's trash, and
 * said again before it is purged. A disk lost in between puts the copy back.
 *
 * What an administrator decides is the policy (CleanupPolicy): whether, after
 * how many days, and whether the clips nobody kept go too. For one meeting an
 * administrator may hold the cleanup, with the reason, or start it at once.
 */
class CleanupService
{
    /** Why a copy was cleaned: the meeting closed and the clip is safe elsewhere. */
    public const CLOSED = 'closed';

    /** ... nobody kept the clip: set aside, or still unnamed when the meeting closed. */
    public const UNKEPT = 'unkept';

    /** ... a removal request was approved (6.5): the clip is to be gone everywhere. */
    public const REMOVED = 'removed';

    /** Minutes since its last sign of life that a computer counts as online, as the devices list counts it. */
    private const ONLINE_MINUTES = 2;

    public function __construct(private readonly NotificationService $notifications)
    {
    }

    // ---------------------------------------------------------------- the policy

    public function policy(): array
    {
        return CleanupPolicy::current()->toArray();
    }

    /** The policy as an administrator sets it. Everything is checked before anything is kept. */
    public function savePolicy(User $by, array $settings): array
    {
        $before = $this->policy();

        foreach ($settings as $key => $value) {
            if ($error = CleanupPolicy::error((string) $key, $value)) {
                return ['ok' => false, 'status' => 422, 'error' => 'bad_setting', 'key' => $key, 'message' => $error];
            }
        }

        foreach ($settings as $key => $value) {
            SystemSetting::set("cleanup.{$key}", CleanupPolicy::valueToKeep((string) $key, $value), CleanupPolicy::typeOf((string) $key), 'cleanup');
        }

        $after = $this->policy();
        AuditLog::log('cleanup.settings', $by, null, null, $before, $after);

        return ['ok' => true, 'settings' => $after];
    }

    // ---------------------------------------------------------------- the agent at a desk

    /**
     * Whether this computer holds anything the cleanup could touch: said with every
     * heartbeat, so that a computer asks for the plan only when there may be one.
     */
    public function due(Agent $device): bool
    {
        $mine = DeviceMediaCopy::query()->where('agent_id', $device->id)->whereIn('state', [DeviceMediaCopy::PRESENT, DeviceMediaCopy::RENAMED, DeviceMediaCopy::TRASHED]);

        // A clip removed by a request goes whatever the policy say, in a meeting in progress as in a closed one (6.5)
        if ($mine->clone()->whereHas('media', fn ($query) => $query->whereNotNull('removed_from_storage_at'))->exists()) {
            return true;
        }

        if (! CleanupPolicy::current()->enabled) {
            return false;
        }

        return $mine->clone()->whereHas('event', fn ($query) => $query->where('closeout_state', Event::CLOSEOUT_CLOSED)->orWhere('status', 'archived'))->exists();
    }

    /**
     * What this computer may clean now: copies to move to its trash, copies in its
     * trash to purge, and copies to put back because the clip is no longer safe
     * elsewhere. A held meeting is left alone altogether.
     */
    public function plan(Agent $device): array
    {
        $policy = CleanupPolicy::current();
        $answer = ['enabled' => $policy->enabled, 'trash_folder' => self::trashFolder(), 'meetings' => [], 'trash' => [], 'purge' => [], 'put_back' => []];

        // With the policy off, only the copies of clips removed by a request are looked for: a removal is not undone by a switch or a hold (6.5)
        $copies = DeviceMediaCopy::query()->where('agent_id', $device->id)->whereIn('state', [DeviceMediaCopy::PRESENT, DeviceMediaCopy::RENAMED, DeviceMediaCopy::TRASHED])
            ->where(fn ($query) => $query->whereHas('media', fn ($mine) => $mine->whereNotNull('removed_from_storage_at'))
                ->orWhereHas('event', fn ($mine) => $mine->where('closeout_state', Event::CLOSEOUT_CLOSED)->orWhere('status', 'archived')))
            ->with(['media' => fn ($query) => $query->withTrashed(), 'event'])->orderBy('id')->get();

        if (! $policy->enabled) {
            $copies = $copies->filter(fn (DeviceMediaCopy $copy) => $copy->media?->removed_from_storage_at !== null)->values();
        }

        if ($copies->isEmpty()) {
            return $answer;
        }

        $now = now();
        $starts = [];
        $meetings = [];

        foreach ($copies->map->event->filter()->unique('id') as $meeting) {
            $starts[$meeting->id] = $this->trashFrom($meeting, $policy);
            $meetings[] = ['id' => $meeting->id, 'code' => $meeting->code, 'name' => $meeting->name, 'closed_at' => $meeting->closed_at?->toISOString(), 'trash_from' => $starts[$meeting->id]?->toISOString(), 'purge_after_days' => $policy->purgeAfterDays, 'held' => $meeting->cleanup_held_at !== null];
        }

        $why = $this->reasons($this->factsOf($copies->map->media->filter()), $policy, $this->safeIds($copies->map->media->filter()->pluck('id')->all()));

        foreach ($copies as $copy) {
            $clip = $copy->media;
            $reason = $clip === null ? null : ($why[$clip->id] ?? null);
            $start = $starts[$copy->event_id] ?? null;
            $trashed = $copy->state === DeviceMediaCopy::TRASHED;

            if ($reason === null) {
                // No longer one to clean: a copy in the trash goes back, unless a removal asked for it (6.5), which no policy undoes
                if ($trashed && $copy->cleanup_reason !== self::REMOVED) {
                    $answer['put_back'][] = ['media_id' => $clip?->media_id, 'copy_id' => $copy->id, 'trash_path' => $copy->trash_path, 'path' => $copy->path, 'bytes' => (int) $copy->size_bytes];
                }

                continue;
            }

            if ($trashed) {
                // Purged when its days in the trash are over; a removal's copy at once. A held meeting waits, but not a removal's.
                $purgeAt = $copy->cleanup_reason === self::REMOVED ? Carbon::parse($copy->trashed_at) : Carbon::parse($copy->trashed_at)->addDays($policy->purgeAfterDays);

                if (($reason === self::REMOVED || $start !== null) && $now->gte($purgeAt)) {
                    $answer['purge'][] = ['media_id' => $clip->media_id, 'copy_id' => $copy->id, 'trash_path' => $copy->trash_path, 'bytes' => (int) $copy->size_bytes, 'why' => $reason];
                }

                continue;
            }

            // A removal's copy goes at once whatever the day; any other when the meeting's day has come
            if ($reason !== self::REMOVED && ($start === null || $now->lt($start))) {
                continue;
            }

            $answer['trash'][] = [
                'media_id' => $clip->media_id, 'copy_id' => $copy->id, 'clip_tag' => $clip->clip_tag, 'event_id' => $copy->event_id,
                'filename' => $clip->display_filename ?: ($clip->original_filename ?: $clip->filename), 'path' => $copy->path, 'bytes' => (int) $copy->size_bytes, 'why' => $reason,
                // A removal's copy does not wait in the trash for its days: purged in the same breath
                'purge_at_once' => $reason === self::REMOVED,
            ];
        }

        $answer['meetings'] = $meetings;

        return $answer;
    }

    /**
     * What the computer says became of each copy it was told about. Said again, an
     * item changes nothing. A copy the server finds it may no longer clean is asked
     * back: the answer says `put_back`, and the computer puts it where it was.
     *
     * @return array{answered: array<int, array{media_id: ?string, action: string, ok: bool, state?: string, error?: string, trash_path?: ?string, path?: ?string}>, trashed: int, purged: int, put_back: int, missing: int, failed: int}
     */
    public function report(Agent $device, array $items): array
    {
        $policy = CleanupPolicy::current();
        $ids = array_values(array_filter(array_map(fn ($item) => is_string($item['media_id'] ?? null) ? $item['media_id'] : null, $items)));

        $clips = $ids === [] ? collect() : Media::whereIn('media_id', $ids)->get();
        $copies = $clips->isEmpty() ? collect() : DeviceMediaCopy::query()->where('agent_id', $device->id)->whereIn('media_id', $clips->pluck('id')->all())->with('media')->get()->keyBy(fn (DeviceMediaCopy $copy) => $copy->media?->media_id);
        $why = $this->reasons($this->factsOf($clips), $policy, $this->safeIds($clips->pluck('id')->all()));
        $editor = $device->user;
        $now = now();
        $answered = [];
        $batches = [];

        foreach ($items as $item) {
            $mediaId = is_string($item['media_id'] ?? null) ? $item['media_id'] : null;
            $copy = $mediaId !== null ? ($copies->get($mediaId) ?? null) : null;
            $action = (string) ($item['action'] ?? '');

            if ($copy === null) {
                $answered[] = ['media_id' => $mediaId, 'action' => $action, 'ok' => false, 'error' => 'clip_not_here'];
                continue;
            }

            $clip = $copy->media;
            $reason = $why[$clip->id] ?? null;
            $onComputer = in_array($copy->state, [DeviceMediaCopy::PRESENT, DeviceMediaCopy::RENAMED], true);
            $back = ['media_id' => $mediaId, 'ok' => false, 'error' => 'keep_it', 'action' => 'put_back', 'trash_path' => $copy->trash_path ?: (string) ($item['trash_path'] ?? ''), 'path' => $copy->path];

            // The record of where the copy is now, as the computer says, before anything is asked of it
            if ($action === 'trashed' && $onComputer && is_string($item['trash_path'] ?? null) && $item['trash_path'] !== '') {
                $copy->forceFill(['state' => DeviceMediaCopy::TRASHED, 'trash_path' => $item['trash_path'], 'trashed_at' => $now, 'cleanup_reason' => $reason, 'last_seen_at' => $now])->save();
                $back['trash_path'] = $item['trash_path'];
            }

            // The rule of Gate 6, said again at the computer's word: what is not safe elsewhere is not cleaned, and what was moved goes back
            if (in_array($action, ['trashed', 'purged'], true) && $reason === null) {
                $answered[] = $back + ['action' => 'put_back'];
                continue;
            }

            $state = $copy->state;

            switch ($action) {
                case 'trashed':
                    // Said again (a report retried): it stands, and nothing is written twice
                    if (! $onComputer) {
                        $answered[] = ['media_id' => $mediaId, 'action' => $action, 'ok' => true, 'state' => $state];
                        break;
                    }

                    $batches['trashed'][] = $mediaId;
                    $answered[] = ['media_id' => $mediaId, 'action' => $action, 'ok' => true, 'state' => DeviceMediaCopy::TRASHED];
                    break;

                case 'purged':
                    if ($state === DeviceMediaCopy::PURGED) {
                        $answered[] = ['media_id' => $mediaId, 'action' => $action, 'ok' => true, 'state' => $state];
                        break;
                    }

                    if ($copy->state !== DeviceMediaCopy::TRASHED) {
                        $answered[] = ['media_id' => $mediaId, 'action' => $action, 'ok' => false, 'error' => 'not_in_trash', 'state' => $state];
                        break;
                    }

                    // Not before its days in the trash are over, unless a removal asked for it
                    $purgeAt = $copy->cleanup_reason === self::REMOVED || $copy->trashed_at === null ? $now : Carbon::parse($copy->trashed_at)->addDays($policy->purgeAfterDays);

                    if ($now->lt($purgeAt)) {
                        $answered[] = ['media_id' => $mediaId, 'action' => $action, 'ok' => false, 'error' => 'too_soon', 'state' => $state, 'purge_at' => $purgeAt->toISOString()];
                        break;
                    }

                    $copy->forceFill(['state' => DeviceMediaCopy::PURGED, 'purged_at' => $now, 'trash_path' => null])->save();
                    $clip->forceFill(['deleted_locally_at' => $clip->deleted_locally_at ?? $now])->save();
                    $batches['purged'][] = $mediaId;
                    $answered[] = ['media_id' => $mediaId, 'action' => $action, 'ok' => true, 'state' => DeviceMediaCopy::PURGED];
                    break;

                case 'put_back':
                    if ($onComputer) {
                        $answered[] = ['media_id' => $mediaId, 'action' => $action, 'ok' => true, 'state' => $state];
                        break;
                    }

                    if ($copy->state !== DeviceMediaCopy::TRASHED) {
                        $answered[] = ['media_id' => $mediaId, 'action' => $action, 'ok' => false, 'error' => 'not_in_trash', 'state' => $state];
                        break;
                    }

                    $copy->forceFill(['state' => (int) $copy->rename_count > 0 ? DeviceMediaCopy::RENAMED : DeviceMediaCopy::PRESENT, 'trash_path' => null, 'trashed_at' => null, 'cleanup_reason' => null, 'last_seen_at' => $now])->save();
                    $batches['put_back'][] = $mediaId;
                    $answered[] = ['media_id' => $mediaId, 'action' => $action, 'ok' => true, 'state' => $copy->state];
                    break;

                case 'missing':
                    // Not on the computer when the cleanup came for it: gone by a hand, as the watcher would have said
                    if (! $onComputer) {
                        $answered[] = ['media_id' => $mediaId, 'action' => $action, 'ok' => false, 'error' => 'not_on_computer', 'state' => $state];
                        break;
                    }

                    $copy->forceFill(['state' => DeviceMediaCopy::MISSING, 'last_seen_at' => $now])->save();
                    $clip->forceFill(['deleted_locally_at' => $clip->deleted_locally_at ?? $now])->save();
                    $batches['missing'][] = $mediaId;
                    $answered[] = ['media_id' => $mediaId, 'action' => $action, 'ok' => true, 'state' => DeviceMediaCopy::MISSING];
                    break;

                default:
                    // `failed`, with what went wrong: the copy stays as it is, and the next plan asks again
                    $answered[] = ['media_id' => $mediaId, 'action' => $action, 'ok' => false, 'error' => (string) ($item['error'] ?? 'failed'), 'state' => $state];
            }
        }

        foreach ($batches as $action => $mediaIds) {
            AuditLog::log('media.copy_'.$action, $editor, 'Agent', $device->id, null, ['clips' => array_values(array_unique($mediaIds)), 'count' => count($mediaIds)]);
        }

        return [
            'answered' => $answered,
            'trashed' => count($batches['trashed'] ?? []),
            'purged' => count($batches['purged'] ?? []),
            'put_back' => count($batches['put_back'] ?? []),
            'missing' => count($batches['missing'] ?? []),
            'failed' => count(array_filter($answered, fn (array $one) => $one['action'] === 'failed')),
        ];
    }

    // ---------------------------------------------------------------- the board

    /**
     * Every meeting whose clips are on computers, closed or in progress: what is on
     * the computers, in their trash, purged, gone by a hand, and kept back because
     * the clip is not safe elsewhere; per computer; and when its cleanup runs.
     */
    public function board(?Event $only = null): array
    {
        $policy = CleanupPolicy::current();
        $now = now();

        $rows = $this->rowsOf($only);
        $meetings = Event::query()->whereIn('id', $rows->pluck('event_id')->unique()->all())->get()->keyBy('id');
        $byMeeting = $this->computersOf($rows, $policy, $now);

        $cards = [];

        foreach ($meetings as $id => $meeting) {
            $cards[] = $this->describe($meeting, $policy, $byMeeting[$id] ?? [], $now);
        }

        // The meetings in progress first, newest first; then the closed ones, the one cleaned now first
        usort($cards, fn (array $a, array $b) => [$b['in_progress'] ? 1 : 0, $b['closed_at'] ?? ''] <=> [$a['in_progress'] ? 1 : 0, $a['closed_at'] ?? '']);

        return ['policy' => $policy->toArray(), 'trash_folder' => self::trashFolder(), 'meetings' => $cards, 'updated_at' => $now->toISOString()];
    }

    /** One meeting's computers, as the board counts them: the board of that meeting alone. */
    public function computersOfMeeting(Event $meeting): array
    {
        $policy = CleanupPolicy::current();

        return $this->computersOf($this->rowsOf($meeting), $policy, now())[$meeting->id] ?? [];
    }

    /**
     * One row per computer per meeting that holds copies of it: how many are on the
     * computer, in its trash, purged, and gone by a hand, with their bytes. A meeting
     * in progress is among them, so that the board can say what is still to come.
     */
    private function rowsOf(?Event $only)
    {
        $on = [DeviceMediaCopy::PRESENT, DeviceMediaCopy::RENAMED];

        return DB::table('device_media_copies as c')
            ->join('media as m', 'm.id', '=', 'c.media_id')
            ->join('events as e', 'e.id', '=', 'c.event_id')
            ->leftJoin('users as u', 'u.id', '=', 'c.editor_id')
            ->leftJoin('agents as a', 'a.id', '=', 'c.agent_id')
            ->whereNull('e.deleted_at')
            ->whereNull('m.deleted_at')
            ->where(fn ($query) => $query->whereIn('e.status', ['active', 'archived'])->orWhere('e.closeout_state', Event::CLOSEOUT_CLOSED))
            ->when($only !== null, fn ($query) => $query->where('e.id', $only->id))
            ->groupBy('c.event_id', 'c.agent_id', 'c.editor_id', 'u.name', 'a.device_name', 'a.last_seen_at')
            ->selectRaw('c.event_id, c.agent_id, c.editor_id, u.name as editor_name, a.device_name, a.last_seen_at,
                count(*) FILTER (WHERE c.state IN (?, ?)) AS on_computer,
                coalesce(sum(c.size_bytes) FILTER (WHERE c.state IN (?, ?)), 0) AS on_computer_bytes,
                count(*) FILTER (WHERE c.state = ?) AS in_trash,
                coalesce(sum(c.size_bytes) FILTER (WHERE c.state = ?), 0) AS in_trash_bytes,
                count(*) FILTER (WHERE c.state = ?) AS purged,
                coalesce(sum(c.size_bytes) FILTER (WHERE c.state = ?), 0) AS purged_bytes,
                count(*) FILTER (WHERE c.state IN (?, ?)) AS gone',
                [...$on, ...$on, DeviceMediaCopy::TRASHED, DeviceMediaCopy::TRASHED, DeviceMediaCopy::PURGED, DeviceMediaCopy::PURGED, DeviceMediaCopy::DELETED_BY_USER, DeviceMediaCopy::MISSING])
            ->orderBy('c.event_id')->orderBy('u.name')->get();
    }

    /** The rows as the board shows them, by meeting; among the copies on each computer, those that may be cleaned. */
    private function computersOf($rows, CleanupPolicy $policy, Carbon $now): array
    {
        $toClean = $this->countToClean($rows->pluck('event_id')->unique()->values()->all(), $policy);
        $byMeeting = [];

        foreach ($rows as $row) {
            $mine = $toClean[$row->event_id][$row->agent_id] ?? ['clips' => 0, 'bytes' => 0];

            $byMeeting[$row->event_id][] = [
                'agent_id' => $row->agent_id,
                'editor_id' => $row->editor_id,
                'editor' => $row->editor_name ?? 'An editor',
                'computer' => $row->device_name ?? 'A computer',
                'online' => $row->last_seen_at !== null && Carbon::parse($row->last_seen_at)->gt($now->copy()->subMinutes(self::ONLINE_MINUTES)),
                'last_seen_at' => $row->last_seen_at !== null ? Carbon::parse($row->last_seen_at)->toISOString() : null,
                'on_computer' => (int) $row->on_computer,
                'on_computer_bytes' => (int) $row->on_computer_bytes,
                'to_clean' => $mine['clips'],
                'to_clean_bytes' => $mine['bytes'],
                'kept_back' => max(0, (int) $row->on_computer - $mine['clips']),
                'in_trash' => (int) $row->in_trash,
                'in_trash_bytes' => (int) $row->in_trash_bytes,
                'purged' => (int) $row->purged,
                'purged_bytes' => (int) $row->purged_bytes,
                'gone' => (int) $row->gone,
            ];
        }

        return $byMeeting;
    }

    // ---------------------------------------------------------------- what an administrator does about one meeting

    /** The cleanup of a closed meeting waits, from now, until it is released. */
    public function hold(User $by, Event $meeting, ?string $reason): array
    {
        if (! $this->closed($meeting)) {
            return $this->refuse(409, 'meeting_open', 'A meeting still in progress has no cleanup to hold.');
        }

        $reason = trim((string) $reason);

        if ($reason === '') {
            return $this->refuse(422, 'reason_required', 'Say why the cleanup waits.');
        }

        $meeting->forceFill(['cleanup_held_at' => now(), 'cleanup_held_by' => $by->id, 'cleanup_hold_reason' => $reason])->save();
        AuditLog::log('meeting.cleanup_held', $by, 'Event', $meeting->id, null, ['reason' => $reason], $reason);

        return ['ok' => true, 'meeting' => $this->cardOf($meeting->fresh())];
    }

    public function release(User $by, Event $meeting): array
    {
        if ($meeting->cleanup_held_at === null) {
            return $this->refuse(409, 'not_held', 'The cleanup of this meeting is not held.');
        }

        $was = ['at' => $meeting->cleanup_held_at?->toISOString(), 'by' => $meeting->cleanup_held_by, 'reason' => $meeting->cleanup_hold_reason];
        $meeting->forceFill(['cleanup_held_at' => null, 'cleanup_held_by' => null, 'cleanup_hold_reason' => null])->save();
        AuditLog::log('meeting.cleanup_released', $by, 'Event', $meeting->id, $was);

        return ['ok' => true, 'meeting' => $this->cardOf($meeting->fresh())];
    }

    /** The cleanup of a closed meeting starts today instead of on its day. */
    public function startNow(User $by, Event $meeting): array
    {
        if (! $this->closed($meeting)) {
            return $this->refuse(409, 'meeting_open', 'A meeting still in progress has no cleanup to start.');
        }

        if ($meeting->cleanup_held_at !== null) {
            return $this->refuse(409, 'held', 'The cleanup of this meeting is held. Release it first.');
        }

        if ($meeting->cleanup_started_at !== null) {
            return $this->refuse(409, 'already_started', 'The cleanup of this meeting was started already.');
        }

        $meeting->forceFill(['cleanup_started_at' => now()])->save();
        AuditLog::log('meeting.cleanup_started', $by, 'Event', $meeting->id, null, ['was_due' => $this->trashFrom($meeting, CleanupPolicy::current())?->toISOString()]);

        return ['ok' => true, 'meeting' => $this->cardOf($meeting->fresh())];
    }

    /** One meeting as the board shows it, with its computers. */
    public function cardOf(Event $meeting): array
    {
        return $this->board($meeting)['meetings'][0] ?? $this->describe($meeting, CleanupPolicy::current());
    }

    // ---------------------------------------------------------------- the clock

    /**
     * Run by the clock: a meeting whose cleanup begins today is said once to the
     * administrators and the coordinator, and one whose computers are clean is said
     * done once. Each is an audit row as well as a note.
     *
     * @return array{announced: int, finished: int}
     */
    public function sweep(): array
    {
        $policy = CleanupPolicy::current();
        $now = now();

        if (! $policy->enabled) {
            return ['announced' => 0, 'finished' => 0];
        }

        $meetings = Event::query()->where(fn ($query) => $query->where('closeout_state', Event::CLOSEOUT_CLOSED)->orWhere('status', 'archived'))
            ->where(fn ($query) => $query->whereNull('cleanup_announced_at')->orWhereNull('cleanup_finished_at'))
            ->whereExists(fn ($query) => $query->selectRaw('1')->from('device_media_copies as c')->whereColumn('c.event_id', 'events.id')->whereIn('c.state', [DeviceMediaCopy::PRESENT, DeviceMediaCopy::RENAMED, DeviceMediaCopy::TRASHED, DeviceMediaCopy::PURGED]))
            ->orderBy('id')->get();

        $told = $this->peopleToTell();
        $count = ['announced' => 0, 'finished' => 0];

        foreach ($meetings as $meeting) {
            $card = $this->describe($meeting, $policy, $this->computersOfMeeting($meeting), $now);

            if ($card['state'] === 'cleaning' && $meeting->cleanup_announced_at === null) {
                $meeting->forceFill(['cleanup_announced_at' => $now])->save();
                AuditLog::log('meeting.cleanup_announced', null, 'Event', $meeting->id, null, ['computers' => $card['with_copies'], 'to_clean' => $card['to_clean'], 'bytes' => $card['to_clean_bytes']]);
                $body = "{$card['with_copies']} computer".($card['with_copies'] === 1 ? '' : 's').' still hold'.($card['computers'] === 1 ? 's' : '')." {$card['to_clean']} clip".($card['to_clean'] === 1 ? '' : 's').". They go to each computer\'s trash and are purged after {$policy->purgeAfterDays} days.";

                foreach ($told as $person) {
                    $this->notifications->tell($person, 'cleanup', 'info', "Local cleanup of {$meeting->name} starts today", $body, ['cleanup' => true, 'event_id' => $meeting->id]);
                }

                $count['announced']++;
            }

            if (in_array($card['state'], ['done', 'nothing'], true) && $meeting->cleanup_finished_at === null && $meeting->cleanup_announced_at !== null) {
                $meeting->forceFill(['cleanup_finished_at' => $now])->save();
                AuditLog::log('meeting.cleanup_finished', null, 'Event', $meeting->id, null, ['purged' => $card['purged'], 'bytes' => $card['purged_bytes'], 'kept_back' => $card['kept_back']]);

                foreach ($told as $person) {
                    $this->notifications->tell($person, 'cleanup', 'info', "Local cleanup of {$meeting->name} is done", "{$card['purged']} clip".($card['purged'] === 1 ? ' is' : 's are')." purged from the computers.".($card['kept_back'] > 0 ? " {$card['kept_back']} kept back: not on a backup disk." : ''), ['cleanup' => true, 'event_id' => $meeting->id]);
                }

                $count['finished']++;
            }
        }

        return $count;
    }

    // ---------------------------------------------------------------- the counting

    /** Where the copies of a closed meeting go on a computer: the trash, under the working folder. */
    public static function trashFolder(): string
    {
        return 'Gate 1 Trash';
    }

    private function closed(Event $meeting): bool
    {
        return $meeting->closeout_state === Event::CLOSEOUT_CLOSED || $meeting->status === 'archived';
    }

    /** When a closed meeting's copies may go to the trash: the closing plus the policy's days, or the day an administrator started it; null while held. */
    private function trashFrom(Event $meeting, CleanupPolicy $policy): ?Carbon
    {
        if ($meeting->cleanup_held_at !== null) {
            return null;
        }

        $closed = $meeting->closed_at ?? ($meeting->end_date?->endOfDay() ?? $meeting->updated_at);
        $from = $closed->copy()->addDays($policy->trashAfterDays);

        if ($meeting->cleanup_started_at !== null) {
            $from = $from->min($meeting->cleanup_started_at);
        }

        return $from;
    }

    /** The clips as the reasons are read from: plain values, by id. @param \Illuminate\Support\Collection<int, Media> $clips */
    private function factsOf($clips): array
    {
        return $clips->mapWithKeys(fn (Media $clip) => [$clip->id => ['storage_state' => $clip->storage_state, 'tag_status' => $clip->tag_status, 'removed' => $clip->removed_from_storage_at !== null]])->all();
    }

    /** The clips with a copy on a backup disk in service whose hash is the server's. @param int[] $ids */
    private function safeIds(array $ids): array
    {
        if ($ids === []) {
            return [];
        }

        $inService = BackupDrive::query()->get()->filter(fn (BackupDrive $drive) => $drive->inService())->pluck('id')->all();

        if ($inService === []) {
            return [];
        }

        return Backup::query()->whereIn('media_id', $ids)->where('is_verified', true)->whereIn('backup_drive_id', $inService)->distinct()->pluck('media_id')->map(fn ($id) => (int) $id)->flip()->all();
    }

    /**
     * Why each clip's copies may be cleaned, or null when they may not: a clip somebody
     * kept only when it is on the server and on a disk; one nobody kept when the policy
     * says so; one a removal asked for, always.
     *
     * @param array<int, array{storage_state: ?string, tag_status: ?string, removed: bool}> $facts
     * @param array<int, true> $safe
     * @return array<int, string|null>
     */
    private function reasons(array $facts, CleanupPolicy $policy, array $safe): array
    {
        $why = [];

        foreach ($facts as $id => $fact) {
            $why[$id] = $fact['removed'] ? self::REMOVED
                : (($fact['storage_state'] ?? null) === Media::STORAGE_STORED && isset($safe[$id]) ? self::CLOSED
                    : ($policy->unkept && in_array($fact['tag_status'] ?? null, [Media::TAG_DISCARDED, Media::TAG_PENDING], true) ? self::UNKEPT : null));
        }

        return $why;
    }

    /**
     * Of the copies on computers in each meeting, those that may be cleaned: clips and
     * bytes, per computer. Read in batches, since a full meeting is tens of thousands.
     *
     * @return array<int, array<int, array{clips: int, bytes: int}>>
     */
    private function countToClean(array $eventIds, CleanupPolicy $policy): array
    {
        $count = [];
        $safe = $this->safeIdsOfMeetings($eventIds);

        $rows = DB::table('device_media_copies as c')->join('media as m', 'm.id', '=', 'c.media_id')->join('events as e', 'e.id', '=', 'c.event_id')
            ->whereIn('c.event_id', $eventIds)->whereIn('c.state', [DeviceMediaCopy::PRESENT, DeviceMediaCopy::RENAMED])->whereNull('m.deleted_at')->whereNull('e.deleted_at')
            ->select('c.event_id', 'c.agent_id', 'c.size_bytes', 'm.id', 'm.storage_state', 'm.tag_status', 'm.removed_from_storage_at')->orderBy('c.id')->lazy(2000);

        foreach ($rows as $row) {
            $why = $this->reasons([(int) $row->id => ['storage_state' => $row->storage_state, 'tag_status' => $row->tag_status, 'removed' => $row->removed_from_storage_at !== null]], $policy, $safe)[(int) $row->id] ?? null;

            if ($why === null) {
                continue;
            }

            $mine = &$count[(int) $row->event_id][(int) $row->agent_id];
            $mine ??= ['clips' => 0, 'bytes' => 0];
            $mine['clips']++;
            $mine['bytes'] += (int) $row->size_bytes;
            unset($mine);
        }

        return $count;
    }

    /** Like safeIds, for every clip of these meetings. @param int[] $eventIds */
    private function safeIdsOfMeetings(array $eventIds): array
    {
        if ($eventIds === []) {
            return [];
        }

        $inService = BackupDrive::query()->get()->filter(fn (BackupDrive $drive) => $drive->inService())->pluck('id')->all();

        if ($inService === []) {
            return [];
        }

        return DB::table('backups')->join('media', 'media.id', '=', 'backups.media_id')->whereIn('media.event_id', $eventIds)->where('backups.is_verified', true)->whereIn('backups.backup_drive_id', $inService)
            ->distinct()->pluck('backups.media_id')->map(fn ($id) => (int) $id)->flip()->all();
    }

    /** One meeting as the board shows it: its numbers over its computers, and when its cleanup runs. @param array<int, array<string, mixed>> $computers */
    public function describe(Event $meeting, CleanupPolicy $policy, array $computers = [], ?Carbon $now = null): array
    {
        $now ??= now();
        $sum = fn (string $key) => (int) array_sum(array_column($computers, $key));
        $inProgress = ! $this->closed($meeting);
        $from = $inProgress ? null : $this->trashFrom($meeting, $policy);
        $held = $meeting->cleanup_held_at !== null;

        $toClean = $sum('to_clean');
        $inTrash = $sum('in_trash');
        $purged = $sum('purged');
        $withCopies = count(array_filter($computers, fn (array $one) => $one['on_computer'] > 0 || $one['in_trash'] > 0));

        $purgeFrom = null;

        if ($inTrash > 0) {
            $purgeFrom = $this->firstPurge($meeting, $policy);
        } elseif ($from !== null && $toClean > 0) {
            $purgeFrom = $from->copy()->addDays($policy->purgeAfterDays);
        }

        $state = 'disabled';

        if ($policy->enabled) {
            if ($inProgress) {
                $state = 'open';
            } elseif ($held) {
                $state = 'held';
            } elseif ($toClean === 0 && $inTrash === 0) {
                $state = $purged === 0 ? 'nothing' : 'done';
            } elseif ($from !== null && $now->gte($from)) {
                $state = 'cleaning';
            } else {
                $state = 'waiting';
            }
        }

        return [
            'id' => $meeting->id,
            'code' => $meeting->code,
            'name' => $meeting->name,
            'in_progress' => $inProgress,
            'closed_at' => $meeting->closed_at?->toISOString(),
            'state' => $state,
            'trash_from' => $from?->toISOString(),
            'purge_from' => $purgeFrom?->toISOString(),
            'purge_after_days' => $policy->purgeAfterDays,
            'held' => $held ? ['at' => $meeting->cleanup_held_at?->toISOString(), 'by' => $meeting->cleanupHeldBy?->name, 'reason' => $meeting->cleanup_hold_reason] : null,
            'started_at' => $meeting->cleanup_started_at?->toISOString(),
            'announced_at' => $meeting->cleanup_announced_at?->toISOString(),
            'finished_at' => $meeting->cleanup_finished_at?->toISOString(),
            'with_copies' => $withCopies,
            'computers' => array_values($computers),
            'to_clean' => $toClean,
            'to_clean_bytes' => $sum('to_clean_bytes'),
            'kept_back' => $sum('kept_back'),
            'on_computer' => $sum('on_computer'),
            'on_computer_bytes' => $sum('on_computer_bytes'),
            'in_trash' => $inTrash,
            'in_trash_bytes' => $sum('in_trash_bytes'),
            'purged' => $purged,
            'purged_bytes' => $sum('purged_bytes'),
            'gone' => $sum('gone'),
            'may_hold' => ! $inProgress && ! $held,
            'may_release' => $held,
            'may_start' => ! $inProgress && ! $held && $meeting->cleanup_started_at === null && $from !== null && $now->lt($from),
        ];
    }

    /** The earliest a copy in the trash is purged: the first one's days in the trash. */
    private function firstPurge(Event $meeting, CleanupPolicy $policy): ?Carbon
    {
        $first = DeviceMediaCopy::query()->where('event_id', $meeting->id)->where('state', DeviceMediaCopy::TRASHED)->min('trashed_at');

        return $first === null ? null : Carbon::parse($first)->addDays($policy->purgeAfterDays);
    }

    private function peopleToTell(): array
    {
        return User::query()->whereHas('roles', fn ($query) => $query->whereIn('slug', ['admin', 'team-lead']))->whereNull('deleted_at')->orderBy('users.id')->get()->all();
    }

    private function refuse(int $status, string $error, string $message): array
    {
        return ['ok' => false, 'status' => $status, 'error' => $error, 'message' => $message];
    }
}
