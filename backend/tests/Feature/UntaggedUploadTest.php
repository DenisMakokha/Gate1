<?php

namespace Tests\Feature;

use App\Models\AuditLog;
use App\Models\Event;
use App\Models\Media;
use App\Models\SystemSetting;
use App\Models\User;
use Illuminate\Support\Facades\Cache;
use Tests\ApiTestCase;
use Tests\Support\MakesClips;
use Tests\Support\SeedsOversight;

/**
 * Upload as untagged (docs/upgrade/05-oversight.md, section 6; 03-api.md, "Close-out"; 02, invariant 3
 * as Phase 6 extends it): clips an administrator keeps although nobody will name them. Never
 * automatic, never without the meeting's flag and a reason, one audit row per clip (O-9), never
 * shown to Broadcast, and the meeting cannot close while one is on its way.
 */
class UntaggedUploadTest extends ApiTestCase
{
    use MakesClips, SeedsOversight;

    private Event $event;

    private array $people;

    private User $coordinator;

    private User $admin;

    protected function setUp(): void
    {
        parent::setUp();

        Cache::flush();
        $owner = User::factory()->create();
        $this->event = Event::create(['name' => 'Nairobi 2027', 'code' => 'NAIROBI-2027', 'start_date' => today(), 'end_date' => today()->addWeek(), 'created_by' => $owner->id, 'status' => 'active']);
        $this->people = $this->seedBoard($this->event);
        $this->coordinator = $this->person('team-lead', 'Coordinator');
        $this->admin = $this->person('admin', 'Administrator');
    }

    /** The clips of an editor still waiting for a name, with a verified copy on a computer */
    private function undecidedOf(User $editor)
    {
        return Media::where('event_id', $this->event->id)->where('editor_id', $editor->id)->where('tag_status', Media::TAG_PENDING)->where('ingest_state', Media::INGEST_LOCAL_VERIFIED)->orderBy('id')->get();
    }

    private function allow(): void
    {
        $this->actingAs($this->admin, 'api')->postJson('/api/closeout/untagged-allowed', ['event_id' => $this->event->id, 'allowed' => true])->assertStatus(200)->assertJsonPath('event.untagged_allowed', true);
    }

    private function keep(array $ids, string $reason, ?User $who = null): \Illuminate\Testing\TestResponse
    {
        return $this->actingAs($who ?? $this->admin, 'api')->postJson('/api/closeout/upload-untagged', ['event_id' => $this->event->id, 'media_ids' => $ids, 'reason' => $reason]);
    }

    private function runCloseout(): void
    {
        $this->artisan('gate1:closeout', ['--event' => $this->event->id])->assertSuccessful();
        Cache::flush();
    }

    public function test_it_is_impossible_without_the_meetings_flag_or_a_reason_and_for_anyone_but_an_administrator(): void
    {
        $jane = $this->people['jane'];
        $ids = $this->undecidedOf($jane)->pluck('media_id')->all();

        $this->keep($ids, 'Filmed by mistake')->assertStatus(403)->assertJsonPath('error', 'untagged_upload_disabled');
        $this->actingAs($this->coordinator, 'api')->postJson('/api/closeout/untagged-allowed', ['event_id' => $this->event->id, 'allowed' => true])->assertStatus(403);
        $this->assertFalse($this->event->refresh()->upload_untagged_allowed);

        $this->actingAs($this->admin, 'api')->postJson('/api/closeout/untagged-allowed', ['event_id' => $this->event->id, 'allowed' => true])->assertStatus(200);
        $this->assertDatabaseHas('audit_logs', ['action' => 'meeting.untagged_allowed', 'user_id' => $this->admin->id, 'target_id' => $this->event->id]);

        $this->keep($ids, '')->assertStatus(422);
        $this->keep($ids, '   ')->assertStatus(422);
        $this->keep($ids, 'Filmed by mistake', $this->coordinator)->assertStatus(403);
        $this->keep($ids, 'Filmed by mistake', $jane)->assertStatus(403);

        $this->assertSame([], AuditLog::where('action', 'media.upload_untagged')->pluck('id')->all());
        $this->assertSame('pending', $this->undecidedOf($jane)->first()->refresh()->tag_status, 'nothing moved');
    }

