<?php

namespace App\Services;

use App\Models\AuditLog;
use App\Models\Backup;
use App\Models\BackupDrive;
use App\Models\DeviceMediaCopy;
use App\Models\Event;
use App\Models\Media;
use App\Models\SystemSetting;
use App\Models\User;
use Illuminate\Support\Facades\DB;

/**
 * The retention report (docs/upgrade/07-delivery-plan.md, 6.6; 06, section 5): what each closed
 * meeting holds on the server, where its second copies are, and whether it may be archived.
 * Archiving is a record, taken by an administrator, that the masters may leave the server by
 * hand: from then on the disks are the only copy, so it is refused while any reason stands. A
 * meeting may be archived when it is closed, every kept clip is on a backup disk in service, no
 * copy is left on a computer, and the days the policy sets have passed since the closing.
 * Nothing here moves or removes a file: the removal of a clip is a request (6.5), never this.
 */
class RetentionService
{
    public const DAYS = 'retention.archive_after_days';

    /** The default, until an administrator sets it: a month after the closing */
    public const DEFAULT_DAYS = 30;

    public const MIN_DAYS = 7;

    public const MAX_DAYS = 3650;

    public function __construct(private readonly BackupService $backup, private readonly NotificationService $notifications)
    {
    }

    public function policy(): array
    {
        $days = SystemSetting::get(self::DAYS);

        return ['archive_after_days' => $this->within($days)];
    }

    /** The days as the policy says them, or the default when nothing or something unusable is kept. */
    private function within(mixed $days): int
    {
        if (! is_numeric($days) || (float) $days !== floor((float) $days)) {
            return self::DEFAULT_DAYS;
        }

        return (int) min(self::MAX_DAYS, max(self::MIN_DAYS, (int) $days));
    }

    /** What is wrong with the days as sent, or null when they may be kept. */
    public static function daysError(mixed $days): ?string
    {
        if (! is_numeric($days) || (float) $days !== floor((float) $days) || (int) $days < self::MIN_DAYS || (int) $days > self::MAX_DAYS) {
            return 'archive_after_days is a whole number between '.self::MIN_DAYS.' and '.self::MAX_DAYS.'.';
        }

        return null;
    }

    /** An administrator sets the days once for every meeting. */
    public function savePolicy(User $by, mixed $days): array
    {
        if ($error = self::daysError($days)) {
            return ['ok' => false, 'status' => 422, 'error' => 'bad_setting', 'key' => 'archive_after_days', 'message' => $error];
        }

        $before = $this->policy();
        SystemSetting::set(self::DAYS, (string) (int) $days, 'integer', 'retention');
        $after = $this->policy();

        AuditLog::log('retention.settings', $by, null, null, $before, $after);

        return ['ok' => true, 'policy' => $after];
    }

    /**
     * Every closed or archived meeting, the newest closing first, with what it holds and
     * whether it may be archived; `event` for one.
     *
     * @return array{policy: array{archive_after_days: int}, meetings: array<int, array>, totals: array{meetings: int, archived: int, may_archive: int, may_archive_bytes: int, bytes: int, on_computers: int, not_on_disks: int}, updated_at: string}
     */
    public function board(?Event $event = null): array
    {
        $policy = $this->policy();
        $now = now();

        $meetings = Event::query()->whereNull('deleted_at')
            ->where(fn ($query) => $query->where('closeout_state', Event::CLOSEOUT_CLOSED)->orWhere('status', 'archived'))
            ->when($event !== null, fn ($query) => $query->whereKey($event->id))
            ->orderByDesc('closed_at')->orderByDesc('id')->get();

        $cards = $meetings->map(fn (Event $meeting) => $this->card($meeting, $policy['archive_after_days'], $now))->values()->all();

        $totals = ['meetings' => count($cards), 'archived' => 0, 'may_archive' => 0, 'may_archive_bytes' => 0, 'bytes' => 0, 'on_computers' => 0, 'not_on_disks' => 0];

        foreach ($cards as $card) {
            $totals['archived'] += $card['archived'] ? 1 : 0;
            $totals['may_archive'] += $card['may_archive'] ? 1 : 0;
            $totals['may_archive_bytes'] += $card['may_archive'] ? $card['bytes'] : 0;
            $totals['bytes'] += $card['archived'] ? 0 : $card['bytes'];
            $totals['on_computers'] += $card['on_computers'];
            $totals['not_on_disks'] += $card['not_on_disks'];
        }

        return ['policy' => $policy, 'meetings' => $cards, 'totals' => $totals, 'updated_at' => $now->toIso8601String()];
    }

