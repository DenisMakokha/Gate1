<?php

namespace App\Services;

use App\Models\AuditLog;
use App\Models\Event;
use App\Models\MeetingSignoff;
use App\Models\Notification;
use App\Models\SystemSetting;
use App\Models\User;
use App\Support\ServerHealth;
use Carbon\Carbon;
use Illuminate\Support\Facades\DB;

/**
 * The alerts of 05-oversight, section 5: every minute, for each active meeting, the rules are
 * read from the board and what is true is told once to the people who act on it. A warning still
 * true after the SLA is raised a level and the next role up is told; something still true is told
 * again after a while; a finding that stops being true is closed, and told again if it returns.
 */
class AlertService
{
    public function __construct(private readonly OversightService $oversight, private readonly NotificationService $notifications, private readonly ServerHealth $health)
    {
    }

    /** Runs the rules for the active meetings (or one given), and for the server itself. @return array{told: int, escalated: int, closed: int} */
    public function run(?Event $meeting = null): array
    {
        $total = ['told' => 0, 'escalated' => 0, 'closed' => 0];

        foreach ($meeting ? [$meeting] : Event::where('status', 'active')->get() as $one) {
            $count = $this->evaluate($one);
            $total['told'] += $count['told'];
            $total['escalated'] += $count['escalated'];
            $total['closed'] += $count['closed'];
        }

        // The server's own state is read whether or not a meeting is in progress
        $count = $this->evaluateServer();
        $total['told'] += $count['told'];
        $total['closed'] += $count['closed'];

        return $total;
    }

    /**
     * The rules for the server itself (06, section 8.5): room on the volume that holds the
     * masters, and whether Redis takes a write. Told to the administrators and the coordinator,
     * once while true and again after a while; closed when it stops being true. There is no
     * level to raise: these are already the administrators'.
     *
     * @return array{told: int, closed: int}
     */
    public function evaluateServer(): array
    {
        $now = now();
        $again = (int) (SystemSetting::get('oversight.renotify_minutes', 60) ?? 60);
        $told = 0;
        $open = [];

        foreach ($this->serverFindings($now) as $finding) {
            $open[$finding['key']] = true;
            $earlier = $this->openNotifications($finding['key']);

            foreach ($finding['to'] as $to) {
                $mine = $earlier->last(fn (Notification $note) => $note->user_id === $to->id && $note->severity === $finding['severity']);

                if ($mine !== null && $mine->created_at->gt($now->copy()->subMinutes($again))) {
                    continue;
                }

                $this->notifications->tell($to, $finding['type'], $finding['severity'], $finding['title'], $finding['body'], $finding['data'] + ['key' => $finding['key'], 'alert' => true]);
                $told++;
            }
        }

        $closed = 0;

        foreach (Notification::whereNotNull('data->key')->whereRaw("data->>'key' like 'server:%'")->whereRaw("data->>'alert' = 'true'")->whereNull('data->closed_at')->get() as $note) {
            if (isset($open[$note->data['key']])) {
                continue;
            }

            $data = $note->data;
            $data['closed_at'] = $now->toISOString();
            $note->data = $data;
            $note->save();
            $closed++;
        }

        return ['told' => $told, 'closed' => $closed];
    }

    /** What is true of the server now: each finding { key, type, severity, title, body, to: User[], data: array }. */
    public function serverFindings(?Carbon $now = null): array
    {
        $people = User::query()->whereHas('roles', fn ($query) => $query->whereIn('slug', ['admin', 'team-lead']))->whereNull('deleted_at')->where('is_active', true)->where('approval_status', 'approved')->orderBy('users.id')->get()->all();
        $list = [];
        $space = $this->health->space();

        if (($space['free_share'] ?? null) !== null && $space['free_share'] < OversightService::NAS_LOW_SHARE) {
            $critical = $space['free_share'] < 0.05;
            $list[] = [
                'key' => 'server:space', 'type' => 'nas_space', 'severity' => $critical ? 'critical' : 'warning', 'title' => self::TITLES['nas_space'],
                'body' => 'The server has '.round($space['free_share'] * 100).' % of the space on its footage volume left'.($critical ? '. Uploads pause when none is; nothing is refused until then.' : '.'),
                'to' => $people, 'data' => ['server' => true, 'free_share' => $space['free_share']],
            ];
        }

        if (! $this->health->redisAcceptsWrites()) {
            $list[] = [
                'key' => 'server:redis', 'type' => 'redis_writes', 'severity' => 'critical', 'title' => self::TITLES['redis_writes'],
                'body' => 'Redis refuses a write. Nothing already queued is lost, since nothing is evicted, but no new work can be queued and the cache cannot be written until memory is freed or the limit is raised (the operator\'s book, section 10).',
                'to' => $people, 'data' => ['server' => true],
            ];
        }

        return $list;
    }

