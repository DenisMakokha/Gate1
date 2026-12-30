<?php

namespace App\Services;

use App\Models\Agent;
use App\Models\AuditLog;
use App\Models\CustodyEvent;
use App\Models\DeviceMediaCopy;
use App\Models\Event;
use App\Models\Media;
use App\Models\MeetingSignoff;
use App\Models\SdCard;
use App\Models\SystemSetting;
use App\Models\User;
use App\Support\ServerHealth;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;

/**
 * Live oversight (05-oversight): the numbers of a meeting as records say them, each with one
 * written definition, counted on the server and never sent by an agent. A group leader sees only
 * the groups they lead, enforced in the query. Every board is one read of the same cached
 * structure, so its numbers agree with each other for as long as the cache lives (five seconds).
 */
class OversightService
{
    /** Until the server is told otherwise (05, sections 2.1 and 3.5) */
    public const CARD_TARGET_MINUTES = 20;
    public const SYNC_STUCK_MINUTES = 15;
    public const LOW_DISK_MB = 20_000;
    public const NAS_LOW_SHARE = 0.10;
    public const PREVIEW_BACKLOG = 200;
    public const CACHE_SECONDS = 5;

    public function __construct(private readonly NotificationService $notifications)
    {
    }

    /**
     * Who the viewer may see in the meeting: every editor of the meeting's groups for an admin or
     * the coordinator; for a group leader only the groups they lead; for an editor, themselves.
     *
     * @return array{groups: int[], editors: int[], own: bool}
     */
    public function scope(User $viewer, Event $meeting): array
    {
        if ($viewer->isAdmin() || $viewer->isTeamLead()) {
            $groups = DB::table('groups')->where('event_id', $meeting->id)->where('is_active', true)->whereNull('deleted_at')->pluck('id')->all();

            return ['groups' => array_map('intval', $groups), 'editors' => $this->editorsOf($groups), 'own' => false];
        }

        $led = DB::table('groups')->where('event_id', $meeting->id)->where('leader_id', $viewer->id)->where('is_active', true)->whereNull('deleted_at')->pluck('id')->all();

        return ['groups' => array_map('intval', $led), 'editors' => $this->editorsOf($led), 'own' => false];
    }

    /** Editor rows by the board's own query and definitions, for the close-out (05, section 6): so an editor's clips are counted the same on both. */
    public function editorRowsFor(Event $meeting, array $editorIds): array
    {
        if ($editorIds === []) {
            return [];
        }

        $staleAfter = (int) (SystemSetting::get('oversight.stale_after_seconds', 90) ?? 90);

        return $this->editorRows($meeting, array_map('intval', $editorIds), now(), $staleAfter);
    }

    /** Everything in the meeting, for the server's own work: the alerts, the escalation. */
    public function wholeMeeting(Event $meeting): array
    {
        $groups = DB::table('groups')->where('event_id', $meeting->id)->where('is_active', true)->whereNull('deleted_at')->pluck('id')->all();

        return ['groups' => array_map('intval', $groups), 'editors' => $this->editorsOf($groups), 'own' => false];
    }

    /** The board of a scope, as the endpoints and the alerts read it: counted once, kept five seconds. */
    public function boardOf(Event $meeting, ?array $scope = null): array
    {
        return $this->board($meeting, $scope ?? $this->wholeMeeting($meeting));
    }

    /**
     * An editor's own numbers for the agent's home screen (05, section 3.6), counted exactly as the
     * board counts them: the same query, the same definitions, only this one person.
     *
     * @return array{ok: true, event: array, updated_at: string, counts: array, card: ?array, alerts: array, presence: string, last_seen_at: ?string, disk: ?array}
     */
    public function mine(User $editor, Event $meeting): array
    {
        $board = $this->boardOf($meeting, $this->ownScope($editor));
        $row = $board['editors'][0];

        return [
            'ok' => true,
            'event' => ['id' => $meeting->id, 'code' => $meeting->code, 'name' => $meeting->name],
            'updated_at' => $board['updated_at'],
            'counts' => $row['counts'],
            'card' => $row['card'],
            'alerts' => $row['alerts'],
            'presence' => $row['presence'],
            'last_seen_at' => $row['last_seen_at'],
            'disk' => $row['disk'],
            // The close-out (05, section 6): the meeting's state and this editor's sign-off, for the agent's banner
            'closeout' => $this->closeoutOf($meeting, $editor, $row['counts']),
        ];
    }

