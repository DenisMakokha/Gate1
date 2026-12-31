<?php

namespace Tests\Feature\Tagging;

use App\Models\Agent;
use App\Models\DeviceMediaCopy;
use App\Models\Event;
use App\Models\Issue;
use App\Models\Media;
use App\Models\User;
use Carbon\Carbon;
use Tests\ApiTestCase;
use Tests\Support\MakesClips;

/**
 * What the agent sees in the working folder (docs/upgrade/04-editor-agent.md, section 9; 03-api.md,
 * sections 4 and 5): a file a person put there is a clip like any other, with no card behind it;
 * a file renamed in the folder is heard as it is; a copy that disappears is escalated.
 */
class ObservationTest extends ApiTestCase
{
    use MakesClips;

    private Agent $device;

    private Event $event;

    protected function setUp(): void
    {
        parent::setUp();

        $this->editor = $this->actingAsRole('editor');
        $this->device = $this->device($this->editor);
        $this->event = $this->meeting();

        $this->withHeader('X-Agent-Id', $this->device->agent_id);
    }

    private function file(string $name = 'MY_CLIP.mp4', ?string $sha = null, int $size = 1000): array
    {
        return ['name' => $name, 'path' => '/Users/mary/Movies/Gate1/'.$name, 'size_bytes' => $size, 'sha256' => $sha ?? hash('sha256', $name), 'mtime' => 1769000000];
    }

    public function test_a_file_put_in_the_working_folder_becomes_a_clip_like_any_other_with_no_card_behind_it(): void
    {
        $sha = hash('sha256', 'my clip');

        $answer = $this->postJson('/api/agent/manual-copies', ['files' => [$this->file('MY_CLIP.mp4', $sha)]]);

        $answer->assertStatus(201)->assertJsonPath('event.id', $this->event->id);
        $answer->assertJsonPath('clips.0.already_copied', false);
        $answer->assertJsonPath('clips.0.ingest_state', Media::INGEST_LOCAL_VERIFIED);

        $mediaId = $answer->json('clips.0.media_id');
        $clip = Media::where('media_id', $mediaId)->firstOrFail();

        $this->assertSame(Media::INGEST_LOCAL_VERIFIED, $clip->ingest_state);
        $this->assertNull($clip->sd_card_id);
        $this->assertNull($clip->camera_session_id);
        $this->assertSame($this->event->id, $clip->event_id);
        $this->assertFalse($clip->isLegacy());

        $copy = DeviceMediaCopy::where('media_id', $clip->id)->firstOrFail();

        $this->assertSame(DeviceMediaCopy::PRESENT, $copy->state);
        $this->assertSame($sha, $copy->sha256);
        $this->assertSame('indexed', $clip->status);
        $this->assertDatabaseHas('audit_logs', ['action' => 'media.manual_copy', 'target_id' => $clip->id]);

        // It is on this device's list, to be named, with no card; and a save and an upload take it like any clip
        $list = $this->getJson('/api/agent/clips');

        $list->assertStatus(200);
        $this->assertSame($mediaId, $list->json('clips.0.media_id'));
        $this->assertNull($list->json('clips.0.card'));
        $this->assertSame('undecided', $list->json('clips.0.status'));

        $saved = $this->postJson("/api/agent/clips/{$mediaId}/tag", ['revision' => 1, 'values' => ['full_name' => 'Mary Wanjiku', 'age' => 34, 'condition' => 'asthma', 'region' => 'nairobi', 'consent_status' => 'yes']]);

        $saved->assertStatus(200);
        $this->assertSame(Media::TAG_TAGGED, $clip->fresh()->tag_status);
        $this->assertNotNull($clip->fresh()->display_filename);

        // An upload takes it like any clip: the only clip the upload refuses for its kind is one of the earlier agent's records
        $this->assertFalse($clip->fresh()->isLegacy());
    }

    public function test_the_same_bytes_brought_in_before_are_not_a_second_clip(): void
    {
        $sha = hash('sha256', 'one');

        $first = $this->postJson('/api/agent/manual-copies', ['files' => [$this->file('ONE.mp4', $sha)]]);
        $again = $this->postJson('/api/agent/manual-copies', ['files' => [$this->file('ONE (copy).mp4', $sha)]]);

        $again->assertStatus(201)->assertJsonPath('clips.0.already_copied', true);
        $this->assertSame($first->json('clips.0.media_id'), $again->json('clips.0.media_id'));
        $this->assertSame('/Users/mary/Movies/Gate1/ONE.mp4', $again->json('clips.0.path'));
        $this->assertSame(1, DeviceMediaCopy::where('sha256', $sha)->count());
    }

