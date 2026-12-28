<?php

namespace Tests\Feature;

use App\Models\AuditLog;
use App\Models\Event;
use App\Models\Media;
use App\Models\MeetingSignoff;
use App\Models\Notification;
use App\Models\SystemSetting;
use App\Models\User;
use Illuminate\Support\Facades\Cache;
use Tests\ApiTestCase;
use Tests\Support\MakesClips;
use Tests\Support\SeedsOversight;

/**
 * The close-out of a meeting (docs/upgrade/05-oversight.md, section 6; 02, sections 1.6, 4.6 and
 * 4.7; 03-api.md "Close-out"): who has not finished, whether the meeting may close, and the record
 * kept of it. O-8: a meeting with one open sign-off cannot be closed.
 */
class CloseoutTest extends ApiTestCase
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

    /** Everything the editor still has to name or send is dealt with, so their sign-off can become ready. */
    private function settle(User $editor): void
    {
        $mine = Media::where('event_id', $this->event->id)->where('editor_id', $editor->id);

        (clone $mine)->where('tag_status', Media::TAG_PENDING)->where('ingest_state', Media::INGEST_LOCAL_VERIFIED)->update(['tag_status' => Media::TAG_TAGGED, 'storage_state' => Media::STORAGE_STORED]);
        $mine->whereIn('storage_state', [Media::STORAGE_QUEUED, Media::STORAGE_UPLOADING])->update(['storage_state' => Media::STORAGE_STORED]);
        Cache::flush();
    }

    private function signoffOf(User $editor): ?MeetingSignoff
    {
        return MeetingSignoff::where('event_id', $this->event->id)->where('editor_id', $editor->id)->first();
    }

    private function boardAs(User $viewer): array
    {
        return $this->actingAs($viewer, 'api')->getJson('/api/closeout?event_id='.$this->event->id)->assertStatus(200)->json();
    }

    private function start(): void
    {
        $this->actingAs($this->coordinator, 'api')->postJson('/api/closeout/start', ['event_id' => $this->event->id])->assertStatus(200);
    }

    private function rowOf(array $board, User $editor): array
    {
        return collect($board['editors'])->firstWhere('user_id', $editor->id);
    }

    private function runCloseout(): void
    {
        $this->artisan('gate1:closeout', ['--event' => $this->event->id])->assertSuccessful();
        Cache::flush();
    }

    public function test_the_board_shows_every_editor_with_clips_and_what_is_outstanding_before_anything_starts(): void
    {
        $board = $this->boardAs($this->admin);

        $this->assertSame('not_started', $board['event']['closeout_state']);
        $this->assertTrue($board['may_start']);
        $this->assertFalse($board['event']['may_close']);
        $this->assertCount(3, $board['editors']);
        $this->assertSame(['open' => 0, 'ready' => 0, 'signed_off' => 0, 'exempt' => 0, 'undecided' => 3, 'sync_pending' => 1], array_intersect_key($board['totals'], array_flip(['open', 'ready', 'signed_off', 'exempt', 'undecided', 'sync_pending'])));

        $jane = $this->rowOf($board, $this->people['jane']);

        $this->assertSame(2, $jane['undecided']);
        $this->assertSame(1, $jane['sync_pending']);
        $this->assertSame(1, $jane['sync_failed'], 'said, though it does not keep a sign-off from being ready');
        $this->assertNull($jane['signoff']);
        $this->assertFalse($jane['may_sign']);
        $this->assertSame(['Nairobi East'], $jane['groups']);

        // A group leader sees their own groups only, and cannot start it
        $east = $this->boardAs($this->people['leaderEast']);

        $this->assertSame(['Jane W.', 'Peter K.'], array_column($east['editors'], 'name'));
        $this->assertFalse($east['may_start']);

        $this->actingAs($this->people['jane'], 'api')->getJson('/api/closeout')->assertStatus(403);
        $this->actingAs($this->people['leaderEast'], 'api')->postJson('/api/closeout/start', ['event_id' => $this->event->id])->assertStatus(403);
    }

    public function test_starting_makes_a_signoff_for_every_editor_with_clips_and_ready_by_itself_for_the_one_with_nothing_outstanding(): void
    {
        $board = $this->actingAs($this->coordinator, 'api')->postJson('/api/closeout/start', ['event_id' => $this->event->id])->assertStatus(200)->json();

        $this->event->refresh();

        $this->assertSame(Event::CLOSEOUT_IN_PROGRESS, $this->event->closeout_state, 'some resolved, some not');
        $this->assertNotNull($this->event->closeout_started_at);
        $this->assertSame(0, $board['event']['minutes_since_start']);
        $this->assertSame(3, MeetingSignoff::where('event_id', $this->event->id)->count());
        $this->assertDatabaseHas('audit_logs', ['action' => 'meeting.closeout_started', 'user_id' => $this->coordinator->id, 'target_id' => $this->event->id]);

        $mary = $this->rowOf($board, $this->people['mary']);
        $jane = $this->rowOf($board, $this->people['jane']);
        $peter = $this->rowOf($board, $this->people['peter']);

        $this->assertSame('ready', $mary['signoff']['state']);
        $this->assertTrue($mary['may_sign']);
        $this->assertNotNull($mary['signoff']['ready_at']);
        $this->assertSame('open', $jane['signoff']['state']);
        $this->assertSame([2, 1], [$jane['signoff']['undecided_count'], $jane['signoff']['sync_pending_count']]);
        $this->assertFalse($jane['may_sign']);
        $this->assertFalse($jane['may_exempt'], 'the coordinator cannot exempt; an administrator can');
        $this->assertTrue($this->rowOf($this->boardAs($this->admin), $this->people['jane'])['may_exempt']);
        $this->assertSame('open', $peter['signoff']['state']);
        $this->assertSame(['Jane W.', 'Peter K.', 'Mary N.'], array_column($board['editors'], 'name'), 'what keeps the meeting open first, the most outstanding on top, then what waits to be signed');

        // Starting again adds nothing and changes nothing
        $this->start();

        $this->assertSame(3, MeetingSignoff::where('event_id', $this->event->id)->count());
        $this->assertSame(1, AuditLog::where('action', 'meeting.closeout_started')->count());

        // An editor who loads a card after the start gets a sign-off too
        $late = $this->person('editor', 'Late L.', $this->people['east']);
        $this->aClip($this->event, $late);
        $this->runCloseout();

        $this->assertSame('open', $this->signoffOf($late)->state);
    }

    public function test_a_signoff_becomes_ready_as_its_clips_are_dealt_with_and_open_again_if_more_come(): void
    {
        $this->start();
        $jane = $this->people['jane'];

        $this->assertSame('open', $this->signoffOf($jane)->state);

        $this->settle($jane);
        $this->runCloseout();

        $this->assertSame('ready', $this->signoffOf($jane)->state);
        $this->assertSame(0, $this->signoffOf($jane)->undecided_count);
        $this->assertSame(Event::CLOSEOUT_IN_PROGRESS, $this->event->refresh()->closeout_state);

        // Until it is signed, a ready sign-off goes back to open when there is something outstanding again
        $this->aClip($this->event, $jane);
        $this->runCloseout();

        $this->assertSame('open', $this->signoffOf($jane)->state);
        $this->assertNull($this->signoffOf($jane)->ready_at);

        // With everyone settled the meeting is ready, and the change is kept
        $this->settle($jane);
        $this->settle($this->people['peter']);
        $this->runCloseout();

        $this->assertSame(Event::CLOSEOUT_READY, $this->event->refresh()->closeout_state);
        $this->assertDatabaseHas('audit_logs', ['action' => 'meeting.closeout_state', 'target_id' => $this->event->id]);
    }

    public function test_a_group_leader_signs_only_the_ready_signoffs_of_their_own_groups(): void
    {
        $this->start();
        $leader = $this->people['leaderEast'];
        $mary = $this->signoffOf($this->people['mary']);
        $jane = $this->signoffOf($this->people['jane']);

        $this->actingAs($leader, 'api')->postJson("/api/closeout/signoffs/{$jane->id}/sign-off")->assertStatus(409)->assertJsonPath('error', 'signoff_not_ready');
        $this->actingAs($leader, 'api')->postJson("/api/closeout/signoffs/{$mary->id}/sign-off")->assertStatus(403)->assertJsonPath('error', 'not_your_group');

        $signed = $this->actingAs($leader, 'api')->postJson('/api/closeout/signoffs/bulk-sign', ['event_id' => $this->event->id, 'group_id' => $this->people['east']->id])->assertStatus(200)->json();

        $this->assertSame(0, $signed['signed'], 'nothing of theirs is ready');

        // The coordinator may sign any editor's; a leader may not sign outside their groups
        $this->actingAs($this->coordinator, 'api')->postJson("/api/closeout/signoffs/{$mary->id}/sign-off")->assertStatus(200)->assertJsonPath('totals.signed_off', 1);

        $this->assertSame('signed_off', $this->signoffOf($this->people['mary'])->refresh()->state);
        $this->assertSame($this->coordinator->id, $this->signoffOf($this->people['mary'])->signed_off_by);
        $this->assertDatabaseHas('audit_logs', ['action' => 'meeting.signoff_signed', 'user_id' => $this->coordinator->id, 'target_id' => $mary->id]);

        $this->settle($this->people['jane']);
        $this->runCloseout();
        $this->settle($this->people['peter']);
        $this->runCloseout();

        $signed = $this->actingAs($leader, 'api')->postJson('/api/closeout/signoffs/bulk-sign', ['event_id' => $this->event->id, 'group_id' => $this->people['east']->id])->assertStatus(200)->json();

        $this->assertSame(2, $signed['signed']);
        $this->assertSame(3, $signed['totals']['signed_off']);
        $this->assertDatabaseHas('audit_logs', ['action' => 'meeting.signoffs_signed', 'user_id' => $leader->id]);

        // What is signed is signed: it does not open again
        $this->aClip($this->event, $this->people['jane']);
        $this->runCloseout();

        $this->assertSame('signed_off', $this->signoffOf($this->people['jane'])->refresh()->state);
        $this->assertSame(Event::CLOSEOUT_READY, $this->event->refresh()->closeout_state);
    }

    public function test_an_administrator_may_exempt_an_editor_with_a_reason_that_is_kept(): void
    {
        $this->start();
        $jane = $this->signoffOf($this->people['jane']);

        $this->actingAs($this->admin, 'api')->postJson("/api/closeout/signoffs/{$jane->id}/exempt", [])->assertStatus(422);
        $this->actingAs($this->coordinator, 'api')->postJson("/api/closeout/signoffs/{$jane->id}/exempt", ['reason' => 'Left early'])->assertStatus(403);

        $board = $this->actingAs($this->admin, 'api')->postJson("/api/closeout/signoffs/{$jane->id}/exempt", ['reason' => 'The clips were filmed by mistake; nobody will name them.'])->assertStatus(200)->json();

        $row = $this->rowOf($board, $this->people['jane']);

        $this->assertSame('exempt', $row['signoff']['state']);
        $this->assertSame('The clips were filmed by mistake; nobody will name them.', $row['signoff']['exempt_reason']);
        $this->assertSame($this->admin->name, $row['signoff']['signed_off_by']);
        $this->assertFalse($row['may_exempt']);
        $this->assertSame(1, $board['totals']['exempt']);
        $this->assertDatabaseHas('audit_logs', ['action' => 'meeting.signoff_exempt', 'user_id' => $this->admin->id, 'target_id' => $jane->id]);

        // An exempted editor's clips are left as they are, whatever happens to them
        $this->aClip($this->event, $this->people['jane']);
        $this->runCloseout();

        $this->assertSame('exempt', $this->signoffOf($this->people['jane'])->refresh()->state);
        $this->actingAs($this->admin, 'api')->postJson("/api/closeout/signoffs/{$jane->id}/sign-off")->assertStatus(409)->assertJsonPath('error', 'signoff_not_ready');
    }

    public function test_the_meeting_cannot_close_while_a_signoff_is_open_and_closes_when_none_is(): void
    {
        $this->start();

        $this->actingAs($this->coordinator, 'api')->postJson('/api/closeout/finish', ['event_id' => $this->event->id])->assertStatus(403);
        $this->actingAs($this->admin, 'api')->postJson('/api/closeout/finish', ['event_id' => $this->event->id])
            ->assertStatus(409)->assertJsonPath('error', 'signoffs_open')->assertJsonPath('count', 2);
        $this->assertSame(Event::CLOSEOUT_IN_PROGRESS, $this->event->refresh()->closeout_state);

        // Peter is dealt with and signed; Jane's remainder is exempted with a reason
        $this->settle($this->people['peter']);
        $this->runCloseout();
        $this->actingAs($this->admin, 'api')->postJson('/api/closeout/signoffs/bulk-sign', ['event_id' => $this->event->id])->assertStatus(200)->assertJsonPath('signed', 2);
        $this->actingAs($this->admin, 'api')->postJson('/api/closeout/signoffs/'.$this->signoffOf($this->people['jane'])->id.'/exempt', ['reason' => 'Left the venue'])->assertStatus(200);

        $board = $this->actingAs($this->admin, 'api')->postJson('/api/closeout/finish', ['event_id' => $this->event->id])->assertStatus(200)->json();

        $this->event->refresh();

        $this->assertSame(Event::CLOSEOUT_CLOSED, $this->event->closeout_state);
        $this->assertSame($this->admin->id, $this->event->closed_by);
        $this->assertNotNull($this->event->closed_at);
        $this->assertSame('active', $this->event->status, 'closing does not archive the meeting: its library and its records stay reachable');
        $this->assertSame($this->admin->name, $board['event']['closed_by']);
        $this->assertFalse($board['event']['may_close']);

        $closed = AuditLog::where('action', 'meeting.closed')->first();

        $this->assertSame($this->event->id, $closed->target_id);
        $this->assertSame(0, $closed->new_values['closed_with_open']);
        $this->assertSame(['Jane W.', 'Peter K.', 'Mary N.'], array_column($closed->new_values['summary'], 'name'));
        $this->assertSame(5, collect($closed->new_values['summary'])->firstWhere('name', 'Mary N.')['on_nas']);

        // Tagging is locked from here on
        $device = $this->device($this->people['jane']);
        $held = $this->aClip($this->event, $this->people['jane'], ['clip_tag' => '7F3A91C2']);
        $this->copy($held, $device, $this->people['jane'], $this->event);

        $this->actingAs($this->people['jane'], 'api')->withHeader('X-Agent-Id', $device->agent_id)->postJson("/api/agent/clips/{$held->media_id}/tag", ['revision' => 1, 'values' => ['full_name' => 'Mary Wanjiku', 'age' => 34, 'condition' => 'asthma', 'region' => 'nairobi', 'consent_status' => 'yes']])
            ->assertStatus(423)->assertJsonPath('error', 'meeting_closed');

        // Closed is closed
        $this->actingAs($this->admin, 'api')->postJson('/api/closeout/finish', ['event_id' => $this->event->id])->assertStatus(409)->assertJsonPath('error', 'meeting_closed');
        $this->actingAs($this->coordinator, 'api')->postJson('/api/closeout/start', ['event_id' => $this->event->id])->assertStatus(409);
    }

    public function test_the_setting_may_let_a_meeting_close_with_a_signoff_open_and_the_record_says_so(): void
    {
        SystemSetting::set('closeout.block_close', false, 'boolean', 'closeout');
        $this->start();

        $this->assertTrue($this->boardAs($this->admin)['event']['may_close']);

        $this->actingAs($this->admin, 'api')->postJson('/api/closeout/finish', ['event_id' => $this->event->id])->assertStatus(200);
        Cache::flush();

        $this->assertSame(Event::CLOSEOUT_CLOSED, $this->event->refresh()->closeout_state);
        $this->assertSame(2, AuditLog::where('action', 'meeting.closed')->first()->new_values['closed_with_open']);
    }

    public function test_a_meeting_whose_closeout_never_started_is_checked_before_it_closes(): void
    {
        $this->actingAs($this->admin, 'api')->postJson('/api/closeout/finish', ['event_id' => $this->event->id])->assertStatus(409)->assertJsonPath('count', 2);
        $this->assertSame(3, MeetingSignoff::where('event_id', $this->event->id)->count(), 'the sign-offs were made to be checked');
    }

    public function test_the_scheduler_starts_the_closeout_on_the_last_day_at_the_set_hour(): void
    {
        // From the morning: four hours on must stay the last day, whichever hour the suite itself runs at
        $this->travelTo(today()->setTime(10, 0));
        $this->event->update(['end_date' => today()]);
        SystemSetting::set('oversight.close_warning_time', '16:00', 'string', 'oversight');
        Cache::flush();

        $this->travel(4)->hours();
        $this->travelTo(now()->setTime(15, 59));
        $this->runCloseout();

        $this->assertSame(Event::CLOSEOUT_NOT_STARTED, $this->event->refresh()->closeout_state);

        $this->travelTo(now()->setTime(16, 0));
        $this->runCloseout();

        $this->event->refresh();

        $this->assertSame(Event::CLOSEOUT_IN_PROGRESS, $this->event->closeout_state);
        $this->assertSame(3, MeetingSignoff::where('event_id', $this->event->id)->count());
        $this->assertDatabaseHas('audit_logs', ['action' => 'meeting.closeout_started', 'user_id' => null]);

        // A meeting whose last day is another day is left alone
        $other = Event::create(['name' => 'Kisumu 2027', 'code' => 'KISUMU-2027', 'start_date' => today()->addWeek(), 'end_date' => today()->addWeek()->addDay(), 'created_by' => $this->admin->id, 'status' => 'active']);
        $this->artisan('gate1:closeout')->assertSuccessful();

        $this->assertSame(Event::CLOSEOUT_NOT_STARTED, $other->refresh()->closeout_state);
    }

    public function test_a_signoff_still_open_after_the_sla_is_pressed_for_and_a_ready_meeting_is_told(): void
    {
        $this->start();
        $this->travel(31)->minutes();
        $this->artisan('gate1:alerts', ['--event' => $this->event->id])->assertSuccessful();
        Cache::flush();

        $this->assertSame(4, Notification::where('type', 'signoff_open')->count(), 'each open sign-off its own finding: the leader of the group and the editor, for each');
        $this->assertSame(2, Notification::where('type', 'signoff_open')->where('user_id', $this->people['leaderEast']->id)->count(), 'the leader of both groups\' editors, told for each');
        $this->assertSame(1, Notification::where('type', 'signoff_open')->where('user_id', $this->people['peter']->id)->count());
        $this->assertSame(1, Notification::where('type', 'signoff_open')->where('user_id', $this->people['jane']->id)->count());
        $this->assertStringContainsString('Jane W. still has 2 clip(s) to name', Notification::where('type', 'signoff_open')->where('user_id', $this->people['leaderEast']->id)->first()->body);
        $this->assertTrue(Notification::where('type', 'signoff_open')->first()->data['closeout']);
        $this->assertSame(1, Notification::where('type', 'signoff_ready')->count(), 'Mary, ready since the start, has waited to be signed');
        $this->assertSame(0, Notification::where('type', 'closeout_ready')->count());

        $this->settle($this->people['jane']);
        $this->settle($this->people['peter']);
        $this->runCloseout();
        $this->artisan('gate1:alerts', ['--event' => $this->event->id])->assertSuccessful();

        $told = Notification::where('type', 'closeout_ready')->get();

        $this->assertSame(collect([$this->admin->id, $this->coordinator->id])->sort()->values()->all(), $told->pluck('user_id')->sort()->values()->all());
        $this->assertStringContainsString('NAIROBI-2027', $told->first()->body);
    }

    public function test_the_editors_own_numbers_carry_the_closeout(): void
    {
        $this->start();

        $device = $this->device($this->people['jane']);
        $mine = $this->actingAs($this->people['jane'], 'api')->withHeader('X-Agent-Id', $device->agent_id)->getJson('/api/agent/oversight/me')->assertStatus(200)->json();

        $this->assertSame(['state' => 'in_progress', 'signoff' => 'open', 'undecided' => 2, 'sync_pending' => 1], array_intersect_key($mine['closeout'], array_flip(['state', 'signoff', 'undecided', 'sync_pending'])));
    }

    public function test_the_board_is_exported_as_the_record_kept_with_the_meeting(): void
    {
        $this->start();

        $csv = $this->actingAs($this->admin, 'api')->get('/api/closeout/export?event_id='.$this->event->id);

        $csv->assertStatus(200)->assertHeader('Content-Type', 'text/csv; charset=UTF-8');
        $this->assertStringContainsString('attachment; filename="closeout-NAIROBI-2027-', $csv->headers->get('Content-Disposition'));

        $lines = array_values(array_filter(explode("\n", trim($csv->getContent()))));

        $this->assertCount(5, $lines, 'the note, the header, three editors');
        $this->assertStringStartsWith('editor,group,cards,loaded,renamed,discarded,uploaded_untagged,on_server,on_backup_disk,backup_clips,backup_percent,failed', $lines[1]);
        $this->assertStringContainsString('Mary N.', $lines[4]);
    }
}
