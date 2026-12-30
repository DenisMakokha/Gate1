<?php

namespace Tests\Support;

use App\Models\Agent;
use App\Models\AuditLog;
use App\Models\Backup;
use App\Models\BackupDrive;
use App\Models\CameraSession;
use App\Models\DeviceMediaCopy;
use App\Models\Event;
use App\Models\Media;
use App\Models\SdCard;
use App\Models\User;
use Carbon\Carbon;
use Illuminate\Support\Str;

/**
 * Rows for the tagging work as the ingest leaves them: a meeting, a clip
 * registered for it, a device that holds a copy of the clip; a card and a copy
 * from it; a disk and a copy on it; a row of the record.
 */
trait MakesClips
{
    private function meeting(array $over = []): Event
    {
        return Event::create($over + [
            'name' => 'Test meeting', 'code' => 'TEST-' . Str::random(6), 'start_date' => today(),
            'created_by' => User::factory()->create()->id, 'status' => 'active',
        ]);
    }

    private function clip(Event $event, User $editor, array $over = []): Media
    {
        return Media::create($over + [
            'media_id' => 'MED-' . Str::random(8),
            'filename' => 'C0001.MP4',
            'original_filename' => 'C0001.MP4',
            'file_path' => '/Volumes/Work/Gate1/C0001.MP4',
            'size_bytes' => 1000,
            'event_id' => $event->id,
            'editor_id' => $editor->id,
            'status' => 'indexed',
            'ingest_state' => Media::INGEST_LOCAL_VERIFIED,
        ]);
    }

    private function device(User $editor): Agent
    {
        return Agent::create([
            'agent_id' => 'EDT-' . Str::random(6), 'user_id' => $editor->id, 'device_id' => 'DEVICE-' . Str::random(6),
            'device_name' => 'Mary\'s Mac', 'os' => 'macos', 'app_version' => '3.0.0', 'device_type' => 'editor', 'token' => Str::random(40),
            'enrollment_state' => Agent::ENROLLMENT_APPROVED, 'approved_at' => now(),
        ]);
    }

    private function copy(Media $clip, Agent $device, User $editor, Event $event): DeviceMediaCopy
    {
        return DeviceMediaCopy::create([
            'media_id' => $clip->id, 'agent_id' => $device->id, 'event_id' => $event->id, 'editor_id' => $editor->id,
            'path' => '/Volumes/Work/Gate1/C0001.MP4', 'size_bytes' => 1000, 'state' => DeviceMediaCopy::PRESENT,
        ]);
    }

    /** A card seen in a meeting (or in none), last had by an editor */
    private function seenCard(?Event $meeting, string $label, User $editor, int $number = 1): SdCard
    {
        return SdCard::create(['hardware_id' => 'HW-'.Str::random(8), 'sd_label' => $label, 'camera_number' => $number, 'card_status' => 'received', 'current_event_id' => $meeting?->id, 'volume_id' => 'V-'.Str::random(6), 'last_seen_at' => now(), 'last_editor_id' => $editor->id]);
    }

    /** A copy from a card, begun at a moment (now when none is named); the moment is the model's to set, so it is set after the making */
    private function copySession(User $editor, Event $meeting, SdCard $card, string $status, int $detected, int $copied, ?Carbon $at = null): CameraSession
    {
        $at ??= now();
        $copy = CameraSession::create(['session_id' => 'S-'.Str::random(8), 'event_id' => $meeting->id, 'sd_card_id' => $card->id, 'camera_number' => $card->camera_number, 'editor_id' => $editor->id, 'device_id' => 'D-1', 'files_detected' => $detected, 'files_copied' => $copied, 'files_pending' => max($detected - $copied, 0), 'status' => $status, 'started_at' => $at->copy()->subMinutes(20), 'ended_at' => $status === 'active' ? null : $at]);
        $copy->forceFill(['created_at' => $at])->save();

        return $copy;
    }

    /** A backup disk registered and marked */
    private function backupDisk(string $label): BackupDrive
    {
        return BackupDrive::create([
            'label' => $label, 'hardware_id' => 'USB-'.$label, 'fs_uuid' => 'UUID-'.$label, 'capacity_bytes' => 4000, 'free_bytes' => 3000, 'used_bytes' => 0,
            'status' => BackupDrive::ACTIVE, 'marker_token' => 'token-'.$label, 'marked_at' => now()->subDay(), 'registered_by' => User::factory()->create()->id, 'purpose' => 'primary',
        ]);
    }

    /** A clip's copy on a disk, read back or not, made at a moment (now when none is named) */
    private function backupOnDisk(Media $clip, BackupDrive $disk, User $who, bool $verified = true, ?Carbon $at = null): Backup
    {
        $at ??= now();

        return Backup::create(['media_id' => $clip->id, 'backup_drive_id' => $disk->id, 'backed_up_by' => $who->id, 'backup_path' => 'Gate 1/'.$clip->filename, 'checksum' => hash('sha256', $clip->media_id), 'is_verified' => $verified, 'verified_at' => $verified ? $at : null, 'bytes' => 1000, 'created_at' => $at]);
    }

    /** A row of the record at a moment (now when none is named); the record refuses a change, so the clock is set before it is written and set back after */
    private function recordedRow(string $action, ?User $who, ?string $targetType = null, ?int $targetId = null, ?array $new = null, ?string $reason = null, ?Carbon $at = null): AuditLog
    {
        $wasSet = Carbon::hasTestNow();
        $before = Carbon::now();

        if ($at) {
            Carbon::setTestNow($at);
        }

        $row = AuditLog::log($action, $who, $targetType, $targetId, null, $new, $reason);

        if ($at) {
            Carbon::setTestNow($wasSet ? $before : null);
        }

        return $row;
    }
}