    /** The close-out as the editor's own screen shows it: the meeting's state, their sign-off and how long it has been on. @return array{state: string, started_at: ?string, signoff: ?string, undecided: int, sync_pending: int} */
    private function closeoutOf(Event $meeting, User $editor, array $counts): array
    {
        $signoff = MeetingSignoff::where('event_id', $meeting->id)->where('editor_id', $editor->id)->first();

        return [
            'state' => $meeting->closeout_state,
            'started_at' => $meeting->closeout_started_at?->toISOString(),
            'signoff' => $signoff?->state,
            'undecided' => $counts['undecided'],
            'sync_pending' => $counts['sync_queued'] + $counts['syncing'],
        ];
    }

    /** The exceptions of the whole meeting, from its board (section 3.5): what the alerts are made of. */
    public function meetingExceptions(Event $meeting): array
    {
        return ['board' => $board = $this->boardOf($meeting), 'exceptions' => $this->exceptionsOf($board)['exceptions']];
    }

    /** An editor's own numbers, for the agent's home screen (05, section 3.6). */
    public function ownScope(User $editor): array
    {
        return ['groups' => [], 'editors' => [$editor->id], 'own' => true];
    }

    /** Meeting totals, the headline of section 3.1. */
    public function overview(User $viewer, Event $meeting): array
    {
        $board = $this->board($meeting, $this->scope($viewer, $meeting));
        $editors = $board['editors'];
        $totaled = $this->total($editors);
        $online = count(array_filter($editors, fn ($row) => $row['presence'] === 'online'));

        return [
            'event' => ['id' => $meeting->id, 'code' => $meeting->code, 'name' => $meeting->name],
            'updated_at' => $board['updated_at'],
            'headline' => [
                'loaded' => $totaled['loaded'],
                'renamed' => $totaled['renamed'],
                'undecided' => $totaled['undecided'],
                'on_nas' => $totaled['on_nas'],
                'needs_action' => $this->exceptionsOf($board)['total'],
            ],
            'cards_in_hand' => $board['cards_in_hand'],
            'cards_overdue' => $board['cards_overdue'],
            'cards' => $board['cards'],
            'editors_online' => $online,
            'editors_expected' => count($editors),
            'nas' => $board['nas'],
            'hourly' => $board['hourly'],
            'preview_backlog' => $board['preview_backlog'],
            'open_issues' => $board['open_issues'],
        ];
    }

    /** One row per group, the groups with the most to act on first (section 3.2). */
    public function groups(User $viewer, Event $meeting): array
    {
        $board = $this->board($meeting, $this->scope($viewer, $meeting));
        $rows = [];

        foreach ($board['groups'] as $groupId => $group) {
            $editors = array_values(array_filter($board['editors'], fn ($row) => $row['group_ids'] === [$groupId] || in_array($groupId, $row['group_ids'], true)));
            $totaled = $this->total($editors);
            $failed = $totaled['copy_failed'] + $totaled['sync_failed'];
            $toAct = $failed + $totaled['undecided'] + array_sum(array_map(fn ($row) => $row['card'] && $row['card']['overdue'] ? 1 : 0, $editors));

            $rows[] = [
                'group_id' => $groupId,
                'name' => $group,
                'editors_online' => count(array_filter($editors, fn ($row) => $row['presence'] === 'online')),
                'editors_total' => count($editors),
                'cards_in_hand' => count(array_filter($editors, fn ($row) => $row['card'] !== null)),
                'cards_overdue' => count(array_filter($editors, fn ($row) => $row['card'] && $row['card']['overdue'])),
                'loaded' => $totaled['loaded'],
                'renamed' => $totaled['renamed'],
                'undecided' => $totaled['undecided'],
                'on_nas' => $totaled['on_nas'],
                'failed' => $failed,
                'decided_share' => $totaled['decided_share'],
                'needs_action' => $toAct,
            ];
        }

        usort($rows, fn ($a, $b) => $b['needs_action'] <=> $a['needs_action'] ?: $a['name'] <=> $b['name']);

        return ['event' => ['id' => $meeting->id, 'code' => $meeting->code], 'updated_at' => $board['updated_at'], 'groups' => $rows];
    }

    /** One row per editor, the rows with something to act on first (section 3.3). */
    public function editors(User $viewer, Event $meeting, ?int $groupId = null): array
    {
        $scope = $this->scope($viewer, $meeting);

        if ($groupId !== null && !in_array($groupId, $scope['groups'], true)) {
            return ['ok' => false, 'status' => 403, 'error' => 'not_in_scope', 'message' => 'This group is not yours to see.'];
        }

        $board = $this->board($meeting, $scope);
        $rows = array_values(array_filter($board['editors'], fn ($row) => $groupId === null || in_array($groupId, $row['group_ids'], true)));

        return [
            'ok' => true,
            'event' => ['id' => $meeting->id, 'code' => $meeting->code],
            'updated_at' => $board['updated_at'],
            'editors' => array_map(fn ($row) => array_diff_key($row, ['group_ids' => 1]), $rows),
        ];
    }

