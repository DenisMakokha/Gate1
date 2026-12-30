<?php

namespace Tests\Feature\Issues;

use App\Models\Event;
use App\Models\Group;
use App\Models\Issue;
use App\Models\Media;
use App\Models\Notification;
use App\Models\User;
use App\Models\AuditLog;
use Tests\ApiTestCase;
use Tests\Support\MakesClips;
use Tests\Support\SeedsOversight;

/**
 * The review queue (03, section 7; 08, section 11): the meeting's issues with what there is of each
 * standing, escalated first, in words and without a whole clip or account in the answer; the
 * coordinator and QA read and work every one, a group leader their own editors' and never another
 * group's by its id; a report is filed under the clip's editor and tells them, and their leaders
 * when it is serious. Until 30 December 2026 the list ignored the meeting, the coordinator saw only
 * his own reports, QA never saw a resolved issue, a leader was scoped by the reporter's group and
 * could work any issue by its id, and a report told nobody.
 */
class IssueQueueTest extends ApiTestCase
{
    use MakesClips, SeedsOversight;

    private Event $meeting;

    private Group $east;

    private Group $west;

    private User $jane;

    private User $peter;

    private User $mary;

    private User $leaderEast;

    private User $leaderWest;

    private User $qa;

    private User $coordinator;

    protected function setUp(): void
    {
        parent::setUp();

        $this->meeting = $this->meeting(['name' => 'Nairobi 2027', 'code' => 'NAIROBI-2027']);
        $this->leaderEast = $this->person('group-leader', 'Leader East');
        $this->leaderWest = $this->person('group-leader', 'Leader West');
        $this->east = Group::create(['group_code' => 'GRP-EAST', 'name' => 'Nairobi East', 'event_id' => $this->meeting->id, 'leader_id' => $this->leaderEast->id]);
        $this->west = Group::create(['group_code' => 'GRP-WEST', 'name' => 'Coast', 'event_id' => $this->meeting->id, 'leader_id' => $this->leaderWest->id]);
        $this->jane = $this->person('editor', 'Jane W.', $this->east);
        $this->peter = $this->person('editor', 'Peter K.', $this->east);
        $this->mary = $this->person('editor', 'Mary N.', $this->west);
        $this->qa = $this->person('qa', 'Sam QA');
        $this->coordinator = $this->person('team-lead', 'The Coordinator');
    }

