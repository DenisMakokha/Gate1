<?php

namespace Tests\Feature\MediaDeletion;

use App\Models\AuditLog;
use App\Models\Event;
use App\Models\Media;
use App\Models\MediaDeletionTask;
use App\Models\User;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Str;
use Tests\ApiTestCase;

/**
 * Removing clips from editors' machines is switched off until every clip is
 * covered by a verified copy elsewhere. Until then nothing may be deleted.
 */
class DeletionSwitchedOffTest extends ApiTestCase
{
    public function test_agents_are_given_nothing_to_delete(): void
    {
        $this->actingAsRole('admin');
        $event = $this->meeting(['auto_delete_enabled' => true]);

        MediaDeletionTask::create([
            'event_id' => $event->id,
            'device_id' => 'DEVICE-1',
            'file_path' => 'D:/Gate1/MARY_WANJIKU_34_ASTHMA_NAIROBI.mp4',
            'status' => 'pending',
            'scheduled_at' => now()->subDay(),
        ]);

        $this->getJson('/api/media-deletion/tasks?device_id=DEVICE-1')
            ->assertOk()
            ->assertJsonPath('count', 0)
            ->assertJsonPath('tasks', []);
    }

    public function test_a_task_cannot_be_reported_as_done(): void
    {
        $this->actingAsRole('admin');

        $this->postJson('/api/media-deletion/tasks/complete', [
            'task_id' => 1,
            'device_id' => 'DEVICE-1',
            'status' => 'completed',
        ])
            ->assertStatus(409)
            ->assertJsonPath('error', 'deletion_disabled');
    }

    public function test_an_administrator_cannot_delete_the_clips_of_a_meeting(): void
    {
        $event = $this->meeting();
        $media = $this->clip($event);

        $this->actingAsRole('admin');

        $this->postJson("/api/media-deletion/event/{$event->id}/trigger", [
            'confirm' => true,
            'reason' => 'Checking that deletion is refused',
        ])
            ->assertStatus(409)
            ->assertJsonPath('error', 'deletion_disabled')
            ->assertJsonPath('message', "Deleting clips is switched off. Nothing is removed from editors' machines until a verified copy is confirmed elsewhere.");

        // The clip is still there, and still indexed
        $this->assertNull($media->fresh()->deleted_at);
        $this->assertNull($event->fresh()->media_deleted_at);
        $this->assertSame(0, MediaDeletionTask::count());
    }

    public function test_automatic_deletion_cannot_be_switched_on_but_can_be_switched_off(): void
    {
        $event = $this->meeting(['auto_delete_enabled' => true]);

        $this->actingAsRole('admin');

        $this->putJson("/api/media-deletion/event/{$event->id}", [
            'auto_delete_enabled' => true,
            'auto_delete_days_after_end' => 30,
        ])
            ->assertStatus(409)
            ->assertJsonPath('error', 'deletion_disabled');

        $this->assertNull($event->fresh()->auto_delete_days_after_end);

        $this->putJson("/api/media-deletion/event/{$event->id}", ['auto_delete_enabled' => false])
            ->assertOk()
            ->assertJsonPath('message', 'Auto-delete settings updated successfully');

        $this->assertFalse((bool) $event->fresh()->auto_delete_enabled);
    }

    public function test_the_nightly_job_does_nothing(): void
    {
        $event = $this->meeting([
            'auto_delete_enabled' => true,
            'auto_delete_days_after_end' => 7,
            'end_date' => now()->subDays(30),
        ]);
        $media = $this->clip($event);

        $exitCode = Artisan::call('media:process-deletion', ['--force' => true]);

        $this->assertSame(0, $exitCode);
        $this->assertStringContainsString('switched off', Artisan::output());
        $this->assertNull($event->fresh()->media_deleted_at);
        $this->assertNull($media->fresh()->deleted_at);
        $this->assertSame(0, MediaDeletionTask::count());
    }

    public function test_the_nightly_job_runs_on_postgresql_once_switched_on(): void
    {
        // The day arithmetic used a MySQL function; the flow itself is rebuilt in a later phase
        config(['gate1.media_deletion_enabled' => true]);
        $event = $this->meeting([
            'auto_delete_enabled' => true,
            'auto_delete_days_after_end' => 7,
            'end_date' => now()->subDays(8),
        ]);

        $exitCode = Artisan::call('media:process-deletion', ['--force' => true]);

        $this->assertSame(0, $exitCode);
        $this->assertStringContainsString('Found 1 event(s) ready for media deletion.', Artisan::output());
        $this->assertNotNull($event->fresh()->media_deleted_at);
        $this->assertSame(1, AuditLog::where('action', 'event.media_deletion_scheduled')->count());
    }

    public function test_the_settings_can_still_be_read(): void
    {
        $event = $this->meeting(['auto_delete_enabled' => true, 'auto_delete_days_after_end' => 30, 'end_date' => today()]);

        $this->actingAsRole('admin');

        $listing = $this->getJson('/api/media-deletion/status')->assertOk()->json('0');
        $this->assertSame($event->id, $listing['id']);
        $this->assertSame('scheduled', $listing['status']);

        $this->getJson("/api/media-deletion/event/{$event->id}")
            ->assertOk()
            ->assertJsonPath('event_id', $event->id)
            ->assertJsonPath('auto_delete_days_after_end', 30);
    }

    private function meeting(array $settings = []): Event
    {
        return Event::create($settings + [
            'name' => 'Test meeting',
            'code' => 'TEST-' . Str::random(6),
            'start_date' => today()->subDays(40),
            'created_by' => User::factory()->create()->id,
        ]);
    }

    private function clip(Event $event): Media
    {
        return Media::create([
            'media_id' => 'MED-' . Str::random(8),
            'filename' => 'MARY_WANJIKU_34_ASTHMA_NAIROBI.mp4',
            'original_filename' => 'MARY_WANJIKU_34_ASTHMA_NAIROBI.mp4',
            'file_path' => 'D:/Gate1/MARY_WANJIKU_34_ASTHMA_NAIROBI.mp4',
            'size_bytes' => 104857600,
            'event_id' => $event->id,
            'editor_id' => User::factory()->create()->id,
            'status' => 'synced',
        ]);
    }
}
