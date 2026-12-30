<?php

namespace App\Services;

use App\Models\BackupDrive;
use App\Models\Event;
use App\Models\Media;
use App\Models\User;
use App\Support\ServerHealth;
use Carbon\Carbon;
use Illuminate\Support\Facades\DB;

/**
 * The storage forecast (08, section 11): what the meeting has brought in and at what pace, the
 * room the server has and how long it lasts, the room each disk has and how long it lasts at its
 * own pace, whether the disks in service can hold what is still to copy, and whose footage it is,
 * by group and by editor, never to rank. The counts are the Backup page's own (BackupService's
 * coverage), so what the two pages say agrees.
 */
class StorageForecast
{
    public function __construct(private readonly BackupService $backup)
    {
    }

    public function reportOf(?Event $meeting): array
    {
        $now = now();

        if ($meeting === null) {
            return ['event' => null, 'brought_in' => null, 'pace' => null, 'server' => null, 'disks' => [], 'to_copy' => null, 'room' => null, 'by_group' => [], 'by_editor' => [], 'generated_at' => $now->toISOString()];
        }

        $coverage = $this->backup->coverage($meeting);
        $inService = $this->backup->inServiceDiskIds();
        $broughtIn = $this->broughtIn($meeting);
        $copied = $this->copiedByEditor($meeting, $inService);
        $toCopyBytes = $broughtIn['bytes'] - array_sum($copied->all());

        $drives = BackupDrive::query()->get()->sortBy(fn (BackupDrive $drive) => [$drive->state === 'in_service' ? 0 : 1, mb_strtolower($drive->display_label)])->values();
        $pace = $this->pace($meeting, $now);

        $names = User::whereIn('id', array_keys($coverage['editors']))->pluck('name', 'id');
        $groups = DB::table('group_members as gm')->join('groups as g', 'g.id', '=', 'gm.group_id')->where('g.event_id', $meeting->id)->whereIn('gm.user_id', array_keys($coverage['editors']))->orderBy('g.group_code')->get(['gm.user_id', 'g.id', 'g.group_code', 'g.name'])->groupBy('user_id');
        $editors = [];

        foreach ($coverage['editors'] as $userId => $mine) {
            $group = $groups->get($userId)?->first();

            $editors[] = [
                'editor_id' => $userId,
                'name' => $names[$userId] ?? null,
                'group_id' => $group?->id,
                'group_code' => $group?->group_code,
                'group_name' => $group?->name,
                'clips' => $mine['clips'],
                'bytes' => $mine['bytes'],
                'on_disk' => $mine['on_disk'],
                'on_disk_bytes' => (int) ($copied[$userId] ?? 0),
            ];
        }

        usort($editors, fn (array $a, array $b) => [$a['name'], $a['editor_id']] <=> [$b['name'], $b['editor_id']]);

        return [
            'event' => ['id' => $meeting->id, 'code' => $meeting->code, 'name' => $meeting->name],
            'brought_in' => $broughtIn,
            'pace' => $pace['team'],
            'server' => $this->server($meeting, $now),
            'disks' => $drives->map(fn (BackupDrive $drive) => [
                'id' => $drive->id,
                'label' => $drive->display_label,
                'state' => $drive->state,
                'purpose' => $drive->purpose,
                'capacity_bytes' => $drive->capacity_bytes,
                'used_bytes' => $drive->used_bytes,
                'free_bytes' => $drive->free_bytes,
                'clips' => $coverage['disks'][$drive->id]['clips'] ?? 0,
                'bytes' => $coverage['disks'][$drive->id]['bytes'] ?? 0,
                'hours_left' => $drive->inService() && $drive->free_bytes !== null && ($pace['disks'][$drive->id]['rate'] ?? 0) > 0
                    ? round($drive->free_bytes / $pace['disks'][$drive->id]['rate'] / 3600, 1)
                    : null,
            ])->values()->all(),
            'to_copy' => ['clips' => $coverage['totals']['clips'] - $coverage['totals']['on_disk'], 'bytes' => $toCopyBytes],
            'room' => $this->room($drives, $toCopyBytes),
            'by_group' => $this->byGroup($editors),
            'by_editor' => $editors,
            'generated_at' => $now->toISOString(),
        ];
    }

    /** What the meeting brought in, by the day it came in on the app's clock: the clips that count, as the Backup page counts them. */
    private function broughtIn(Event $meeting): array
    {
        // The rows keep the app's clock as written (OversightService::hourly), so the day is the column's own
        $days = DB::table('media')->selectRaw('created_at::date AS day')->selectRaw('COUNT(*) AS clips')->selectRaw('COALESCE(SUM(size_bytes), 0) AS bytes')
            ->where('event_id', $meeting->id)->whereIn('tag_status', [Media::TAG_TAGGED, Media::TAG_UNTAGGED])->whereNull('removed_from_storage_at')
            ->groupBy('day')->orderBy('day')->get();

        return [
            'clips' => (int) $days->sum('clips'),
            'bytes' => (int) $days->sum('bytes'),
            'by_day' => $days->map(fn ($day) => ['date' => Carbon::parse($day->day)->toDateString(), 'clips' => (int) $day->clips, 'bytes' => (int) $day->bytes])->all(),
        ];
    }

