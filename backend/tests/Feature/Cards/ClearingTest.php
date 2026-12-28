<?php

namespace Tests\Feature\Cards;

use App\Models\Agent;
use App\Models\AuditLog;
use App\Models\CameraSession;
use App\Models\CustodyEvent;
use App\Models\DeviceMediaCopy;
use App\Models\Event;
use App\Models\Media;
use App\Models\SdCard;
use App\Models\SystemSetting;
use App\Models\User;
use Illuminate\Support\Str;
use Tests\ApiTestCase;

/**
 * Clearing a card (04, section 6; 03, section 4): what this computer may clear
 * and why the rest may not, and what it says it deleted and kept.
 */
class ClearingTest extends ApiTestCase
{
    private User $editor;

    private Agent $device;

    private SdCard $card;

    protected function setUp(): void
    {
        parent::setUp();

        $this->editor = $this->actingAsRole('editor');
        $this->device = $this->enrolledDevice($this->editor);
        $this->withHeader('X-Agent-Id', $this->device->agent_id);

        Event::create(['name' => 'Meeting', 'code' => '2027-01-NAIROBI', 'start_date' => today(), 'created_by' => $this->editor->id, 'status' => 'active']);
        $this->card = SdCard::create([
            'hardware_id' => '4E3A-1B2C:63986471936', 'sd_label' => 'SD-014', 'camera_number' => 14,
            'volume_id' => '4E3A-1B2C:63986471936', 'card_status' => SdCard::COPIED,
        ]);
    }

    public function test_the_switch_an_administrator_sets_is_the_servers_too(): void
    {
        $one = $this->clip('E:/DCIM/FILE0001.MP4', 100, Media::INGEST_LOCAL_VERIFIED, true);

        // Off: a computer that asks anyway is refused by the server, and nothing is written (06, S-11)
        SystemSetting::set('clear_card.enabled', '0', 'boolean', 'devices');

        $this->getJson("/api/agent/cards/{$this->card->id}/release-check")->assertStatus(403)->assertJsonPath('error', 'clearing_disabled');
        $this->postJson("/api/agent/cards/{$this->card->id}/cleared", ['deleted' => [['media_id' => $one->media_id, 'path' => 'E:/DCIM/FILE0001.MP4', 'size' => 100, 'mtime' => 1769000000]], 'kept' => []])
            ->assertStatus(403)->assertJsonPath('error', 'clearing_disabled');

        $this->assertNull($one->fresh()->cleared_from_card_at);
        $this->assertSame(SdCard::COPIED, $this->card->fresh()->card_status);

        // On again: as before
        SystemSetting::set('clear_card.enabled', '1', 'boolean', 'devices');

        $this->getJson("/api/agent/cards/{$this->card->id}/release-check")->assertOk()->assertJsonPath('all_clear', true);
    }

    public function test_an_administrator_switches_clearing_off_from_data_protection_and_it_is_recorded(): void
    {
        // The coordinator reads the switch and changes nothing of it
        $this->actingAsRole('team-lead');
        $this->getJson('/api/settings/clear-card')->assertOk()->assertJsonPath('enabled', true);
        $this->putJson('/api/settings/clear-card', ['enabled' => false])->assertStatus(403);

        $admin = $this->actingAsRole('admin');
        $this->putJson('/api/settings/clear-card', ['enabled' => 'not a switch'])->assertStatus(422);
        $this->putJson('/api/settings/clear-card', ['enabled' => false])->assertOk()->assertJsonPath('enabled', false);

        $row = AuditLog::where('action', 'settings.clear_card')->where('user_id', $admin->id)->firstOrFail();

        $this->assertTrue($row->old_values['enabled']);
        $this->assertFalse($row->new_values['enabled']);

        // Said again, it changes nothing and is not recorded again
        $this->putJson('/api/settings/clear-card', ['enabled' => false])->assertOk();
        $this->assertSame(1, AuditLog::where('action', 'settings.clear_card')->count());

        // The editor's computer is refused from then on, and told why
        $this->actingAs($this->editor, 'api');
        $this->withHeader('X-Agent-Id', $this->device->agent_id);
        $this->getJson("/api/agent/cards/{$this->card->id}/release-check")->assertStatus(403)->assertJsonPath('error', 'clearing_disabled');

        // And on again, the same way
        $this->actingAs($admin, 'api');
        $this->putJson('/api/settings/clear-card', ['enabled' => true])->assertOk()->assertJsonPath('enabled', true);
        $this->actingAs($this->editor, 'api');
        $this->withHeader('X-Agent-Id', $this->device->agent_id);
        // (the card of this test holds no clip, so the answer is the empty card's, not the switch's)
        $this->getJson("/api/agent/cards/{$this->card->id}/release-check")->assertOk()->assertJsonMissingPath('error');
        $this->assertSame(2, AuditLog::where('action', 'settings.clear_card')->count());
    }