    /**
     * The clips behind a number (section 3.4), newest first: `undecided`, `failed` (a copy that
     * failed or could not be read), `unsynced` (named and not on the server), `deleted_locally`.
     */
    public function clips(User $viewer, Event $meeting, int $editorId, string $status): array
    {
        if (!in_array($editorId, $this->scope($viewer, $meeting)['editors'], true)) {
            return ['ok' => false, 'status' => 403, 'error' => 'not_in_scope', 'message' => 'This editor is not yours to see.'];
        }

        $query = Media::where('event_id', $meeting->id)->where('editor_id', $editorId);

        switch ($status) {
            case 'undecided':
                $query->where('tag_status', Media::TAG_PENDING)->where('ingest_state', Media::INGEST_LOCAL_VERIFIED);
                break;
            case 'failed':
                $query->where(function ($q) {
                    $q->whereIn('ingest_state', [Media::INGEST_COPY_FAILED, Media::INGEST_UNREADABLE])
                        ->orWhere('storage_state', Media::STORAGE_FAILED);
                });
                break;
            case 'unsynced':
                $query->where('tag_status', Media::TAG_TAGGED)->whereIn('storage_state', [Media::STORAGE_QUEUED, Media::STORAGE_UPLOADING, Media::STORAGE_FAILED]);
                break;
            case 'deleted_locally':
                // A clip removed by a request (6.5) left on purpose: not a loss
                $query->where('storage_state', '!=', Media::STORAGE_STORED)->where('storage_state', '!=', Media::STORAGE_REMOVED)
                    ->whereIn('id', DeviceMediaCopy::whereIn('state', [DeviceMediaCopy::DELETED_BY_USER, DeviceMediaCopy::MISSING])->select('media_id'));
                break;
            default:
                return ['ok' => false, 'status' => 422, 'error' => 'bad_status', 'message' => 'status is undecided, failed, unsynced or deleted_locally.'];
        }

        $clips = $query->orderByDesc('created_at')->limit(500)->get();

        return [
            'ok' => true,
            'event' => ['id' => $meeting->id, 'code' => $meeting->code],
            'editor' => ['id' => $editorId, 'name' => User::whereKey($editorId)->value('name')],
            'status' => $status,
            'clips' => $clips->map(fn (Media $clip) => [
                'media_id' => $clip->media_id,
                'clip_tag' => $clip->clip_tag,
                'filename' => $clip->display_filename ?? $clip->original_filename,
                'ingest_state' => $clip->ingest_state,
                'tag_status' => $clip->tag_status,
                'storage_state' => $clip->storage_state,
                'size_bytes' => (int) $clip->size_bytes,
                'copied_at' => $clip->created_at->toISOString(),
                'storage_failed_at' => $clip->storage_failed_at?->toISOString(),
            ])->all(),
        ];
    }

    /** What should be done right now, most severe first, each with its button (section 3.5). */
    public function exceptions(User $viewer, Event $meeting): array
    {
        $board = $this->board($meeting, $this->scope($viewer, $meeting));

        return ['event' => ['id' => $meeting->id, 'code' => $meeting->code], 'updated_at' => $board['updated_at']] + $this->exceptionsOf($board);
    }

    /** A nudge to an editor: a notification in their app, audited. */
    public function nudge(User $viewer, Event $meeting, int $editorId, ?string $message): array
    {
        if (!in_array($editorId, $this->scope($viewer, $meeting)['editors'], true)) {
            return ['ok' => false, 'status' => 403, 'error' => 'not_in_scope', 'message' => 'This editor is not yours to nudge.'];
        }

        $editor = User::whereKey($editorId)->firstOrFail();
        $message = trim($message ?? '') ?: 'Your leader asks you to look at Gate 1 now.';
        $note = $this->notifications->tell($editor, 'nudge', 'info', 'A nudge from '.$viewer->name, $message, ['event_id' => $meeting->id, 'from' => $viewer->id]);

        AuditLog::log('oversight.nudge', $viewer, 'User', $editorId, null, ['event_id' => $meeting->id, 'message' => $message, 'notification_id' => $note['id']]);

        return ['ok' => true, 'status' => 201, 'notification' => $note];
    }

