<?php

namespace App\Services;

use App\Models\AuditLog;
use App\Models\CustodyEvent;
use App\Models\Issue;
use App\Models\MeetingSignoff;
use App\Models\Media;
use App\Models\Shift;
use App\Models\User;
use Carbon\Carbon;
use Illuminate\Support\Collection;

/**
 * What happened in a meeting, a day at a time, read from the server's own records when it is
 * asked and never written for it, so it cannot disagree with what happened (05, section 4: the
 * feed "fed by custody events and audit rows"). The movements of the cards are the custody
 * events; the rest is the record's rows for the shifts, the issues and the meeting's steps.
 * Until 30 December 2026 the page read the activity_feed table, which nothing ever wrote to.
 */
class ActivityService
{
    /** The kinds the page offers, and the record's actions in each; a clip's own naming, upload and watching are not here */
    public const ACTIONS = [
        'issues' => ['issue.report', 'issue.acknowledge', 'issue.escalate', 'issue.resolve'],
        'shifts' => ['shift.made', 'shift.changed', 'shift.removed', 'shift.checked_in', 'shift.checked_out'],
        'meeting' => [
            'event.activate', 'event.auto_complete', 'event.complete',
            'meeting.closeout_started', 'meeting.signoff_signed', 'meeting.signoff_exempt', 'meeting.closed',
            'meeting.cleanup_held', 'meeting.cleanup_released', 'meeting.cleanup_started', 'meeting.cleanup_finished',
            'oversight.nudge', 'settings.clear_card', 'media.deleted_locally', 'media.upload_failed',
        ],
    ];

    /** The meeting's own steps, everyone's to read whoever took them */
    private const EVERYONES = [
        'event.activate', 'event.auto_complete', 'event.complete', 'meeting.closeout_started', 'meeting.closed',
        'meeting.cleanup_held', 'meeting.cleanup_released', 'meeting.cleanup_started', 'meeting.cleanup_finished', 'settings.clear_card',
    ];

    /** A day is read whole and then cut into pages; no meeting makes this many of these in a day */
    private const DAY_CAP = 5000;

    private const ISSUE_WORDS = [
        'no_audio' => 'no sound', 'low_audio' => 'low sound', 'blurry' => 'blurry', 'shaky' => 'shaky',
        'cut_interview' => 'a cut interview', 'filename_error' => 'a wrong file name', 'duplicate' => 'a duplicate', 'other' => 'something else',
    ];

    /**
     * The day's entries for one reader, the newest first, a page at a time.
     *
     * @param  string  $day  Y-m-d
     * @param  string|null  $kind  cards, issues, shifts or meeting; every kind when null
     * @param  string|null  $before  the cursor of the last entry shown, as the answer gives it
     */
    public function read(User $reader, int $eventId, string $day, ?string $kind, ?string $before, int $limit): array
    {
        $from = Carbon::parse($day)->startOfDay();
        $to = $from->copy()->addDay();
        // Whose rows the reader sees: null reads everyone's; a group leader reads their own and their editors'
        $people = $this->peopleSeenBy($reader);

        $entries = $this->cardEntries($eventId, $from, $to, $people)
            ->concat($this->recordEntries($eventId, $from, $to, $people))
            ->sort(fn ($a, $b) => $this->newer($b, $a) ? 1 : -1)
            ->values();

        $counts = ['cards' => 0, 'issues' => 0, 'shifts' => 0, 'meeting' => 0];
        foreach ($entries as $one) {
            $counts[$one['kind']]++;
        }

        $page = $entries
            ->when($kind !== null, fn ($q) => $q->where('kind', $kind))
            ->when($before !== null, fn ($q) => $q->filter(fn ($one) => $this->olderThan($one, $before)))
            ->take($limit + 1);

        return [
            'day' => $day,
            'counts' => $counts + ['all' => $entries->count()],
            'activities' => $page->take($limit)->map(fn ($one) => $this->tell($one))->values(),
            'more' => $page->count() > $limit,
        ];
    }

    /** Whoever looks after the meeting reads everyone's rows; a group leader their own and the editors of the groups they lead */
    private function peopleSeenBy(User $reader): ?array
    {
        if ($reader->hasOperationalAccess()) {
            return null;
        }

        return User::whereHas('groups', fn ($q) => $q->whereIn('groups.id', $reader->ledGroups()->pluck('id')))
            ->pluck('id')->push($reader->id)->unique()->values()->all();
    }

