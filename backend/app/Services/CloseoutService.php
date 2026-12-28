<?php

namespace App\Services;

use App\Models\AuditLog;
use App\Models\Event;
use App\Models\MeetingSignoff;
use App\Models\Media;
use App\Models\SystemSetting;
use App\Models\User;
use Illuminate\Support\Facades\DB;

/**
 * The close-out of a meeting (docs/upgrade/05-oversight.md, section 6; 02, sections 1.6, 4.6 and
 * 4.7): who has not finished, and whether the meeting may close. It uploads nothing itself (D-09).
 * An editor's sign-off is ready by itself when no clip of theirs is undecided or on its way to the
 * server, counted exactly as the board counts them; a leader signs it; an administrator may exempt
 * it with a reason; and the meeting closes when no sign-off is open.
 */
class CloseoutService
{
    /** The states in which a meeting's sign-offs are still being watched */
    private const LIVE = [Event::CLOSEOUT_OPEN, Event::CLOSEOUT_IN_PROGRESS, Event::CLOSEOUT_READY];

    public function __construct(private readonly OversightService $oversight, private readonly BackupService $backups)
    {
    }

    /**
     * The board: one row per editor with clips in the meeting (for a group leader, in their own
     * groups), what is outstanding and where their sign-off stands.
     *
     * @return array{status: int, body: array}
     */
    public function board(User $viewer, array $q): array
    {
        if (! $meeting = $this->meeting($q)) {
            return $this->refuse(404, 'no_active_event', 'No meeting is in progress.');
        }

        $editorIds = $this->editorsWithClips($meeting, $viewer);
        $now = now();
        $rows = $editorIds === [] ? [] : $this->oversight->editorRowsFor($meeting, $editorIds);
        $signoffs = MeetingSignoff::where('event_id', $meeting->id)->get()->keyBy('editor_id');
        $groupIds = array_values(array_unique(array_merge(...array_map(fn (array $row) => $row['group_ids'], $rows) ?: [[]])));
        $groupNames = $groupIds === [] ? [] : DB::table('groups')->whereIn('id', $groupIds)->pluck('name', 'id')->all();
        $isAdmin = $viewer->isAdmin();
        $maySign = $isAdmin || $viewer->isTeamLead() || $viewer->isGroupLeader();
        $untagged = $this->untaggedByEditor($meeting, $editorIds);
        $closed = $meeting->closeout_state === Event::CLOSEOUT_CLOSED;
        // The second copy (07, 6.3): what is on a disk, counted by the backup service, said on each row and in the record
        $backup = $this->backups->coverageByEditor($meeting);

        $editors = array_map(function (array $row) use ($signoffs, $groupNames, $meeting, $now, $isAdmin, $maySign, $untagged, $closed, $backup) {
            $counts = $row['counts'];
            $syncPending = $counts['sync_queued'] + $counts['syncing'];
            $signoff = $signoffs->get($row['user_id']);
            $state = $signoff?->state;

            return [
                'user_id' => $row['user_id'],
                'name' => $row['name'],
                'phone' => $row['phone'],
                'agent_id' => $row['agent_id'],
                'group_ids' => $row['group_ids'],
                'groups' => array_map(fn (int $id) => (string) ($groupNames[$id] ?? ''), $row['group_ids']),
                'presence' => $row['presence'],
                'undecided' => $counts['undecided'],
                'sync_pending' => $syncPending,
                'sync_failed' => $counts['sync_failed'],
                'copy_failed' => $counts['copy_failed'],
                'deleted_locally' => $counts['deleted_locally'],
                'loaded' => $counts['loaded'],
                'renamed' => $counts['renamed'],
                'discarded' => $counts['discarded'],
                'on_nas' => $counts['on_nas'],
                'backup' => $backup[$row['user_id']] ?? ['clips' => 0, 'on_disk' => 0, 'percent' => 0],
                'signoff' => $signoff ? $this->describe($signoff, $meeting, $now) : null,
                'untagged' => $untagged[$row['user_id']] ?? ['count' => 0, 'stored' => 0, 'pending' => 0],
                'may_sign' => $maySign && $state === MeetingSignoff::READY,
                'may_exempt' => $isAdmin && in_array($state, [MeetingSignoff::OPEN, MeetingSignoff::READY], true),
                // Clips still to name that an administrator may keep as they are instead (05, section 6)
                'may_untag' => $isAdmin && ! $closed && $meeting->upload_untagged_allowed && $counts['undecided'] > 0,
            ];
        }, $rows);

        // What keeps the meeting open first, with the most outstanding on top; then what waits to be signed
        $order = [MeetingSignoff::OPEN => 0, MeetingSignoff::READY => 1, MeetingSignoff::SIGNED_OFF => 2, MeetingSignoff::EXEMPT => 2];
        $stateOf = fn (array $row) => $row['signoff']['state'] ?? MeetingSignoff::OPEN;

        usort($editors, fn (array $a, array $b) => $order[$stateOf($a)] <=> $order[$stateOf($b)]
            ?: (($stateOf($a) === MeetingSignoff::OPEN || $stateOf($a) === MeetingSignoff::READY) ? (($b['undecided'] + $b['sync_pending']) <=> ($a['undecided'] + $a['sync_pending'])) : 0)
            ?: $a['name'] <=> $b['name']);

        $all = MeetingSignoff::where('event_id', $meeting->id)->get();
        $open = $all->where('state', MeetingSignoff::OPEN)->count();
        $blockClose = $this->blocks();

        return [
            'status' => 200,
            'body' => [
                'event' => $this->meetingOf($meeting, $open, $blockClose, $isAdmin),
                'totals' => [
                    'editors' => count($editors),
                    'without_signoff' => count(array_filter($editors, fn (array $row) => $row['signoff'] === null)),
                    'open' => $open,
                    'ready' => $all->where('state', MeetingSignoff::READY)->count(),
                    'signed_off' => $all->where('state', MeetingSignoff::SIGNED_OFF)->count(),
                    'exempt' => $all->where('state', MeetingSignoff::EXEMPT)->count(),
                    'undecided' => array_sum(array_column($editors, 'undecided')),
                    'sync_pending' => array_sum(array_column($editors, 'sync_pending')),
                    // Counted from the clips, so it is right before the close-out starts as well
                    'uploaded_untagged' => array_sum(array_map(fn (array $row) => $row['untagged']['count'], $editors)),
                    'backup_on_disk' => $onDisk = array_sum(array_map(fn (array $row) => $row['backup']['on_disk'], $editors)),
                    'backup_clips' => $backupClips = array_sum(array_map(fn (array $row) => $row['backup']['clips'], $editors)),
                    'backup_percent' => BackupService::percent($onDisk, $backupClips),
                ],
                'editors' => $editors,
                'may_start' => ($isAdmin || $viewer->isTeamLead()) && $meeting->closeout_state === Event::CLOSEOUT_NOT_STARTED,
                'updated_at' => $now->toISOString(),
            ],
        ];
    }