    /** The rules for one meeting, and the telling. */
    public function evaluate(Event $meeting): array
    {
        $now = now();
        $sla = (int) (SystemSetting::get('escalation.sla_minutes', 30) ?? 30);
        $again = (int) (SystemSetting::get('oversight.renotify_minutes', 60) ?? 60);
        $findings = $this->findings($meeting, $now);
        $open = [];
        $told = 0;
        $escalated = 0;

        foreach ($findings as $finding) {
            $open[$finding['key']] = true;
            $earlier = $this->openNotifications($finding['key']);
            $first = $earlier->first();

            // Each person is told once when it starts for them at this level, and again after a while
            foreach ($finding['to'] as $to) {
                $mine = $earlier->last(fn (Notification $note) => $note->user_id === $to->id && $note->severity === $finding['severity']);

                if ($mine !== null && $mine->created_at->gt($now->copy()->subMinutes($again))) {
                    continue;
                }

                $this->notifications->tell($to, $finding['type'], $finding['severity'], $finding['title'], $finding['body'], $finding['data'] + ['key' => $finding['key'], 'event_id' => $meeting->id, 'alert' => true]);
                $told++;
            }

            // A warning still true after the SLA is raised a level, once, to the next role up
            $raise = $finding['severity'] === 'warning' && $first !== null && $first->created_at->lte($now->copy()->subMinutes($sla))
                && ! $earlier->contains(fn (Notification $note) => (bool) ($note->data['escalated'] ?? false));

            if ($raise) {
                foreach ($finding['next'] as $to) {
                    $this->notifications->tell($to, $finding['type'], 'critical', $finding['title'].' — still true after '.$sla.' minutes', $finding['body'], $finding['data'] + ['key' => $finding['key'], 'event_id' => $meeting->id, 'alert' => true, 'escalated' => true]);
                    $told++;
                }

                AuditLog::log('oversight.alert_escalated', null, 'Alert', null, null, ['event_id' => $meeting->id, 'key' => $finding['key'], 'type' => $finding['type'], 'told' => array_map(fn (User $user) => $user->id, $finding['next'])]);
                $escalated++;
            }
        }

        // What is no longer true is closed, so that it can be told again if it returns
        $stale = Notification::whereNotNull('data->key')->whereRaw("data->>'alert' = 'true'")->whereNull('data->closed_at')->get()
            ->filter(fn (Notification $note) => ($note->data['event_id'] ?? null) === $meeting->id && ! isset($open[$note->data['key']]));
        $closed = 0;

        foreach ($stale as $note) {
            $data = $note->data;
            $data['closed_at'] = $now->toISOString();
            $note->data = $data;
            $note->save();
            $closed++;
        }

        return ['told' => $told, 'escalated' => $escalated, 'closed' => $closed];
    }

