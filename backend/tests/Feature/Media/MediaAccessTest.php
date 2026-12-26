<?php

namespace Tests\Feature\Media;

use App\Models\Event;
use App\Models\Media;
use App\Models\User;
use Illuminate\Support\Str;
use Tests\ApiTestCase;

class MediaAccessTest extends ApiTestCase
{
    public function test_an_editor_cannot_fetch_the_playback_source_of_someone_elses_clip(): void
    {
        $media = $this->createMedia(User::factory()->create());

        $this->actingAsRole('editor');

        $this->getJson("/api/media/{$media->media_id}/playback-source")->assertStatus(403);
        $this->getJson("/api/media/{$media->media_id}/proxy-stream")->assertStatus(403);
        $this->getJson("/api/media/{$media->media_id}/proxy-download")->assertStatus(403);
        $this->getJson("/api/media/{$media->media_id}/download-url")->assertStatus(403);
    }

    public function test_staff_who_review_footage_may_fetch_the_playback_source(): void
    {
        $media = $this->createMedia(User::factory()->create());

        foreach (['admin', 'team-lead', 'group-leader', 'qa', 'qa-lead'] as $role) {
            $this->actingAsRole($role);

            $this->getJson("/api/media/{$media->media_id}/playback-source")
                ->assertOk("{$role} reviews footage.");
        }
    }

    public function test_backup_staff_cannot_watch_footage(): void
    {
        $media = $this->createMedia(User::factory()->create());

        $this->actingAsRole('backup');

        $this->getJson("/api/media/{$media->media_id}/playback-source")->assertStatus(403);
    }

    public function test_the_status_of_a_clip_stays_readable_to_signed_in_staff(): void
    {
        $media = $this->createMedia(User::factory()->create());

        $this->actingAsRole('editor');

        $this->getJson("/api/media/{$media->media_id}/status")->assertOk();
    }

    public function test_an_editor_cannot_attach_a_thumbnail_to_someone_elses_clip(): void
    {
        $media = $this->createMedia(User::factory()->create());

        $this->actingAsRole('editor');

        $this->postJson('/api/media/thumbnail', [
            'media_id' => $media->media_id,
            'thumbnail_base64' => 'not-really-an-image',
        ])->assertStatus(403);

        $this->assertNull($media->fresh()->thumbnail_path);
    }

    public function test_an_editor_can_attach_a_thumbnail_to_their_own_clip(): void
    {
        $editor = $this->actingAsRole('editor');
        $media = $this->createMedia($editor);

        $this->postJson('/api/media/thumbnail', [
            'media_id' => $media->media_id,
            'thumbnail_base64' => 'not-really-an-image',
        ])->assertOk();

        $this->assertNotNull($media->fresh()->thumbnail_path);
    }

    public function test_an_editor_can_report_a_problem_only_with_their_own_clip(): void
    {
        $own = $this->createMedia($this->actingAsRole('editor'));
        $foreign = $this->createMedia(User::factory()->create());

        $report = ['type' => 'no_audio', 'severity' => 'high'];

        $this->postJson("/api/issues/report", $report + ['media_id' => $foreign->media_id])->assertStatus(403);
        $this->postJson("/api/issues/report", $report + ['media_id' => $own->media_id])->assertStatus(201);
    }

    public function test_quality_staff_may_report_a_problem_with_any_clip(): void
    {
        $media = $this->createMedia(User::factory()->create());

        $this->actingAsRole('qa');

        $this->postJson('/api/issues/report', [
            'media_id' => $media->media_id,
            'type' => 'blurry',
        ])->assertStatus(201);
    }

    public function test_backup_staff_cannot_report_problems_with_clips(): void
    {
        $media = $this->createMedia(User::factory()->create());

        $this->actingAsRole('backup');

        $this->postJson('/api/issues/report', [
            'media_id' => $media->media_id,
            'type' => 'blurry',
        ])->assertStatus(403);
    }

    private function createMedia(User $editor): Media
    {
        return Media::create([
            'media_id' => 'MED-' . Str::random(8),
            'filename' => 'MARY_WANJIKU_34_ASTHMA_NAIROBI.mp4',
            'original_filename' => 'FILE0001.MP4',
            'file_path' => 'D:/Gate1/MARY_WANJIKU_34_ASTHMA_NAIROBI.mp4',
            'size_bytes' => 1000,
            'event_id' => Event::create([
                'name' => 'Test meeting',
                'code' => 'TEST-' . Str::random(6),
                'start_date' => today(),
                'created_by' => $editor->id,
            ])->id,
            'editor_id' => $editor->id,
            'status' => 'synced',
        ]);
    }
}