    /**
     * Start the close-out: the meeting is open, and every editor with clips has a sign-off. Starting
     * again only adds what is missing. Without an actor (the scheduler) the board is not built.
     *
     * @return array{status: int, body: array}
     */
    public function start(?User $actor, Event $meeting): array
    {
        if ($meeting->closeout_state === Event::CLOSEOUT_CLOSED) {
            return $this->refuse(409, 'meeting_closed', 'This meeting is closed.');
        }

        $first = $meeting->closeout_state === Event::CLOSEOUT_NOT_STARTED;

        $meeting->forceFill([
            'closeout_state' => $first ? Event::CLOSEOUT_OPEN : $meeting->closeout_state,
            'closeout_started_at' => $meeting->closeout_started_at ?? now(),
        ])->save();
        $this->ensureRows($meeting);

        if ($first) {
            AuditLog::log('meeting.closeout_started', $actor, 'Event', $meeting->id, null, ['signoffs' => MeetingSignoff::where('event_id', $meeting->id)->count()]);
        }

        $this->refresh($meeting);

        return $actor === null ? ['status' => 200, 'body' => ['ok' => true, 'state' => $meeting->closeout_state]] : $this->board($actor, ['event_id' => $meeting->id]);
    }

    /**
     * Bring the sign-offs up to date with the clips, and the meeting with its sign-offs. Run every
     * minute while the close-out is on, and after anything that changes a sign-off.
     *
     * @return array{rows: int, became_ready: int, state: string}
     */
    public function refresh(Event $meeting): array
    {
        if (! in_array($meeting->closeout_state, self::LIVE, true)) {
            return ['rows' => 0, 'became_ready' => 0, 'state' => $meeting->closeout_state];
        }

        $this->ensureRows($meeting);
        $now = now();
        $ids = $this->editorsWithClips($meeting);
        $counts = $ids === [] ? [] : collect($this->oversight->editorRowsFor($meeting, $ids))->keyBy('user_id');
        $became = 0;

        foreach (MeetingSignoff::where('event_id', $meeting->id)->whereIn('state', [MeetingSignoff::OPEN, MeetingSignoff::READY])->get() as $row) {
            $mine = $counts->get($row->editor_id);
            $undecided = $mine['counts']['undecided'] ?? 0;
            $pending = $mine ? $mine['counts']['sync_queued'] + $mine['counts']['syncing'] : 0;
            $outstanding = $undecided + $pending;
            $was = $row->state;

            // Ready by itself when nothing is outstanding; and back to open if something is again, until it is signed
            $row->forceFill([
                'undecided_count' => $undecided,
                'sync_pending_count' => $pending,
                'state' => $outstanding === 0 ? MeetingSignoff::READY : MeetingSignoff::OPEN,
                'ready_at' => $outstanding === 0 ? ($row->ready_at ?? $now) : null,
            ])->save();

            if ($was === MeetingSignoff::OPEN && $row->state === MeetingSignoff::READY) {
                $became++;
            }
        }

        $this->countUntagged($meeting);

        // Open while nothing is resolved, in progress once some are, ready when none is open any more
        $meeting->refresh();
        $all = MeetingSignoff::where('event_id', $meeting->id);
        $open = (clone $all)->where('state', MeetingSignoff::OPEN)->count();
        $state = $open === 0 ? Event::CLOSEOUT_READY : ($open === (clone $all)->count() ? Event::CLOSEOUT_OPEN : Event::CLOSEOUT_IN_PROGRESS);

        if ($meeting->closeout_state !== $state) {
            $was = $meeting->closeout_state;

            $meeting->forceFill(['closeout_state' => $state])->save();
            AuditLog::log('meeting.closeout_state', null, 'Event', $meeting->id, ['state' => $was], ['state' => $state]);
        }

        return ['rows' => (clone $all)->count(), 'became_ready' => $became, 'state' => $state];
    }