    public function test_the_queue_is_the_meeting_s_with_what_there_is_of_each_standing_escalated_first_and_in_words(): void
    {
        $this->aQueue();
        $this->actingAs($this->qa, 'api');

        $answer = $this->getJson('/api/issues?event_id='.$this->meeting->id)->assertOk();

        $answer->assertJsonStructure([
            'event_id', 'standing', 'counts' => ['open', 'escalated', 'resolved', 'closed', 'all'],
            'issues' => [['issue_id', 'type', 'severity', 'status', 'description', 'reported_by', 'reported_at', 'clip', 'group', 'acknowledged_at', 'in_hand_with', 'resolved_at', 'resolved_by', 'resolution_notes', 'updated_at']],
            'page', 'per_page', 'pages', 'total', 'generated_at',
        ]);
        $this->assertSame($this->meeting->id, $answer->json('event_id'));
        $this->assertSame(['open' => 5, 'escalated' => 0, 'resolved' => 1, 'closed' => 0, 'all' => 6], $answer->json('counts'));
        $this->assertSame(['ISS-A', 'ISS-D', 'ISS-E', 'ISS-B', 'ISS-C'], $answer->json('issues.*.issue_id'), 'standing, then severity, then the newest');
        $this->assertSame(['page' => 1, 'per_page' => 50, 'pages' => 1, 'total' => 5], array_intersect_key($answer->json(), ['page' => 1, 'per_page' => 1, 'pages' => 1, 'total' => 1]));

        // The issue in words: who reported it by name, the clip by its code and file and its editor, the group by code; no account and no path
        $first = $answer->json('issues.0');
        $this->assertSame(['id', 'name'], array_keys($first['reported_by']));
        $this->assertSame('Sam QA', $first['reported_by']['name']);
        $this->assertSame(['media_id', 'clip_tag', 'file', 'camera_number', 'editor'], array_keys($first['clip']));
        $this->assertSame('Jane W.', $first['clip']['editor']['name']);
        $this->assertSame('GRP-EAST', $first['group']['group_code']);
        $this->assertArrayNotHasKey('email', $first['reported_by']);
        $this->assertArrayNotHasKey('file_path', $first['clip']);
        $this->assertArrayNotHasKey('media', $first);

        $resolved = $this->getJson('/api/issues?event_id='.$this->meeting->id.'&status=resolved')->assertOk();

        $this->assertSame(['ISS-F'], $resolved->json('issues.*.issue_id'));
        $this->assertSame('Mary N.', $resolved->json('issues.0.clip.editor.name'));
        $this->assertSame('Sam QA', $resolved->json('issues.0.resolved_by.name'));
        $this->assertSame('Named again in Tagging.', $resolved->json('issues.0.resolution_notes'));
        $this->assertSame(['open' => 5, 'escalated' => 0, 'resolved' => 1, 'closed' => 0, 'all' => 6], $resolved->json('counts'), 'the counts are whole whatever standing is asked for');

        $this->assertSame(['ISS-D', 'ISS-E'], $this->getJson('/api/issues?event_id='.$this->meeting->id.'&severity=high')->json('issues.*.issue_id'));
        $this->assertSame(['ISS-A', 'ISS-E'], $this->getJson('/api/issues?event_id='.$this->meeting->id.'&type=no_audio')->json('issues.*.issue_id'));
        $this->assertSame(6, $this->getJson('/api/issues?event_id='.$this->meeting->id.'&status=all')->json('total'));
        $this->assertSame(7, $this->getJson('/api/issues?status=all')->json('total'), 'without a meeting named, every meeting’s');

        $paged = $this->getJson('/api/issues?event_id='.$this->meeting->id.'&per_page=2')->assertOk();

        $this->assertSame(['page' => 1, 'pages' => 3, 'total' => 5], array_intersect_key($paged->json(), ['page' => 1, 'pages' => 1, 'total' => 1]));
        $this->assertSame(['ISS-C'], $this->getJson('/api/issues?event_id='.$this->meeting->id.'&per_page=2&page=3')->json('issues.*.issue_id'), 'the last page holds what is left');

        $this->getJson('/api/issues?status=weird')->assertStatus(422);
        $this->getJson('/api/issues?event_id=999999')->assertStatus(422);
        $this->getJson('/api/issues?per_page=0')->assertStatus(422);
    }

    public function test_the_coordinator_and_qa_read_every_issue_and_work_it_by_its_rules(): void
    {
        $this->aQueue();

        // Until 30 December 2026 the coordinator was answered only the issues he had reported himself
        $this->actingAs($this->coordinator, 'api');
        $this->assertSame(6, $this->getJson('/api/issues?event_id='.$this->meeting->id.'&status=all')->json('total'));
        $this->getJson('/api/issues/ISS-A')->assertOk()->assertJsonPath('issue.status', 'open');

        $this->postJson('/api/issues/ISS-A/acknowledge')->assertOk()->assertJsonPath('status', 'acknowledged')->assertJsonPath('issue.in_hand_with.name', 'The Coordinator');
        $this->assertSame(1, AuditLog::where('action', 'issue.acknowledge')->where('user_id', $this->coordinator->id)->count());
        $this->postJson('/api/issues/ISS-C/acknowledge')->assertStatus(422)->assertJsonPath('error', 'Only an open issue can be acknowledged: this one is already acknowledged.');

        $this->actingAs($this->qa, 'api');

        $this->postJson('/api/issues/ISS-F/resolve', ['resolution_notes' => 'Again.'])->assertStatus(422);
        $this->postJson('/api/issues/ISS-D/resolve', ['resolution_notes' => 'Named again.'])->assertOk()
            ->assertJsonPath('status', 'resolved')->assertJsonPath('issue.resolved_by.name', 'Sam QA')->assertJsonPath('issue.resolution_notes', 'Named again.');
        $this->assertNotNull($this->getJson('/api/issues/ISS-D')->json('issue.resolved_at'));

        // Until 30 December 2026 an escalation was kept by a notification and an audit row, and the issue itself said nothing of why
        $escalated = $this->postJson('/api/issues/ISS-E/escalate', ['reason' => 'The only take.'])->assertOk()->assertJsonPath('status', 'escalated');

        $this->assertSame('Sam QA', $escalated->json('issue.escalation.by.name'));
        $this->assertSame('The only take.', $escalated->json('issue.escalation.reason'));
        $this->assertNotNull($escalated->json('issue.escalation.at'));
        $this->assertSame('The only take.', $this->getJson('/api/issues/ISS-E')->json('issue.escalation.reason'), 'the queue and the issue opened both say it');
        $this->assertNull($this->getJson('/api/issues/ISS-D')->json('issue.escalation'), 'an issue never escalated says nothing of one');

        $this->assertSame(['ISS-E', 'ISS-B', 'ISS-A', 'ISS-C'], $this->getJson('/api/issues?event_id='.$this->meeting->id)->json('issues.*.issue_id'), 'escalated first, then the standing, then the newest');
        $this->assertSame(1, $this->getJson('/api/issues?event_id='.$this->meeting->id)->json('counts.escalated'));
    }

