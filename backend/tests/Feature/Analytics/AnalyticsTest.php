<?php

namespace Tests\Feature\Analytics;

use App\Models\Event;
use App\Models\Group;
use App\Models\User;
use Carbon\Carbon;
use Illuminate\Support\Str;
use Tests\ApiTestCase;
use Tests\Support\MakesClips;

/**
 * The Analytics page (03, the analytics): the meeting by day, by group and by editor, what went
 * wrong, and the planning. Until 30 December 2026 the coordinator, to whom the manuals send the
 * page, was refused all three routes, a day's second copies were counted on the day of their
 * clip, a day on which nothing came in was called overstaffed, and people were ranked.
 */
class AnalyticsTest extends ApiTestCase
{
    use MakesClips;

    private const DAY = '2026-12-30';

    private Event $meeting;

    private User $jane;

    protected function setUp(): void
    {
        parent::setUp();

        Carbon::setTestNow(Carbon::parse(self::DAY.' 10:00:00'));
        $this->meeting = $this->meeting(['name' => 'Nairobi 2026']);
        $this->jane = $this->userWithRoles('editor');
        $this->jane->update(['name' => 'Jane Doe']);
    }

    protected function tearDown(): void
    {
        Carbon::setTestNow();

        parent::tearDown();
    }

    public function test_the_coordinator_and_a_group_leader_read_the_three_parts_and_an_editor_does_not(): void
    {
        $this->actingAsRole('team-lead');

        $this->getJson('/api/dashboard/comparative?event_id='.$this->meeting->id)->assertOk()->assertJsonStructure(['editors', 'groups', 'by_day', 'generated_at']);
        $this->getJson('/api/dashboard/incidents?event_id='.$this->meeting->id)->assertOk()->assertJsonStructure(['summary', 'deletions', 'early_removals', 'filename_issues', 'period_days']);
        $this->getJson('/api/dashboard/predictive?event_id='.$this->meeting->id)->assertOk()->assertJsonStructure(['pending_work', 'processing_rate', 'eta', 'resources', 'editor_workload']);

        $this->actingAsRole('group-leader');

        $this->getJson('/api/dashboard/comparative')->assertOk();
        $this->getJson('/api/dashboard/incidents')->assertOk();
        $this->getJson('/api/dashboard/predictive')->assertOk();

        $this->actingAsRole('editor');

        $this->getJson('/api/dashboard/comparative')->assertForbidden();
        $this->getJson('/api/dashboard/incidents')->assertForbidden();
        $this->getJson('/api/dashboard/predictive')->assertForbidden();
    }

    public function test_a_days_second_copies_are_those_made_that_day_and_its_clips_those_brought_in_that_day(): void
    {
        $this->actingAsRole('team-lead');
        $now = Carbon::parse(self::DAY.' 10:00:00');
        $yesterday = $now->copy()->subDay();
        $clipYesterday = $this->clip($this->meeting, $this->jane);

        $clipYesterday->forceFill(['created_at' => $yesterday])->save();
        $this->clip($this->meeting, $this->jane, ['filename' => 'C0002.MP4', 'original_filename' => 'C0002.MP4']);
        // Read back today: the copy of yesterday's clip
        $this->backupOnDisk($clipYesterday, $this->backupDisk('A1'), $this->jane, true, $now);

        $byDay = collect($this->getJson('/api/dashboard/comparative?event_id='.$this->meeting->id)->assertOk()->json('by_day'))->keyBy('date');

        $this->assertCount(7, $byDay);
        $this->assertSame(['date' => self::DAY, 'files' => 1, 'backups' => 1], $byDay[self::DAY], 'today: one clip brought in, one copy read back');
        $this->assertSame(['date' => $yesterday->toDateString(), 'files' => 1, 'backups' => 0], $byDay[$yesterday->toDateString()], 'yesterday: its clip, and no copy made that day');
    }

    public function test_groups_and_editors_are_listed_in_name_order_and_a_leader_reads_their_own(): void
    {
        $rose = $this->userWithRoles('group-leader');
        $east = Group::create(['group_code' => 'GRP-AAA001', 'name' => 'East', 'event_id' => $this->meeting->id, 'is_active' => true, 'leader_id' => $rose->id]);
        $west = Group::create(['group_code' => 'GRP-BBB002', 'name' => 'West', 'event_id' => $this->meeting->id, 'is_active' => true]);
        $this->jane->groups()->attach($east->id);
        $mary = $this->userWithRoles('editor');
        $mary->update(['name' => 'Mary Wanjiku']);
        $mary->groups()->attach($west->id);
        $janeClip = $this->clip($this->meeting, $this->jane);
        $this->clip($this->meeting, $mary, ['filename' => 'C0002.MP4', 'original_filename' => 'C0002.MP4']);
        $this->clip($this->meeting, $mary, ['filename' => 'C0003.MP4', 'original_filename' => 'C0003.MP4']);
        $this->backupOnDisk($janeClip, $this->backupDisk('A1'), $this->jane, true);

        $this->actingAsRole('team-lead');

        $answer = $this->getJson('/api/dashboard/comparative?event_id='.$this->meeting->id)->assertOk();

        $this->assertSame(['Jane Doe', 'Mary Wanjiku'], $answer->json('editors.*.name'), 'by name, not by how much was brought in');
        $this->assertSame([1, 2], $answer->json('editors.*.files_today'), 'Jane first by name though Mary brought in more');
        $this->assertSame(['GRP-AAA001', 'GRP-BBB002'], $answer->json('groups.*.group_code'), 'by code');
        $answer->assertJsonPath('groups.0.files_today', 1)->assertJsonPath('groups.0.member_count', 1)->assertJsonPath('groups.0.on_disks', 1)->assertJsonPath('groups.0.backup_percentage', 100);
        $answer->assertJsonPath('groups.1.files_today', 2)->assertJsonPath('groups.1.member_count', 1)->assertJsonPath('groups.1.on_disks', 0);

        $this->actingAs($rose, 'api');

        $mine = $this->getJson('/api/dashboard/comparative?event_id='.$this->meeting->id)->assertOk();

        $this->assertSame(['Jane Doe'], $mine->json('editors.*.name'), 'their own editors');
        $this->assertSame(['GRP-AAA001'], $mine->json('groups.*.group_code'), 'their own groups');
    }

