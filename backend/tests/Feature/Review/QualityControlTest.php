<?php

namespace Tests\Feature\Review;

use App\Models\Event;
use App\Models\Group;
use App\Models\Issue;
use App\Models\Media;
use App\Models\SystemSetting;
use App\Models\User;
use Illuminate\Support\Carbon;
use Illuminate\Support\Str;
use Tests\ApiTestCase;
use Tests\Support\MakesClips;
use Tests\Support\SeedsOversight;

/**
 * Quality control (the review queue, 08, section 11): how completely the meeting's named clips fill
 * the form the administrators set, the clips for QA to look at, and the editors by name and the
 * groups by code. Until 30 December 2026 the route counted un-named clips as valid, checked names
 * against a convention nobody names by, ranked editors by an error rate and refused the coordinator.
 */
class QualityControlTest extends ApiTestCase
{
    use MakesClips, SeedsOversight;

    private Event $meeting;

    private Group $east;

    private Group $west;

    private User $jane;

    private User $peter;

    private User $mary;

    private User $leaderEast;

    protected function setUp(): void
    {
        parent::setUp();

        // The clips are named so many minutes before now, and the days are counted to today: in the first half hour after
        // midnight the clock would put most of them on yesterday (a run at 00:04 on 31 December 2026 failed on it)
        Carbon::setTestNow('2026-12-30 10:00:00');

        $this->meeting = $this->meeting(['name' => 'Nairobi 2027', 'code' => 'NAIROBI-2027']);
        $this->leaderEast = $this->person('group-leader', 'Leader East');
        $leaderWest = $this->person('group-leader', 'Leader West');
        $this->east = Group::create(['group_code' => 'GRP-EAST', 'name' => 'Nairobi East', 'event_id' => $this->meeting->id, 'leader_id' => $this->leaderEast->id]);
        $this->west = Group::create(['group_code' => 'GRP-WEST', 'name' => 'Coast', 'event_id' => $this->meeting->id, 'leader_id' => $leaderWest->id]);
        $this->jane = $this->person('editor', 'Jane W.', $this->east);
        $this->peter = $this->person('editor', 'Peter K.', $this->east);
        $this->mary = $this->person('editor', 'Mary N.', $this->west);
    }

    protected function tearDown(): void
    {
        Carbon::setTestNow();

        parent::tearDown();
    }

    public function test_qa_and_the_coordinator_read_how_completely_the_meeting_s_clips_are_named(): void
    {
        [$complete, $noAge, $noConsent, $noCondition, $pending] = $this->aMeetingOfClips();

        // Until 30 December 2026 the controller refused the coordinator, whom the menu sends to the page
        $this->actingAsRole('team-lead');

        $answer = $this->getJson('/api/quality-control')->assertOk();

        $answer->assertJsonStructure([
            'event' => ['id', 'code', 'name'], 'form' => ['required', 'template'],
            'overview' => ['brought_in', 'named', 'to_name', 'set_aside', 'kept_unnamed', 'problems', 'complete', 'complete_percentage', 'consent_no'],
            'missing', 'to_review', 'to_review_total', 'by_editor', 'by_group', 'by_day', 'issues' => ['open', 'by_type'], 'generated_at',
        ]);
        $this->assertSame('NAIROBI-2027', $answer->json('event.code'));
        $this->assertSame(['full_name', 'condition', 'region', 'consent_status'], $answer->json('form.required'), 'the form as it stands: the age is not required by default');

        $this->assertSame([
            'brought_in' => 11, 'named' => 8, 'to_name' => 1, 'set_aside' => 1, 'kept_unnamed' => 1,
            'problems' => 3, 'complete' => 5, 'complete_percentage' => 62.5, 'consent_no' => 1,
        ], $answer->json('overview'));

        $this->assertSame([
            ['field' => 'full_name', 'count' => 1], ['field' => 'condition', 'count' => 1], ['field' => 'region', 'count' => 1], ['field' => 'consent_status', 'count' => 1],
        ], $answer->json('missing'), 'in the order the form asks, the most wanted first when they differ');

        // The clips to look at, the newest first, each with what it lacks
        $this->assertSame(3, $answer->json('to_review_total'));
        $this->assertSame(['PETER-1', 'JANE-4', 'JANE-3'], $answer->json('to_review.*.clip_tag'));
        $this->assertSame(['full_name'], $answer->json('to_review.0.missing'));
        $this->assertSame('Peter K.', $answer->json('to_review.0.editor.name'));
        $this->assertSame('Nairobi East', $answer->json('to_review.0.group'));
        $this->assertSame('PETER-1.MP4', $answer->json('to_review.0.file'));
        $this->assertSame(['condition', 'region'], $answer->json('to_review.1.missing'));
        $this->assertTrue(abs(Carbon::parse($answer->json('to_review.2.at'))->diffInSeconds(now()->subMinutes(10), true)) < 5, 'when it was named');

        // By editor, by name, never ranked; by group, by code
        $this->assertSame(['Jane W.', 'Mary N.', 'Peter K.'], $answer->json('by_editor.*.name'));
        $this->assertEquals([['named' => 4, 'problems' => 2, 'complete_percentage' => 50.0], ['named' => 2, 'problems' => 0, 'complete_percentage' => 100.0], ['named' => 2, 'problems' => 1, 'complete_percentage' => 50.0]], $this->countsOf($answer->json('by_editor')));
        $this->assertSame(['GRP-EAST', 'GRP-WEST'], $answer->json('by_group.*.group_code'));
        $this->assertEquals([['named' => 6, 'problems' => 3, 'complete_percentage' => 50.0], ['named' => 2, 'problems' => 0, 'complete_percentage' => 100.0]], $this->countsOf($answer->json('by_group')));

        // Seven days, ending today
        $this->assertCount(7, $answer->json('by_day'));
        $this->assertSame(now()->subDays(6)->toDateString(), $answer->json('by_day.0.date'));
        $this->assertSame(['date' => today()->toDateString(), 'named' => 8, 'problems' => 3], $answer->json('by_day.6'));

        // The issues still open on these clips, by type
        $this->issue($complete, 'no_audio');
        $this->issue($noAge, 'blurry');
        $this->issue($pending, 'no_audio', ['status' => 'resolved']);

        $this->actingAsRole('qa');


        $again = $this->getJson('/api/quality-control')->assertOk();

        $this->assertEquals(['open' => 2, 'by_type' => ['no_audio' => 1, 'blurry' => 1]], $again->json('issues'));
        $this->assertSame($answer->json('overview'), $again->json('overview'), 'QA reads what the coordinator reads');
    }