    /**
     * One meeting: what it holds, where its copies are, and whether it may be archived, with
     * every reason it may not.
     *
     * @return array{id: int, code: string, name: string, status: string, closed_at: ?string, archived: bool, archived_at: ?string, archived_by: ?array{id: int, name: string}, archive_note: ?string, days_since_closed: ?int, days_left: ?int, archive_from: ?string, clips: int, bytes: int, on_disks: int, not_on_disks: int, disks: array<int, array{id: int, label: string, state: string, clips: int}>, on_computers: int, on_computers_bytes: int, removed: int, may_archive: bool, reasons: array<int, array{code: string, n?: int, day?: string}>, state: string}
     */
    public function card(Event $meeting, ?int $days = null, ?\Carbon\Carbon $now = null): array
    {
        $now ??= now();
        $days ??= $this->policy()['archive_after_days'];
        $closedAt = $meeting->closed_at ?? null;
        $archived = $meeting->status === 'archived' || $meeting->archived_at !== null;
        $since = $closedAt === null ? null : (int) $closedAt->copy()->startOfDay()->diffInDays($now->copy()->startOfDay());
        $from = $closedAt === null ? null : $closedAt->copy()->addDays($days);
        $daysLeft = $from === null ? null : max(0, (int) $now->copy()->startOfDay()->diffInDays($from->copy()->startOfDay()));

        // What the meeting keeps on the server: renamed clips and clips kept without a name, none removed
        $kept = DB::table('media')->where('event_id', $meeting->id)->whereIn('tag_status', [Media::TAG_TAGGED, Media::TAG_UNTAGGED])->whereNull('removed_from_storage_at')->whereNull('deleted_at');
        $clips = (clone $kept)->count();
        $bytes = (int) (clone $kept)->sum('size_bytes');
        $removed = (int) DB::table('media')->where('event_id', $meeting->id)->whereNotNull('removed_from_storage_at')->whereNull('deleted_at')->count();

        // The second copies: the backup service's own count, the disks in service holding each clip
        $coverage = $this->backup->coverage($meeting);
        $onDisks = (int) ($coverage['totals']['on_disk'] ?? 0);
        $notOnDisks = max(0, $clips - $onDisks);
        $inService = BackupDrive::query()->get()->filter(fn (BackupDrive $drive) => $drive->inService())->pluck('id')->all();
        $disks = Backup::query()->whereHas('media', fn ($query) => $query->where('event_id', $meeting->id)->whereNull('removed_from_storage_at')->whereIn('tag_status', [Media::TAG_TAGGED, Media::TAG_UNTAGGED]))
            ->where('is_verified', true)->whereNull('erased_at')->get(['backup_drive_id'])->countBy('backup_drive_id');
        $driveRows = BackupDrive::query()->whereIn('id', $disks->keys()->all())->get();

        $diskCards = $disks->map(fn (int $count, int $driveId) => [
            'id' => $driveId, 'label' => (string) ($driveRows->firstWhere('id', $driveId)?->display_label ?? "Disk {$driveId}"),
            'state' => ! in_array($driveId, $inService, true) ? ($driveRows->firstWhere('id', $driveId)?->lost_at !== null ? 'lost' : ($driveRows->firstWhere('id', $driveId)?->status === BackupDrive::RETIRED ? 'retired' : 'unmarked')) : 'in_service',
            'clips' => $count,
        ])->sortBy('label')->values()->all();

        // Copies still on computers: on the computer, renamed, or in a computer's trash
        $onComputers = DB::table('device_media_copies as c')->join('media as m', 'm.id', '=', 'c.media_id')->where('c.event_id', $meeting->id)
            ->whereNull('m.removed_from_storage_at')->whereIn('m.tag_status', [Media::TAG_TAGGED, Media::TAG_UNTAGGED])->whereIn('c.state', [DeviceMediaCopy::PRESENT, DeviceMediaCopy::RENAMED, DeviceMediaCopy::TRASHED])
            ->selectRaw('count(*) AS n, coalesce(sum(c.size_bytes), 0) AS bytes')->first();

        $reasons = [];

        if ($closedAt === null) {
            $reasons[] = ['code' => 'not_closed'];
        }

        if ($clips > 0 && $onDisks === 0) {
            $reasons[] = ['code' => 'no_disk', 'n' => $clips];
        } elseif ($notOnDisks > 0) {
            $reasons[] = ['code' => 'not_on_disks', 'n' => $notOnDisks];
        }

        if ((int) ($onComputers->n ?? 0) > 0) {
            $reasons[] = ['code' => 'on_computers', 'n' => (int) $onComputers->n];
        }

        if ($from !== null && $now->lt($from)) {
            $reasons[] = ['code' => 'too_recent', 'day' => $from->copy()->startOfDay()->toIso8601String()];
        }

        $may = ! $archived && $reasons === [];
        $state = $archived ? 'archived' : ($may ? 'may_archive' : (array_column($reasons, 'code') === ['too_recent'] ? 'waiting' : 'not_ready'));

        return [
            'id' => $meeting->id, 'code' => $meeting->code, 'name' => $meeting->name, 'status' => $meeting->status,
            'closed_at' => $closedAt?->toIso8601String(), 'days_since_closed' => $since, 'days_left' => $daysLeft, 'archive_from' => $from?->copy()->startOfDay()->toIso8601String(),
            'archived' => $archived, 'archived_at' => $meeting->archived_at?->toIso8601String(), 'archived_by' => $meeting->archived_by !== null ? ['id' => (int) $meeting->archived_by, 'name' => (string) ($meeting->archivedBy?->name ?? '')] : null, 'archive_note' => $meeting->archive_note,
            'clips' => $clips, 'bytes' => $bytes, 'on_disks' => $onDisks, 'not_on_disks' => $notOnDisks, 'disks' => $diskCards,
            'on_computers' => (int) ($onComputers->n ?? 0), 'on_computers_bytes' => (int) ($onComputers->bytes ?? 0), 'removed' => $removed,
            'may_archive' => $may, 'reasons' => $reasons, 'state' => $state,
        ];
    }