    public function test_release_check_lists_what_this_computer_may_clear_and_why_the_rest_may_not(): void
    {
        $here = $this->clip('E:/DCIM/FILE0001.MP4', 100, Media::INGEST_LOCAL_VERIFIED, true);
        $failed = $this->clip('E:/DCIM/FILE0002.MP4', 200, Media::INGEST_COPY_FAILED);
        $elsewhere = $this->clip('E:/DCIM/FILE0003.MP4', 300, Media::INGEST_LOCAL_VERIFIED, false);
        $pending = $this->clip('E:/DCIM/FILE0004.MP4', 400, Media::INGEST_DISCOVERED);

        $response = $this->getJson("/api/agent/cards/{$this->card->id}/release-check");

        $response->assertOk()
            ->assertJsonPath('all_clear', false)
            ->assertJsonPath('eligible', [$here->media_id])
            ->assertJsonPath('blocked', [
                ['media_id' => $failed->media_id, 'path' => 'E:/DCIM/FILE0002.MP4', 'reason' => 'copy_failed'],
                ['media_id' => $elsewhere->media_id, 'path' => 'E:/DCIM/FILE0003.MP4', 'reason' => 'verified_on_other_device'],
                ['media_id' => $pending->media_id, 'path' => 'E:/DCIM/FILE0004.MP4', 'reason' => 'not_copied'],
            ]);

        // Nothing is offered, and nothing is written
        $this->assertSame(SdCard::COPIED, $this->card->fresh()->card_status);
        $this->assertSame(0, $this->card->custodyEvents()->count());
    }

    public function test_release_check_says_all_clear_gives_the_facts_of_each_file_and_marks_the_card_ready_once(): void
    {
        $one = $this->clip('E:/DCIM/FILE0001.MP4', 100, Media::INGEST_LOCAL_VERIFIED, true, 1769000000);
        $this->clip('E:/DCIM/FILE0002.MP4', 300, Media::INGEST_LOCAL_VERIFIED, true, 1769000005);

        $response = $this->getJson("/api/agent/cards/{$this->card->id}/release-check");

        $response->assertOk()
            ->assertJsonPath('all_clear', true)
            ->assertJsonPath('card.card_status', SdCard::CLEAR_READY)
            ->assertJsonPath('blocked', [])
            ->assertJsonCount(2, 'files')
            ->assertJsonPath('files.0', [
                'media_id' => $one->media_id, 'path' => 'E:/DCIM/FILE0001.MP4', 'size' => 100, 'mtime' => 1769000000,
                'local_path' => 'D:/Gate1/2027-01-NAIROBI/SD-014/FILE0001.MP4', 'sha256' => hash('sha256', 'one'),
            ]);

        $this->assertSame(['clear_ready'], $this->card->custodyEvents()->pluck('type')->all());
        $this->assertSame(2, $this->card->custodyEvents()->first()->files_count);

        // Asked again a moment later, as the agent does just before deleting: said once
        $this->getJson("/api/agent/cards/{$this->card->id}/release-check")->assertOk()->assertJsonPath('all_clear', true);
        $this->assertSame(1, $this->card->custodyEvents()->count());
    }

    public function test_release_check_is_refused_while_a_copy_is_under_way(): void
    {
        $this->postJson('/api/agent/ingest-sessions', ['sd_card_id' => $this->card->id, 'files' => [
            ['path' => 'E:/DCIM/FILE0001.MP4', 'name' => 'FILE0001.MP4', 'size' => 100, 'mtime' => 1769000000],
        ]])->assertCreated();

        $this->getJson("/api/agent/cards/{$this->card->id}/release-check")->assertStatus(409)->assertJsonPath('error', 'session_open');
        $this->postJson("/api/agent/cards/{$this->card->id}/cleared", ['deleted' => [], 'kept' => []])->assertStatus(409)->assertJsonPath('error', 'session_open');
    }

    public function test_release_check_with_nothing_on_record_says_so(): void
    {
        $this->getJson("/api/agent/cards/{$this->card->id}/release-check")
            ->assertOk()
            ->assertJsonPath('all_clear', false)
            ->assertJsonPath('reason', 'nothing_to_clear')
            ->assertJsonPath('eligible', []);
    }