    /** Sign one editor's sign-off, by a leader who may: it must be ready. @return array{status: int, body: array} */
    public function signOff(User $actor, MeetingSignoff $signoff): array
    {
        $meeting = Event::whereKey($signoff->event_id)->firstOrFail();

        if (! $this->maySee($actor, $meeting, (int) $signoff->editor_id)) {
            return $this->refuse(403, 'not_your_group', 'This editor is not in a group you lead.');
        }

        if ($signoff->state !== MeetingSignoff::READY) {
            return $this->refuse(409, 'signoff_not_ready', 'This editor still has clips to name or clips on their way to the server.');
        }

        $this->sign($signoff, $actor);
        $this->refresh($meeting);

        return $this->board($actor, ['event_id' => $meeting->id]);
    }

    /** Sign every ready sign-off in the scope: the whole meeting, or one group. @return array{status: int, body: array} */
    public function bulkSign(User $actor, Event $meeting, ?int $groupId): array
    {
        if ($meeting->closeout_state === Event::CLOSEOUT_CLOSED) {
            return $this->refuse(409, 'meeting_closed', 'This meeting is closed.');
        }

        $signed = [];

        foreach (MeetingSignoff::where('event_id', $meeting->id)->where('state', MeetingSignoff::READY)->orderBy('id')->get() as $row) {
            if ($groupId !== null && ! $this->inGroup($row->editor_id, $groupId)) {
                continue;
            }

            if (! $this->maySee($actor, $meeting, (int) $row->editor_id)) {
                continue;
            }

            $this->sign($row, $actor);
            $signed[] = $row->id;
        }

        if ($signed !== []) {
            AuditLog::log('meeting.signoffs_signed', $actor, 'Event', $meeting->id, null, ['signoffs' => $signed, 'group_id' => $groupId]);
        }

        $this->refresh($meeting);
        $answer = $this->board($actor, ['event_id' => $meeting->id]);
        $answer['body']['signed'] = count($signed);

        return $answer;
    }