    /**
     * What is true now, from the meeting's own exceptions and the two rules that are not on the
     * board: who to tell, who is next, and the words. Each finding: { key, type, severity, title, body, to: User[], next: User[], data: array }.
     */
    public function findings(Event $meeting, ?Carbon $now = null): array
    {
        $now ??= now();
        $people = new AlertPeople($meeting);
        $rows = $this->oversight->boardOf($meeting);
        $exceptions = $this->oversight->meetingExceptions($meeting)['exceptions'];
        $list = [];

        foreach ($exceptions as $item) {
            $editor = $item['editor'] ?? null;
            $type = $item['type'];
            $key = null;
            $to = [];
            $next = [];
            $data = [];

            if ($type === 'card_overdue') {
                $very = $item['severity'] === 'critical';
                $key = 'card:'.$item['card']['label'];
                // Overdue is the leader's; very overdue (more than twice the target) is the coordinator's too
                $to = $very ? array_merge($people->leadersOf($editor['id']), $people->coordinators()) : $people->leadersOf($editor['id']);
                $next = $people->coordinators();
                $data = ['editor_id' => $editor['id'], 'card' => $item['card']];
                $type = $very ? 'card_very_overdue' : 'card_overdue';
            } elseif ($type === 'deleted_locally') {
                $key = 'deleted:'.$editor['id'];
                $to = array_merge($people->leadersOf($editor['id']), $people->coordinators());
                $data = ['editor_id' => $editor['id'], 'count' => $item['count']];
            } elseif ($type === 'sync_stuck') {
                $key = 'sync:'.$editor['id'];
                $to = $people->leadersOf($editor['id']);
                $next = $people->coordinators();
                $data = ['editor_id' => $editor['id'], 'count' => $item['count']];
            } elseif ($type === 'copy_problem') {
                $key = 'copy:'.$editor['id'];
                $to = $people->leadersOf($editor['id']);
                $next = $people->coordinators();
                $data = ['editor_id' => $editor['id'], 'count' => $item['count']];
            } elseif ($type === 'offline_with_undecided') {
                $key = 'away:'.$editor['id'];
                $to = $people->leadersOf($editor['id']);
                $data = ['editor_id' => $editor['id'], 'count' => $item['count'], 'phone' => $item['phone'] ?? null];
            } elseif ($type === 'device_risk') {
                $key = 'risk:'.$editor['id'].':'.$item['risk'];
                $to = $item['risk'] === 'no_encryption' ? $people->admins() : array_merge($people->leadersOf($editor['id']), $people->editors([$editor['id']]));
                $data = ['editor_id' => $editor['id'], 'risk' => $item['risk']];
                $type = $item['risk'];
            } elseif ($type === 'preview_backlog') {
                $key = 'preview';
                $to = $people->admins();
            }

            if ($key === null) {
                continue;
            }

            $list[] = ['key' => $key, 'type' => $type, 'severity' => $item['severity'], 'title' => self::TITLES[$type] ?? $type, 'body' => $item['message'], 'to' => $people->distinct($to), 'next' => $people->distinct($next), 'data' => $data];
        }

        // The clips still to name on the meeting's last day, from the hour set for it (section 5)
        $from = SystemSetting::get('oversight.close_warning_time', '16:00') ?? '16:00';
        $lastDay = $meeting->end_date?->isSameDay($now) ?? false;

        if ($lastDay && $now->format('H:i') >= $from) {
            foreach ($rows['editors'] as $row) {
                if ($row['counts']['undecided'] > 0) {
                    $list[] = [
                        'key' => 'close:'.$row['user_id'], 'type' => 'undecided_near_close', 'severity' => 'warning', 'title' => self::TITLES['undecided_near_close'],
                        'body' => "{$row['counts']['undecided']} clip(s) of {$row['name']} still have no name, and the meeting ends today.",
                        'to' => $people->distinct(array_merge($people->editors([$row['user_id']]), $people->leadersOf($row['user_id']))), 'next' => $people->coordinators(),
                        'data' => ['editor_id' => $row['user_id'], 'count' => $row['counts']['undecided']],
                    ];
                }
            }
        }

        // The close-out (section 6), once it is on: a sign-off still open after the SLA is pressed for with
        // the editor and their leaders told; a sign-off ready and unsigned after the SLA is pressed on the
        // leaders; a meeting with nothing left open is told to those who close it
        if (in_array($meeting->closeout_state, [Event::CLOSEOUT_OPEN, Event::CLOSEOUT_IN_PROGRESS, Event::CLOSEOUT_READY], true)) {
            $waiting = $now->copy()->subMinutes((int) (SystemSetting::get('escalation.sla_minutes', 30) ?? 30));

            foreach (MeetingSignoff::where('event_id', $meeting->id)->get() as $signoff) {
                $leaders = $people->leadersOf((int) $signoff->editor_id);
                $name = $people->editors([(int) $signoff->editor_id])[0]?->name ?? 'An editor';
                $data = ['signoff_id' => $signoff->id, 'editor_id' => $signoff->editor_id, 'closeout' => true];

                if ($signoff->state === MeetingSignoff::OPEN && $meeting->closeout_started_at?->lte($waiting)) {
                    $list[] = [
                        'key' => 'signoff:open:'.$signoff->id, 'type' => 'signoff_open', 'severity' => 'warning', 'title' => self::TITLES['signoff_open'],
                        'body' => $name.' still has '.$signoff->undecided_count.' clip(s) to name and '.$signoff->sync_pending_count.' on their way to the server, '.$now->diffInMinutes($meeting->closeout_started_at).' minutes after the close-out started.',
                        'to' => $people->distinct(array_merge($leaders, $people->editors([(int) $signoff->editor_id]))), 'next' => $people->coordinators(), 'data' => $data,
                    ];
                } elseif ($signoff->state === MeetingSignoff::READY && $signoff->ready_at?->lte($waiting)) {
                    $list[] = [
                        'key' => 'signoff:ready:'.$signoff->id, 'type' => 'signoff_ready', 'severity' => 'warning', 'title' => self::TITLES['signoff_ready'],
                        'body' => 'Nothing is left outstanding for '.$name.'; their sign-off has waited '.$now->diffInMinutes($signoff->ready_at).' minutes to be signed.',
                        'to' => $people->distinct($leaders), 'next' => $people->coordinators(), 'data' => $data,
                    ];
                }
            }

            if ($meeting->closeout_state === Event::CLOSEOUT_READY) {
                $list[] = [
                    'key' => 'closeout:ready', 'type' => 'closeout_ready', 'severity' => 'info', 'title' => self::TITLES['closeout_ready'],
                    'body' => 'No sign-off is open for '.$meeting->code.'. The meeting can be closed.',
                    'to' => $people->distinct(array_merge($people->coordinators(), $people->admins())), 'next' => [], 'data' => ['closeout' => true],
                ];
            }
        }

        return $list;
    }