    /** The editor board as CSV: exactly the rows and columns of the board, with the meeting code and the export time. */
    public function export(User $viewer, Event $meeting): string
    {
        $board = $this->editors($viewer, $meeting);
        $out = fopen('php://temp', 'r+');
        $header = ['editor', 'agent_id', 'presence', 'card', 'card_minutes', 'card_overdue', 'loaded', 'copying', 'verified', 'copy_failed', 'renamed', 'corrected', 'discarded', 'undecided', 'sync_queued', 'syncing', 'on_nas', 'sync_failed', 'deleted_locally', 'backlog_bytes', 'decided_share', 'disk'];

        fputcsv($out, ['# meeting '.$meeting->code.', exported '.now()->toISOString()], ',', '"', '\\');
        fputcsv($out, $header, ',', '"', '\\');

        foreach ($board['editors'] as $row) {
            $c = $row['counts'];

            fputcsv($out, [
                $row['name'], $row['agent_id'], $row['presence'],
                $row['card'] ? $row['card']['label'] : '', $row['card'] ? $row['card']['minutes'] : '', $row['card'] && $row['card']['overdue'] ? 'yes' : 'no',
                $c['loaded'], $c['copying'], $c['verified'], $c['copy_failed'], $c['renamed'], $c['corrected'], $c['discarded'], $c['undecided'],
                $c['sync_queued'], $c['syncing'], $c['on_nas'], $c['sync_failed'], $c['deleted_locally'], $c['backlog_bytes'],
                $row['decided_share'] === null ? '' : round($row['decided_share'] * 100, 1).'%',
                $row['disk'] ? implode(' ', array_filter([$row['disk']['type'], $row['disk']['free_mb'] !== null ? round($row['disk']['free_mb'] / 1024).' GB' : null, $row['disk']['encryption'] === null ? null : 'lock '.($row['disk']['encryption'] ? 'on' : 'off')])) : '',
            ], ',', '"', '\\');
        }

        rewind($out);

        return stream_get_contents($out);
    }

    /**
     * Everything the boards are made of, for one meeting and one scope, counted once and kept
     * five seconds: the editors' rows, the cards in hand, the storage, the hour by hour shape.
     */
    private function board(Event $meeting, array $scope): array
    {
        $key = 'oversight:board:'.$meeting->id.':'.($scope['own'] ? 'own:' : 'scope:').md5(implode(',', $scope['editors']));

        return Cache::remember($key, self::CACHE_SECONDS, fn () => $this->count($meeting, $scope));
    }

    /** @return array{editors: array, groups: array<int, string>, cards: array, cards_in_hand: int, cards_overdue: int, nas: array, hourly: array, preview_backlog: array, open_issues: array, updated_at: string} */
    private function count(Event $meeting, array $scope): array
    {
        $now = now();
        $editorIds = $scope['editors'];
        $staleAfter = (int) (SystemSetting::get('oversight.stale_after_seconds', 90) ?? 90);
        $target = (int) (SystemSetting::get('cards.return_target_minutes', self::CARD_TARGET_MINUTES) ?? self::CARD_TARGET_MINUTES);

        $editors = $editorIds === [] ? [] : $this->editorRows($meeting, $editorIds, $now, $staleAfter);
        $cards = $this->cards($meeting, $target);
        $syncStuck = $now->copy()->subMinutes(self::SYNC_STUCK_MINUTES);
        $cardsByEditor = [];

        foreach ($cards['in_hand'] as $card) {
            if ($card['editor_id'] !== null && !isset($cardsByEditor[$card['editor_id']])) {
                $cardsByEditor[$card['editor_id']] = $card;
            }
        }

        $syncStuck = $now->copy()->subMinutes(self::SYNC_STUCK_MINUTES);

        foreach ($editors as &$row) {
            $card = $cardsByEditor[$row['user_id']] ?? null;
            $alerts = [];

            if ($card) {
                $row['card'] = ['label' => $card['label'], 'minutes' => $card['minutes'], 'overdue' => $card['overdue']];
                if ($card['overdue']) {
                    $alerts[] = 'card_overdue';
                }
            }

            if ($row['counts']['deleted_locally'] > 0) {
                $alerts[] = 'deleted_locally';
            }
            if ($row['counts']['sync_stuck'] > 0) {
                $alerts[] = 'sync_stuck';
            }
            if ($row['counts']['sync_failed'] > 0 && !in_array('sync_stuck', $alerts, true)) {
                $alerts[] = 'sync_failed';
            }
            if ($row['counts']['copy_failed'] > 0) {
                $alerts[] = 'copy_failed';
            }
            if ($row['presence'] !== 'online' && $row['counts']['undecided'] > 0) {
                $alerts[] = 'offline_with_undecided';
            }
            if ($row['disk']) {
                if ($row['disk']['encryption'] === false) {
                    $alerts[] = 'no_encryption';
                }
                if ($row['disk']['type'] === 'hdd') {
                    $alerts[] = 'hard_disk';
                }
                if ($row['disk']['free_mb'] !== null && $row['disk']['free_mb'] < self::LOW_DISK_MB) {
                    $alerts[] = 'low_disk';
                }
            }

            $row['alerts'] = $alerts;
        }
        unset($row);

        usort($editors, fn ($a, $b) => $this->rank($a) <=> $this->rank($b) ?: count($b['alerts']) <=> count($a['alerts']) ?: $a['name'] <=> $b['name']);

        $nas = $this->nas($meeting);

        return [
            'editors' => $editors,
            'groups' => $editorIds === [] ? [] : DB::table('groups')->whereIn('id', $scope['groups'])->whereNull('deleted_at')->pluck('name', 'id')->map(fn ($name, $id) => (string) $name)->all(),
            'cards' => $cards['in_hand'],
            'cards_in_hand' => count($cards['in_hand']),
            'cards_overdue' => count(array_filter($cards['in_hand'], fn ($card) => $card['overdue'])),
            'nas' => $nas,
            'hourly' => $this->hourly($meeting, $editorIds),
            'preview_backlog' => $this->previewBacklog($meeting),
            'open_issues' => $this->openIssues($meeting),
            'updated_at' => $now->toISOString(),
        ];
    }

