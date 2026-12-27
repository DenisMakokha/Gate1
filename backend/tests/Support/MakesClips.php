<?php

namespace Tests\Support;

use App\Models\Agent;
use App\Models\DeviceMediaCopy;
use App\Models\Event;
use App\Models\Media;
use App\Models\User;
use Illuminate\Support\Str;

/**
 * Rows for the tagging work as the ingest leaves them: a meeting, a clip
 * registered for it, a device that holds a copy of the clip.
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
}