    /** The notifications of one finding that are still open, oldest first. */
    private function openNotifications(string $key)
    {
        return Notification::whereRaw("data->>'key' = ?", [$key])->whereNull('data->closed_at')->orderBy('created_at')->get();
    }

    private const TITLES = [
        'card_overdue' => 'Card overdue', 'card_very_overdue' => 'Card very overdue', 'deleted_locally' => 'Clip deleted locally', 'sync_stuck' => 'Sync stuck',
        'copy_problem' => 'Copy problem', 'offline_with_undecided' => 'Editor away with clips to name', 'no_encryption' => 'No disk encryption', 'hard_disk' => 'Hard disk',
        'low_disk' => 'Low disk', 'nas_space' => 'Server space', 'preview_backlog' => 'Preview backlog', 'undecided_near_close' => 'Clips to name before the meeting ends',
        'signoff_open' => 'Sign-off still open', 'signoff_ready' => 'Sign-off waiting to be signed', 'closeout_ready' => 'Close-out ready',
        'redis_writes' => 'Redis refuses writes',
    ];
}

/** Who is told: the leaders of an editor's groups, the coordinator, the administrators, the editor. Resolved once per run. */
class AlertPeople
{
    private array $leaders = [];

    private ?array $coordinators = null;

    private ?array $admins = null;

    public function __construct(private readonly Event $meeting)
    {
    }

    /** @return User[] */
    public function leadersOf(int $editorId): array
    {
        if (! isset($this->leaders[$editorId])) {
            $ids = DB::table('group_members')->whereIn('group_id', DB::table('groups')->where('event_id', $this->meeting->id)->whereNotNull('leader_id')->select('id'))
                ->where('user_id', $editorId)->pluck('group_id');
            $leaderIds = DB::table('groups')->whereIn('id', $ids)->pluck('leader_id')->unique()->all();

            $this->leaders[$editorId] = User::whereIn('id', $leaderIds)->whereNull('deleted_at')->get()->all();
        }

        return $this->leaders[$editorId];
    }

    /** @return User[] */
    public function coordinators(): array
    {
        return $this->coordinators ??= $this->withRole('team-lead');
    }

    /** @return User[] */
    public function admins(): array
    {
        return $this->admins ??= $this->withRole('admin');
    }

    /** @param int[] $ids @return User[] */
    public function editors(array $ids): array
    {
        return User::whereIn('id', $ids)->whereNull('deleted_at')->get()->all();
    }

    /** The same person, told once, whoever else they are. @param User[] $users @return User[] */
    public function distinct(array $users): array
    {
        $seen = [];

        foreach ($users as $user) {
            $seen[$user->id] ??= $user;
        }

        return array_values($seen);
    }

    /** @return User[] */
    private function withRole(string $role): array
    {
        return User::whereNull('deleted_at')->whereHas('roles', fn ($q) => $q->where('slug', $role))->get()->all();
    }
}