    // The cards

    private function cardEntries(int $eventId, Carbon $from, Carbon $to, ?array $people): Collection
    {
        return CustodyEvent::with(['sdCard:id,sd_label,camera_number', 'user:id,name'])
            ->where('event_id', $eventId)
            ->where('created_at', '>=', $from)
            ->where('created_at', '<', $to)
            ->when($people !== null, fn ($q) => $q->whereIn('user_id', $people))
            ->orderByDesc('id')
            ->limit(self::DAY_CAP)
            ->get()
            ->map(fn (CustodyEvent $event) => [
                'id' => 'c'.$event->id,
                'at' => $event->created_at,
                'kind' => 'cards',
                'action' => $event->type,
                'who' => $event->user ? ['id' => $event->user->id, 'name' => $event->user->name] : null,
                'about' => $this->cardName($event),
                'sentence' => $this->cardSentence($event),
            ]);
    }

    private function cardName(CustodyEvent $event): string
    {
        $label = $event->sdCard?->sd_label ?? 'a card';
        $camera = $event->sdCard?->camera_number;

        return $camera !== null ? "{$label}, camera {$camera}" : $label;
    }

    /** What was done with the card, said after the name of who did it */
    private function cardSentence(CustodyEvent $event): string
    {
        $card = $this->cardName($event);
        $clips = $event->files_count;

        return match ($event->type) {
            CustodyEvent::REGISTERED => "{$card} seen for the first time",
            CustodyEvent::RECEIVED, CustodyEvent::RELINKED => "{$card} seen again",
            CustodyEvent::COPY_STARTED => "started a copy from {$card}".($clips !== null ? ": {$clips} clips" : ''),
            CustodyEvent::COPY_PAUSED => "paused the copy from {$card}",
            CustodyEvent::COPY_RESUMED => "went on with the copy from {$card}",
            CustodyEvent::COPY_CANCELLED => "stopped the copy from {$card}".($clips !== null ? ": {$clips} clips safe" : ''),
            CustodyEvent::COPY_COMPLETED => "finished the copy from {$card}".($clips !== null ? ": {$clips} clips" : ''),
            CustodyEvent::PARTIAL => "took {$card} out before the copy was done".($clips !== null ? ": {$clips} clips safe" : ''),
            CustodyEvent::VERIFIED => "{$card} read back",
            CustodyEvent::CLEAR_READY => "{$card} ready to be cleared".($clips !== null ? ": {$clips} clips" : ''),
            CustodyEvent::CLEARED => "cleared {$card}".($clips !== null ? ": {$clips} clips" : ''),
            CustodyEvent::REMOVED => "took {$card} out",
            CustodyEvent::QUARANTINED => "put {$card} aside",
            CustodyEvent::LOST => "marked {$card} lost",
            default => $event->type,
        };
    }

    // The record

    private function recordEntries(int $eventId, Carbon $from, Carbon $to, ?array $people): Collection
    {
        $rows = AuditLog::with('user:id,name')
            ->whereIn('action', collect(self::ACTIONS)->flatten()->all())
            ->where('created_at', '>=', $from)
            ->where('created_at', '<', $to)
            ->orderByDesc('id')
            ->limit(self::DAY_CAP)
            ->get();

        // What the day's rows are about, read once
        $ids = fn (string $type) => $rows->where('target_type', $type)->pluck('target_id')->filter()->unique()->values();
        $shifts = Shift::with('user:id,name')->whereIn('id', $ids('Shift'))->get()->keyBy('id');
        $issues = Issue::with('media:id,filename,original_filename,event_id,editor_id')->whereIn('id', $ids('Issue'))->get()->keyBy('id');
        $clips = Media::whereIn('id', $ids('Media'))->get(['id', 'filename', 'original_filename', 'event_id', 'editor_id'])->keyBy('id');
        $signoffs = MeetingSignoff::with('editor:id,name')->whereIn('id', $ids('MeetingSignoff'))->get()->keyBy('id');
        $nudged = User::whereIn('id', $ids('User'))->get(['id', 'name'])->keyBy('id');

        $kindOf = collect(self::ACTIONS)->mapWithKeys(fn ($actions, $kind) => array_fill_keys($actions, $kind))->all();

        return $rows
            ->filter(fn ($row) => $this->inTheMeeting($row, $eventId, $shifts, $issues, $clips, $signoffs))
            ->when($people !== null, fn ($q) => $q->filter(fn ($row) => $this->isTheirs($row, $people, $shifts, $issues, $clips, $signoffs, $nudged)))
            ->map(fn ($row) => [
                'id' => 'a'.$row->id,
                'at' => $row->created_at,
                'kind' => $kindOf[$row->action],
                'action' => $row->action,
                'who' => $row->user ? ['id' => $row->user->id, 'name' => $row->user->name] : null,
                'about' => $this->aboutOf($row, $issues, $clips, $shifts),
                'sentence' => $this->recordSentence($row, $shifts, $issues, $clips, $signoffs, $nudged),
            ]);
    }