    public function test_a_file_brought_in_already_named_as_the_tag_form_names_a_clip_keeps_its_tag_and_is_answered_with_the_values_its_name_carries(): void
    {
        $answer = $this->postJson('/api/agent/manual-copies', ['files' => [$this->file('MARY_WANJIKU_34_ASTHMA_NAIROBI__7F3A91C2.MP4')]]);

        $answer->assertStatus(201)
            ->assertJsonPath('clips.0.media_id', 'MED-7F3A91C2')
            ->assertJsonPath('clips.0.tag_kept', true)
            ->assertJsonPath('clips.0.proposed', ['full_name' => 'Mary Wanjiku', 'age' => '34', 'condition' => 'asthma', 'region' => 'nairobi']);

        $clip = Media::where('media_id', 'MED-7F3A91C2')->firstOrFail();

        $this->assertSame('7F3A91C2', $clip->clip_tag);
        $this->assertSame(Media::TAG_PENDING, $clip->tag_status);

        // On the list with the same values to confirm, and the name's tag its own
        $item = $this->getJson('/api/agent/clips')->assertOk()->json('clips.0');

        $this->assertSame('MED-7F3A91C2', $item['media_id']);
        $this->assertTrue($item['proposed']['tag_matches']);
        $this->assertSame('Mary Wanjiku', $item['proposed']['values']['full_name']);

        // The save confirms the name: the file keeps it, since the name is made of the same values and tag
        $this->postJson('/api/agent/clips/MED-7F3A91C2/tag', ['revision' => 1, 'values' => $item['proposed']['values'] + ['consent_status' => 'yes']])->assertStatus(200);
        $this->assertSame('MARY_WANJIKU_34_ASTHMA_NAIROBI__7F3A91C2.mp4', $clip->fresh()->display_filename);

        // A file with a camera's name is taken in as before, with nothing proposed
        $plain = $this->postJson('/api/agent/manual-copies', ['files' => [$this->file('C0002.MP4')]])->assertStatus(201);

        $this->assertNull($plain->json('clips.0.proposed'));
        $this->assertFalse($plain->json('clips.0.tag_kept'));
    }

    public function test_a_file_whose_name_carries_the_tag_of_this_editors_clip_is_taken_as_that_clips_copy_not_as_a_second_clip(): void
    {
        // Registered from a card on another computer, never copied here; renamed by hand here as the tag form names it
        $mine = $this->clip($this->event, $this->editor, ['clip_tag' => 'AB12CD34']);
        $theirs = $this->clip($this->event, User::factory()->create(), ['clip_tag' => 'ZZ99ZZ99']);

        $answer = $this->postJson('/api/agent/manual-copies', ['files' => [
            $this->file('PETER_OTIE_56_ASTHMA_MOMBASA__AB12CD34.MP4'),
            $this->file('SOMEONE_ELSE_40_DIABETES_NAIROBI__ZZ99ZZ99.MP4'),
        ]])->assertStatus(201);

        $this->assertSame($mine->media_id, $answer->json('clips.0.media_id'));
        $this->assertTrue($answer->json('clips.0.attached'));
        $this->assertSame(1, DeviceMediaCopy::where('media_id', $mine->id)->count());
        $this->assertDatabaseHas('audit_logs', ['action' => 'media.manual_copy', 'target_id' => $mine->id]);

        // A tag that is another editor's is not this one's: a clip of its own, with a tag of its own, and the file takes it on the save
        $other = $answer->json('clips.1');

        $this->assertNotSame($theirs->media_id, $other['media_id']);
        $this->assertFalse($other['tag_kept']);
        $this->assertSame('Someone Else', $other['proposed']['full_name']);
        $this->assertSame($mine->media_id, Media::where('clip_tag', 'AB12CD34')->value('media_id'), 'No second clip with that tag.');
        $this->assertSame(1, Media::where('clip_tag', 'AB12CD34')->count());
    }

    public function test_one_file_among_others_that_cannot_be_taken_in_does_not_take_the_others_with_it(): void
    {
        $answer = $this->postJson('/api/agent/manual-copies', ['files' => [$this->file('GOOD.mp4'), $this->file(str_repeat('x', 300)), $this->file('ALSO_GOOD.mp4')]]);

        // The request is refused as a whole for the one bad file, and nothing is taken in: the agent sends only what it saw whole
        $answer->assertStatus(422);
        $this->assertSame(0, DeviceMediaCopy::count());
    }

    public function test_with_no_meeting_open_nothing_is_taken_in_and_the_agent_is_told_why(): void
    {
        $this->event->delete();

        $answer = $this->postJson('/api/agent/manual-copies', ['files' => [$this->file()]]);

        $answer->assertStatus(409)->assertJsonPath('error', 'no_active_event');
        $this->assertSame(0, DeviceMediaCopy::count());
    }