    public function test_clips_are_kept_without_a_name_queued_as_they_are_with_one_audit_row_each(): void
    {
        $this->allow();

        $jane = $this->people['jane'];
        $mary = $this->people['mary'];
        $undecided = $this->undecidedOf($jane);
        $decided = Media::where('event_id', $this->event->id)->where('editor_id', $mary->id)->first();

        $answer = $this->keep([...$undecided->pluck('media_id')->all(), $decided->media_id, 'MED-NOPE', $undecided->first()->media_id], '  Filmed by mistake; the person asked for it to be kept.  ')
            ->assertStatus(200)
            ->assertJsonPath('event.untagged_allowed', true);

        $this->assertSame($undecided->pluck('media_id')->values()->all(), $answer->json('queued'), 'once each, in the order asked');
        $this->assertSame([['media_id' => $decided->media_id, 'reason' => 'decided'], ['media_id' => 'MED-NOPE', 'reason' => 'not_in_meeting']], $answer->json('refused'));

        foreach ($undecided as $clip) {
            $clip->refresh();

            $this->assertSame(Media::TAG_UNTAGGED, $clip->tag_status);
            $this->assertSame(Media::STORAGE_QUEUED, $clip->storage_state, 'queued as it is, for the editor\'s sync');
            $this->assertNotNull($clip->upload_queued_at);
            $this->assertSame('Filmed by mistake; the person asked for it to be kept.', $clip->untagged_reason, 'trimmed');
            $this->assertSame($this->admin->id, $clip->untagged_by);
            $this->assertNotNull($clip->untagged_at);
            $this->assertNull($clip->display_filename, 'it has no name, and is given none');
        }

        $rows = AuditLog::where('action', 'media.upload_untagged')->orderBy('target_id')->get();

        $this->assertSame($undecided->pluck('id')->all(), $rows->pluck('target_id')->all(), 'one row per clip');
        $this->assertSame('pending', $rows->first()->old_values['tag_status']);
        $this->assertSame('Filmed by mistake; the person asked for it to be kept.', $rows->first()->new_values['reason']);
        $this->assertSame($this->admin->id, $rows->first()->user_id);
        $this->assertSame(0, AuditLog::where('action', 'media.upload_untagged')->where('target_id', $decided->id)->count(), 'a refused clip has no row');

        // The board: nothing left to name for Jane, three on the way, two of them kept without a name
        $board = $this->actingAs($this->admin, 'api')->getJson('/api/closeout?event_id='.$this->event->id)->assertStatus(200)->json();
        $row = collect($board['editors'])->firstWhere('user_id', $jane->id);

        $this->assertSame(0, $row['undecided']);
        $this->assertSame(3, $row['sync_pending']);
        $this->assertSame(['count' => 2, 'stored' => 0, 'pending' => 2], $row['untagged']);
        $this->assertFalse($row['may_untag'], 'nothing left to keep');
        $this->assertSame(2, $board['totals']['uploaded_untagged']);

        // The oversight board and the editor's own numbers count the same
        $editors = $this->actingAs($this->admin, 'api')->getJson('/api/oversight/editors?event_id='.$this->event->id)->json('editors');
        $this->assertSame(0, collect($editors)->firstWhere('user_id', $jane->id)['counts']['undecided']);

        $device = $this->device($jane);
        $this->copy($undecided->first(), $device, $jane, $this->event);
        $mine = $this->actingAs($jane, 'api')->withHeader('X-Agent-Id', $device->agent_id)->getJson('/api/agent/oversight/me')->assertStatus(200)->json();

        $this->assertSame(0, $mine['counts']['undecided']);
        $this->assertSame(3, $mine['counts']['sync_queued']);
    }

    public function test_the_editor_can_no_longer_name_it_and_the_agents_list_says_so(): void
    {
        $this->allow();

        $jane = $this->people['jane'];
        $clip = $this->undecidedOf($jane)->first();
        $device = $this->device($jane);

        $this->copy($clip, $device, $jane, $this->event);
        $this->keep([$clip->media_id], 'Filmed by mistake')->assertStatus(200);

        $this->actingAs($jane, 'api')->withHeader('X-Agent-Id', $device->agent_id)
            ->postJson("/api/agent/clips/{$clip->media_id}/tag", ['revision' => 1, 'values' => ['full_name' => 'Mary Wanjiku', 'age' => 34, 'condition' => 'asthma', 'region' => 'nairobi', 'consent_status' => 'yes']])
            ->assertStatus(409)->assertJsonPath('error', 'clip_untagged');
        $this->assertNull($clip->refresh()->display_filename);

        $list = $this->actingAs($jane, 'api')->withHeader('X-Agent-Id', $device->agent_id)->getJson('/api/agent/clips')->assertStatus(200)->json('clips');
        $said = collect($list)->firstWhere('media_id', $clip->media_id);

        $this->assertSame('untagged', $said['status']);
        $this->assertSame('queued', $said['storage_state']);

        // Set aside is still the editor's to do: the camera's footage is theirs
        $this->actingAs($jane, 'api')->withHeader('X-Agent-Id', $device->agent_id)->postJson("/api/agent/clips/{$clip->media_id}/discard", ['reason' => 'duplicate'])->assertStatus(200);
        $this->assertSame(Media::TAG_DISCARDED, $clip->refresh()->tag_status);
    }