    /** The record has no meeting on its rows: a row is the meeting's when what it is about is */
    private function inTheMeeting(AuditLog $row, int $eventId, Collection $shifts, Collection $issues, Collection $clips, Collection $signoffs): bool
    {
        return match ($row->target_type) {
            'Event' => (int) $row->target_id === $eventId,
            'Shift' => $this->shiftEvent($row, $shifts) === $eventId,
            'Issue' => $issues->get($row->target_id)?->media?->event_id === $eventId,
            'Media' => $clips->get($row->target_id)?->event_id === $eventId,
            'MeetingSignoff' => $signoffs->get($row->target_id)?->event_id === $eventId,
            'User' => (int) ($row->new_values['event_id'] ?? 0) === $eventId,
            default => in_array($row->action, self::EVERYONES, true),
        };
    }

    /** A group leader's rows: their own, their editors', and the meeting's own steps */
    private function isTheirs(AuditLog $row, array $people, Collection $shifts, Collection $issues, Collection $clips, Collection $signoffs, Collection $nudged): bool
    {
        if (in_array($row->action, self::EVERYONES, true) || in_array($row->user_id, $people, true)) {
            return true;
        }

        return match ($row->target_type) {
            'Shift' => in_array($this->shiftWhose($row, $shifts), $people, true),
            'Issue' => in_array($issues->get($row->target_id)?->media?->editor_id, $people, true),
            'Media' => in_array($clips->get($row->target_id)?->editor_id, $people, true),
            'MeetingSignoff' => in_array($signoffs->get($row->target_id)?->editor_id, $people, true),
            'User' => $nudged->has($row->target_id) && in_array((int) $row->target_id, $people, true),
            default => false,
        };
    }

    /** The shift a row is about, as the record kept it: the shift itself while it stands, its fields when it was removed */
    private function shiftValues(AuditLog $row, Collection $shifts): array
    {
        if ($shifts->has($row->target_id)) {
            $shift = $shifts->get($row->target_id);

            return ['event_id' => $shift->event_id, 'user_id' => $shift->user_id, 'user_name' => $shift->user?->name, 'shift_date' => $shift->shift_date?->toDateString(), 'start_time' => $shift->start_time?->format('H:i'), 'end_time' => $shift->end_time?->format('H:i')];
        }

        // A shift made or changed keeps its fields in the new values; one removed, in the old
        $kept = $row->new_values ?? [];

        return ($kept['user_id'] ?? null) !== null ? $kept : ($row->old_values ?? []);
    }

    private function shiftEvent(AuditLog $row, Collection $shifts): int
    {
        return (int) ($this->shiftValues($row, $shifts)['event_id'] ?? 0);
    }

    private function shiftWhose(AuditLog $row, Collection $shifts): int
    {
        return (int) ($this->shiftValues($row, $shifts)['user_id'] ?? 0);
    }

    private function aboutOf(AuditLog $row, Collection $issues, Collection $clips, Collection $shifts): ?string
    {
        return match ($row->target_type) {
            'Issue' => $issues->get($row->target_id)?->issue_id,
            'Media' => $this->clipName($clips->get($row->target_id)),
            'Shift' => $this->hoursOf($this->shiftValues($row, $shifts)),
            default => null,
        };
    }

    private function clipName(?Media $clip): ?string
    {
        return $clip?->filename ?: $clip?->original_filename;
    }

    private function hoursOf(array $shift): ?string
    {
        if (! isset($shift['shift_date'], $shift['start_time'], $shift['end_time'])) {
            return null;
        }

        // The day in words, as the screens write it
        $day = Carbon::parse($shift['shift_date'])->format('j M Y');

        return "{$day}, {$shift['start_time']}–{$shift['end_time']}";
    }

