<?php

namespace Tests\Feature\Home;

use App\Models\Event;
use App\Models\Issue;
use App\Models\Media;
use App\Models\MeetingSignoff;
use App\Models\User;
use Illuminate\Support\Str;
use Tests\ApiTestCase;
use Tests\Support\MakesClips;
use Tests\Support\SeedsOversight;

/**
 * An editor's own day (the Home page; 08, section 3: *My day*): the numbers are the board's, nobody
 * else's clips are in them, the issues are those open on their own clips of the meeting in progress,
 * the close-out is shown as it stands for them, and without a meeting the page is told so. The
 * role dashboards the old Home page read are gone with it.
 */
class MyDayTest extends ApiTestCase
{
    use MakesClips, SeedsOversight;

    public function test_an_editor_reads_their_own_day_as_the_board_counts_it(): void
    {
        $meeting = $this->meeting(['name' => 'Nairobi 2027', 'code' => 'NAIROBI-2027']);
        $board = $this->seedBoard($meeting);

        $answer = $this->actingAs($board['jane'], 'api')->getJson('/api/dashboard/my-day');

        $answer->assertOk()->assertJsonStructure([
            'meeting' => ['id', 'code', 'name', 'start_date'], 'updated_at', 'counts', 'card', 'alerts', 'presence', 'last_seen_at', 'disk',
            'closeout' => ['state', 'started_at', 'signoff', 'undecided', 'sync_pending'], 'issues', 'generated_at',
        ]);
        $this->assertSame('NAIROBI-2027', $answer->json('meeting.code'));
        $this->assertSame('Nairobi 2027', $answer->json('meeting.name'));
        $this->assertSame(today()->toDateString(), $answer->json('meeting.start_date'));

        $this->assertSame(7, $answer->json('counts.loaded'));
        $this->assertSame(3, $answer->json('counts.renamed'));
        $this->assertSame(2, $answer->json('counts.undecided'));
        $this->assertSame(1, $answer->json('counts.on_nas'));
        $this->assertSame('SD-014', $answer->json('card.label'));
        $this->assertTrue($answer->json('card.overdue'));
        $this->assertSame(['card_overdue', 'sync_stuck', 'copy_failed'], $answer->json('alerts'));
        $this->assertSame('online', $answer->json('presence'));
        $this->assertNotNull($answer->json('last_seen_at'));
        $this->assertSame(['type' => 'ssd', 'free_mb' => 500_000, 'encryption' => true], $answer->json('disk'));
        $this->assertSame(['state' => 'not_started', 'started_at' => null, 'signoff' => null, 'undecided' => 2, 'sync_pending' => 1], $answer->json('closeout'));
        $this->assertSame([], $answer->json('issues'));

        // The administrator's board says the same of Jane, number for number
        $this->actingAsRole('admin');
        $row = collect($this->getJson('/api/oversight/editors?event_id='.$meeting->id)->json('editors'))->firstWhere('user_id', $board['jane']->id);
        $this->assertEquals($row['counts'], $answer->json('counts'));
    }

    public function test_nobody_else_s_clips_are_in_an_editor_s_day(): void
    {
        $meeting = $this->meeting();
        $board = $this->seedBoard($meeting);

        $peter = $this->actingAs($board['peter'], 'api')->getJson('/api/dashboard/my-day')->assertOk();

        $this->assertSame(3, $peter->json('counts.loaded'));
        $this->assertSame('SD-007', $peter->json('card.label'));
        $this->assertFalse($peter->json('card.overdue'));
        $this->assertNotContains('card_overdue', $peter->json('alerts'));
        $this->assertNotContains('copy_failed', $peter->json('alerts'));

        // Mary's five are all on the server, and she has no card in hand
        $mary = $this->actingAs($board['mary'], 'api')->getJson('/api/dashboard/my-day')->assertOk();

        $this->assertSame(5, $mary->json('counts.loaded'));
        $this->assertSame(5, $mary->json('counts.on_nas'));
        $this->assertNull($mary->json('card'));
        $this->assertSame([], $mary->json('alerts'));

        // Someone with no clip at all reads zeros, not an error
        $this->actingAsRole('qa');
        $this->getJson('/api/dashboard/my-day')->assertOk()
            ->assertJsonPath('counts.loaded', 0)
            ->assertJsonPath('card', null)
            ->assertJsonPath('presence', 'off')
            ->assertJsonPath('closeout.undecided', 0);
    }