    /** An administrator decides the remainder does not need tagging, with the reason kept. @return array{status: int, body: array} */
    public function exempt(User $actor, MeetingSignoff $signoff, string $reason): array
    {
        $meeting = Event::whereKey($signoff->event_id)->firstOrFail();

        if ($meeting->closeout_state === Event::CLOSEOUT_CLOSED) {
            return $this->refuse(409, 'meeting_closed', 'This meeting is closed.');
        }

        $reason = trim($reason);

        if ($reason === '') {
            return $this->refuse(422, 'reason_required', 'Say why these clips do not need a name.');
        }

        if ($signoff->state === MeetingSignoff::SIGNED_OFF) {
            return $this->refuse(409, 'signoff_signed', 'This editor is already signed off.');
        }

        $was = $signoff->state;

        $signoff->forceFill(['state' => MeetingSignoff::EXEMPT, 'exempt_reason' => $reason, 'signed_off_by' => $actor->id, 'signed_off_at' => now()])->save();

        AuditLog::log('meeting.signoff_exempt', $actor, 'MeetingSignoff', $signoff->id, ['state' => $was], [
            'event_id' => $meeting->id, 'editor_id' => $signoff->editor_id, 'reason' => $reason, 'undecided' => $signoff->undecided_count, 'sync_pending' => $signoff->sync_pending_count,
        ]);

        $this->refresh($meeting);

        return $this->board($actor, ['event_id' => $meeting->id]);
    }

    /** Close the meeting: an administrator, and no sign-off open (unless the setting says that does not block). @return array{status: int, body: array} */
    public function finish(User $actor, Event $meeting): array
    {
        if ($meeting->closeout_state === Event::CLOSEOUT_CLOSED) {
            return $this->refuse(409, 'meeting_closed', 'This meeting is already closed.');
        }

        // The sign-offs are read once more before anything is decided on them
        $meeting->forceFill(['closeout_state' => $meeting->closeout_state === Event::CLOSEOUT_NOT_STARTED ? Event::CLOSEOUT_OPEN : $meeting->closeout_state, 'closeout_started_at' => $meeting->closeout_started_at ?? now()])->save();
        $this->refresh($meeting);
        $open = MeetingSignoff::where('event_id', $meeting->id)->where('state', MeetingSignoff::OPEN)->count();

        if ($open > 0 && $this->blocks()) {
            return $this->refuse(409, 'signoffs_open', "{$open} editor(s) still have a sign-off open.", ['count' => $open]);
        }

        $summary = $this->summary($meeting);

        $meeting->forceFill(['closeout_state' => Event::CLOSEOUT_CLOSED, 'closed_at' => now(), 'closed_by' => $actor->id])->save();

        AuditLog::log('meeting.closed', $actor, 'Event', $meeting->id, ['open_signoffs' => $open], ['summary' => $summary, 'closed_with_open' => $open]);

        return $this->board($actor, ['event_id' => $meeting->id]);
    }

    /** The per-editor summary of a meeting, as it is kept with the close and exported: cards, loaded, renamed, discarded, uploaded untagged, on the server, on a backup disk, failed, and where the sign-off stood. */
    public function summary(Event $meeting): array
    {
        $ids = $this->editorsWithClips($meeting);
        $rows = $ids === [] ? [] : $this->oversight->editorRowsFor($meeting, $ids);
        $signoffs = MeetingSignoff::where('event_id', $meeting->id)->get()->keyBy('editor_id');
        $untagged = $this->untaggedByEditor($meeting, $ids);
        $cards = $ids === [] ? collect() : DB::table('media')->where('event_id', $meeting->id)->whereIn('editor_id', $ids)->whereNotNull('sd_card_id')->distinct()->select('editor_id', 'sd_card_id')->get()->groupBy('editor_id');
        $backup = $this->backups->coverageByEditor($meeting);

        return array_map(function (array $row) use ($signoffs, $cards, $untagged, $backup) {
            $c = $row['counts'];
            $signoff = $signoffs->get($row['user_id']);

            return [
                'user_id' => $row['user_id'],
                'name' => $row['name'],
                'cards' => $cards->get($row['user_id'])?->count() ?? 0,
                'loaded' => $c['loaded'],
                'renamed' => $c['renamed'],
                'discarded' => $c['discarded'],
                'uploaded_untagged' => $untagged[$row['user_id']]['stored'] ?? 0,
                'on_nas' => $c['on_nas'],
                'on_backup_disk' => $backup[$row['user_id']]['on_disk'] ?? 0,
                'backup_clips' => $backup[$row['user_id']]['clips'] ?? 0,
                'backup_percent' => $backup[$row['user_id']]['percent'] ?? 0,
                'failed' => $c['copy_failed'] + $c['sync_failed'],
                'undecided_at_close' => $c['undecided'],
                'sync_pending_at_close' => $c['sync_queued'] + $c['syncing'],
                'signoff' => $signoff?->state ?? 'none',
                'signed_off_by' => $signoff?->signedOffBy?->name,
                'exempt_reason' => $signoff?->exempt_reason,
            ];
        }, $rows);
    }

