<?php

namespace App\Services;

use App\Models\Agent;
use App\Models\AuditLog;
use App\Models\Backup;
use App\Models\BackupDrive;
use App\Models\BackupDriveEditor;
use App\Models\BackupRound;
use App\Models\BackupRun;
use App\Models\DeviceMediaCopy;
use App\Models\Event;
use App\Models\Media;
use App\Models\SystemSetting;
use App\Models\User;
use Carbon\Carbon;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * The backup disks (07, 6.3; 06, section 5): the second copy of every renamed clip, on registered
 * hard disks, made at each editor's computer, at set times, only for what is new. The NAS is the
 * first copy, made as soon as a clip is renamed; this one is the plan that no clip is lost.
 *
 * The server is the one record: which disks there are and whose current disk each is, which clip
 * is on which disk (counted only when its hash matched the server's), every run at a desk, and
 * every round of the day the team works through.
 */
class BackupService
{
    /** The folder at the root of a disk, under which everything of Gate 1 lies */
    public const ROOT = 'Gate 1';

    /** The folder, under an editor's, for clips kept without a name */
    public const UNNAMED = 'Kept without a name';

    /** The name of the marker file at the root, which says which disk this is */
    public const MARKER = 'disk.json';

    /** How long after a round's hour a round may still be finished before its lines are missed */
    public const ROUND_WINDOW_HOURS = 2;

    public function __construct(private readonly MediaStorageService $storage, private readonly NotificationService $notifications)
    {
    }

    // ---------------------------------------------------------------- settings

    /** The hours of the day the team makes its rounds, as HH:MM in order; whatever cannot be read is left out. */
    public static function roundTimes(): array
    {
        $raw = (string) (SystemSetting::get('backup.round_times', '13:00,18:00') ?? '');

        return collect(preg_split('/[\s,;]+/', $raw) ?: [])
            ->filter(fn (string $time) => preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', $time) === 1)
            ->unique()->sort()->values()->all();
    }

    public static function everyHours(): int
    {
        return max(1, (int) SystemSetting::get('backup.every_hours', 12));
    }

    public static function verifyEveryDays(): int
    {
        return max(1, (int) SystemSetting::get('backup.verify_every_days', 7));
    }

    public function settings(): array
    {
        return [
            'round_times' => self::roundTimes(),
            'every_hours' => self::everyHours(),
            'verify_every_days' => self::verifyEveryDays(),
        ];
    }

    /** The backup team's own numbers, changed by a backup lead or an administrator. */
    public function saveSettings(User $by, array $settings): array
    {
        $before = $this->settings();

        if (array_key_exists('round_times', $settings)) {
            $times = collect(is_array($settings['round_times']) ? $settings['round_times'] : (preg_split('/[\s,;]+/', (string) $settings['round_times']) ?: []))
                ->filter(fn ($time) => preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', (string) $time) === 1)->unique()->sort()->values()->all();

            SystemSetting::set('backup.round_times', implode(',', $times), 'string', 'backup');
        }

        foreach (['every_hours' => [1, 168], 'verify_every_days' => [1, 90]] as $key => [$least, $most]) {
            if (! array_key_exists($key, $settings)) {
                continue;
            }

            $number = (int) $settings[$key];

            if ($number < $least || $number > $most) {
                return ['ok' => false, 'status' => 422, 'error' => 'bad_setting', 'message' => "{$key} is between {$least} and {$most}."];
            }

            SystemSetting::set("backup.{$key}", (string) $number, 'integer', 'backup');
        }

        $after = $this->settings();
        AuditLog::log('backup.settings', $by, null, null, $before, $after);

        return ['ok' => true, 'settings' => $after];
    }

    // ---------------------------------------------------------------- what counts

    /** The clips that are backed up: renamed, or kept without a name. A clip set aside is not, and one removed by a request (6.5) is copied by nobody. */
    private function clips(Event $meeting)
    {
        return Media::where('event_id', $meeting->id)->whereIn('tag_status', [Media::TAG_TAGGED, Media::TAG_UNTAGGED])->whereNull('removed_from_storage_at');
    }

    public function activeMeeting(): ?Event
    {
        return Event::where('status', 'active')->orderByDesc('start_date')->first();
    }

    /**
     * What is on the disks, in one read of each table: the clips of the meeting that count, and
     * for each, the disks in service holding a copy whose hash matched.
     *
     * @return array{editors: array<int, array{clips: int, bytes: int, on_disk: int, first_at: ?Carbon, disks: array<int, array{clips: int, bytes: int}>}>, disks: array<int, array{clips: int, bytes: int, editors: array<int, int>}>, totals: array{clips: int, bytes: int, on_disk: int}}
     */
    public function coverage(Event $meeting): array
    {
        // Kept five seconds, as the oversight board is: every leader's board asks for it every ten. A write
        // that changes what counts forgets it at once, so a lead who marks a disk lost sees the numbers fall on the same read.
        return Cache::remember("backup.coverage.{$meeting->id}", 5, fn () => $this->countCoverage($meeting));
    }

    /** The count itself: one read of each table. */
    private function countCoverage(Event $meeting): array
    {
        $editorOf = [];
        $editors = [];

        // Plain rows read in batches, never models: a full meeting is tens of thousands of clips, and each
        // one as a model does not fit in the memory a request is given (found with a hundred editors and
        // thirty thousand clips, which ran out of the 128 MB PHP is given)
        foreach (DB::table('media')->select('id', 'editor_id', 'size_bytes', 'created_at')->where('event_id', $meeting->id)->whereIn('tag_status', [Media::TAG_TAGGED, Media::TAG_UNTAGGED])->whereNull('removed_from_storage_at')->orderBy('id')->lazy(2000) as $clip) {
            $editorOf[(int) $clip->id] = (int) $clip->editor_id;
            $mine = &$editors[(int) $clip->editor_id];
            $mine ??= ['clips' => 0, 'bytes' => 0, 'on_disk' => 0, 'first_at' => null, 'disks' => []];
            $mine['clips']++;
            $mine['bytes'] += (int) $clip->size_bytes;

            if ($mine['first_at'] === null || $clip->created_at < $mine['first_at']) {
                $mine['first_at'] = $clip->created_at;
            }
            unset($mine);
        }

        // The first clip of each, as a moment: a hundred at most, parsed once
        foreach ($editors as &$mine) {
            $mine['first_at'] = $mine['first_at'] === null ? null : Carbon::parse($mine['first_at']);
        }
        unset($mine);

        $inService = $this->inServiceDiskIds();
        $copies = $editorOf === [] ? collect() : DB::table('backups')->join('media', 'media.id', '=', 'backups.media_id')->where('media.event_id', $meeting->id)
            ->whereIn('media.tag_status', [Media::TAG_TAGGED, Media::TAG_UNTAGGED])->whereNull('media.removed_from_storage_at')->where('backups.is_verified', true)->whereIn('backups.backup_drive_id', $inService)
            ->get(['backups.media_id', 'backups.backup_drive_id', 'backups.bytes']);

        $disks = [];
        $counted = [];

        foreach ($copies as $copy) {
            $editor = $editorOf[$copy->media_id] ?? null;

            if ($editor === null) {
                continue;
            }

            $bytes = (int) ($copy->bytes ?? 0);
            $editors[$editor]['disks'][$copy->backup_drive_id] ??= ['clips' => 0, 'bytes' => 0];
            $editors[$editor]['disks'][$copy->backup_drive_id]['clips']++;
            $editors[$editor]['disks'][$copy->backup_drive_id]['bytes'] += $bytes;
            $disks[$copy->backup_drive_id] ??= ['clips' => 0, 'bytes' => 0, 'editors' => []];
            $disks[$copy->backup_drive_id]['clips']++;
            $disks[$copy->backup_drive_id]['bytes'] += $bytes;
            $disks[$copy->backup_drive_id]['editors'][$editor] = ($disks[$copy->backup_drive_id]['editors'][$editor] ?? 0) + 1;

            if (! isset($counted[$copy->media_id])) {
                $counted[$copy->media_id] = true;
                $editors[$editor]['on_disk']++;
            }
        }

        $totals = ['clips' => 0, 'bytes' => 0, 'on_disk' => 0];

        foreach ($editors as $mine) {
            $totals['clips'] += $mine['clips'];
            $totals['bytes'] += $mine['bytes'];
            $totals['on_disk'] += $mine['on_disk'];
        }

        return ['editors' => $editors, 'disks' => $disks, 'totals' => $totals];
    }

    /** The disks in service, by id: the only disks whose copies count and to which anything is written. */
    public function inServiceDiskIds(): array
    {
        return BackupDrive::query()->get()->filter(fn (BackupDrive $drive) => $drive->inService())->pluck('id')->all();
    }

    /** After a write that changes what counts: the kept count of the meeting is dropped (a disk is no meeting's, so the meeting in progress is meant). */
    public function forgetCoverage(?int $eventId = null): void
    {
        $eventId ??= $this->activeMeeting()?->id;

        if ($eventId !== null) {
            Cache::forget("backup.coverage.{$eventId}");
        }
    }

    public static function percent(int $part, int $whole): int
    {
        return $whole === 0 ? 100 : (int) round($part / $whole * 100);
    }

    // ---------------------------------------------------------------- the agent at a desk

    /** The disk a set of facts is of: by its marker token first, then its filesystem's id, then its hardware id. */
    private function findDisk(array $facts): ?BackupDrive
    {
        if (! empty($facts['token'])) {
            $drive = BackupDrive::where('marker_token', $facts['token'])->first();

            if ($drive !== null) {
                return $drive;
            }
        }

        if (! empty($facts['fs_uuid'])) {
            $drive = BackupDrive::where('fs_uuid', $facts['fs_uuid'])->first();

            if ($drive !== null) {
                return $drive;
            }
        }

        return empty($facts['hardware_id']) ? null : BackupDrive::where('hardware_id', $facts['hardware_id'])->first();
    }

    /**
     * A disk was plugged in at an editor's computer. Unknown: nothing is done with it. Registered
     * but never marked: the person is asked for the code a backup lead has. Marked and in service:
     * the plan for this editor. Lost, retired or waiting to be read back: said so, and not written to.
     */
    public function seen(Agent $device, array $facts): array
    {
        $drive = $this->findDisk($facts);

        if ($drive === null) {
            return ['registered' => false, 'marked' => false, 'usable' => false, 'state' => 'unknown', 'message' => 'This disk is not registered for backup.'];
        }

        $this->noteFacts($drive, $facts, $device);
        $disk = $this->describeDisk($drive);

        if (! $drive->marked()) {
            return ['registered' => true, 'marked' => false, 'usable' => false, 'state' => 'unmarked', 'disk' => $disk, 'message' => "{$drive->display_label} is registered but was never marked. Enter its code."];
        }

        if (! $drive->inService()) {
            $said = ['lost' => "{$drive->display_label} was marked lost. A backup lead must mark it found before it is used.", 'retired' => "{$drive->display_label} is retired.", 'needs_check' => "{$drive->display_label} was found again. It is read back before anything more goes on it."];

            // A run the app left open on this disk is over: the disk was away
            BackupRun::where('backup_drive_id', $drive->id)->whereNull('ended_at')->update(['ended_at' => now(), 'end_reason' => BackupRun::DISK_REMOVED]);

            return ['registered' => true, 'marked' => true, 'usable' => false, 'state' => $drive->state, 'disk' => $disk, 'message' => $said[$drive->state] ?? "{$drive->display_label} cannot be used."];
        }

        // A run the app left open at this computer is over
        BackupRun::where('backup_drive_id', $drive->id)->where('agent_id', $device->id)->whereNull('ended_at')->update(['ended_at' => now(), 'end_reason' => BackupRun::STOPPED]);

        $disk['token'] = $drive->marker_token;

        return [
            'registered' => true, 'marked' => true, 'usable' => true, 'state' => 'in_service', 'disk' => $disk,
            'current_for_me' => $this->currentDisk((int) $device->user_id)?->id === $drive->id,
            'has_current' => $this->currentDisk((int) $device->user_id) !== null,
            'verify_due' => $this->verificationDue($drive),
            'plan' => $this->plan($device, $drive),
        ];
    }

    /** What the computer sees of the disk: its size, its room, its file system, when it was last seen and where. */
    private function noteFacts(BackupDrive $drive, array $facts, Agent $device): void
    {
        $drive->last_seen_at = now();
        $drive->attached_to_agent_id = $device->id;
        $drive->attached_at = now();

        // What another disk is known by already is not this disk's: some enclosures say the same of themselves
        if (! empty($facts['hardware_id']) && ! $drive->hardware_id && ! $this->knownAs('hardware_id', $facts['hardware_id'], $drive)) {
            $drive->hardware_id = $facts['hardware_id'];
        }

        if (! empty($facts['fs_uuid']) && ! $drive->fs_uuid && ! $this->knownAs('fs_uuid', $facts['fs_uuid'], $drive)) {
            $drive->fs_uuid = $facts['fs_uuid'];
        }

        if (! empty($facts['label']) && ! $drive->label) {
            $drive->label = $facts['label'];
        }

        if (isset($facts['capacity_bytes'])) {
            $drive->capacity_bytes = (int) $facts['capacity_bytes'];
        }

        if (array_key_exists('free_bytes', $facts)) {
            $drive->free_bytes = $facts['free_bytes'] === null ? null : max(0, (int) $facts['free_bytes']);
        }

        if (! empty($facts['filesystem'])) {
            $drive->filesystem = substr((string) $facts['filesystem'], 0, 16);
        }

        // Room came back (files were moved off, or the number was wrong): it is not full any more
        if ($drive->free_bytes !== null && $drive->capacity_bytes && $drive->free_bytes > (int) ($drive->capacity_bytes * 0.02)) {
            $drive->full_at = null;
        }

        $drive->save();
    }

    private function knownAs(string $column, string $value, BackupDrive $except): bool
    {
        return BackupDrive::where($column, $value)->where('id', '!=', $except->id)->exists();
    }

    private static function newCode(): string
    {
        $alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

        do {
            $code = '';

            for ($at = 0; $at < 6; $at++) {
                $code .= $alphabet[random_int(0, strlen($alphabet) - 1)];
            }
        } while (BackupDrive::where('registration_code', $code)->exists());

        return $code;
    }

    /** The first time a registered disk is plugged in: the code a backup lead has marks it, and its marker file is written. */
    public function bind(Agent $device, string $code, array $facts): array
    {
        $drive = BackupDrive::where('registration_code', strtoupper(trim($code)))->first();

        if ($drive === null) {
            return ['ok' => false, 'status' => 404, 'error' => 'code_unknown', 'message' => 'That code does not belong to a disk registered for backup.'];
        }

        if ($drive->marked()) {
            return ['ok' => false, 'status' => 409, 'error' => 'disk_already_marked', 'message' => "{$drive->display_label} is already marked."];
        }

        if ($drive->status === BackupDrive::RETIRED) {
            return ['ok' => false, 'status' => 409, 'error' => 'disk_retired', 'message' => "{$drive->display_label} is retired."];
        }

        // The hardware is another disk's already
        $other = null;

        foreach (['fs_uuid', 'hardware_id'] as $key) {
            if (empty($facts[$key])) {
                continue;
            }

            $other = BackupDrive::where($key, $facts[$key])->where('id', '!=', $drive->id)->first();

            if ($other !== null) {
                break;
            }
        }

        if ($other !== null) {
            $error = $other->marked() ? 'disk_already_marked' : 'disk_known';

            return ['ok' => false, 'status' => 409, 'error' => $error, 'message' => "This disk is already known as {$other->display_label}. Use that disk's code, or register it again under its own label."];
        }

        $drive->marker_token = Str::random(40);
        $drive->registration_code = null;
        $drive->marked_at = now();
        $drive->hardware_id = $facts['hardware_id'] ?? $drive->hardware_id;
        $drive->fs_uuid = $facts['fs_uuid'] ?? $drive->fs_uuid;
        $drive->label = $drive->label ?: (($facts['label'] ?? null) ?: "Disk {$drive->id}");
        $drive->next_verification_at = now()->addDays(self::verifyEveryDays());
        $this->noteFacts($drive, $facts, $device);
        $drive->save();

        AuditLog::log('backup_disk.marked', $device->user, 'BackupDrive', $drive->id, null, ['label' => $drive->display_label]);

        $disk = $this->describeDisk($drive);
        $disk['token'] = $drive->marker_token;

        return ['ok' => true, 'registered' => true, 'marked' => true, 'usable' => true, 'state' => 'in_service', 'disk' => $disk, 'current_for_me' => $this->currentDisk((int) $device->user_id)?->id === $drive->id, 'has_current' => $this->currentDisk((int) $device->user_id) !== null, 'verify_due' => false, 'plan' => $this->plan($device, $drive)];
    }

    /** An editor's current disk: the last one used at their desk, which the team brings next. Null when it is lost, retired or none was ever used. */
    public function currentDisk(int $editorId): ?BackupDrive
    {
        return $this->currentDisksOf([$editorId])[$editorId] ?? null;
    }

    /**
     * The disk to bring to each of the editors: the one marked current, else the last one used at their
     * desk, among the disks in service. Read once for all of them, from pairs and disks already in hand.
     *
     * @param  int[]  $editorIds
     * @return array<int, BackupDrive>
     */
    private function currentDisksOf(array $editorIds, ?Collection $pairs = null, ?Collection $drives = null): array
    {
        $pairs ??= BackupDriveEditor::whereIn('user_id', $editorIds)->get();
        $drives ??= BackupDrive::query()->get()->keyBy('id');
        $current = [];

        foreach ($pairs->sortBy([['current', 'desc'], ['last_at', 'desc']]) as $pair) {
            $drive = $drives->get($pair->backup_drive_id);

            if (! array_key_exists($pair->user_id, $current) && $drive !== null && $drive->status !== BackupDrive::RETIRED && $drive->lost_at === null) {
                $current[$pair->user_id] = $drive;
            }
        }

        return $current;
    }

    public function verificationDue(BackupDrive $drive): bool
    {
        return $drive->inService() && $drive->verificationDue();
    }

    /**
     * Where the editor's clips go on the disk, and which of them are not on it yet, oldest first.
     * The server's word of the hash is the one the copy must match: the master's, or the one the
     * card copy was verified by.
     */
    public function plan(Agent $device, BackupDrive $drive): array
    {
        // Copies on this disk of clips a request removed (6.5): erased while the disk is at this desk, before anything is copied
        $erase = $this->eraseList($drive);
        $meeting = $this->activeMeeting();
        $editor = User::find($device->user_id);

        if ($meeting === null || $editor === null) {
            return ['root' => self::ROOT, 'clips' => [], 'to_copy' => 0, 'bytes' => 0, 'erase' => $erase];
        }

        $driveId = $drive->id;
        $clips = $this->clips($meeting)->where('editor_id', $editor->id)
            ->whereNotExists(fn ($query) => $query->selectRaw('1')->from('backups')
                ->whereColumn('backups.media_id', 'media.id')->where('backups.backup_drive_id', $driveId)->where('backups.is_verified', true))
            ->orderBy('created_at')->orderBy('id')->limit(2000)
            ->get();

        $items = $clips->map(fn (Media $clip) => [
            'media_id' => $clip->media_id,
            'clip_tag' => $clip->clip_tag,
            'filename' => $this->storage->fileName($clip->display_filename ?: ($clip->original_filename ?: $clip->filename), (string) $clip->clip_tag, (string) ($clip->original_filename ?: $clip->filename)),
            'unnamed' => $clip->tag_status === Media::TAG_UNTAGGED,
            'sha256' => $this->hashOf($clip),
            'bytes' => (int) $clip->size_bytes,
            'renamed_at' => $clip->created_at->toISOString(),
        ])->all();

        return [
            'root' => self::ROOT,
            'meeting_folder' => $this->storage->folderName($meeting->code, 'event-'.$meeting->id),
            'editor_folder' => $this->editorFolder($meeting, $editor),
            'unnamed_folder' => self::UNNAMED,
            'clips' => $items,
            'to_copy' => count($items),
            'bytes' => (int) $clips->sum('size_bytes'),
            'erase' => $erase,
        ];
    }

    /** The copies on this disk of clips removed by a request, each where the server was told its file is (relative to the disk's root). */
    public function eraseList(BackupDrive $drive): array
    {
        return Backup::query()->where('backups.backup_drive_id', $drive->id)->whereNotNull('backups.erase_asked_at')->whereNull('backups.erased_at')
            ->join('media', 'media.id', '=', 'backups.media_id')->where('media.storage_state', Media::STORAGE_REMOVED)
            ->orderBy('backups.id')->get(['backups.backup_path', 'backups.bytes', 'media.media_id as clip_code'])
            ->map(fn (Backup $copy) => ['media_id' => $copy->clip_code, 'path' => (string) $copy->backup_path, 'bytes' => (int) ($copy->bytes ?? 0)])->all();
    }

    /**
     * What the computer says became of each copy it was asked to erase from this disk: erased,
     * or not there any more (gone by a hand, which is the same end), or failed with why. Only
     * the copy of a clip that is removed is ever erased, and only one asked for; a report of
     * any other is refused. Said again, an erased copy changes nothing.
     *
     * @return array{erased: string[], missing: string[], failed: string[], refused: array<int, array{media_id: ?string, reason: string}>}
     */
    public function erased(Agent $device, BackupDrive $drive, array $items): array
    {
        $out = ['erased' => [], 'missing' => [], 'failed' => [], 'refused' => []];
        $asked = [];

        foreach ($items as $item) {
            $mediaId = is_string($item['media_id'] ?? null) ? $item['media_id'] : null;
            $copy = $mediaId === null ? null : Backup::query()->where('backups.backup_drive_id', $drive->id)->whereNotNull('backups.erase_asked_at')
                ->whereIn('backups.media_id', Media::where('media_id', $mediaId)->where('storage_state', Media::STORAGE_REMOVED)->select('id'))->first();
            $state = (string) ($item['state'] ?? '');

            if ($copy === null) {
                $out['refused'][] = ['media_id' => $mediaId, 'reason' => $mediaId === null ? 'bad_request' : 'not_asked'];
                continue;
            }

            if ($copy->erased_at !== null) {
                $out['erased'][] = $mediaId;
                continue;
            }

            if ($state === 'failed') {
                $copy->forceFill(['problem' => 'erase_failed', 'checked_at' => now()])->save();
                $out['failed'][] = $mediaId;
                continue;
            }

            if (! in_array($state, ['erased', 'missing'], true)) {
                $out['refused'][] = ['media_id' => $mediaId, 'reason' => 'bad_state'];
                continue;
            }

            $copy->forceFill(['erased_at' => now(), 'is_verified' => false, 'problem' => 'removed', 'checked_at' => now()])->save();
            $drive->decrement('used_bytes', min((int) ($copy->bytes ?? 0), max(0, (int) $drive->fresh()->used_bytes)));
            $out[$state === 'erased' ? 'erased' : 'missing'][] = $mediaId;
            $asked[] = $mediaId;
        }

        if ($asked !== []) {
            AuditLog::log('backup.copies_erased', $device->user, 'BackupDrive', $drive->id, null, ['clips' => array_values(array_unique($asked)), 'count' => count($asked)]);
            $this->forgetCoverage();
        }

        return $out;
    }

    /** The hash a copy of this clip must match: the master's as the server hashed it, else the one it expects, else the one a card copy on a computer was verified by; null until any is known. */
    public function hashOf(Media $clip): ?string
    {
        foreach ([$clip->storage_sha256, $clip->checksum] as $known) {
            if ($known !== null && preg_match('/^[0-9a-f]{64}$/i', (string) $known)) {
                return strtolower((string) $known);
            }
        }

        $hash = DeviceMediaCopy::where('media_id', $clip->id)->whereNotNull('sha256')->orderByDesc('verified_at')->orderByDesc('id')->value('sha256');

        return is_string($hash) && preg_match('/^[0-9a-f]{64}$/i', $hash) ? strtolower($hash) : null;
    }

    /** The editor's folder on a disk: their name as a person writes it, told apart when two editors have one name. */
    public function editorFolder(Event $meeting, User $editor): string
    {
        $name = trim((string) preg_replace('/[^\pL\pN]+/u', ' ', $editor->name ?? ''));
        $name = mb_substr($name, 0, 60);

        if ($name === '') {
            $name = 'Editor '.$editor->id;
        }

        $sameName = User::whereKeyNot($editor->id)->whereRaw('lower(name) = lower(?)', [$editor->name ?? ''])->whereIn('id', fn ($query) => $query->select('editor_id')->from('media')->where('event_id', $meeting->id))->exists();

        return $sameName ? "{$name} ({$editor->id})" : $name;
    }

    public function startRun(Agent $device, BackupDrive $drive, int $planned, string $triggered): BackupRun
    {
        $meeting = $this->activeMeeting();

        $run = BackupRun::create([
            'event_id' => $meeting?->id ?? 0,
            'backup_drive_id' => $drive->id,
            'user_id' => $device->user_id,
            'agent_id' => $device->id,
            'triggered' => in_array($triggered, ['plug', 'manual', 'round'], true) ? $triggered : 'plug',
            'planned' => max(0, $planned),
            'started_at' => now(),
        ]);

        $this->makeCurrent($drive, (int) $device->user_id, null);
        $drive->forceFill(['last_used_at' => now()])->save();

        return $run;
    }

    /** The run's numbers as the computer counts them; the copies themselves are the server's, from what was reported. */
    public function numbers(BackupRun $run, array $numbers): BackupRun
    {
        foreach (['copied', 'failed', 'skipped', 'bytes'] as $key) {
            if (array_key_exists($key, $numbers)) {
                $run->{$key} = max(0, (int) $numbers[$key]);
            }
        }

        $run->save();

        return $run;
    }

    public function endRun(BackupRun $run, string $reason, array $numbers, ?string $failure = null): BackupRun
    {
        if (! $run->isOpen()) {
            return $run;
        }

        $this->numbers($run, $numbers);
        $run->ended_at = now();
        $run->end_reason = in_array($reason, [BackupRun::FINISHED, BackupRun::DISK_REMOVED, BackupRun::STOPPED, BackupRun::DISK_FULL], true) ? $reason : BackupRun::STOPPED;
        $run->failure = $failure ? mb_substr($failure, 0, 2000) : null;
        $run->save();

        return $run;
    }

    /** A disk was unplugged: any run open on it at this computer is over. */
    public function detached(Agent $device, BackupDrive $drive): void
    {
        BackupRun::where('backup_drive_id', $drive->id)->where('agent_id', $device->id)->whereNull('ended_at')->get()
            ->each(fn (BackupRun $run) => $this->endRun($run, BackupRun::DISK_REMOVED, []));
    }

    /**
     * Copies the computer says it made, each with the hash of the file it wrote. One counts only
     * when that hash is the server's own for the clip; one that is not is kept on record as
     * refused, so that the disk is not believed. Said again, a copy changes nothing.
     */
    public function report(Agent $device, BackupDrive $drive, ?BackupRun $run, array $items): array
    {
        $copied = [];
        $refused = [];

        foreach ($items as $item) {
            $clip = Media::where('media_id', (string) ($item['media_id'] ?? ''))->where('editor_id', $device->user_id)
                ->whereIn('tag_status', [Media::TAG_TAGGED, Media::TAG_UNTAGGED])->first();

            if ($clip !== null && $clip->removed_from_storage_at !== null) {
                $refused[] = ['media_id' => $clip->media_id, 'reason' => 'removed'];

                continue;
            }

            if ($clip === null) {
                $refused[] = ['media_id' => $item['media_id'] ?? null, 'reason' => 'not_yours'];

                continue;
            }

            $hash = strtolower((string) ($item['sha256'] ?? ''));

            if (preg_match('/^[0-9a-f]{64}$/', $hash) !== 1) {
                $refused[] = ['media_id' => $clip->media_id, 'reason' => 'bad_hash'];

                continue;
            }

            $expected = $this->hashOf($clip);
            $copy = Backup::where('media_id', $clip->id)->where('backup_drive_id', $drive->id)->first();
            $bytes = (int) ($item['bytes'] ?? $clip->size_bytes);

            if ($expected !== null && ! hash_equals($expected, $hash)) {
                // Not a copy of this clip: kept on record, and never counted
                $copy?->forceFill(['is_verified' => false, 'problem' => 'hash_mismatch', 'checksum' => $hash])->save()
                    ?? Backup::create(['media_id' => $clip->id, 'backup_drive_id' => $drive->id, 'backed_up_by' => $device->user_id, 'backup_path' => (string) ($item['path'] ?? ''), 'checksum' => $hash, 'is_verified' => false, 'agent_id' => $device->id, 'run_id' => $run?->id, 'bytes' => $bytes, 'problem' => 'hash_mismatch']);
                AuditLog::log('backup.copy_refused', $device->user, 'Media', $clip->id, null, ['disk' => $drive->display_label, 'sha256' => $hash]);
                $refused[] = ['media_id' => $clip->media_id, 'reason' => 'hash_mismatch'];

                continue;
            }

            if ($copy !== null) {
                $wasCounted = (bool) $copy->is_verified;
                $copy->forceFill(['is_verified' => true, 'problem' => null, 'checksum' => $hash, 'backup_path' => (string) ($item['path'] ?? $copy->backup_path), 'bytes' => $bytes, 'verified_by' => $device->user_id, 'verified_at' => now(), 'checked_at' => now(), 'agent_id' => $device->id, 'run_id' => $run?->id ?? $copy->run_id])->save();

                if (! $wasCounted) {
                    $drive->increment('used_bytes', $bytes);
                }
            } else {
                Backup::create(['media_id' => $clip->id, 'backup_drive_id' => $drive->id, 'backed_up_by' => $device->user_id, 'backup_path' => (string) ($item['path'] ?? ''), 'checksum' => $hash, 'is_verified' => true, 'verified_by' => $device->user_id, 'verified_at' => now(), 'agent_id' => $device->id, 'run_id' => $run?->id, 'bytes' => $bytes, 'checked_at' => now()]);
                $drive->increment('used_bytes', $bytes);
                AuditLog::log('backup.copy', $device->user, 'Media', $clip->id, null, ['disk' => $drive->display_label, 'sha256' => $hash, 'run_id' => $run?->id]);
            }

            $copied[] = $clip->media_id;
        }

        if ($copied !== []) {
            $pair = BackupDriveEditor::firstOrCreate(['backup_drive_id' => $drive->id, 'user_id' => $device->user_id], ['first_at' => now()]);
            $pair->forceFill(['last_at' => now()])->save();
            $drive->forceFill(['last_used_at' => now()])->save();
        }

        $this->forgetCoverage($run?->event_id);

        return ['copied' => $copied, 'refused' => $refused];
    }

    /** Every copy the server believes is on the disk, to be read back file by file. */
    public function checklist(BackupDrive $drive): array
    {
        $copies = Backup::query()->where('backups.backup_drive_id', $drive->id)->where('is_verified', true)->whereNull('backups.erase_asked_at')
            ->join('media', 'media.id', '=', 'backups.media_id')->orderBy('backups.backup_path')
            ->get(['backups.media_id', 'backups.backup_path', 'backups.checksum', 'backups.bytes', 'media.editor_id', 'media.display_filename', 'media.original_filename', 'media.media_id']);

        return $copies->map(fn (Backup $copy) => [
            'media_id' => $copy->media_id,
            'path' => $copy->backup_path,
            'sha256' => strtolower((string) $copy->checksum),
            'bytes' => (int) ($copy->bytes ?? 0),
            'editor_id' => $copy->editor_id,
        ])->all();
    }

    /**
     * The disk was read back at a desk: each file it holds hashed again. One that is gone or
     * changed is no longer a copy, and its clip is not on the disk from then on, until it is
     * copied again. The day of the read-back is kept, and the next one set.
     */
    public function checked(Agent $device, BackupDrive $drive, array $results): array
    {
        $problems = 0;

        foreach ($results as $result) {
            $state = (string) ($result['state'] ?? '');
            $copy = Backup::query()->where('backups.backup_drive_id', $drive->id)->whereIn('backups.media_id', Media::where('media_id', (string) ($result['media_id'] ?? ''))->select('id'))->first();

            if ($copy === null || $copy->erase_asked_at !== null) {
                continue;
            }

            if ($state === 'ok') {
                $copy->forceFill(['is_verified' => true, 'problem' => null, 'checked_at' => now()])->save();

                continue;
            }

            $copy->forceFill(['is_verified' => false, 'problem' => in_array($state, ['missing', 'mismatch', 'unreadable'], true) ? $state : 'unreadable', 'checked_at' => now()])->save();
            $problems++;
        }

        $drive->forceFill(['last_verified_at' => now(), 'next_verification_at' => now()->addDays(self::verifyEveryDays()), 'needs_check' => false, 'last_seen_at' => now()])->save();
        AuditLog::log('backup_disk.checked', $device->user, 'BackupDrive', $drive->id, null, ['files' => count($results), 'problems' => $problems]);

        $this->forgetCoverage();

        return ['disk' => $this->describeDisk($drive), 'problems' => $problems];
    }

    /** After a master is stored: a copy whose hash is not the master's is not a copy of this clip. */
    public function reconcile(Media $clip): void
    {
        $expected = $this->hashOf($clip);

        if ($expected === null) {
            return;
        }

        $this->forgetCoverage($clip->event_id);

        $copies = Backup::where('media_id', $clip->id)->where('is_verified', true)->get()->filter(fn (Backup $copy) => ! hash_equals($expected, strtolower((string) $copy->checksum)));

        foreach ($copies as $copy) {
            $copy->forceFill(['is_verified' => false, 'problem' => 'hash_mismatch'])->save();
            AuditLog::log('backup.copy_refused', null, 'Media', $clip->id, null, ['disk' => $copy->backup_drive_id, 'reason' => 'the master hashed otherwise']);
        }
    }

    // ---------------------------------------------------------------- the team

    public function register(User $by, array $data): array
    {
        $label = trim((string) ($data['label'] ?? ''));

        if ($label === '') {
            return ['ok' => false, 'status' => 422, 'error' => 'label_required', 'message' => 'Give the disk a label, as it is written on it.'];
        }

        if (BackupDrive::whereRaw('lower(label) = ?', [mb_strtolower($label)])->exists()) {
            return ['ok' => false, 'status' => 409, 'error' => 'label_taken', 'message' => "Another disk is already labelled {$label}."];
        }

        $drive = BackupDrive::create([
            'label' => $label,
            'purpose' => $data['purpose'] ?? 'secondary',
            'capacity_bytes' => isset($data['capacity_bytes']) ? (int) $data['capacity_bytes'] : null,
            'location' => $data['location'] ?? null,
            'custodian' => $data['custodian'] ?? null,
            'note' => $data['note'] ?? null,
            'status' => BackupDrive::ACTIVE,
            'registered_by' => $by->id,
            'registration_code' => self::newCode(),
        ]);

        AuditLog::log('backup_disk.registered', $by, 'BackupDrive', $drive->id, null, ['label' => $label]);
        $disk = $this->describeDisk($drive);
        $disk['code'] = $drive->registration_code;

        return ['ok' => true, 'disk' => $disk, 'code' => $drive->registration_code];
    }

    public function update(User $by, BackupDrive $drive, array $data): BackupDrive
    {
        $label = trim((string) ($data['label'] ?? ''));

        if ($label !== '' && mb_strtolower($label) !== mb_strtolower((string) $drive->label) && BackupDrive::whereRaw('lower(label) = ?', [mb_strtolower($label)])->where('id', '!=', $drive->id)->exists()) {
            throw new \InvalidArgumentException("Another disk is already labelled {$label}.");
        }

        if ($label === '') {
            unset($data['label']);
        }

        $before = $drive->only(['label', 'purpose', 'capacity_bytes', 'location', 'custodian', 'note']);
        $drive->fill(array_intersect_key($data, $before))->save();
        AuditLog::log('backup_disk.updated', $by, 'BackupDrive', $drive->id, $before, $drive->only(array_keys($before)));

        return $drive;
    }

    /** A lead names the disk to bring to an editor's desk next. */
    public function assign(User $by, BackupDrive $drive, User $editor): BackupDriveEditor
    {
        if ($drive->status === BackupDrive::RETIRED || $drive->lost_at !== null) {
            throw new \InvalidArgumentException("{$drive->display_label} cannot be anyone's disk while it is lost or retired.");
        }

        $pair = $this->makeCurrent($drive, $editor->id, $by);
        AuditLog::log('backup_disk.assigned', $by, 'BackupDrive', $drive->id, null, ['editor' => $editor->name, 'editor_id' => $editor->id]);

        return $pair;
    }

    private function makeCurrent(BackupDrive $drive, int $editorId, ?User $by): BackupDriveEditor
    {
        BackupDriveEditor::where('user_id', $editorId)->where('current', true)->where('backup_drive_id', '!=', $drive->id)->update(['current' => false]);

        $pair = BackupDriveEditor::firstOrCreate(['backup_drive_id' => $drive->id, 'user_id' => $editorId], ['first_at' => now()]);
        $pair->forceFill(['current' => true, 'last_at' => now(), 'assigned_by' => $by?->id, 'assigned_at' => $by ? now() : $pair->assigned_at])->save();

        return $pair;
    }

    public function lost(User $by, BackupDrive $drive, ?string $note): BackupDrive
    {
        if ($drive->status === BackupDrive::RETIRED) {
            throw new \InvalidArgumentException("{$drive->display_label} is retired: it is not anyone's to lose.");
        }

        $drive->forceFill(['lost_at' => now(), 'note' => $note !== null && $note !== '' ? $note : $drive->note])->save();
        AuditLog::log('backup_disk.lost', $by, 'BackupDrive', $drive->id, null, ['note' => $note]);
        $this->forgetCoverage();

        return $drive;
    }

    /** A lost disk is back: its copies count again only after it has been read back, which is due now. */
    public function found(User $by, BackupDrive $drive): BackupDrive
    {
        if ($drive->lost_at === null) {
            throw new \InvalidArgumentException("{$drive->display_label} was not marked lost.");
        }

        $drive->forceFill(['lost_at' => null, 'needs_check' => $drive->marked(), 'next_verification_at' => now()])->save();
        AuditLog::log('backup_disk.found', $by, 'BackupDrive', $drive->id);
        $this->forgetCoverage();

        return $drive;
    }

    public function retire(User $by, BackupDrive $drive): BackupDrive
    {
        $drive->forceFill(['status' => BackupDrive::RETIRED])->save();
        AuditLog::log('backup_disk.retired', $by, 'BackupDrive', $drive->id);
        $this->forgetCoverage();

        return $drive;
    }

    /** The team skips an editor this round, with why. */
    public function skip(User $by, Event $meeting, string $at, User $editor, string $reason): BackupRound
    {
        $round = BackupRound::where('event_id', $meeting->id)->where('at', $at)->where('user_id', $editor->id)->first()
            ?? BackupRound::create(['event_id' => $meeting->id, 'at' => $at, 'user_id' => $editor->id, 'new_clips' => 0, 'new_bytes' => 0]);

        $round->forceFill(['state' => BackupRound::SKIPPED, 'reason' => $reason !== '' ? $reason : null, 'by' => $by->id])->save();
        AuditLog::log('backup.round_skipped', $by, 'BackupRound', $round->id, null, ['editor' => $editor->name, 'at' => $at, 'reason' => $reason]);

        return $round;
    }

    // ---------------------------------------------------------------- rounds

    /** When a round opened at `at` closes: the next round of the day, or two hours on. */
    private function windowEnd(Carbon $at, array $times): Carbon
    {
        foreach ($times as $time) {
            $next = $at->copy()->setTimeFromTimeString($time);

            if ($next->gt($at)) {
                return $next;
            }
        }

        return $at->copy()->addHours(self::ROUND_WINDOW_HOURS);
    }

    /**
     * Opens today's rounds whose hour has come (a line for every editor with clips not on their
     * disk), settles the lines as runs end at desks or the window closes, and tells the leads and
     * the team lead once per round how it went. Run every minute.
     */
    public function rounds(Event $meeting, ?array $coverage = null): array
    {
        $now = now();
        $times = self::roundTimes();
        $coverage ??= $this->coverage($meeting);
        $opened = 0;
        $settled = 0;
        $told = 0;

        foreach ($times as $time) {
            $at = $now->copy()->setTimeFromTimeString($time);

            if ($at->isFuture() || $now->gt($this->windowEnd($at, $times))) {
                continue;
            }

            if (BackupRound::where('event_id', $meeting->id)->where('at', $at)->exists()) {
                continue;
            }

            foreach ($this->editorRows($meeting, $coverage, $now) as $row) {
                if ($row['new_clips'] === 0 && $row['current_disk'] !== null) {
                    continue;
                }

                BackupRound::create(['event_id' => $meeting->id, 'at' => $at, 'user_id' => $row['user_id'], 'backup_drive_id' => $row['current_disk']['id'] ?? null, 'new_clips' => $row['new_clips'], 'new_bytes' => $row['new_bytes'], 'state' => BackupRound::PENDING]);
                $opened++;
            }
        }

        // Within the round's window, a line is settled by the last run that ended at the desk since it
        // opened: done, or partly. A line still open when the window closes is missed, and final.
        $pending = BackupRound::where('event_id', $meeting->id)->whereIn('state', [BackupRound::PENDING, BackupRound::PARTIAL])->where('at', '<=', $now)->orderBy('id')->get();

        foreach ($pending as $line) {
            if (! $now->lt($this->windowEnd($line->at, $times))) {
                if ($line->state === BackupRound::PENDING) {
                    $line->forceFill(['state' => BackupRound::MISSED])->save();
                    $settled++;
                }

                continue;
            }

            $run = BackupRun::where('event_id', $meeting->id)->where('user_id', $line->user_id)->where('started_at', '>=', $line->at)->orderByDesc('id')->first();

            if ($run !== null && $run->ended_at !== null && $run->id !== $line->run_id) {
                $left = $this->newClips($meeting, $line->user_id, $coverage);
                $line->forceFill(['state' => $left === 0 ? BackupRound::DONE : BackupRound::PARTIAL, 'run_id' => $run->id])->save();
                $settled++;
            }
        }

        foreach (BackupRound::where('event_id', $meeting->id)->where('at', '<=', $now)->whereNull('notified_at')->get()->groupBy(fn (BackupRound $line) => $line->at->toDateTimeString()) as $lines) {
            $at = $lines->first()->at;

            // Told when the window closes (every line is final by then), or earlier once nothing is left to try
            $nothingLeft = $lines->every(fn (BackupRound $line) => in_array($line->state, [BackupRound::DONE, BackupRound::SKIPPED], true));

            if (! $nothingLeft && $now->lt($this->windowEnd($at, $times))) {
                continue;
            }

            $this->tellRound($meeting, $at, $lines->values());
            BackupRound::whereIn('id', $lines->pluck('id'))->update(['notified_at' => now()]);
            $told++;
        }

        return ['opened' => $opened, 'settled' => $settled, 'told' => $told];
    }

    private function tellRound(Event $meeting, Carbon $at, Collection $lines): void
    {
        $done = $lines->where('state', BackupRound::DONE)->count();
        $notDone = $lines->filter(fn (BackupRound $line) => $line->state !== BackupRound::DONE);
        $hour = $at->format('H:i');
        $severity = $notDone->isEmpty() ? 'info' : 'warning';
        $words = ['pending' => 'under way', 'partial' => 'partly backed up', 'skipped' => 'skipped', 'missed' => 'missed', 'done' => 'backed up'];

        if ($notDone->isEmpty()) {
            $title = "Backup round {$hour}: every editor backed up";
            $body = $done === 1 ? 'The one editor with new clips is backed up.' : "All {$done} editors with new clips are backed up.";
        } else {
            $title = "Backup round {$hour}: {$notDone->count()} of {$lines->count()} not done";
            $body = $notDone->map(fn (BackupRound $line) => ($line->editor?->name ?? 'An editor').' ('.($words[$line->state] ?? $line->state).')')->implode(', ').'.';
        }

        $told = $this->peopleToTell();

        foreach ($told as $person) {
            $this->notifications->tell($person, 'backup_round', $severity, $title, $body, ['backup' => true, 'event_id' => $meeting->id]);
        }

        if ($notDone->isEmpty()) {
            return;
        }

        // A group leader hears of a round through their own editors only, and only when one of theirs is not done (05, O-3)
        $toldIds = $told->pluck('id')->map(fn ($id) => (int) $id)->all();
        $leaders = $this->leadersOf($notDone->pluck('user_id')->map(fn ($id) => (int) $id)->unique()->values()->all());
        $people = $leaders === [] ? collect() : User::whereIn('id', array_keys($leaders))->whereNull('deleted_at')->get()->keyBy('id');

        foreach ($leaders as $leaderId => $editorIds) {
            if (in_array($leaderId, $toldIds, true) || ! $people->has($leaderId)) {
                continue;
            }

            $mine = $notDone->filter(fn (BackupRound $line) => in_array($line->user_id, $editorIds, true))->values();

            $this->notifications->tell($people->get($leaderId), 'backup_round', 'warning', "Backup round {$hour}: {$mine->count()} of your editors not done", $mine->map(fn (BackupRound $line) => ($line->editor?->name ?? 'An editor').' ('.($words[$line->state] ?? $line->state).')')->implode(', ').'.', ['backup' => true, 'leaders' => true, 'event_id' => $meeting->id]);
        }
    }

    /** The leaders of the groups the editors are in: each leader's id and, of the editors given, those in their groups. @param int[] $editorIds @return array<int, int[]> */
    private function leadersOf(array $editorIds): array
    {
        if ($editorIds === []) {
            return [];
        }

        $leaders = [];

        foreach (DB::table('group_members')->whereIn('group_members.user_id', $editorIds)->join('groups', 'groups.id', '=', 'group_members.group_id')->whereNotNull('groups.leader_id')->whereNull('groups.deleted_at')->get(['groups.leader_id', 'group_members.user_id']) as $row) {
            $leaders[(int) $row->leader_id][] = (int) $row->user_id;
        }

        return array_map(fn (array $ids) => array_values(array_unique($ids)), $leaders);
    }

    /** Backup leads, the team lead and administrators: who a round's outcome is told to, oldest account first, so that the notes are written in one order whatever plan the database chooses. */
    private function peopleToTell(): Collection
    {
        return User::whereHas('roles', fn ($query) => $query->whereIn('slug', ['backup-lead', 'team-lead', 'admin']))->orderBy('users.id')->get();
    }

    // ---------------------------------------------------------------- the dashboard

    private function newClips(Event $meeting, int $editorId, array $coverage): int
    {
        $mine = $coverage['editors'][$editorId] ?? ['clips' => 0, 'on_disk' => 0, 'disks' => []];
        $current = $this->currentDisk($editorId);

        if ($current === null) {
            return $mine['clips'] - $mine['on_disk'];
        }

        return $mine['clips'] - ($mine['disks'][$current->id]['clips'] ?? 0);
    }

    /** One line per editor with clips: what is on disks, which disk is theirs, what is new, the last run, the open one. */
    public function editorRows(Event $meeting, ?array $coverage = null, ?Carbon $now = null): array
    {
        $coverage ??= $this->coverage($meeting);
        $now ??= now();
        $ids = array_keys($coverage['editors']);

        if ($ids === []) {
            return [];
        }

        $users = User::whereIn('id', $ids)->with('groups')->get()->keyBy('id');
        $pairs = BackupDriveEditor::whereIn('user_id', $ids)->get(['backup_drive_id', 'user_id', 'current', 'last_at']);
        $drives = BackupDrive::query()->get()->keyBy('id');
        // The disk to bring to each of them, read once: not two queries per editor
        $toBring = $this->currentDisksOf($ids, $pairs, $drives);
        $open = BackupRun::whereIn('user_id', $ids)->whereNull('ended_at')->get()->keyBy('user_id');
        $last = BackupRun::whereIn('user_id', $ids)->whereNotNull('ended_at')->orderByDesc('ended_at')->get()->groupBy('user_id')->map(fn (Collection $runs) => $runs->first());
        $disksOf = fn (int $editorId) => $pairs->where('user_id', $editorId)->map(fn (BackupDriveEditor $pair) => $drives->get($pair->backup_drive_id))->filter()->values();

        return collect($ids)->map(function (int $editorId) use ($coverage, $now, $users, $pairs, $drives, $open, $last, $disksOf, $toBring) {
            $mine = $coverage['editors'][$editorId];
            $user = $users->get($editorId);
            $current = $toBring[$editorId] ?? null;
            $newClips = $this->newClipsFrom($mine, $current);
            $lastRun = $last->get($editorId);
            $since = $lastRun?->ended_at ?? $mine['first_at'];

            return [
                'user_id' => $editorId,
                'name' => $user?->name ?? "Editor {$editorId}",
                'groups' => $user?->groups->pluck('name')->values()->all() ?? [],
                'group_ids' => $user?->groups->pluck('id')->map(fn ($id) => (int) $id)->values()->all() ?? [],
                'clips' => $mine['clips'],
                'bytes' => $mine['bytes'],
                'on_disk' => $mine['on_disk'],
                'percent' => self::percent($mine['on_disk'], $mine['clips']),
                'disks' => collect($mine['disks'])->map(fn (array $on, int $driveId) => ['id' => $driveId, 'label' => $drives->get($driveId)?->display_label ?? "Disk {$driveId}", 'clips' => $on['clips'], 'bytes' => $on['bytes'], 'current' => $pairs->where('user_id', $editorId)->where('backup_drive_id', $driveId)->where('current', true)->isNotEmpty()])
                    ->sortBy([['current', 'desc'], ['label', 'asc']])->values()->all(),
                'current_disk' => $current ? ['id' => $current->id, 'label' => $current->display_label, 'state' => $current->state, 'free_bytes' => $current->free_bytes] : null,
                'new_clips' => $newClips,
                'new_bytes' => $this->newBytes($mine, $current),
                'last_backup_at' => $lastRun?->ended_at?->toISOString(),
                'last_run' => $lastRun ? $this->describeRun($lastRun, $drives->get($lastRun->backup_drive_id)) : null,
                'overdue' => $newClips > 0 && $since !== null && $since->copy()->addHours(self::everyHours())->lt($now),
                'running' => $open->has($editorId) ? $this->describeRun($open->get($editorId), $drives->get($open->get($editorId)->backup_drive_id)) : null,
            ];
        })->sortBy(fn (array $row) => [$row['running'] === null, ! $row['overdue'], $row['percent'], $row['name']])->values()->all();
    }

    private function newClipsFrom(array $mine, ?BackupDrive $current): int
    {
        if ($current === null) {
            return $mine['clips'] - $mine['on_disk'];
        }

        return $mine['clips'] - ($mine['disks'][$current->id]['clips'] ?? 0);
    }

    private function newBytes(array $mine, ?BackupDrive $current): int
    {
        if ($current === null) {
            return 0;
        }

        return max(0, $mine['bytes'] - ($mine['disks'][$current->id]['bytes'] ?? 0));
    }

    public function describeDisk(BackupDrive $drive): array
    {
        return [
            'id' => $drive->id,
            'label' => $drive->display_label,
            'state' => $drive->state,
            'purpose' => $drive->purpose,
            'capacity_bytes' => $drive->capacity_bytes,
            'used_bytes' => $drive->used_bytes,
            'free_bytes' => $drive->free_bytes,
            'filesystem' => $drive->filesystem,
            'location' => $drive->location,
            'custodian' => $drive->custodian,
            'note' => $drive->note,
            'registered_at' => $drive->created_at?->toISOString(),
            'registered_by' => $drive->registeredBy?->name,
            'marked_at' => $drive->marked_at?->toISOString(),
            'last_used_at' => $drive->last_used_at?->toISOString(),
            'last_seen_at' => $drive->last_seen_at?->toISOString(),
            'full_at' => $drive->full_at?->toISOString(),
            'lost_at' => $drive->lost_at?->toISOString(),
            'last_verified_at' => $drive->last_verified_at?->toISOString(),
            'next_verification_at' => $drive->next_verification_at?->toISOString(),
            'verification_due' => $drive->verificationDue(),
        ];
    }

    private function describeRun(BackupRun $run, ?BackupDrive $drive): array
    {
        return [
            'id' => $run->id,
            'disk' => $drive?->display_label ?? "Disk {$run->backup_drive_id}",
            'backup_drive_id' => $run->backup_drive_id,
            'triggered' => $run->triggered,
            'planned' => $run->planned,
            'copied' => $run->copied,
            'failed' => $run->failed,
            'skipped' => $run->skipped,
            'bytes' => (int) $run->bytes,
            'started_at' => $run->started_at->toISOString(),
            'ended_at' => $run->ended_at?->toISOString(),
            'end_reason' => $run->end_reason,
            'failure' => $run->failure,
            'open' => $run->isOpen(),
            'percent' => $run->planned > 0 ? min(100, (int) round(($run->copied + $run->failed + $run->skipped) / $run->planned * 100)) : null,
        ];
    }

    /** Today's rounds as the team works through them: a line per editor, live while a disk is at their desk. */
    private function roundsOf(Event $meeting, Carbon $now, array $editors): array
    {
        $times = self::roundTimes();
        $rows = BackupRound::where('event_id', $meeting->id)->where('at', '>=', $now->copy()->startOfDay())->where('at', '<=', $now->copy()->endOfDay())->orderBy('at')->orderBy('id')->get();
        $byRound = $rows->groupBy(fn (BackupRound $line) => $line->at->format('Y-m-d H:i'));
        $byEditor = collect($editors)->keyBy('user_id');
        $drives = BackupDrive::query()->get()->keyBy('id');
        $runs = BackupRun::whereIn('id', $rows->pluck('run_id')->filter())->get()->keyBy('id');
        $names = User::whereIn('id', $rows->pluck('by')->filter()->unique())->pluck('name', 'id');
        // The line still to be worked on comes before the ones done with
        $rank = ['backing_up' => 0, 'pending' => 1, 'partial' => 2, 'done' => 3, 'skipped' => 4, 'missed' => 5];

        $rounds = collect($times)->map(function (string $time) use ($now, $byRound, $byEditor, $drives, $runs, $names, $rank) {
            $at = $now->copy()->setTimeFromTimeString($time);
            $lines = $byRound->get($at->format('Y-m-d H:i'), collect());

            return [
                'at' => $at->toISOString(),
                'hour' => $at->format('H:i'),
                'state' => $at->isFuture() ? 'upcoming' : ($now->lt($this->windowEnd($at, self::roundTimes())) ? 'open' : 'closed'),
                'lines' => $lines->map(function (BackupRound $line) use ($byEditor, $drives, $runs, $names, $rank) {
                    $editor = $byEditor->get($line->user_id);
                    $running = $editor['running'] ?? null;
                    $run = $line->run_id ? $runs->get($line->run_id) : $running;
                    $state = $line->state === BackupRound::PENDING && $running !== null ? 'backing_up' : $line->state;

                    return [
                        'user_id' => $line->user_id,
                        'name' => $editor['name'] ?? $line->editor?->name,
                        'disk' => $line->backup_drive_id ? ['id' => $line->backup_drive_id, 'label' => $drives->get($line->backup_drive_id)?->display_label ?? "Disk {$line->backup_drive_id}"] : null,
                        'new_clips' => $line->new_clips,
                        'new_bytes' => $line->new_bytes,
                        'state' => $state,
                        'reason' => $line->reason,
                        'by' => $line->by ? $names[$line->by] ?? null : null,
                        'run' => $run ? ($run instanceof BackupRun ? $this->describeRun($run, $drives->get($run->backup_drive_id)) : $run) : null,
                    ];
                })->sortBy(fn (array $line) => [$rank[$line['state']] ?? 9, $line['name'] ?? ''])->values()->all(),
            ];
        })->all();

        $current = collect($rounds)->first(fn (array $round) => $round['state'] === 'open');
        $next = collect($rounds)->first(fn (array $round) => $round['state'] === 'upcoming');

        return ['rounds' => $rounds, 'current' => $current['hour'] ?? null, 'next' => $next['hour'] ?? null, 'times' => $times];
    }

    /** The dashboard of the backup team: the team, every editor, every disk, today's rounds, the problems and the recent runs. */
    public function reportOf(Event $meeting): array
    {
        // The worksheet is settled as it is read, so it is never behind the runs even between two minutes of
        // the clock; the count is made once for the worksheet and the report
        $now = now();
        $coverage = $this->coverage($meeting);

        $this->rounds($meeting, $coverage);
        $editors = $this->editorRows($meeting, $coverage, $now);
        $totals = $coverage['totals'];
        $disks = BackupDrive::query()->get()->sortBy(fn (BackupDrive $drive) => [$drive->state !== 'in_service', mb_strtolower($drive->display_label)])->values();
        $today = BackupRun::where('event_id', $meeting->id)->where('started_at', '>=', $now->copy()->startOfDay());
        $recent = BackupRun::where('event_id', $meeting->id)->whereNotNull('ended_at')->where('ended_at', '>=', $now->copy()->subDay())->get();
        $seconds = $recent->sum(fn (BackupRun $run) => max(1, $run->started_at->diffInSeconds($run->ended_at)));
        $rate = $seconds > 0 ? (int) ($recent->sum('bytes') / $seconds) : 0;   // bytes a second, as the last day went
        $notYet = $totals['clips'] - $totals['on_disk'];
        $notYetBytes = $this->notYetBytes($meeting, $editors);
        $runs = BackupRun::where('event_id', $meeting->id)->orderByDesc('started_at')->limit(30)->get();
        $runDrives = BackupDrive::query()->get()->keyBy('id');

        return [
            'event' => ['id' => $meeting->id, 'code' => $meeting->code, 'name' => $meeting->name],
            'team' => [
                'editors' => count($editors),
                'complete' => count(array_filter($editors, fn (array $row) => $row['clips'] > 0 && $row['on_disk'] === $row['clips'])),
                'clips' => $totals['clips'],
                'bytes' => $totals['bytes'],
                'on_disk' => $totals['on_disk'],
                'percent' => self::percent($totals['on_disk'], $totals['clips']),
                'not_yet' => $notYet,
                'not_yet_bytes' => $notYetBytes,
                'disks_in_use' => $disks->filter(fn (BackupDrive $drive) => $drive->inService())->count(),
                'copied_today' => (int) (clone $today)->sum('copied'),
                'runs_today' => (clone $today)->count(),
                'failed_today' => (int) (clone $today)->sum('failed'),
                'last_backup_at' => $recent->first()?->ended_at?->toISOString(),
                'hours_left' => $rate > 0 && $notYetBytes > 0 ? round($notYetBytes / $rate / 3600, 1) : null,
                'overdue' => count(array_filter($editors, fn (array $row) => $row['overdue'])),
            ],
            'editors' => $editors,
            'disks' => $disks->map(fn (BackupDrive $drive) => $this->describeDisk($drive) + [
                'editors' => $drive->editors()->get()->map(fn (BackupDriveEditor $pair) => ['user_id' => $pair->user_id, 'name' => $pair->editor?->name, 'current' => $pair->current, 'clips' => $coverage['disks'][$drive->id]['editors'][$pair->user_id] ?? 0, 'last_at' => $pair->last_at?->toISOString()])->sortBy([['current', 'desc'], ['name', 'asc']])->values()->all(),
                'clips' => $coverage['disks'][$drive->id]['clips'] ?? 0,
                'bytes' => $coverage['disks'][$drive->id]['bytes'] ?? 0,
            ])->values()->all(),
            'rounds' => $this->roundsOf($meeting, $now, $editors),
            'runs' => $runs->map(fn (BackupRun $run) => $this->describeRun($run, $runDrives->get($run->backup_drive_id)) + ['editor' => $run->editor?->name, 'user_id' => $run->user_id])->values()->all(),
            'problems' => $this->problems($meeting, $editors, $disks, $now),
            'settings' => $this->settings(),
            'updated_at' => $now->toISOString(),
        ];
    }

    /** The bytes of the clips not on any disk in service: an estimate of what is left to copy, as the coverage counts a copy (a copy on a lost disk is the team's to make again). */
    private function notYetBytes(Event $meeting, array $editors): int
    {
        $ids = [];

        foreach ($editors as $row) {
            if ($row['on_disk'] < $row['clips']) {
                $ids[] = $row['user_id'];
            }
        }

        if ($ids === []) {
            return 0;
        }

        $inService = $this->inServiceDiskIds();

        return (int) $this->clips($meeting)->whereIn('editor_id', $ids)->whereNotExists(fn ($query) => $query->selectRaw('1')->from('backups')->whereColumn('backups.media_id', 'media.id')->where('backups.is_verified', true)->whereIn('backups.backup_drive_id', $inService))->sum('size_bytes');
    }

    private function problems(Event $meeting, array $editors, Collection $disks, Carbon $now): array
    {
        $problems = [];

        foreach ($editors as $row) {
            if ($row['current_disk'] === null && $row['clips'] > 0) {
                $problems[] = ['kind' => 'no_disk', 'severity' => 'warning', 'user_id' => $row['user_id'], 'name' => $row['name'], 'text' => "{$row['name']} has no backup disk. Assign one."];
            }

            if ($row['overdue']) {
                $problems[] = ['kind' => 'overdue', 'severity' => 'warning', 'user_id' => $row['user_id'], 'name' => $row['name'], 'text' => "{$row['name']} has {$row['new_clips']} clips not on a disk and no backup for over ".self::everyHours().' hours.'];
            }
        }

        foreach ($disks as $drive) {
            $label = $drive->display_label;

            if ($drive->state === 'unmarked') {
                $problems[] = ['kind' => 'unmarked', 'severity' => 'info', 'disk_id' => $drive->id, 'label' => $label, 'text' => "{$label} is registered and was never plugged in. Bring its code to the first desk."];
            }

            if ($drive->full_at !== null || ($drive->free_bytes !== null && $drive->capacity_bytes && $drive->free_bytes < (int) ($drive->capacity_bytes * 0.02))) {
                $problems[] = ['kind' => 'disk_full', 'severity' => 'danger', 'disk_id' => $drive->id, 'label' => $label, 'text' => "{$label} is full. Assign its editors another disk."];
            } elseif ($drive->free_bytes !== null && $drive->capacity_bytes && $drive->free_bytes < (int) ($drive->capacity_bytes * 0.10)) {
                $problems[] = ['kind' => 'disk_nearly_full', 'severity' => 'warning', 'disk_id' => $drive->id, 'label' => $label, 'text' => "{$label} is nearly full."];
            }

            if ($drive->inService() && $drive->verificationDue()) {
                $problems[] = ['kind' => 'verification_due', 'severity' => 'info', 'disk_id' => $drive->id, 'label' => $label, 'text' => "{$label} is due to be read back. It is done the next time it is plugged in."];
            }

            if ($drive->inService() && $drive->last_seen_at !== null && $drive->last_seen_at->copy()->addDays(self::verifyEveryDays())->lt($now)) {
                $problems[] = ['kind' => 'not_seen', 'severity' => 'warning', 'disk_id' => $drive->id, 'label' => $label, 'text' => "{$label} has not been plugged in for ".$drive->last_seen_at->diffInDays($now).' days.'];
            }
        }

        // A file found gone, changed or unreadable when a disk was read back is on the plan again: said so, since it is
        // why an editor has clips to copy once more (02, section 4.8). Only while the clip is on no disk in service.
        $inService = $disks->filter(fn (BackupDrive $drive) => $drive->inService())->pluck('id')->all();

        foreach (Backup::query()->where('is_verified', false)->whereIn('problem', ['missing', 'mismatch', 'unreadable'])
            ->whereHas('media', fn ($query) => $query->where('event_id', $meeting->id)->whereNotExists(fn ($copy) => $copy->selectRaw('1')->from('backups')->whereColumn('backups.media_id', 'media.id')->where('backups.is_verified', true)->whereIn('backups.backup_drive_id', $inService)))
            ->get()->groupBy('backup_drive_id') as $driveId => $copies) {
            $drive = $disks->firstWhere('id', $driveId);
            $names = $copies->map(fn (Backup $copy) => $copy->media?->editor?->name)->filter()->unique()->values();

            $problems[] = ['kind' => 'copy_missing', 'severity' => 'warning', 'disk_id' => $driveId, 'label' => $drive?->display_label ?? "Disk {$driveId}", 'text' => ($drive?->display_label ?? 'A disk').': '.$copies->count().($copies->count() === 1 ? ' file was' : ' files were').' gone or unreadable when it was read back. '.($names->isEmpty() ? '' : $names->implode(', ').' '.($names->count() === 1 ? 'has' : 'have').' clips to copy again.')];
        }

        foreach (BackupRun::where('event_id', $meeting->id)->where('started_at', '>=', $now->copy()->startOfDay())->where('failed', '>', 0)->orderByDesc('started_at')->limit(20)->get() as $run) {
            $problems[] = ['kind' => 'run_failed', 'severity' => 'warning', 'run_id' => $run->id, 'user_id' => $run->user_id, 'name' => $run->editor?->name, 'text' => ($run->editor?->name ?? 'An editor').": {$run->failed} clips did not copy today."];
        }

        return $problems;
    }

    /** The clips of one editor, on disks or not yet: what a line of the dashboard opens onto. */
    public function editorClips(Event $meeting, User $editor, string $status): array
    {
        $query = $this->clips($meeting)->where('editor_id', $editor->id)->orderBy('created_at')->orderBy('id')->limit(500);
        $counted = fn ($query) => $query->selectRaw('1')->from('backups')->whereColumn('backups.media_id', 'media.id')->where('backups.is_verified', true);

        $clips = ($status === 'not_yet' ? $query->whereNotExists($counted) : $query->whereExists($counted))->get();
        $copies = $clips->isEmpty() ? collect() : Backup::query()->whereIn('backups.media_id', $clips->pluck('id'))->where('is_verified', true)->join('backup_drives', 'backup_drives.id', '=', 'backups.backup_drive_id')->get(['backups.media_id', 'backup_drives.label', 'backups.verified_at']);

        return $clips->map(fn (Media $clip) => [
            'media_id' => $clip->media_id,
            'clip_tag' => $clip->clip_tag,
            'filename' => $clip->display_filename ?: ($clip->original_filename ?: $clip->filename),
            'unnamed' => $clip->tag_status === Media::TAG_UNTAGGED,
            'size_bytes' => (int) $clip->size_bytes,
            'renamed_at' => $clip->created_at->toISOString(),
            'disks' => $copies->where('media_id', $clip->id)->map(fn (Backup $copy) => ['label' => $copy->label, 'verified_at' => $copy->verified_at?->toISOString()])->values()->all(),
        ])->all();
    }

    /**
     * What leaders need (05, section 7): the numbers of the editors given, or of the whole meeting,
     * and one line per editor. A group leader is given their own editors only, so the team's numbers
     * are counted over those and never over the meeting (O-3).
     *
     * @param  int[]|null  $editorIds
     */
    public function summary(Event $meeting, ?array $editorIds = null): array
    {
        $editors = $this->editorRows($meeting, $this->coverage($meeting));

        if ($editorIds !== null) {
            $editors = array_values(array_filter($editors, fn (array $row) => in_array($row['user_id'], array_map('intval', $editorIds), true)));
        }

        $clips = array_sum(array_column($editors, 'clips'));
        $onDisk = array_sum(array_column($editors, 'on_disk'));

        return [
            'event' => ['id' => $meeting->id, 'code' => $meeting->code, 'name' => $meeting->name],
            'team' => ['editors' => count($editors), 'clips' => $clips, 'on_disk' => $onDisk, 'percent' => self::percent($onDisk, $clips), 'not_yet' => $clips - $onDisk, 'overdue' => count(array_filter($editors, fn (array $row) => $row['overdue'])), 'disks_in_use' => BackupDrive::query()->get()->filter(fn (BackupDrive $drive) => $drive->inService())->count(), 'next_round' => $this->nextRound()],
            'editors' => array_map(fn (array $row) => array_intersect_key($row, array_flip(['user_id', 'name', 'groups', 'group_ids', 'clips', 'on_disk', 'percent', 'new_clips', 'current_disk', 'last_backup_at', 'overdue', 'running'])), $editors),
        ];
    }

    /** The share of each editor's renamed clips that is on a disk, by editor id: what the close-out carries. @return array<int, array{clips: int, on_disk: int, percent: int}> */
    public function coverageByEditor(Event $meeting): array
    {
        $coverage = $this->coverage($meeting);
        $rows = [];

        foreach ($coverage['editors'] as $editorId => $mine) {
            $rows[$editorId] = ['clips' => $mine['clips'], 'on_disk' => $mine['on_disk'], 'percent' => self::percent($mine['on_disk'], $mine['clips'])];
        }

        return $rows;
    }

    private function nextRound(): ?string
    {
        foreach (self::roundTimes() as $time) {
            if (now()->copy()->setTimeFromTimeString($time)->isFuture()) {
                return $time;
            }
        }

        return null;
    }

    /** The dashboard as a file: editors, then disks, then the runs of the day. */
    public function exportCsv(Event $meeting): string
    {
        $report = $this->reportOf($meeting);
        $out = fopen('php://temp', 'w+');
        $line = fn (array $cells) => fputcsv($out, $cells, ',', '"', '\\');

        $line(['Editors']);
        $line(['editor', 'groups', 'clips', 'on a disk', 'percent', 'current disk', 'not on the disk', 'last backup', 'overdue']);

        foreach ($report['editors'] as $row) {
            $line([$row['name'], implode('; ', $row['groups']), $row['clips'], $row['on_disk'], $row['percent'].'%', $row['current_disk']['label'] ?? '', $row['new_clips'], $row['last_backup_at'] ?? '', $row['overdue'] ? 'yes' : 'no']);
        }

        $line([]);
        $line(['Disks']);
        $line(['disk', 'state', 'editors', 'clips', 'capacity bytes', 'free bytes', 'last used', 'last read back', 'where', 'who keeps it']);

        foreach ($report['disks'] as $disk) {
            $line([$disk['label'], $disk['state'], implode('; ', array_map(fn (array $on) => $on['name'].' ('.$on['clips'].')', $disk['editors'])), $disk['clips'], $disk['capacity_bytes'], $disk['free_bytes'], $disk['last_used_at'] ?? '', $disk['last_verified_at'] ?? '', $disk['location'] ?? '', $disk['custodian'] ?? '']);
        }

        $line([]);
        $line(['Runs']);
        $line(['editor', 'disk', 'started', 'ended', 'planned', 'copied', 'failed', 'bytes', 'how it ended']);

        foreach ($report['runs'] as $run) {
            $line([$run['editor'] ?? '', $run['disk'], $run['started_at'], $run['ended_at'] ?? '', $run['planned'], $run['copied'], $run['failed'], $run['bytes'], $run['end_reason'] ?? '']);
        }

        rewind($out);
        $csv = stream_get_contents($out);
        fclose($out);

        return (string) $csv;
    }
}