    public function test_the_meeting_cannot_close_while_a_kept_clip_is_on_its_way(): void
    {
        $this->allow();

        $jane = $this->people['jane'];
        $this->actingAs($this->coordinator, 'api')->postJson('/api/closeout/start', ['event_id' => $this->event->id])->assertStatus(200);
        $kept = $this->undecidedOf($jane);
        $this->keep($kept->pluck('media_id')->all(), 'Filmed by mistake')->assertStatus(200);
        $signoff = fn () => \App\Models\MeetingSignoff::where('event_id', $this->event->id)->where('editor_id', $jane->id)->first();

        $this->assertSame(2, $signoff()->uploaded_untagged_count);

        // Everything else of Jane's and Peter's is dealt with; the kept clips are still on their way
        Media::where('event_id', $this->event->id)->where('editor_id', $jane->id)->where('tag_status', Media::TAG_TAGGED)->update(['storage_state' => Media::STORAGE_STORED]);
        Media::where('event_id', $this->event->id)->where('editor_id', $this->people['peter']->id)->where('tag_status', Media::TAG_PENDING)->update(['tag_status' => Media::TAG_DISCARDED, 'discarded_at' => now(), 'discard_reason' => 'duplicate']);
        Media::where('event_id', $this->event->id)->where('editor_id', $this->people['peter']->id)->where('storage_state', Media::STORAGE_FAILED)->update(['storage_state' => Media::STORAGE_STORED]);
        $this->runCloseout();

        $this->assertSame('open', $signoff()->refresh()->state, 'the kept clips keep the sign-off open until they are on the server');
        $this->actingAs($this->admin, 'api')->postJson('/api/closeout/finish', ['event_id' => $this->event->id])->assertStatus(409)->assertJsonPath('error', 'signoffs_open')->assertJsonPath('count', 1);

        // Once they have reached the server, Jane is ready and the meeting closes
        Media::whereKey($kept->pluck('id'))->update(['storage_state' => Media::STORAGE_STORED]);
        $this->runCloseout();

        $this->assertSame('ready', $signoff()->refresh()->state);
        $this->actingAs($this->admin, 'api')->postJson('/api/closeout/finish', ['event_id' => $this->event->id])->assertStatus(200)->assertJsonPath('event.closeout_state', 'closed');

        $summary = collect(AuditLog::where('action', 'meeting.closed')->first()->new_values['summary']);

        $this->assertSame(2, $summary->firstWhere('name', 'Jane W.')['uploaded_untagged']);
        $this->assertSame(5, $summary->firstWhere('name', 'Jane W.')['on_nas'], 'her three named clips and the two kept ones');
        $this->assertSame(0, $summary->firstWhere('name', 'Jane W.')['undecided_at_close']);

        // A closed meeting keeps nothing more
        $this->keep(['MED-ANY'], 'Too late')->assertStatus(409)->assertJsonPath('error', 'meeting_closed');
    }

    public function test_a_clip_that_cannot_be_kept_is_refused_by_name_and_nothing_is_written_for_it(): void
    {
        $this->allow();

        $jane = $this->people['jane'];
        $noCopy = $this->aClip($this->event, $jane, ['ingest_state' => Media::INGEST_COPY_FAILED]);
        $going = $this->aClip($this->event, $jane, ['tag_status' => Media::TAG_PENDING, 'storage_state' => Media::STORAGE_QUEUED]);
        $first = $this->undecidedOf($jane)->first();

        $this->keep([$first->media_id], 'Filmed by mistake')->assertStatus(200);
        $answer = $this->keep([$first->media_id, $noCopy->media_id, $going->media_id], 'Filmed by mistake')->assertStatus(200);

        $this->assertSame([], $answer->json('queued'));
        $this->assertSame([
            ['media_id' => $first->media_id, 'reason' => 'already_untagged'],
            ['media_id' => $noCopy->media_id, 'reason' => 'no_copy'],
            ['media_id' => $going->media_id, 'reason' => 'already_going'],
        ], $answer->json('refused'));
        $this->assertSame(1, AuditLog::where('action', 'media.upload_untagged')->count());

        // The flag turned off again: the action is closed, what was kept stays kept
        $this->actingAs($this->admin, 'api')->postJson('/api/closeout/untagged-allowed', ['event_id' => $this->event->id, 'allowed' => false])->assertStatus(200)->assertJsonPath('event.untagged_allowed', false);
        $this->keep($this->undecidedOf($jane)->pluck('media_id')->all(), 'Filmed by mistake')->assertStatus(403)->assertJsonPath('error', 'untagged_upload_disabled');
        $this->assertSame(Media::TAG_UNTAGGED, $first->refresh()->tag_status);
    }

    public function test_broadcast_never_sees_a_kept_clip(): void
    {
        $jane = $this->people['jane'];
        $kept = $this->undecidedOf($jane)->first();

        $kept->forceFill(['tag_status' => Media::TAG_UNTAGGED, 'storage_state' => Media::STORAGE_STORED, 'untagged_reason' => 'Filmed by mistake'])->save();

        $found = $this->actingAs($this->person('broadcast', 'Desk'), 'api')->getJson('/api/broadcast/search?q='.$kept->media_id);

        $found->assertStatus(200);
        $this->assertSame([], $found->json('clips'));
        // And has no way to ask for it: the flag is the staff's
        $this->actingAs($this->person('broadcast', 'Desk'), 'api')->postJson('/api/clips/'.$kept->media_id.'/flag')->assertStatus(403);
        $this->actingAs($this->admin, 'api')->postJson('/api/clips/'.$kept->media_id.'/flag')->assertStatus(409)->assertJsonPath('error', 'not_in_library');
    }
}