    /**
     * Keep clips without a name (05, section 6): an administrator's decision, never automatic, with
     * a reason kept on every clip. Each clip is queued as it is for the editor's sync; what cannot
     * be is named in `refused`, with why.
     *
     * @return array{status: int, body: array}
     */
    public function uploadUntagged(User $actor, Event $meeting, array $mediaIds, string $reason): array
    {
        if (! $meeting->upload_untagged_allowed) {
            return $this->refuse(403, 'untagged_upload_disabled', 'Keeping clips without a name is not allowed for this meeting.');
        }

        $reason = trim($reason);

        if ($reason === '') {
            return $this->refuse(422, 'reason_required', 'Say why the clips are kept without a name.');
        }

        if ($meeting->closeout_state === Event::CLOSEOUT_CLOSED) {
            return $this->refuse(409, 'meeting_closed', 'This meeting is closed.');
        }

        $queued = [];
        $refused = [];

        foreach (array_values(array_unique(array_filter(array_map('strval', $mediaIds), fn ($id) => $id !== ''))) as $mediaId) {
            $clip = Media::where('media_id', $mediaId)->first();
            $why = match (true) {
                $clip === null || (int) $clip->event_id !== (int) $meeting->id => 'not_in_meeting',
                $clip->tag_status === Media::TAG_UNTAGGED => 'already_untagged',
                $clip->tag_status !== Media::TAG_PENDING => 'decided',
                $clip->ingest_state !== Media::INGEST_LOCAL_VERIFIED => 'no_copy',
                in_array($clip->storage_state, [Media::STORAGE_STORED, Media::STORAGE_QUEUED, Media::STORAGE_UPLOADING], true) => 'already_going',
                default => null,
            };

            if ($why !== null) {
                $refused[] = ['media_id' => $mediaId, 'reason' => $why];

                continue;
            }

            $before = ['tag_status' => $clip->tag_status, 'storage_state' => $clip->storage_state];

            $clip->forceFill([
                'tag_status' => Media::TAG_UNTAGGED,
                'storage_state' => Media::STORAGE_QUEUED,
                'upload_queued_at' => now(),
                'untagged_reason' => $reason,
                'untagged_by' => $actor->id,
                'untagged_at' => now(),
            ])->save();

            // One row per clip: the record that this clip was kept, why, and by whom
            AuditLog::log('media.upload_untagged', $actor, 'Media', $clip->id, $before, [
                'event_id' => $meeting->id, 'editor_id' => $clip->editor_id, 'clip_tag' => $clip->clip_tag, 'reason' => $reason,
            ]);
            $queued[] = $clip->media_id;
        }

        $this->refresh($meeting);
        $answer = $this->board($actor, ['event_id' => $meeting->id]);
        $answer['body'] += ['queued' => $queued, 'refused' => $refused];

        return $answer;
    }

    /** Whether clips may be kept without a name for this meeting at all: an administrator's setting, kept with the meeting and audited. @return array{status: int, body: array} */
    public function allowUntagged(User $actor, Event $meeting, bool $allowed): array
    {
        if ((bool) $meeting->upload_untagged_allowed !== $allowed) {
            $meeting->forceFill(['upload_untagged_allowed' => $allowed])->save();

            AuditLog::log('meeting.untagged_allowed', $actor, 'Event', $meeting->id, ['allowed' => ! $allowed], ['allowed' => $allowed]);
        }

        return $this->board($actor, ['event_id' => $meeting->id]);
    }