    /**
     * What makes a row need action, worst first: footage that may be lost, a camera waiting for its
     * card, clips stuck on the way to the server, copies that failed, an editor away with clips to
     * name, then the risks of the computer itself. The board's rows keep this order; the page may sort
     * columns on top of it.
     */
    private function rank(array $row): int
    {
        $order = array_search(true, [
            $row['counts']['deleted_locally'] > 0,
            in_array('card_overdue', $row['alerts'], true),
            in_array('sync_stuck', $row['alerts'], true),
            in_array('sync_failed', $row['alerts'], true) || in_array('copy_failed', $row['alerts'], true),
            in_array('offline_with_undecided', $row['alerts'], true),
            $row['alerts'] !== [],
        ], true);

        return $order === false ? 99 : $order;
    }

    /** One row per editor, every clip count from one grouped query (05, section 2.6). */
    private function editorRows(Event $meeting, array $editorIds, Carbon $now, int $staleAfter): array
    {
        $event = (int) $meeting->id;
        $ids = array_map('intval', $editorIds);

        $counts = DB::select(
            'SELECT m.editor_id,
                count(*)                                                              AS loaded,
                count(*) FILTER (WHERE m.ingest_state IN (?, ?))                      AS copying,
                count(*) FILTER (WHERE m.ingest_state = ?)                            AS verified,
                count(*) FILTER (WHERE m.ingest_state IN (?, ?))                      AS copy_failed,
                count(*) FILTER (WHERE m.tag_status = ?)                              AS renamed,
                count(*) FILTER (WHERE m.tag_status = ? AND m.revision > 1)           AS corrected,
                count(*) FILTER (WHERE m.tag_status = ?)                              AS discarded,
                count(*) FILTER (WHERE m.tag_status = ? AND m.ingest_state = ?)       AS undecided,
                count(*) FILTER (WHERE m.storage_state = ?)                           AS sync_queued,
                count(*) FILTER (WHERE m.storage_state = ?)                           AS syncing,
                count(*) FILTER (WHERE m.storage_state = ?)                           AS on_nas,
                count(*) FILTER (WHERE m.storage_state = ?)                           AS sync_failed,
                count(*) FILTER (WHERE m.storage_state = ? AND m.storage_failed_at < ?) AS sync_stuck,
                count(*) FILTER (WHERE m.storage_state <> ? AND m.storage_state <> ? AND EXISTS (SELECT 1 FROM device_media_copies c WHERE c.media_id = m.id AND c.state IN (?, ?))) AS deleted_locally,
                coalesce(sum(m.size_bytes) FILTER (WHERE m.storage_state IN (?, ?, ?)), 0) AS backlog_bytes
             FROM media m
             WHERE m.event_id = ? AND m.editor_id IN ('.implode(',', array_fill(0, count($ids), '?')).')
             GROUP BY m.editor_id',
            [
                Media::INGEST_DISCOVERED, Media::INGEST_COPYING, Media::INGEST_LOCAL_VERIFIED, Media::INGEST_COPY_FAILED, Media::INGEST_UNREADABLE,
                Media::TAG_TAGGED, Media::TAG_TAGGED, Media::TAG_DISCARDED, Media::TAG_PENDING, Media::INGEST_LOCAL_VERIFIED,
                Media::STORAGE_QUEUED, Media::STORAGE_UPLOADING, Media::STORAGE_STORED, Media::STORAGE_FAILED, Media::STORAGE_FAILED, $now->copy()->subMinutes(self::SYNC_STUCK_MINUTES),
                Media::STORAGE_STORED, Media::STORAGE_REMOVED, DeviceMediaCopy::DELETED_BY_USER, DeviceMediaCopy::MISSING,
                Media::STORAGE_QUEUED, Media::STORAGE_UPLOADING, Media::STORAGE_FAILED,
                $event, ...$ids,
            ],
        );

        $byEditor = [];

        foreach ($counts as $row) {
            $byEditor[(int) $row->editor_id] = [
                'loaded' => (int) $row->loaded, 'copying' => (int) $row->copying, 'verified' => (int) $row->verified, 'copy_failed' => (int) $row->copy_failed,
                'renamed' => (int) $row->renamed, 'corrected' => (int) $row->corrected, 'discarded' => (int) $row->discarded, 'undecided' => (int) $row->undecided,
                'sync_queued' => (int) $row->sync_queued, 'syncing' => (int) $row->syncing, 'on_nas' => (int) $row->on_nas, 'sync_failed' => (int) $row->sync_failed,
                'sync_stuck' => (int) $row->sync_stuck, 'deleted_locally' => (int) $row->deleted_locally, 'backlog_bytes' => (int) $row->backlog_bytes,
            ];
        }

        $empty = ['loaded' => 0, 'copying' => 0, 'verified' => 0, 'copy_failed' => 0, 'renamed' => 0, 'corrected' => 0, 'discarded' => 0, 'undecided' => 0, 'sync_queued' => 0, 'syncing' => 0, 'on_nas' => 0, 'sync_failed' => 0, 'sync_stuck' => 0, 'deleted_locally' => 0, 'backlog_bytes' => 0];

        $people = User::whereIn('id', $ids)->get()->keyBy('id');
        $memberships = DB::table('group_members')->whereIn('user_id', $ids)->pluck('group_id', 'user_id');
        $devices = Agent::whereIn('user_id', $ids)->where('enrollment_state', Agent::ENROLLMENT_APPROVED)->orderByDesc('last_seen_at')->get()->groupBy('user_id');
        $rows = [];

        foreach ($ids as $id) {
            $person = $people->get($id);
            $device = $devices->get($id)?->first();
            $seen = $device?->last_seen_at;
            $presence = $seen === null ? 'off' : ($seen->gt($now->copy()->subSeconds($staleAfter)) ? 'online' : ($seen->gt($now->copy()->subDay()) ? 'stale' : 'off'));
            $countsOf = $byEditor[$id] ?? $empty;
            $decided = $countsOf['renamed'] + $countsOf['discarded'] + $countsOf['undecided'];

            $rows[] = [
                'user_id' => $id,
                'name' => $person?->name ?? 'Editor '.$id,
                'phone' => $person?->phone,
                'agent_id' => $device?->agent_id,
                'group_ids' => isset($memberships[$id]) ? [(int) $memberships[$id]] : [],
                'presence' => $presence,
                'last_seen_at' => $seen?->toISOString(),
                'card' => null,
                'counts' => $countsOf,
                'decided_share' => $decided > 0 ? (float) ($countsOf['renamed'] / $decided) : null,
                'disk' => $device ? ['type' => $device->disk_type, 'free_mb' => $device->free_disk_mb !== null ? (int) $device->free_disk_mb : null, 'encryption' => $device->encryption_enabled] : null,
                'alerts' => [],
            ];
        }

        return $rows;
    }