    /** An administrator archives a meeting as a record: refused while any reason stands, said with each of them. */
    public function archive(User $by, Event $meeting, ?string $note): array
    {
        if ($meeting->status === 'archived' || $meeting->archived_at !== null) {
            return ['ok' => false, 'status' => 409, 'error' => 'already_archived', 'message' => "{$meeting->name} is archived already."];
        }

        $card = $this->card($meeting);

        if (! $card['may_archive']) {
            return ['ok' => false, 'status' => 409, 'error' => 'not_ready', 'message' => "{$meeting->name} may not be archived yet.", 'reasons' => $card['reasons']];
        }

        $before = ['status' => $meeting->status, 'archived_at' => $meeting->archived_at];
        $meeting->forceFill(['status' => 'archived', 'archived_at' => now(), 'archived_by' => $by->id, 'archive_note' => $note !== null && trim($note) !== '' ? trim($note) : null])->save();

        AuditLog::log('retention.archived', $by, 'Event', $meeting->id, $before, ['status' => 'archived', 'archived_at' => $meeting->archived_at->toIso8601String(), 'note' => $meeting->archive_note, 'bytes' => $card['bytes']]);

        return ['ok' => true, 'meeting' => $this->card($meeting->fresh())];
    }

    /**
     * The clock's part, once a day: a meeting that may be archived now and was never said
     * so is said once to the administrators, the coordinator and the backup team, since the
     * disks are the only copy from then on and the masters leave the server by their hands.
     *
     * @return array{announced: int}
     */
    public function sweep(): array
    {
        $announced = 0;
        $days = $this->policy()['archive_after_days'];

        $meetings = Event::query()->whereNull('deleted_at')->where('status', '!=', 'archived')->whereNull('archived_at')->whereNull('retention_announced_at')
            ->where('closeout_state', Event::CLOSEOUT_CLOSED)->whereNotNull('closed_at')->get();

        foreach ($meetings as $meeting) {
            $card = $this->card($meeting, $days);

            if (! $card['may_archive']) {
                continue;
            }

            $meeting->forceFill(['retention_announced_at' => now()])->save();
            $announced++;

            $what = $card['bytes'] > 0 ? number_format($card['clips']).' clips, '.round($card['bytes'] / 1_000_000_000, 1).' GB on the server' : 'no clips left on the server';
            $label = $card['disks'][0]['label'] ?? 'the disks';

            foreach ($this->peopleToTell() as $person) {
                $this->notifications->tell($person, 'retention', 'info', "{$meeting->name} may be archived", "Closed {$card['days_since_closed']} days ago; every clip is on a backup disk in service ({$label}) and no copy is left on a computer: {$what}. An administrator marks it archived on Data protection; the masters then leave the server by hand.", ['retention' => true, 'event_id' => $meeting->id]);
            }

            AuditLog::log('retention.announced', null, 'Event', $meeting->id, null, ['days' => $days, 'clips' => $card['clips'], 'bytes' => $card['bytes']]);
        }

        return ['announced' => $announced];
    }

    /** Administrators, the coordinator and the backup team: who decides and whose hands do it. Oldest account first. @return User[] */
    private function peopleToTell(): array
    {
        return User::query()->whereHas('roles', fn ($query) => $query->whereIn('slug', ['admin', 'team-lead', 'backup-lead', 'backup']))->whereNull('deleted_at')->orderBy('users.id')->get()->all();
    }
}