    /** The clips kept without a name, per editor: how many, and how many have reached the server. @return array<int, array{count: int, stored: int, pending: int}> */
    private function untaggedByEditor(Event $meeting, array $editorIds): array
    {
        if ($editorIds === []) {
            return [];
        }

        $rows = Media::where('event_id', $meeting->id)->whereIn('editor_id', $editorIds)->where('tag_status', Media::TAG_UNTAGGED)->whereNull('removed_from_storage_at')
            ->selectRaw('editor_id, count(*) AS n, count(*) FILTER (WHERE storage_state = ?) AS stored', [Media::STORAGE_STORED])
            ->groupBy('editor_id')->get();
        $out = [];

        foreach ($rows as $row) {
            $out[(int) $row->editor_id] = ['count' => (int) $row->n, 'stored' => (int) $row->stored, 'pending' => (int) $row->n - (int) $row->stored];
        }

        return $out;
    }

    /** The sign-offs carry how many of the editor's clips were kept without a name, as 02 says. */
    private function countUntagged(Event $meeting): void
    {
        $untagged = $this->untaggedByEditor($meeting, $this->editorsWithClips($meeting));

        foreach (MeetingSignoff::where('event_id', $meeting->id)->get() as $row) {
            $count = $untagged[(int) $row->editor_id]['count'] ?? 0;

            if ((int) $row->uploaded_untagged_count !== $count) {
                $row->forceFill(['uploaded_untagged_count' => $count])->save();
            }
        }
    }

    /** The board as CSV, for the record kept with the meeting. */
    public function export(User $viewer, Event $meeting): string
    {
        $out = fopen('php://temp', 'r+');

        fputcsv($out, ['# meeting '.$meeting->code.', close-out '.$meeting->closeout_state.', exported '.now()->toISOString()], ',', '"', '\\');
        fputcsv($out, ['editor', 'group', 'cards', 'loaded', 'renamed', 'discarded', 'uploaded_untagged', 'on_server', 'on_backup_disk', 'backup_clips', 'backup_percent', 'failed', 'undecided_at_close', 'sync_pending_at_close', 'signoff', 'signed_off_by', 'exempt_reason'], ',', '"', '\\');

        foreach ($this->summary($meeting) as $row) {
            fputcsv($out, [$row['name'], '', $row['cards'], $row['loaded'], $row['renamed'], $row['discarded'], $row['uploaded_untagged'], $row['on_nas'], $row['on_backup_disk'], $row['backup_clips'], $row['backup_percent'], $row['failed'], $row['undecided_at_close'], $row['sync_pending_at_close'], $row['signoff'], $row['signed_off_by'] ?? '', $row['exempt_reason'] ?? ''], ',', '"', '\\');
        }

        rewind($out);

        return stream_get_contents($out);
    }

    /** The meeting asked for, or the one in progress. */
    private function meeting(array $q): ?Event
    {
        if (! empty($q['event_id'])) {
            return Event::whereKey((int) $q['event_id'])->first();
        }

        return Event::where('status', 'active')->orderByDesc('start_date')->first();
    }

    private function meetingOf(Event $meeting, int $open, bool $blockClose, bool $isAdmin): array
    {
        $now = now();

        return [
            'id' => $meeting->id,
            'code' => $meeting->code,
            'name' => $meeting->name,
            'status' => $meeting->status,
            'closeout_state' => $meeting->closeout_state,
            'closeout_started_at' => $meeting->closeout_started_at?->toISOString(),
            'closed_at' => $meeting->closed_at?->toISOString(),
            'closed_by' => $meeting->closedBy?->name,
            'end_date' => $meeting->end_date?->toDateString(),
            'minutes_since_start' => $meeting->closeout_started_at ? (int) $now->diffInMinutes($meeting->closeout_started_at) : null,
            'open_signoffs' => $open,
            'block_close' => $blockClose,
            'untagged_allowed' => (bool) $meeting->upload_untagged_allowed,
            'may_close' => $isAdmin && in_array($meeting->closeout_state, self::LIVE, true) && ($open === 0 || ! $blockClose),
        ];
    }