    public function test_a_group_leader_reads_and_works_their_own_editors_issues_and_never_another_group_s_by_its_id(): void
    {
        $this->aQueue();
        $this->actingAs($this->leaderEast, 'api');

        $answer = $this->getJson('/api/issues?event_id='.$this->meeting->id.'&status=all')->assertOk();

        $this->assertSame(['ISS-A', 'ISS-D', 'ISS-B', 'ISS-C'], $answer->json('issues.*.issue_id'), 'Jane’s and Peter’s; none of Mary’s');
        $this->assertSame(4, $answer->json('counts.all'));

        $this->getJson('/api/issues/ISS-E')->assertNotFound();
        $this->postJson('/api/issues/ISS-E/acknowledge')->assertForbidden();
        $this->postJson('/api/issues/ISS-E/resolve')->assertForbidden();
        $this->postJson('/api/issues/ISS-E/escalate')->assertForbidden();
        $this->assertSame('open', Issue::where('issue_id', 'ISS-E')->value('status'));

        $this->postJson('/api/issues/ISS-A/acknowledge')->assertOk()->assertJsonPath('issue.in_hand_with.name', 'Leader East');

        // The other leader sees the other group’s, and nothing of the first
        $this->actingAs($this->leaderWest, 'api');
        $this->assertSame(['ISS-E', 'ISS-F'], $this->getJson('/api/issues?event_id='.$this->meeting->id.'&status=all')->json('issues.*.issue_id'));
        $this->getJson('/api/issues/ISS-A')->assertNotFound();
    }

    public function test_a_report_is_filed_under_the_clip_s_editor_and_tells_them_and_their_leaders_when_it_is_serious(): void
    {
        $janes = $this->clip($this->meeting, $this->jane, ['media_id' => 'MED-JANE-1']);
        $peters = $this->clip($this->meeting, $this->peter, ['media_id' => 'MED-PETER-1']);
        $marys = $this->clip($this->meeting, $this->mary, ['media_id' => 'MED-MARY-1']);
        $this->actingAs($this->qa, 'api');

        // Not serious: filed under Jane's group, and told to Jane alone
        $made = $this->postJson('/api/issues/report', ['media_id' => $janes->media_id, 'type' => 'blurry', 'severity' => 'medium', 'description' => 'Soft.'])->assertCreated();

        $this->assertSame($this->east->id, Issue::where('issue_id', $made->json('issue_id'))->value('group_id'));
        $this->assertSame('GRP-EAST', $made->json('issue.group.group_code'));
        $told = Notification::where('type', 'issue_reported')->get();

        $this->assertSame([$this->jane->id], $told->pluck('user_id')->all());
        $this->assertSame('info', $told->first()->severity);
        $this->assertSame('An issue on one of your clips', $told->first()->title);
        $this->assertSame("Sam QA reported blurry on MED-JANE-1.", $told->first()->body);
        $this->assertSame(['clip' => 'MED-JANE-1'], $told->first()->data, 'the clip by its code, and no page: the editor acts in the app');

        // Serious: Peter is told as a warning, and his leader too; nobody else
        $this->postJson('/api/issues/report', ['media_id' => $peters->media_id, 'type' => 'no_audio', 'severity' => 'high', 'description' => ''])->assertCreated();

        $told = Notification::where('type', 'issue_reported')->orderBy('id')->get();

        $this->assertSame([$this->jane->id, $this->peter->id, $this->leaderEast->id], $told->pluck('user_id')->all());
        $this->assertSame('warning', $told[1]->severity);
        $this->assertSame('An issue on one of your editors’ clips', $told[2]->title);
        $this->assertSame("Sam QA reported no audio on MED-PETER-1, Peter K.’s clip.", $told[2]->body);
        $this->assertSame(['issue' => true, 'issue_id' => $told[2]->data['issue_id'], 'media_id' => 'MED-PETER-1'], $told[2]->data);
        $this->assertSame(0, Notification::where('user_id', $this->qa->id)->count(), 'the one who reported it needs no telling');
        $this->assertSame(0, Notification::where('user_id', $this->leaderWest->id)->count(), 'nor another group’s leader');

        // An editor reporting a serious issue on their own clip is not told of their own report; their leader is
        $this->actingAs($this->jane, 'api');
        $this->postJson('/api/issues/report', ['media_id' => $janes->media_id, 'type' => 'shaky', 'severity' => 'critical'])->assertCreated();
        $this->assertSame(4, Notification::where('type', 'issue_reported')->count());
        $this->assertSame(1, Notification::where('type', 'issue_reported')->where('user_id', $this->jane->id)->count());

        // An editor may report on nobody else's clip

        // Whose clip may be reported on: an editor their own, a leader their editors'
        $this->postJson('/api/issues/report', ['media_id' => $marys->media_id, 'type' => 'shaky'])->assertForbidden();
        $this->actingAs($this->leaderEast, 'api');
        $this->postJson('/api/issues/report', ['media_id' => $marys->media_id, 'type' => 'shaky'])->assertForbidden();
        $this->postJson('/api/issues/report', ['media_id' => $janes->media_id, 'type' => 'shaky', 'severity' => 'high'])->assertCreated();

        $this->assertSame(5, Notification::where('type', 'issue_reported')->count(), 'Jane, of the leader’s report on her clip');
        $this->assertSame(2, Notification::where('type', 'issue_reported')->where('user_id', $this->leaderEast->id)->count(), 'the leader who reported it is not told of their own report');
    }