    public function test_a_card_said_ready_is_taken_back_when_a_clip_is_found_on_it_since(): void
    {
        $this->clip('E:/DCIM/FILE0001.MP4', 100, Media::INGEST_LOCAL_VERIFIED, true);

        $this->getJson("/api/agent/cards/{$this->card->id}/release-check")->assertJsonPath('all_clear', true);
        $this->clip('E:/DCIM/FILE0002.MP4', 100, Media::INGEST_DISCOVERED);

        $this->getJson("/api/agent/cards/{$this->card->id}/release-check")
            ->assertJsonPath('all_clear', false)
            ->assertJsonPath('card.card_status', SdCard::COPYING);
    }

    public function test_cleared_marks_each_file_and_the_card_with_one_audit_row_a_file(): void
    {
        $one = $this->clip('E:/DCIM/FILE0001.MP4', 100, Media::INGEST_LOCAL_VERIFIED, true);
        $two = $this->clip('E:/DCIM/FILE0002.MP4', 300, Media::INGEST_LOCAL_VERIFIED, true);

        $response = $this->postJson("/api/agent/cards/{$this->card->id}/cleared", ['deleted' => [
            ['media_id' => $one->media_id, 'path' => 'E:/DCIM/FILE0001.MP4', 'size' => 100, 'mtime' => 1769000000],
            ['media_id' => $two->media_id, 'path' => 'E:/DCIM/FILE0002.MP4', 'size' => 300, 'mtime' => 1769000005],
        ], 'kept' => []]);

        $response->assertOk()->assertJsonPath('card.card_status', SdCard::CLEARED);

        $this->assertNotNull($one->fresh()->cleared_from_card_at);
        $this->assertNotNull($two->fresh()->cleared_from_card_at);

        $event = CustodyEvent::where('type', CustodyEvent::CLEARED)->firstOrFail();

        $this->assertSame(2, $event->files_count);
        $this->assertSame(400, $event->bytes);
        $this->assertNull($event->note);
        $this->assertSame([$one->media_id, $two->media_id], $event->metadata['deleted']);
        $this->assertSame([], $event->metadata['kept']);
        $this->assertSame($this->editor->id, $event->user_id);
        $this->assertSame($this->device->id, $event->agent_id);

        $this->assertSame(2, AuditLog::where('action', 'card.clip_cleared')->count());
        $this->assertSame(['E:/DCIM/FILE0001.MP4', 'E:/DCIM/FILE0002.MP4'], AuditLog::where('action', 'card.clip_cleared')->orderBy('id')->get()->pluck('new_values.path')->all());

        // The card has nothing on it now as far as the server knows
        $this->getJson("/api/agent/cards/{$this->card->id}/release-check")->assertJsonPath('reason', 'nothing_to_clear');
    }

    public function test_cleared_refuses_a_file_this_computer_may_not_clear_and_writes_nothing(): void
    {
        $elsewhere = $this->clip('E:/DCIM/FILE0003.MP4', 300, Media::INGEST_LOCAL_VERIFIED, false);

        $this->postJson("/api/agent/cards/{$this->card->id}/cleared", ['deleted' => [['media_id' => $elsewhere->media_id, 'path' => 'E:/DCIM/FILE0003.MP4']]])
            ->assertStatus(422)
            ->assertJsonPath('error', 'not_eligible');

        $this->assertNull($elsewhere->fresh()->cleared_from_card_at);
        $this->assertSame(0, CustodyEvent::count());
        $this->assertSame(SdCard::COPIED, $this->card->fresh()->card_status);
    }

    public function test_a_file_kept_keeps_the_card_ready_to_be_cleared_and_is_written_down(): void
    {
        $one = $this->clip('E:/DCIM/FILE0001.MP4', 100, Media::INGEST_LOCAL_VERIFIED, true);
        $two = $this->clip('E:/DCIM/FILE0002.MP4', 300, Media::INGEST_LOCAL_VERIFIED, true);

        $this->postJson("/api/agent/cards/{$this->card->id}/cleared", [
            'deleted' => [['media_id' => $one->media_id, 'path' => 'E:/DCIM/FILE0001.MP4']],
            'kept' => [['media_id' => $two->media_id, 'path' => 'E:/DCIM/FILE0002.MP4', 'reason' => 'EBUSY: resource busy or locked']],
        ])->assertOk()->assertJsonPath('card.card_status', SdCard::CLEAR_READY);

        $this->assertNotNull($one->fresh()->cleared_from_card_at);
        $this->assertNull($two->fresh()->cleared_from_card_at);

        $event = CustodyEvent::where('type', CustodyEvent::CLEARED)->firstOrFail();

        $this->assertSame('1 of 2 files were kept on the card', $event->note);
        $this->assertSame([['media_id' => $two->media_id, 'path' => 'E:/DCIM/FILE0002.MP4', 'reason' => 'EBUSY: resource busy or locked']], $event->metadata['kept']);

        // What was kept may be cleared another time
        $this->getJson("/api/agent/cards/{$this->card->id}/release-check")
            ->assertJsonPath('all_clear', true)
            ->assertJsonPath('eligible', [$two->media_id]);
    }