    /** What was done, said after the name of who did it */
    private function recordSentence(AuditLog $row, Collection $shifts, Collection $issues, Collection $clips, Collection $signoffs, Collection $nudged): string
    {
        $shift = $this->shiftValues($row, $shifts);
        $shiftFor = $shift['user_name'] ?? null;
        $issue = $issues->get($row->target_id);
        $new = $row->new_values ?? [];

        return match ($row->action) {
            'shift.checked_in' => ($new['by_themselves'] ?? false) || $shiftFor === null ? 'arrived' : "marked {$shiftFor} arrived",
            'shift.checked_out' => ($new['by_themselves'] ?? false) || $shiftFor === null ? 'left' : "marked {$shiftFor} left",
            'shift.made' => "gave {$shiftFor} a shift, {$this->hoursOf($shift)}",
            'shift.changed' => "changed {$shiftFor}’s shift to {$this->hoursOf($shift)}",
            'shift.removed' => "removed {$shiftFor}’s shift, {$this->hoursOf($shift)}",
            'issue.report' => $issue === null ? 'reported an issue' : 'reported issue '.$issue->issue_id.' on a clip: '.($issue->description ?: (self::ISSUE_WORDS[$issue->type] ?? $issue->type)).($issue->severity === 'critical' ? ', serious' : ''),
            'issue.acknowledge' => 'took '.($issue?->issue_id ?? 'an issue'),
            'issue.escalate' => 'escalated '.($issue?->issue_id ?? 'an issue'),
            'issue.resolve' => 'resolved '.($issue?->issue_id ?? 'an issue'),
            'oversight.nudge' => 'nudged '.($nudged->get($row->target_id)?->name ?? 'an editor'),
            'event.activate' => 'started the meeting',
            'event.complete' => 'marked the meeting completed',
            'event.auto_complete' => 'marked the meeting completed, another being started',
            'meeting.closeout_started' => 'began the close-out',
            'meeting.signoff_signed' => 'signed off '.($signoffs->get($row->target_id)?->editor?->name ?? 'a group'),
            'meeting.signoff_exempt' => 'exempted '.($signoffs->get($row->target_id)?->editor?->name ?? 'an editor').($row->reason ? ': '.$row->reason : ''),
            'meeting.closed' => 'closed the meeting',
            'meeting.cleanup_held' => 'held the cleanup on the computers'.($row->reason ? ': '.$row->reason : ''),
            'meeting.cleanup_released' => 'let the cleanup on the computers go on',
            'meeting.cleanup_started' => 'began the cleanup on the computers',
            'meeting.cleanup_finished' => 'finished the cleanup on the computers',
            'settings.clear_card' => ($new['enabled'] ?? false) ? 'switched the clearing of cards on' : 'switched the clearing of cards off',
            'media.deleted_locally' => 'had a clip deleted on their computer'.($this->aboutOf($row, $issues, $clips, $shifts) ? ': '.$this->aboutOf($row, $issues, $clips, $shifts) : ''),
            'media.upload_failed' => 'had an upload fail'.($this->aboutOf($row, $issues, $clips, $shifts) ? ': '.$this->aboutOf($row, $issues, $clips, $shifts) : ''),
            default => $row->action,
        };
    }

    // The order of the day

    /** Each entry as the page reads it, with the cursor the next page asks after */
    private function tell(array $one): array
    {
        return [
            'id' => $one['id'],
            'at' => $one['at']->toIso8601String(),
            'cursor' => $one['at']->getTimestamp().'|'.$one['id'],
            'kind' => $one['kind'],
            'action' => $one['action'],
            'who' => $one['who'],
            'about' => $one['about'],
            'sentence' => $one['sentence'],
        ];
    }

    /** Newest first; of the same second, by the key, so a page never loses one or shows one twice */
    private function newer(array $a, array $b): bool
    {
        return ([$a['at']->getTimestamp(), $a['id']] <=> [$b['at']->getTimestamp(), $b['id']]) > 0;
    }

    private function olderThan(array $one, string $cursor): bool
    {
        [$seconds, $id] = explode('|', $cursor, 2) + [1 => ''];

        return $this->newer(['at' => Carbon::createFromTimestamp((int) $seconds), 'id' => $id], $one);
    }
}