    public function test_the_issues_are_those_still_open_on_their_own_clips_of_the_meeting(): void
    {
        $meeting = $this->meeting();
        $board = $this->seedBoard($meeting);
        $jane = $board['jane'];
        $older = now()->subMinutes(10);

        $first = $this->issue($this->clip($meeting, $jane), $jane);
        $first->forceFill(['created_at' => $older])->save();
        $newest = $this->issue($this->clip($meeting, $jane), $jane, ['type' => 'blurry', 'severity' => 'high']);
        $this->issue($this->clip($meeting, $jane), $jane, ['status' => 'resolved']);
        $this->issue($this->clip($meeting, $board['mary']), $board['mary']);
        $this->issue($this->clip($this->meeting(['status' => 'completed']), $jane), $jane);

        $answer = $this->actingAs($jane, 'api')->getJson('/api/dashboard/my-day')->assertOk();

        $this->assertSame([$newest->id, $first->id], $answer->json('issues.*.id'), 'the newest first, and only those open on their own clips of the meeting in progress');
        $this->assertSame([
            'id' => $newest->id, 'issue_id' => $newest->issue_id, 'type' => 'blurry', 'severity' => 'high', 'status' => 'open', 'file' => 'C0001.MP4',
        ], \Illuminate\Support\Arr::except($answer->json('issues.0'), ['created_at']));
        $this->assertNotNull($answer->json('issues.0.created_at'));
    }

    public function test_the_closeout_is_shown_as_it_stands_for_them(): void
    {
        $meeting = $this->meeting();
        $board = $this->seedBoard($meeting);
        $meeting->update(['closeout_state' => Event::CLOSEOUT_OPEN, 'closeout_started_at' => now()->subHour()]);
        MeetingSignoff::create([
            'event_id' => $meeting->id, 'editor_id' => $board['jane']->id, 'state' => MeetingSignoff::SIGNED_OFF,
            'signed_off_by' => $board['leaderEast']->id, 'signed_off_at' => now(), 'undecided_count' => 2, 'sync_pending_count' => 1, 'uploaded_untagged_count' => 0,
        ]);

        $closeout = $this->actingAs($board['jane'], 'api')->getJson('/api/dashboard/my-day')->assertOk()->json('closeout');

        $this->assertSame('open', $closeout['state']);
        $this->assertNotNull($closeout['started_at']);
        $this->assertSame('signed_off', $closeout['signoff']);
        $this->assertSame(2, $closeout['undecided']);
        $this->assertSame(1, $closeout['sync_pending']);
    }

    public function test_without_a_meeting_in_progress_the_day_is_empty_and_says_so(): void
    {
        $this->meeting(['status' => 'completed']);
        $this->actingAsRole('editor');

        $this->getJson('/api/dashboard/my-day')->assertOk()
            ->assertJsonPath('meeting', null)
            ->assertJsonPath('counts', null)
            ->assertJsonPath('card', null)
            ->assertJsonPath('alerts', [])
            ->assertJsonPath('closeout', null)
            ->assertJsonPath('issues', [])
            ->assertJsonPath('generated_at', fn ($at) => is_string($at));
    }

    public function test_the_old_dashboard_routes_are_gone(): void
    {
        $this->actingAsRole('admin');

        foreach (['editor', 'admin', 'group-leader', 'qa', 'backup', 'workflow-progress', 'live-operations'] as $old) {
            $this->getJson("/api/dashboard/{$old}")->assertNotFound($old);
        }
    }

    private function issue(Media $clip, User $reporter, array $over = []): Issue
    {
        return Issue::create($over + [
            'issue_id' => 'ISS-'.Str::random(6), 'media_id' => $clip->id, 'reported_by' => $reporter->id,
            'type' => 'no_audio', 'severity' => 'critical', 'status' => 'open', 'description' => 'No sound',
        ]);
    }
}