    public function test_a_file_cleared_from_its_card_is_not_taken_for_one_brought_in_before(): void
    {
        $file = ['path' => 'DCIM/100MEDIA/FILE0001.MP4', 'name' => 'FILE0001.MP4', 'size' => 100, 'mtime' => 1769000000];

        $first = $this->postJson('/api/agent/ingest-sessions', ['sd_card_id' => $this->card->id, 'files' => [$file]])->json('clips.0.media_id');
        $this->postJson("/api/agent/clips/{$first}/copied", ['sha256' => hash('sha256', 'one'), 'size_bytes' => 100, 'local_path' => 'D:/one.mp4'])->assertOk();
        $this->postJson("/api/agent/ingest-sessions/{$this->firstSession()}/finish", ['state' => 'completed', 'failed' => []])->assertOk();

        // The card not cleared, put in again: the same file is not asked for twice
        $this->postJson('/api/agent/ingest-sessions', ['sd_card_id' => $this->card->id, 'files' => [$file]])
            ->assertCreated()
            ->assertJsonPath('clips.0.already_copied', true)
            ->assertJsonPath('clips.0.media_id', $first);
        $this->postJson('/api/agent/ingest-sessions/'.CameraSession::latest('id')->value('id').'/cancel')->assertOk();

        $this->getJson("/api/agent/cards/{$this->card->id}/release-check")->assertJsonPath('all_clear', true);
        $this->postJson("/api/agent/cards/{$this->card->id}/cleared", ['deleted' => [['media_id' => $first, 'path' => $file['path']]], 'kept' => []])->assertOk();

        // Cleared, and the camera has used the same name for a new recording: it is a new clip
        $again = $this->postJson('/api/agent/ingest-sessions', ['sd_card_id' => $this->card->id, 'files' => [$file]])->assertCreated();

        $again->assertJsonPath('clips.0.already_copied', false);
        $this->assertNotSame($first, $again->json('clips.0.media_id'));
        $this->assertSame(2, Media::count());
    }

    private function firstSession(): int
    {
        return (int) CameraSession::orderBy('id')->value('id');
    }

    /** A clip found on the card, with the copy this computer (or another) says it holds */
    private function clip(string $path, int $size, string $state, ?bool $here = null, ?int $mtime = null): Media
    {
        $mediaId = 'MED-'.Str::random(8);

        $clip = Media::create([
            'media_id' => $mediaId, 'clip_tag' => substr($mediaId, 4), 'filename' => basename($path), 'original_filename' => basename($path),
            'file_path' => $path, 'size_bytes' => $size, 'type' => 'before', 'event_id' => Event::first()->id, 'editor_id' => $this->editor->id,
            'camera_number' => 14, 'sd_card_id' => $this->card->id, 'status' => 'indexed', 'ingest_state' => $state,
            'source_path' => $path, 'source_mtime' => $mtime, 'device_id' => $this->device->agent_id,
            ...(in_array($state, [Media::INGEST_COPY_FAILED, Media::INGEST_UNREADABLE], true) ? ['ingest_error' => 'EIO'] : []),
        ]);

        if ($here !== null) {
            DeviceMediaCopy::create([
                'media_id' => $clip->id, 'agent_id' => $here ? $this->device->id : $this->enrolledDevice($this->editor)->id, 'event_id' => $clip->event_id, 'editor_id' => $this->editor->id,
                'path' => 'D:/Gate1/2027-01-NAIROBI/SD-014/'.basename($path), 'sha256' => hash('sha256', $here ? 'one' : 'other'),
                'size_bytes' => $size, 'state' => DeviceMediaCopy::PRESENT, 'verified_at' => now(), 'last_seen_at' => now(),
            ]);
        }

        return $clip;
    }

    private function enrolledDevice(User $owner): Agent
    {
        return Agent::create([
            'agent_id' => 'EDT-'.Str::random(6),
            'user_id' => $owner->id,
            'device_id' => 'DEVICE-'.Str::random(6),
            'token' => Str::random(64),
            'enrollment_state' => Agent::ENROLLMENT_APPROVED,
        ]);
    }
}