    /**
     * The cards in hand in the meeting (05, section 2.1): the latest custody event of each card
     * is anything but removed, quarantined or lost; held by the editor who last used it; in hand
     * since the latest `received` event; overdue when copied (copied or clear_ready) for longer
     * than the target.
     */
    private function cards(Event $meeting, int $targetMinutes): array
    {
        $latest = DB::table('custody_events as c')
            ->join(DB::raw('(SELECT sd_card_id, MAX(id) AS id FROM custody_events WHERE event_id = ? GROUP BY sd_card_id) AS last'), 'last.id', '=', 'c.id')
            ->setBindings([$meeting->id])
            ->whereNotIn('c.type', [CustodyEvent::REMOVED, CustodyEvent::QUARANTINED, CustodyEvent::LOST])
            ->select('c.sd_card_id', 'c.type', 'c.created_at')
            ->get();

        if ($latest->isEmpty()) {
            return ['in_hand' => [], 'with_problems' => []];
        }

        $cards = SdCard::whereIn('id', $latest->pluck('sd_card_id'))->get()->keyBy('id');
        $received = DB::table('custody_events')->whereIn('sd_card_id', $latest->pluck('sd_card_id'))->where('event_id', $meeting->id)->where('type', CustodyEvent::RECEIVED)
            ->selectRaw('sd_card_id, MAX(created_at) AS at')->groupBy('sd_card_id')->pluck('at', 'sd_card_id');
        $inHand = [];
        $now = now();

        foreach ($latest as $row) {
            $card = $cards->get($row->sd_card_id);
            $since = $received[$row->sd_card_id] ?? $row->created_at;
            $minutes = (int) $now->diffInMinutes(Carbon::parse($since));
            $copied = $card && in_array($card->card_status, [SdCard::COPIED, SdCard::CLEAR_READY], true);
            $inHand[] = [
                'card_id' => $card?->id, 'label' => $card?->sd_label ?? 'card '.$row->sd_card_id, 'status' => $card?->card_status,
                'editor_id' => $card?->last_editor_id ? (int) $card->last_editor_id : null,
                'minutes' => $minutes, 'overdue' => $copied && $minutes > $targetMinutes,
            ];
        }

        return ['in_hand' => $inHand, 'with_problems' => []];
    }