    public function test_a_copy_deleted_on_the_computer_is_said_and_escalated_as_critical_until_the_clip_is_on_the_server(): void
    {
        $clip = $this->clip($this->event, $this->editor);
        $copy = $this->copy($clip, $this->device, $this->editor, $this->event);

        $answer = $this->postJson("/api/agent/clips/{$clip->media_id}/deleted", ['path' => $copy->path, 'detected_at' => '2026-12-28T10:00:00.000Z']);

        $answer->assertStatus(200);
        $answer->assertJsonPath('state', DeviceMediaCopy::DELETED_BY_USER);
        $answer->assertJsonPath('stored', false);
        $answer->assertJsonPath('severity', 'critical');

        $this->assertSame(DeviceMediaCopy::DELETED_BY_USER, $copy->fresh()->state);
        $this->assertSame(Carbon::parse('2026-12-28T10:00:00.000Z')->getTimestamp(), $clip->fresh()->deleted_locally_at->getTimestamp());

        $issue = Issue::where('issue_id', $answer->json('issue_id'))->firstOrFail();

        $this->assertSame('critical', $issue->severity);
        $this->assertSame('open', $issue->status);
        $this->assertStringContainsString('before it reached the server', $issue->description);
        $this->assertStringContainsString($clip->original_filename, $issue->description);
        $this->assertStringContainsString($this->device->device_name, $issue->description);
        $this->assertDatabaseHas('audit_logs', ['action' => 'media.deleted_locally', 'target_id' => $clip->id]);

        // The clip is no longer on this computer's list, and said twice the same issue is answered
        $again = $this->postJson("/api/agent/clips/{$clip->media_id}/deleted", ['path' => $copy->path, 'detected_at' => '2026-12-28T10:00:00.000Z']);

        $again->assertStatus(200)->assertJsonPath('issue_id', $answer->json('issue_id'));
        $this->assertSame(1, Issue::where('media_id', $clip->id)->count());
        $this->getJson('/api/agent/clips')->assertJsonMissing(['media_id' => $clip->media_id]);
    }

    public function test_a_copy_deleted_once_the_clip_is_on_the_server_is_an_issue_that_says_nothing_is_lost(): void
    {
        $clip = $this->clip($this->event, $this->editor, ['tag_status' => Media::TAG_TAGGED, 'storage_state' => Media::STORAGE_STORED, 'storage_path' => 'x/y/z.mp4']);
        $copy = $this->copy($clip, $this->device, $this->editor, $this->event);

        $answer = $this->postJson("/api/agent/clips/{$clip->media_id}/deleted", ['path' => $copy->path, 'detected_at' => '2026-12-28T10:00:00.000Z']);

        $answer->assertStatus(200)->assertJsonPath('stored', true)->assertJsonPath('severity', 'medium');
        $this->assertStringContainsString('nothing is lost', Issue::where('media_id', $clip->id)->firstOrFail()->description);
    }

    public function test_a_clip_this_computer_holds_no_copy_of_cannot_be_said_deleted(): void
    {
        $clip = $this->clip($this->event, $this->editor);

        $this->postJson("/api/agent/clips/{$clip->media_id}/deleted", ['path' => '/nowhere.mp4', 'detected_at' => '2026-12-28T10:00:00.000Z'])
            ->assertStatus(404)->assertJsonPath('error', 'clip_not_here');
    }

    public function test_a_file_renamed_in_the_folder_is_heard_as_it_is_and_whether_it_is_the_clips_name_is_said(): void
    {
        $clip = $this->clip($this->event, $this->editor, ['tag_status' => Media::TAG_TAGGED, 'display_filename' => 'MARY_34_ASTHMA_NAIROBI__C0001.mp4']);
        $copy = $this->copy($clip, $this->device, $this->editor, $this->event);

        $off = $this->postJson("/api/agent/clips/{$clip->media_id}/renamed", ['filename' => 'interview-take-2.mp4', 'local_path' => '/Users/mary/Movies/Gate1/interview-take-2.mp4', 'from_file_manager' => true]);

        $off->assertStatus(200)->assertJsonPath('named_so', false);
        $this->assertSame('/Users/mary/Movies/Gate1/interview-take-2.mp4', $copy->fresh()->path);
        $this->assertSame(DeviceMediaCopy::RENAMED, $copy->fresh()->state);
        $this->assertDatabaseHas('audit_logs', ['action' => 'media.renamed_in_folder', 'target_id' => $clip->id]);

        // The agent's own rename to a name of another kind is still refused
        $this->postJson("/api/agent/clips/{$clip->media_id}/renamed", ['filename' => 'something-else.mp4', 'local_path' => '/Users/mary/Movies/Gate1/something-else.mp4'])
            ->assertStatus(409)->assertJsonPath('error', 'filename_mismatch');

        // And the clip's own name, from the folder, is the clip's name
        $this->postJson("/api/agent/clips/{$clip->media_id}/renamed", ['filename' => 'MARY_34_ASTHMA_NAIROBI__C0001.mp4', 'local_path' => '/Users/mary/Movies/Gate1/MARY_34_ASTHMA_NAIROBI__C0001.mp4', 'from_file_manager' => true])
            ->assertStatus(200)->assertJsonPath('named_so', true);
    }
}