    /** The bytes of each editor's clips that have a copy, read back, on a disk in service. @return \Illuminate\Support\Collection<int, int> */
    private function copiedByEditor(Event $meeting, array $inService)
    {
        return DB::table('media')->selectRaw('editor_id, COALESCE(SUM(size_bytes), 0) AS bytes')
            ->where('event_id', $meeting->id)->whereIn('tag_status', [Media::TAG_TAGGED, Media::TAG_UNTAGGED])->whereNull('removed_from_storage_at')
            ->whereExists(fn ($query) => $query->selectRaw('1')->from('backups')->whereColumn('backups.media_id', 'media.id')->where('backups.is_verified', true)->whereIn('backups.backup_drive_id', $inService))
            ->groupBy('editor_id')->pluck('bytes', 'editor_id');
    }

    /**
     * The pace of the copies over the last day, as the Backup page counts it: the bytes of the runs that
     * ended and the seconds they took, for the team and for each disk.
     *
     * @return array{team: array{bytes_per_hour: int, over_hours: float}, disks: array<int, array{bytes: int, seconds: int, rate: float}>}
     */
    private function pace(Event $meeting, Carbon $now): array
    {
        $runs = DB::table('backup_runs')->where('event_id', $meeting->id)->whereNotNull('ended_at')->where('ended_at', '>=', $now->copy()->subDay())
            ->get(['backup_drive_id', 'bytes', 'started_at', 'ended_at']);

        $disks = [];

        foreach ($runs as $run) {
            $seconds = max(1, Carbon::parse($run->started_at)->diffInSeconds(Carbon::parse($run->ended_at)));
            $mine = &$disks[(int) $run->backup_drive_id];
            $mine ??= ['bytes' => 0, 'seconds' => 0];
            $mine['bytes'] += (int) $run->bytes;
            $mine['seconds'] += $seconds;
            unset($mine);
        }

        $bytes = array_sum(array_column($disks, 'bytes'));
        $seconds = array_sum(array_column($disks, 'seconds'));

        foreach ($disks as &$mine) {
            $mine['rate'] = $mine['seconds'] > 0 ? $mine['bytes'] / $mine['seconds'] : 0.0;
        }
        unset($mine);

        return ['team' => ['bytes_per_hour' => $seconds > 0 ? intdiv($bytes * 3600, $seconds) : 0, 'over_hours' => round($seconds / 3600, 2)], 'disks' => $disks];
    }

    /** The server's room and how long it lasts, by the board's own rule (OversightService::nas): the bytes stored in the last hour; nulls when it cannot be read. */
    private function server(Event $meeting, Carbon $now): array
    {
        $space = app(ServerHealth::class)->space();
        $free = $space['free_bytes'];
        $total = $space['total_bytes'];

        if ($free === null || $total === null) {
            return ['free_bytes' => null, 'total_bytes' => null, 'free_share' => null, 'hours_left' => null];
        }

        $hour = (int) Media::where('event_id', $meeting->id)->where('storage_state', Media::STORAGE_STORED)->where('storage_verified_at', '>=', $now->copy()->subHour())->sum('size_bytes');
        $rate = $hour / 3600;

        return ['free_bytes' => (int) $free, 'total_bytes' => (int) $total, 'free_share' => round($free / $total, 3), 'hours_left' => $rate > 0 ? round($free / $rate / 3600, 1) : null];
    }

    /** Whether the disks in service can hold what is still to copy, and how many disks of the largest size registered would make up the shortfall. */
    private function room($drives, int $toCopyBytes): array
    {
        $inService = $drives->filter(fn (BackupDrive $drive) => $drive->inService());
        $free = (int) $inService->sum('free_bytes');
        $enough = $free >= $toCopyBytes;
        $largest = (int) $drives->max('capacity_bytes');

        return [
            'free_bytes' => $free,
            'enough' => $enough,
            'disks_needed' => $enough ? 0 : ($largest > 0 ? (int) ceil(($toCopyBytes - $free) / $largest) : null),
        ];
    }

    /** The same numbers by group, each editor under the first of their groups in this meeting by code; the editors of no group stand together, last. */
    private function byGroup(array $editors): array
    {
        $groups = [];

        foreach ($editors as $row) {
            $key = $row['group_id'] ?? 'none';
            $groups[$key] ??= ['group_id' => $row['group_id'], 'group_code' => $row['group_code'], 'name' => $row['group_name'], 'clips' => 0, 'bytes' => 0, 'on_disk' => 0, 'on_disk_bytes' => 0, 'editors' => 0];
            $groups[$key]['clips'] += $row['clips'];
            $groups[$key]['bytes'] += $row['bytes'];
            $groups[$key]['on_disk'] += $row['on_disk'];
            $groups[$key]['on_disk_bytes'] += $row['on_disk_bytes'];
            $groups[$key]['editors']++;
        }

        uasort($groups, fn (array $a, array $b) => [$a['group_code'] === null, $a['group_code'] ?? ''] <=> [$b['group_code'] === null, $b['group_code'] ?? '']);

        return array_values($groups);
    }
}