    public function test_incidents_are_the_meetings_and_nobody_is_named_a_repeat_offender(): void
    {
        $this->actingAsRole('team-lead');
        $other = $this->meeting(['name' => 'Kisumu 2026']);
        $now = Carbon::parse(self::DAY.' 10:00:00');
        $here = $this->clip($this->meeting, $this->jane, ['filename' => 'C0001.MP4', 'original_filename' => 'C0001.MP4']);
        $there = $this->clip($other, $this->jane, ['filename' => 'K0001.MP4', 'original_filename' => 'K0001.MP4']);
        $this->recordedRow('media.deleted_locally', $this->jane, 'Media', $here->id, ['path' => '/Volumes/Work/Gate1/C0001.MP4'], null, $now->copy()->subHours(2));
        $this->recordedRow('media.deleted_locally', $this->jane, 'Media', $there->id, ['path' => '/Volumes/Work/Gate1/K0001.MP4'], null, $now->copy()->subHours(3));
        $this->copySession($this->jane, $this->meeting, $this->seenCard($this->meeting, 'SD-014', $this->jane, 14), 'early_removed', 40, 25, $now->copy()->subHour())->update(['removal_decision' => 'early_confirmed']);

        $answer = $this->getJson('/api/dashboard/incidents?event_id='.$this->meeting->id.'&days=7')->assertOk();

        $this->assertSame(['deletions' => 1, 'early_removals' => 1, 'filename_issues' => 0, 'total' => 2], $answer->json('summary'), 'the meeting\'s incidents only');
        $this->assertSame('C0001.MP4', $answer->json('deletions.0.file'), 'the file, from the values the record kept');
        $this->assertSame('Jane Doe', $answer->json('deletions.0.user'));
        $this->assertSame('SD-014', $answer->json('early_removals.0.card'));
        $this->assertSame(15, $answer->json('early_removals.0.files_pending'));
        $this->assertArrayNotHasKey('repeat_offenders', $answer->json(), 'nobody is named');
        $this->assertSame(7, $answer->json('period_days'));

        // Over every meeting when none is named; and outside the days asked for, nothing
        $this->assertSame(2, $this->getJson('/api/dashboard/incidents?days=7')->assertOk()->json('summary.deletions'));
        $this->recordedRow('media.deleted_locally', $this->jane, 'Media', $here->id, ['path' => '/x'], null, $now->copy()->subDays(20));
        $this->assertSame(2, $this->getJson('/api/dashboard/incidents')->assertOk()->json('summary.deletions'));
    }

    public function test_planning_calls_a_day_without_a_pace_quiet_or_stalled_and_estimates_at_a_pace(): void
    {
        $this->actingAsRole('team-lead');
        $now = Carbon::parse(self::DAY.' 10:00:00');

        $quiet = $this->getJson('/api/dashboard/predictive?event_id='.$this->meeting->id)->assertOk();

        $this->assertSame('quiet', $quiet->json('resources.status'), 'nothing waiting and nothing coming in');
        $this->assertNull($quiet->json('eta.copies_formatted'));
        $this->assertNull($quiet->json('resources.recommended_editors'));

        // Work waiting and no pace: stalled, never overstaffed
        $this->copySession($this->jane, $this->meeting, $this->seenCard($this->meeting, 'SD-014', $this->jane, 14), 'active', 40, 10, $now->copy()->subMinutes(5));

        $stalled = $this->getJson('/api/dashboard/predictive?event_id='.$this->meeting->id)->assertOk();

        $this->assertSame('stalled', $stalled->json('resources.status'));
        $this->assertSame(30, $stalled->json('pending_work.copies'));
        $this->assertSame(['name' => 'Jane Doe', 'is_online' => false, 'pending_files' => 30, 'status' => 'offline'], array_intersect_key($stalled->json('editor_workload.0'), array_flip(['name', 'is_online', 'pending_files', 'status'])));

        // A pace of two clips an hour over the last four hours
        for ($i = 0; $i < 8; $i++) {
            $this->clip($this->meeting, $this->jane, ['filename' => "C001{$i}.MP4", 'original_filename' => "C001{$i}.MP4"]);
        }

        $paced = $this->getJson('/api/dashboard/predictive?event_id='.$this->meeting->id)->assertOk();

        $this->assertSame(2.0, (float) $paced->json('processing_rate.files_per_hour'));
        $this->assertSame('15h', $paced->json('eta.copies_formatted'), 'thirty clips to copy at two an hour');
        $this->assertSame('4h', $paced->json('eta.backups_formatted'), 'eight clips waiting for a disk');
        $this->assertSame(10, $paced->json('resources.recommended_editors'));
        $this->assertSame('understaffed', $paced->json('resources.status'), 'nobody at their computer');
    }
}
