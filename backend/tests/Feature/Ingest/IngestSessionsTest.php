<?php

namespace Tests\Feature\Ingest;

use App\Models\Agent;
use App\Models\CameraSession;
use App\Models\CustodyEvent;
use App\Models\DeviceMediaCopy;
use App\Models\Event;
use App\Models\Media;
use App\Models\SdCard;
use App\Models\User;
use Illuminate\Support\Str;
use Tests\ApiTestCase;

/**
 * A card's clips as an editor's computer brings them in, one by one, and says so.
 * docs/upgrade/03-api.md, section 4.
 */
class IngestSessionsTest extends ApiTestCase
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
            'volume_id' => '4E3A-1B2C:63986471936', 'card_status' => SdCard::RECEIVED,
        ]);
    }

    public function test_a_session_is_started_with_a_record_for_every_file(): void
    {
        $response = $this->postJson('/api/agent/ingest-sessions', ['sd_card_id' => $this->card->id, 'files' => $this->files()]);

        $response->assertCreated()
            ->assertJsonPath('session.state', CameraSession::STATE_ACTIVE)
            ->assertJsonPath('event.code', '2027-01-NAIROBI');
        $this->assertMatchesRegularExpression('/^SESS-SD-014-\d{4}-[A-Z0-9]{4}$/', $response->json('session.session_id'));

        $session = CameraSession::firstOrFail();

        $this->assertSame((int) $this->card->id, $session->sd_card_id);
        $this->assertSame($this->device->id, $session->agent_id);
        $this->assertSame(2, $session->files_detected);
        $this->assertSame(130, $session->bytes_total);
        $this->assertSame(Event::first()->id, $session->event_id, 'The clips belong to the meeting.');

        $this->assertSame(2, Media::count());
        $this->assertSame(['FILE0001.MP4', 'FILE0002.MP4'], Media::orderBy('id')->pluck('original_filename')->all());
        $this->assertSame(Media::INGEST_DISCOVERED, Media::first()->ingest_state);
        $this->assertSame('E:/DCIM/100MEDIA/FILE0001.MP4', Media::first()->source_path);
        $this->assertSame($this->device->agent_id, Media::first()->device_id);

        $this->assertSame(['copy_started'], $this->card->custodyEvents()->pluck('type')->all());
        $this->assertSame(2, $this->card->custodyEvents()->first()->files_count);
        $this->assertSame(130, $this->card->custodyEvents()->first()->bytes);
        $this->assertSame(SdCard::COPYING, $this->card->fresh()->card_status);
    }

    public function test_a_file_this_computer_brought_in_before_is_not_asked_for_again(): void
    {
        $this->postJson('/api/agent/ingest-sessions', ['sd_card_id' => $this->card->id, 'files' => [$this->files()[0]]])->assertCreated();
        $first = Media::first();

        $this->postJson('/api/agent/clips/'.$first->media_id.'/copied', ['sha256' => hash('sha256', 'one'), 'size_bytes' => 100, 'local_path' => 'D:/Gate1/SD-014/FILE0001.MP4'])
            ->assertOk()
            ->assertJsonPath('confirmed', true);
        $this->postJson('/api/agent/ingest-sessions/'.CameraSession::first()->id.'/finish', ['failed' => []])->assertJsonPath('session.state', CameraSession::STATE_COMPLETED);

        // The card comes again with a new file on it: the first is known, the second is new
        $again = $this->postJson('/api/agent/ingest-sessions', ['sd_card_id' => $this->card->id, 'files' => $this->files()])
            ->assertCreated()
            ->assertJsonPath('clips.0.already_copied', true)
            ->assertJsonPath('clips.0.media_id', $first->media_id)
            ->assertJsonPath('clips.1.already_copied', false);

        $this->assertSame(2, Media::count(), 'The first file has one record, not two.');
        $this->assertSame(1, CameraSession::find($again->json('session.id'))->files_pending);
    }

    public function test_a_session_needs_a_registered_card_a_free_one_and_a_meeting(): void
    {
        $this->postJson('/api/agent/ingest-sessions', ['sd_card_id' => 999, 'files' => $this->files()])
            ->assertStatus(404)
            ->assertJsonPath('error', 'card_not_found');

        $this->postJson('/api/agent/ingest-sessions', ['sd_card_id' => $this->card->id, 'files' => $this->files()])->assertCreated();
        $this->postJson('/api/agent/ingest-sessions', ['sd_card_id' => $this->card->id, 'files' => $this->files()])
            ->assertStatus(409)
            ->assertJsonPath('error', 'session_open');

        Event::query()->update(['status' => 'completed']);
        $this->card->update(['card_status' => SdCard::COPIED]);
        CameraSession::query()->update(['state' => CameraSession::STATE_COMPLETED]);
        $this->postJson('/api/agent/ingest-sessions', ['sd_card_id' => $this->card->id, 'files' => $this->files()])
            ->assertStatus(409)
            ->assertJsonPath('error', 'no_active_event');

        $this->postJson('/api/agent/ingest-sessions', ['sd_card_id' => $this->card->id, 'files' => []])->assertStatus(422);
        $this->postJson('/api/agent/ingest-sessions', ['sd_card_id' => $this->card->id, 'files' => [['path' => 'E:/a.mp4']]])->assertStatus(422);
    }

    public function test_progress_is_taken_as_numbers_and_the_clip_being_copied_is_named(): void
    {
        $started = $this->postJson('/api/agent/ingest-sessions', ['sd_card_id' => $this->card->id, 'files' => $this->files()])->json();
        $clip = $started['clips'][0]['media_id'];

        $this->postJson("/api/agent/ingest-sessions/{$started['session']['id']}/progress", ['bytes_copied' => 60, 'current_media_id' => $clip, 'files_verified' => 0])
            ->assertNoContent();

        $session = CameraSession::firstOrFail();

        $this->assertSame(60, $session->bytes_copied);
        $this->assertSame(Media::INGEST_COPYING, Media::where('media_id', $clip)->first()->ingest_state);
        $this->assertSame(Media::INGEST_DISCOVERED, Media::where('media_id', '!=', $clip)->first()->ingest_state);
    }

    public function test_a_clip_is_verified_when_the_computer_says_it_copied_hashed_and_read_it_back(): void
    {
        $started = $this->postJson('/api/agent/ingest-sessions', ['sd_card_id' => $this->card->id, 'files' => $this->files()])->json();
        $clip = $started['clips'][0]['media_id'];
        $said = ['sha256' => strtoupper(hash('sha256', 'one')), 'size_bytes' => 100, 'local_path' => 'D:/Gate1/SD-014/FILE0001.MP4'];

        $this->postJson("/api/agent/clips/{$clip}/copied", $said)
            ->assertOk()
            ->assertJsonPath('media_id', $clip)
            ->assertJsonPath('ingest_state', Media::INGEST_LOCAL_VERIFIED)
            ->assertJsonPath('confirmed', true);

        // Said again: the same clip, not a second one
        $this->postJson("/api/agent/clips/{$clip}/copied", $said)->assertOk()->assertJsonPath('confirmed', true);

        $copy = DeviceMediaCopy::firstOrFail();

        $this->assertSame($this->device->id, $copy->agent_id);
        $this->assertSame(hash('sha256', 'one'), $copy->sha256, 'The hash is kept as it is, in lower case.');
        $this->assertSame('D:/Gate1/SD-014/FILE0001.MP4', $copy->path);
        $this->assertSame(1, DeviceMediaCopy::count());
        $this->assertSame(1, CameraSession::firstOrFail()->files_verified, 'Counted once.');
        $this->assertNotNull(Media::where('media_id', $clip)->first()->local_verified_at);
    }

    public function test_a_copy_that_is_not_the_size_of_the_file_is_refused(): void
    {
        $started = $this->postJson('/api/agent/ingest-sessions', ['sd_card_id' => $this->card->id, 'files' => $this->files()])->json();

        $this->postJson('/api/agent/clips/'.$started['clips'][0]['media_id'].'/copied', ['sha256' => hash('sha256', 'one'), 'size_bytes' => 99, 'local_path' => 'D:/x.mp4'])
            ->assertStatus(422)
            ->assertJsonPath('error', 'size_mismatch');

        $this->postJson('/api/agent/clips/'.$started['clips'][0]['media_id'].'/copied', ['sha256' => 'not-a-hash', 'size_bytes' => 100, 'local_path' => 'D:/x.mp4'])->assertStatus(422);
        $this->assertSame(Media::INGEST_DISCOVERED, Media::first()->ingest_state);
        $this->assertSame(0, DeviceMediaCopy::count());
    }

    public function test_another_computer_cannot_vouch_for_a_clip_or_speak_of_a_session(): void
    {
        $started = $this->postJson('/api/agent/ingest-sessions', ['sd_card_id' => $this->card->id, 'files' => $this->files()])->json();
        $other = $this->enrolledDevice($this->editor);

        $this->withHeader('X-Agent-Id', $other->agent_id)
            ->postJson('/api/agent/clips/'.$started['clips'][0]['media_id'].'/copied', ['sha256' => hash('sha256', 'one'), 'size_bytes' => 100, 'local_path' => 'D:/x.mp4'])
            ->assertStatus(403)
            ->assertJsonPath('error', 'not_your_clip');

        $this->withHeader('X-Agent-Id', $other->agent_id)
            ->postJson("/api/agent/ingest-sessions/{$started['session']['id']}/progress", ['bytes_copied' => 1])
            ->assertStatus(403)
            ->assertJsonPath('error', 'not_your_session');

        $this->postJson("/api/agent/ingest-sessions/{$started['session']['id']}/pause")->assertStatus(403);
    }

    public function test_a_card_taken_out_pauses_the_copy_and_its_return_resumes_it(): void
    {
        $id = $this->postJson('/api/agent/ingest-sessions', ['sd_card_id' => $this->card->id, 'files' => $this->files()])->json('session.id');

        $this->postJson("/api/agent/ingest-sessions/{$id}/pause")
            ->assertOk()
            ->assertJsonPath('session.state', CameraSession::STATE_PAUSED_CARD_REMOVED);

        // Said twice while it is out: written once
        $this->postJson("/api/agent/ingest-sessions/{$id}/pause")->assertOk();

        $this->postJson("/api/agent/ingest-sessions/{$id}/resume")
            ->assertOk()
            ->assertJsonPath('session.state', CameraSession::STATE_ACTIVE);

        $this->assertSame(['copy_started', 'copy_paused', 'copy_resumed'], $this->card->custodyEvents()->pluck('type')->all());
    }

    public function test_a_copy_the_person_stopped_is_cancelled_with_what_was_verified_kept(): void
    {
        $started = $this->postJson('/api/agent/ingest-sessions', ['sd_card_id' => $this->card->id, 'files' => $this->files()]);
        $id = $started->json('session.id');
        [$one, $two] = [$started->json('clips.0.media_id'), $started->json('clips.1.media_id')];

        $this->postJson("/api/agent/clips/{$one}/copied", ['sha256' => hash('sha256', 'one'), 'size_bytes' => 100, 'local_path' => 'D:/one.mp4'])->assertOk();
        $this->postJson("/api/agent/ingest-sessions/{$id}/progress", ['current_media_id' => $two])->assertNoContent();

        $this->postJson("/api/agent/ingest-sessions/{$id}/cancel")
            ->assertOk()
            ->assertJsonPath('session.state', CameraSession::STATE_CANCELLED)
            ->assertJsonPath('session.files_verified', 1)
            ->assertJsonPath('card.card_status', SdCard::RECEIVED);

        // The clip in hand is back to waiting, not failed; the verified one stays verified
        $this->assertSame([Media::INGEST_LOCAL_VERIFIED, Media::INGEST_DISCOVERED], Media::orderBy('id')->pluck('ingest_state')->all());
        $this->assertSame(1, DeviceMediaCopy::count());
        $this->assertSame(['copy_started', 'copy_cancelled'], $this->card->custodyEvents()->pluck('type')->all());
        $this->assertSame('Stopped by the editor', $this->card->custodyEvents()->latest('id')->first()->note);
        $this->assertNotNull(CameraSession::firstOrFail()->ended_at);

        // And it is over: nothing more is said of it, and the card can be copied again
        $this->postJson("/api/agent/ingest-sessions/{$id}/cancel")->assertStatus(409)->assertJsonPath('error', 'session_closed');
        $this->postJson("/api/agent/ingest-sessions/{$id}/finish")->assertStatus(409);
        $this->postJson("/api/agent/clips/{$two}/copied", ['sha256' => hash('sha256', 'two'), 'size_bytes' => 30, 'local_path' => 'D:/two.mp4'])->assertStatus(409);
        $this->postJson('/api/agent/ingest-sessions', ['sd_card_id' => $this->card->id, 'files' => $this->files()])->assertCreated();
    }

    public function test_a_session_is_over_only_when_every_clip_was_verified(): void
    {
        $started = $this->postJson('/api/agent/ingest-sessions', ['sd_card_id' => $this->card->id, 'files' => $this->files()]);
        $id = $started->json('session.id');
        [$one, $two] = [$started->json('clips.0.media_id'), $started->json('clips.1.media_id')];

        $this->postJson("/api/agent/clips/{$one}/copied", ['sha256' => hash('sha256', 'one'), 'size_bytes' => 100, 'local_path' => 'D:/one.mp4'])->assertOk();

        // Called complete, with a clip that was not: the server keeps what is true
        $this->postJson("/api/agent/ingest-sessions/{$id}/finish", ['state' => 'completed', 'failed' => []])
            ->assertOk()
            ->assertJsonPath('session.state', CameraSession::STATE_PARTIAL);

        $session = CameraSession::firstOrFail();

        $this->assertSame(1, $session->files_verified);
        $this->assertSame('error', $session->status);
        $this->assertSame(SdCard::COPYING, $this->card->fresh()->card_status, 'A card with a clip not brought in is not copied.');
        $this->assertSame(['copy_started', 'partial'], $this->card->custodyEvents()->pluck('type')->all());
        $this->assertSame('1 of 2 clips were not verified', $this->card->custodyEvents()->latest('id')->first()->note);

        // And it is over
        $this->postJson("/api/agent/ingest-sessions/{$id}/resume")->assertStatus(409)->assertJsonPath('error', 'session_closed');
        $this->postJson("/api/agent/ingest-sessions/{$id}/finish")->assertStatus(409);
        $this->postJson("/api/agent/clips/{$two}/copied", ['sha256' => hash('sha256', 'two'), 'size_bytes' => 30, 'local_path' => 'D:/two.mp4'])->assertStatus(409);
    }

    public function test_a_session_with_every_clip_verified_is_complete_and_the_card_copied(): void
    {
        $started = $this->postJson('/api/agent/ingest-sessions', ['sd_card_id' => $this->card->id, 'files' => $this->files()]);
        $id = $started->json('session.id');

        foreach ([[0, 'one', 100], [1, 'two', 30]] as [$at, $content, $size]) {
            $this->postJson('/api/agent/clips/'.$started->json("clips.{$at}.media_id").'/copied', ['sha256' => hash('sha256', $content), 'size_bytes' => $size, 'local_path' => "D:/{$content}.mp4"])->assertOk();
        }

        $this->postJson("/api/agent/ingest-sessions/{$id}/finish", ['state' => 'completed', 'failed' => []])
            ->assertOk()
            ->assertJsonPath('session.state', CameraSession::STATE_COMPLETED)
            ->assertJsonPath('session.files_verified', 2)
            ->assertJsonPath('card.card_status', SdCard::COPIED);

        $this->assertSame(['copy_started', 'copy_completed'], $this->card->custodyEvents()->pluck('type')->all());
        $this->assertNotNull(CameraSession::firstOrFail()->ended_at);
    }

    public function test_clips_the_computer_could_not_bring_in_are_kept_as_such(): void
    {
        $started = $this->postJson('/api/agent/ingest-sessions', ['sd_card_id' => $this->card->id, 'files' => $this->files()]);
        [$one, $two] = [$started->json('clips.0.media_id'), $started->json('clips.1.media_id')];

        $this->postJson("/api/agent/ingest-sessions/{$started->json('session.id')}/finish", [
            'failed' => [
                ['media_id' => $one, 'reason' => Media::INGEST_COPY_FAILED, 'error' => 'EIO at 4096'],
                ['media_id' => $two, 'reason' => Media::INGEST_UNREADABLE],
            ],
        ])->assertJsonPath('session.state', CameraSession::STATE_PARTIAL);

        $this->assertSame([Media::INGEST_COPY_FAILED, Media::INGEST_UNREADABLE], Media::orderBy('id')->pluck('ingest_state')->all());
        $this->assertSame('EIO at 4096', Media::orderBy('id')->first()->ingest_error);
        $this->assertSame(1, CameraSession::firstOrFail()->files_unreadable);

        $event = CustodyEvent::where('type', CustodyEvent::PARTIAL)->firstOrFail();

        $this->assertSame([$one, $two], $event->metadata['failed']);
        $this->postJson("/api/agent/ingest-sessions/{$started->json('session.id')}/finish", ['failed' => [['media_id' => $one, 'reason' => 'nope']]])->assertStatus(422);
    }

    private function files(): array
    {
        return [
            ['path' => 'E:/DCIM/100MEDIA/FILE0001.MP4', 'name' => 'FILE0001.MP4', 'size' => 100, 'mtime' => 1769000000],
            ['path' => 'E:/DCIM/100MEDIA/FILE0002.MP4', 'name' => 'FILE0002.MP4', 'size' => 30, 'mtime' => 1769000001],
        ];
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
