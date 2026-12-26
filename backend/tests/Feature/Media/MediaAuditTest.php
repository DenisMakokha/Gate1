<?php

namespace Tests\Feature\Media;

use App\Models\AuditLog;
use App\Models\Event;
use App\Models\Media;
use App\Models\User;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Str;
use Tests\ApiTestCase;

/**
 * Who watched which clip, and who took one out, is the record this system
 * exists to keep.
 */
class MediaAuditTest extends ApiTestCase
{
    public function test_watching_a_clip_is_recorded(): void
    {
        $media = $this->clip();
        $reviewer = $this->actingAsRole('qa');

        $this->postJson("/api/media/{$media->media_id}/log-playback", [
            'source' => 'editor_stream',
            'reason' => 'issue_review',
        ])->assertOk()->assertJsonPath('status', 'logged');

        $entry = AuditLog::where('action', 'media.playback')->firstOrFail();

        $this->assertSame($reviewer->id, $entry->user_id);
        $this->assertSame('qa', $entry->user_role);
        $this->assertSame('Media', $entry->target_type);
        $this->assertSame($media->id, $entry->target_id);
        $this->assertSame('editor_stream', $entry->new_values['source']);
        $this->assertSame('issue_review', $entry->new_values['reason']);
        $this->assertSame($media->filename, $entry->new_values['filename']);

        // The record is part of the chain like every other
        $this->assertNotNull($entry->entry_hash);
        $this->assertSame(0, Artisan::call('gate1:audit-verify'));
    }

    public function test_the_source_name_the_dashboard_sends_is_understood(): void
    {
        $media = $this->clip();
        $this->actingAsRole('qa');

        $this->postJson("/api/media/{$media->media_id}/log-playback", ['source_type' => 'backup_disk'])->assertOk();

        $this->assertSame('backup_disk', AuditLog::where('action', 'media.playback')->value('new_values')['source']);
    }

    public function test_a_clip_that_is_not_there_cannot_be_watched(): void
    {
        $this->actingAsRole('qa');

        $this->postJson('/api/media/MED-missing/log-playback')->assertStatus(404);

        $this->assertSame(0, AuditLog::count());
    }

    public function test_taking_a_clip_out_is_recorded(): void
    {
        $media = $this->clip();
        $lead = $this->actingAsRole('team-lead');

        $this->postJson("/api/media/{$media->media_id}/log-download", ['source' => 'backup_disk'])
            ->assertOk()
            ->assertJsonPath('status', 'logged');

        $entry = AuditLog::where('action', 'media.download')->firstOrFail();

        $this->assertSame($lead->id, $entry->user_id);
        $this->assertSame($media->id, $entry->target_id);
        $this->assertSame('backup_disk', $entry->new_values['source']);
    }

    public function test_an_editor_cannot_take_a_clip_out(): void
    {
        $media = $this->clip();
        $this->actingAsRole('editor');

        $this->postJson("/api/media/{$media->media_id}/log-download")->assertStatus(403);

        $this->assertSame(0, AuditLog::count());
    }

    private function clip(): Media
    {
        $editor = User::factory()->create();

        return Media::create([
            'media_id' => 'MED-' . Str::random(8),
            'filename' => 'MARY_WANJIKU_34_ASTHMA_NAIROBI.mp4',
            'original_filename' => 'MARY_WANJIKU_34_ASTHMA_NAIROBI.mp4',
            'file_path' => 'D:/Gate1/MARY_WANJIKU_34_ASTHMA_NAIROBI.mp4',
            'size_bytes' => 104857600,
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