    private function describe(MeetingSignoff $signoff, Event $meeting, $now): array
    {
        $since = match ($signoff->state) {
            MeetingSignoff::READY => $signoff->ready_at,
            MeetingSignoff::SIGNED_OFF, MeetingSignoff::EXEMPT => $signoff->signed_off_at,
            default => $meeting->closeout_started_at ?? $signoff->created_at,
        };

        return [
            'id' => $signoff->id,
            'state' => $signoff->state,
            'undecided_count' => $signoff->undecided_count,
            'sync_pending_count' => $signoff->sync_pending_count,
            'uploaded_untagged_count' => $signoff->uploaded_untagged_count,
            'minutes' => $since ? (int) $now->diffInMinutes($since) : null,
            'ready_at' => $signoff->ready_at?->toISOString(),
            'signed_off_by' => $signoff->signedOffBy?->name,
            'signed_off_at' => $signoff->signed_off_at?->toISOString(),
            'exempt_reason' => $signoff->exempt_reason,
        ];
    }

    /** Every editor with clips in the meeting, as the viewer may see them: all for an administrator and the coordinator, their own groups' for a group leader. @return int[] */
    private function editorsWithClips(Event $meeting, ?User $viewer = null): array
    {
        $query = Media::where('event_id', $meeting->id)->whereNotNull('editor_id')->distinct();

        if ($viewer !== null && ! $viewer->isAdmin() && ! $viewer->isTeamLead()) {
            $led = $this->ledGroups($meeting, $viewer);

            if ($led === []) {
                return [];
            }

            $query->whereIn('editor_id', DB::table('group_members')->whereIn('group_id', $led)->select('user_id'));
        }

        return array_map('intval', $query->pluck('editor_id')->all());
    }

    /** A sign-off for every editor with clips and none yet. @return int */
    private function ensureRows(Event $meeting): int
    {
        $have = MeetingSignoff::where('event_id', $meeting->id)->pluck('editor_id')->all();
        $missing = array_diff($this->editorsWithClips($meeting), array_map('intval', $have));
        $now = now();

        foreach ($missing as $editorId) {
            MeetingSignoff::create(['event_id' => $meeting->id, 'editor_id' => $editorId, 'state' => MeetingSignoff::OPEN, 'created_at' => $now, 'updated_at' => $now]);
        }

        return count($missing);
    }

    private function sign(MeetingSignoff $signoff, User $actor): void
    {
        $signoff->forceFill(['state' => MeetingSignoff::SIGNED_OFF, 'signed_off_by' => $actor->id, 'signed_off_at' => now()])->save();

        AuditLog::log('meeting.signoff_signed', $actor, 'MeetingSignoff', $signoff->id, null, [
            'event_id' => $signoff->event_id, 'editor_id' => $signoff->editor_id, 'undecided' => $signoff->undecided_count, 'sync_pending' => $signoff->sync_pending_count, 'uploaded_untagged' => $signoff->uploaded_untagged_count,
        ]);
    }

    /** Whether the actor may act on this editor in this meeting: an administrator and the coordinator anywhere, a group leader in the groups they lead. */
    private function maySee(User $actor, Event $meeting, int $editorId): bool
    {
        if ($actor->isAdmin() || $actor->isTeamLead()) {
            return true;
        }

        if (! $actor->isGroupLeader()) {
            return false;
        }

        $led = $this->ledGroups($meeting, $actor);

        return $led !== [] && DB::table('group_members')->where('user_id', $editorId)->whereIn('group_id', $led)->exists();
    }

    /** The groups the viewer leads in the meeting. @return int[] */
    private function ledGroups(Event $meeting, User $viewer): array
    {
        return array_map('intval', DB::table('groups')->where('event_id', $meeting->id)->where('leader_id', $viewer->id)->where('is_active', true)->whereNull('deleted_at')->pluck('id')->all());
    }

    private function inGroup(int $editorId, int $groupId): bool
    {
        return DB::table('group_members')->where('user_id', $editorId)->where('group_id', $groupId)->exists();
    }

    /** Whether a sign-off still open keeps the meeting from closing. */
    private function blocks(): bool
    {
        $value = SystemSetting::get('closeout.block_close', true);

        return $value === null ? true : filter_var($value, FILTER_VALIDATE_BOOLEAN);
    }

    private function refuse(int $status, string $error, string $message, array $extra = []): array
    {
        return ['status' => $status, 'body' => ['ok' => false, 'error' => $error, 'message' => $message] + $extra];
    }
}