    /** The storage: free bytes and share, and how long they last at the rate of the last hour (05, sections 2.5 and 3.1). */
    private function nas(Event $meeting): array
    {
        // Read once for the board and for the clock's rule of the server (App\Support\ServerHealth)
        $space = app(ServerHealth::class)->space();
        $free = $space['free_bytes'];
        $total = $space['total_bytes'];

        if ($free === null || $total === null) {
            return ['free_bytes' => null, 'free_share' => null, 'hours_left' => null];
        }

        $hour = Media::where('event_id', $meeting->id)->where('storage_state', Media::STORAGE_STORED)->where('storage_verified_at', '>=', now()->subHour())->sum('size_bytes');
        $rate = (int) $hour / 3600;

        return [
            'free_bytes' => (int) $free,
            'free_share' => round($free / $total, 3),
            'hours_left' => $rate > 0 ? round($free / $rate / 3600, 1) : null,
        ];
    }

    /** The shape of the day: loaded and renamed per hour (05, section 3.1). */
    private function hourly(Event $meeting, array $editorIds): array
    {
        if ($editorIds === []) {
            return [];
        }

        $loaded = DB::table('media')->selectRaw("date_trunc('hour', created_at) AS hour, count(*) AS n")->where('event_id', $meeting->id)->whereIn('editor_id', $editorIds)->groupBy('hour')->pluck('n', 'hour');
        $renamed = DB::table('media')->selectRaw("date_trunc('hour', renamed_at) AS hour, count(*) AS n")->where('event_id', $meeting->id)->whereIn('editor_id', $editorIds)->whereNotNull('renamed_at')->groupBy('hour')->pluck('n', 'hour');
        $hours = array_unique(array_merge(array_keys($loaded->all()), array_keys($renamed->all())));
        sort($hours);

        // The rows keep the app's clock as written, so a bucket's label is read in the app's timezone
        return array_map(fn ($hour) => ['hour' => Carbon::parse($hour)->toISOString(), 'loaded' => (int) ($loaded[$hour] ?? 0), 'renamed' => (int) ($renamed[$hour] ?? 0)], $hours);
    }

    private function previewBacklog(Event $meeting): array
    {
        $pending = Media::where('event_id', $meeting->id)->whereIn('proxy_state', [Media::PROXY_PENDING, Media::PROXY_PROCESSING]);

        return ['count' => (clone $pending)->count(), 'oldest_minutes' => (int) ((clone $pending)->min('storage_verified_at') ? now()->diffInMinutes(Carbon::parse((clone $pending)->min('storage_verified_at'))) : 0)];
    }

    private function openIssues(Event $meeting): array
    {
        return DB::table('issues')->join('media', 'media.id', '=', 'issues.media_id')->where('media.event_id', $meeting->id)->where('issues.status', 'open')->selectRaw('severity, count(*) AS n')->groupBy('severity')->pluck('n', 'severity')->all();
    }