    public function test_the_queue_is_qa_s_the_leaders_and_the_coordinator_s_and_the_old_summary_is_gone(): void
    {
        $this->actingAsRole('editor');

        $this->getJson('/api/issues')->assertForbidden();
        $this->actingAsRole('broadcast');

        $this->getJson('/api/issues')->assertForbidden();
        $this->actingAsRole('backup');

        $this->getJson('/api/issues')->assertForbidden();

        $this->actingAsRole('admin');
        $this->getJson('/api/issues')->assertOk();
        $this->getJson('/api/issues/group-summary')->assertNotFound();
    }

    /**
     * Jane's clips: ISS-A (no audio, critical, open, by QA), ISS-B (blurry, low, open, by Jane), ISS-C (shaky, medium,
     * acknowledged, by QA); Peter's: ISS-D (file name wrong, high, open, by the coordinator); Mary's: ISS-E (no audio,
     * high, open, by QA) and ISS-F (other, low, resolved by QA). Another meeting's: ISS-G on Jane's clip.
     */
    private function aQueue(): void
    {
        $janes = $this->clip($this->meeting, $this->jane);
        $peters = $this->clip($this->meeting, $this->peter);
        $marys = $this->clip($this->meeting, $this->mary);

        $this->issue('ISS-E', $marys, $this->qa, 'no_audio', 'high');
        $this->issue('ISS-F', $marys, $this->qa, 'other', 'low', ['status' => 'resolved', 'resolved_by' => $this->qa->id, 'resolved_at' => now()->subMinute(), 'resolution_notes' => 'Named again in Tagging.']);
        $this->issue('ISS-A', $janes, $this->qa, 'no_audio', 'critical', ['description' => 'Nothing on the track.']);
        $this->issue('ISS-B', $janes, $this->jane, 'blurry', 'low');
        $this->issue('ISS-C', $janes, $this->qa, 'shaky', 'medium', ['status' => 'acknowledged', 'acknowledged_at' => now()->subMinute(), 'assigned_to' => $this->qa->id]);
        $this->issue('ISS-D', $peters, $this->coordinator, 'filename_error', 'high');

        $this->issue('ISS-G', $this->clip($this->meeting(['status' => 'completed']), $this->jane), $this->qa, 'shaky', 'medium');
    }

    private function issue(string $issueId, Media $clip, User $reporter, string $type, string $severity, array $over = []): Issue
    {
        return Issue::create($over + [
            'issue_id' => $issueId, 'media_id' => $clip->id, 'reported_by' => $reporter->id, 'type' => $type, 'severity' => $severity, 'status' => 'open', 'description' => null,
        ]);
    }
}