    public function test_the_form_decides_what_a_named_clip_lacks(): void
    {
        $this->aMeetingOfClips();

        // The age becomes required and the consent no longer is
        SystemSetting::set('tag_form.required', ['full_name' => true, 'age' => true, 'condition' => true, 'region' => true, 'consent' => false]);

        $this->actingAsRole('qa');


        $answer = $this->getJson('/api/quality-control')->assertOk();

        $this->assertSame(['full_name', 'age', 'condition', 'region'], $answer->json('form.required'));
        $this->assertSame(3, $answer->json('overview.problems'), 'the clip without an age is one now, and the one without a consent is not any more');
        $this->assertSame(['PETER-1', 'JANE-4', 'JANE-2'], $answer->json('to_review.*.clip_tag'));
        $this->assertSame(['full_name', 'condition', 'age'], $answer->json('to_review.*.missing.0'));
        $this->assertSame([['field' => 'full_name', 'count' => 1], ['field' => 'age', 'count' => 1], ['field' => 'condition', 'count' => 1], ['field' => 'region', 'count' => 1]], $answer->json('missing'));

        // Nothing required: a named clip lacks nothing
        SystemSetting::set('tag_form.required', ['full_name' => false, 'age' => false, 'condition' => false, 'region' => false, 'consent' => false]);

        $free = $this->getJson('/api/quality-control')->assertOk();

        $this->assertSame([], $free->json('form.required'));
        $this->assertSame(0, $free->json('overview.problems'));
        $this->assertSame([], $free->json('missing'));
        $this->assertSame([], $free->json('to_review'));
        $this->assertSame(0, $free->json('to_review_total'));
        $this->assertEquals(100.0, $free->json('overview.complete_percentage'));
    }

    public function test_a_group_leader_reads_their_own_editors_only(): void
    {
        $this->aMeetingOfClips();
        $marys = $this->named($this->mary, 'MARY-3');
        $this->issue($marys, 'no_audio');

        $answer = $this->actingAs($this->leaderEast, 'api')->getJson('/api/quality-control')->assertOk();

        $this->assertSame(9, $answer->json('overview.brought_in'), 'Jane’s seven and Peter’s two; none of Mary’s');
        $this->assertSame(['Jane W.', 'Peter K.'], $answer->json('by_editor.*.name'));
        $this->assertSame(['GRP-EAST'], $answer->json('by_group.*.group_code'));
        $this->assertSame(['PETER-1', 'JANE-4', 'JANE-3'], $answer->json('to_review.*.clip_tag'));
        $this->assertSame(['open' => 0, 'by_type' => []], $answer->json('issues'), 'the issue on Mary’s clip is another group’s');
    }