    /** The exceptions list of section 3.5, from the board's own rows, most severe first. */
    private function exceptionsOf(array $board): array
    {
        $list = [];

        foreach ($board['editors'] as $row) {
            $c = $row['counts'];
            $who = ['id' => $row['user_id'], 'name' => $row['name'], 'agent_id' => $row['agent_id']];

            if ($row['card'] && $row['card']['overdue']) {
                $list[] = ['type' => 'card_overdue', 'severity' => $row['card']['minutes'] > 2 * self::CARD_TARGET_MINUTES ? 'critical' : 'warning', 'editor' => $who, 'card' => $row['card'], 'action' => 'nudge', 'message' => "{$row['card']['label']} has been in {$row['name']}’s computer for {$row['card']['minutes']} minutes; the camera is waiting."];
            }
            if ($c['deleted_locally'] > 0) {
                $list[] = ['type' => 'deleted_locally', 'severity' => 'critical', 'editor' => $who, 'count' => $c['deleted_locally'], 'action' => 'view', 'message' => "{$c['deleted_locally']} clip(s) of {$row['name']} were deleted from their computer before reaching the server."];
            }
            if ($c['sync_stuck'] > 0) {
                $list[] = ['type' => 'sync_stuck', 'severity' => 'warning', 'editor' => $who, 'count' => $c['sync_stuck'], 'action' => 'nudge', 'message' => "{$c['sync_stuck']} clip(s) of {$row['name']} have failed to reach the server for over ".self::SYNC_STUCK_MINUTES.' minutes.'];
            }
            if ($c['copy_failed'] > 0) {
                $list[] = ['type' => 'copy_problem', 'severity' => 'warning', 'editor' => $who, 'count' => $c['copy_failed'], 'action' => 'view', 'message' => "{$c['copy_failed']} clip(s) of {$row['name']} could not be copied or read."];
            }
            if (in_array('offline_with_undecided', $row['alerts'], true)) {
                $list[] = ['type' => 'offline_with_undecided', 'severity' => 'info', 'editor' => $who, 'count' => $c['undecided'], 'action' => 'call', 'phone' => $row['phone'], 'message' => "{$row['name']} is ".($row['presence'] === 'stale' ? 'stale' : 'off')." with {$c['undecided']} clip(s) still to name."];
            }
            foreach (['no_encryption' => ['device_risk', 'No disk encryption on %s’s computer.'], 'hard_disk' => ['device_risk', '%s’s computer has a hard disk: copies will be slow.'], 'low_disk' => ['device_risk', '%s’s computer has under 20 GB free.']] as $alert => [$type, $text]) {
                if (in_array($alert, $row['alerts'], true)) {
                    $list[] = ['type' => $type, 'severity' => $alert === 'low_disk' ? 'warning' : 'info', 'editor' => $who, 'risk' => $alert, 'action' => 'view_device', 'message' => sprintf($text, $row['name'])];
                }
            }
        }

        if ($board['nas']['free_share'] !== null && $board['nas']['free_share'] < self::NAS_LOW_SHARE) {
            $list[] = ['type' => 'nas_space', 'severity' => $board['nas']['free_share'] < 0.05 ? 'critical' : 'warning', 'action' => 'open_storage', 'message' => 'The server has '.round($board['nas']['free_share'] * 100).' % of its space left.'];
        }
        if ($board['preview_backlog']['count'] > self::PREVIEW_BACKLOG || $board['preview_backlog']['oldest_minutes'] > 30) {
            $list[] = ['type' => 'preview_backlog', 'severity' => 'warning', 'count' => $board['preview_backlog']['count'], 'oldest_minutes' => $board['preview_backlog']['oldest_minutes'], 'action' => 'view_queue', 'message' => "{$board['preview_backlog']['count']} clips are waiting for their preview, the oldest for {$board['preview_backlog']['oldest_minutes']} minutes."];
        }

        $rank = ['critical' => 0, 'warning' => 1, 'info' => 2];

        usort($list, fn ($a, $b) => $rank[$a['severity']] <=> $rank[$b['severity']]);

        return ['total' => count($list), 'exceptions' => $list];
    }

    /** @return array{loaded: int, renamed: int, undecided: int, on_nas: int, copy_failed: int, sync_failed: int, decided_share: ?float} */
    private function total(array $rows): array
    {
        $sum = fn (string $key) => array_sum(array_map(fn ($row) => $row['counts'][$key], $rows));
        $renamed = $sum('renamed');
        $decided = $renamed + $sum('discarded') + $sum('undecided');

        return [
            'loaded' => $sum('loaded'), 'renamed' => $renamed, 'undecided' => $sum('undecided'), 'on_nas' => $sum('on_nas'),
            'copy_failed' => $sum('copy_failed'), 'sync_failed' => $sum('sync_failed'),
            'decided_share' => $decided > 0 ? (float) ($renamed / $decided) : null,
        ];
    }

    /** The editors of the groups: members with the editor role, active users. */
    private function editorsOf(array $groupIds): array
    {
        if ($groupIds === []) {
            return [];
        }

        return DB::table('group_members')->whereIn('group_id', $groupIds)
            ->join('users', 'users.id', '=', 'group_members.user_id')->whereNull('users.deleted_at')
            ->join('user_roles', 'user_roles.user_id', '=', 'users.id')->join('roles', 'roles.id', '=', 'user_roles.role_id')->where('roles.slug', 'editor')
            ->distinct()->pluck('users.id')->map(fn ($id) => (int) $id)->all();
    }
}