    public function test_without_a_meeting_in_progress_the_page_is_told_so_and_a_meeting_may_be_named(): void
    {
        $this->aMeetingOfClips();
        $this->meeting->update(['status' => 'completed']);
        $this->actingAsRole('qa');

        $empty = $this->getJson('/api/quality-control')->assertOk();

        $this->assertNull($empty->json('event'));
        $this->assertNull($empty->json('overview'));
        $this->assertSame([], $empty->json('to_review'));
        $this->assertSame([], $empty->json('by_day'));

        // The meeting named by its id
        $named = $this->getJson('/api/quality-control?event_id='.$this->meeting->id)->assertOk();

        $this->assertSame('NAIROBI-2027', $named->json('event.code'));
        $this->assertSame(8, $named->json('overview.named'));

        // Fourteen days when asked
        $this->assertCount(14, $this->getJson('/api/quality-control?event_id='.$this->meeting->id.'&days=14')->assertOk()->json('by_day'));

        $this->getJson('/api/quality-control?event_id=999999')->assertStatus(422);
        $this->getJson('/api/quality-control?days=0')->assertStatus(422);
        $this->getJson('/api/quality-control?days=91')->assertStatus(422);
    }

    public function test_an_editor_and_the_backup_team_are_refused(): void
    {
        $this->actingAsRole('editor');

        $this->getJson('/api/quality-control')->assertForbidden();
        $this->actingAsRole('backup');

        $this->getJson('/api/quality-control')->assertForbidden();
    }

    public function test_the_old_routes_are_gone(): void
    {
        $this->actingAsRole('admin');

        foreach (['quality-control/needs-training', 'quality-control/editor/1', 'analytics/overview', 'analytics/media-trends', 'analytics/issues-trends', 'analytics/user-activity'] as $old) {
            $this->getJson("/api/{$old}")->assertNotFound($old);
        }
    }

    /** A clip named through the form some minutes ago; `over` leaves a field out, as a form that did not require it would */
    private function named(User $editor, string $tag, array $over = [], ?Event $in = null, int $minutesAgo = 30): Media
    {
        $clip = $this->clip($in ?? $this->meeting, $editor, $over + [
            'tag_status' => Media::TAG_TAGGED, 'clip_tag' => $tag, 'full_name' => 'Mary Wanjiku', 'age' => 34, 'condition' => 'Asthma', 'region' => 'Nairobi',
            'consent_status' => Media::CONSENT_YES, 'display_filename' => $tag.'.MP4',
        ]);

        return $clip->forceFill(['tagged_at' => now()->subMinutes($minutesAgo)])->save() ? $clip->refresh() : $clip;
    }

    /**
     * Jane: four named (JANE-1 complete; JANE-2 without an age; JANE-3 without a consent, ten minutes ago; JANE-4
     * without a condition and a region, two minutes ago), one to name, one set aside, one kept without a name.
     * Peter: two named (PETER-1 without a name, a minute ago; PETER-2 complete with the consent *no*). Mary: two
     * complete. Another meeting's clip and one removed from the server are not the meeting's.
     *
     * @return array{Media, Media, Media, Media, Media}
     */
    private function aMeetingOfClips(): array
    {
        $complete = $this->named($this->jane, 'JANE-1');
        $noAge = $this->named($this->jane, 'JANE-2', ['age' => null]);
        $noConsent = $this->named($this->jane, 'JANE-3', ['consent_status' => Media::CONSENT_UNKNOWN], null, 10);
        $noCondition = $this->named($this->jane, 'JANE-4', ['condition' => null, 'region' => null], null, 2);
        $pending = $this->clip($this->meeting, $this->jane);
        $this->clip($this->meeting, $this->jane, ['tag_status' => Media::TAG_DISCARDED]);
        $this->clip($this->meeting, $this->jane, ['tag_status' => Media::TAG_UNTAGGED]);
        $this->named($this->peter, 'PETER-1', ['full_name' => null], null, 1);
        $this->named($this->peter, 'PETER-2', ['consent_status' => Media::CONSENT_NO]);
        $this->named($this->mary, 'MARY-1');
        $this->named($this->mary, 'MARY-2');
        $this->named($this->jane, 'OTHER', ['full_name' => null], $this->meeting(['status' => 'completed']));
        $this->named($this->jane, 'GONE', ['full_name' => null])->update(['storage_state' => Media::STORAGE_REMOVED]);

        return [$complete, $noAge, $noConsent, $noCondition, $pending];
    }

    private function countsOf(array $rows): array
    {
        return array_map(fn (array $row) => array_intersect_key($row, ['named' => 1, 'problems' => 1, 'complete_percentage' => 1]), $rows);
    }

    private function issue(Media $clip, string $type, array $over = []): Issue
    {
        return Issue::create($over + [
            'issue_id' => 'ISS-'.Str::random(6), 'media_id' => $clip->id, 'reported_by' => $this->jane->id,
            'type' => $type, 'severity' => 'medium', 'status' => 'open', 'description' => 'Seen',
        ]);
    }
}
