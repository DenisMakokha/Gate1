<?php

namespace Tests\Feature\Activity;

use App\Models\AuditLog;
use App\Models\CustodyEvent;
use App\Models\Event;
use App\Models\Group;
use App\Models\Issue;
use App\Models\MeetingSignoff;
use App\Models\SdCard;
use App\Models\Shift;
use App\Models\User;
use Carbon\Carbon;
use Illuminate\Support\Str;
use Tests\ApiTestCase;
use Tests\Support\MakesClips;

/**
 * What happened in the meeting (03, what happened), read from the server's own records. Until
 * 30 December 2026 the page read a table nothing ever wrote to and its counts answered a server
 * error on this database.
 */
class ActivityTest extends ApiTestCase
{
    use MakesClips;

    private const DAY = '2026-12-30';

    private Event $meeting;

    private User $jane;

    protected function setUp(): void
    {
        parent::setUp();

        Carbon::setTestNow(Carbon::parse(self::DAY.' 12:00:00'));
        $this->meeting = $this->meeting(['name' => 'Nairobi 2026']);
        $this->jane = $this->userWithRoles('editor');
        $this->jane->update(['name' => 'Jane Doe']);
    }

    protected function tearDown(): void
    {
        Carbon::setTestNow();

        parent::tearDown();
    }

    private function card(string $label, int $number, ?Event $meeting): SdCard
    {
        return SdCard::create(['hardware_id' => 'HW-'.Str::random(8), 'sd_label' => $label, 'camera_number' => $number, 'card_status' => 'received', 'current_event_id' => $meeting?->id, 'volume_id' => 'V-'.Str::random(6), 'last_seen_at' => now(), 'last_editor_id' => $this->jane->id]);
    }

    /** A card's movement at a moment of the day */
    private function movement(string $at, SdCard $card, string $type, User $who, ?Event $meeting, ?int $files = null): void
    {
        CustodyEvent::create(['sd_card_id' => $card->id, 'event_id' => $meeting?->id, 'user_id' => $who->id, 'type' => $type, 'files_count' => $files, 'created_at' => Carbon::parse($at)]);
    }

    /** A row of the record at a moment of the day; the record refuses a change, so the clock is set before it is written */
    private function recorded(string $at, string $action, ?User $who, ?string $targetType = null, ?int $targetId = null, ?array $new = null, ?string $reason = null): AuditLog
    {
        Carbon::setTestNow(Carbon::parse($at));

        $row = AuditLog::log($action, $who, $targetType, $targetId, null, $new, $reason);

        Carbon::setTestNow(Carbon::parse(self::DAY.' 12:00:00'));

        return $row;
    }

    private function shift(User $who, Event $meeting): Shift
    {
        return Shift::create(['event_id' => $meeting->id, 'user_id' => $who->id, 'group_id' => null, 'shift_date' => self::DAY, 'start_time' => '08:00', 'end_time' => '16:00', 'status' => 'scheduled', 'created_by' => $this->jane->id]);
    }

    private function read(array $query = []): array
    {
        return $this->getJson('/api/activity-feed?'.http_build_query(['event_id' => $this->meeting->id] + $query + ['day' => self::DAY]))->assertOk()->json();
    }

    public function test_the_day_is_what_happened_in_the_meeting_in_words_the_newest_first_with_the_counts_and_a_page_at_a_time(): void
    {
        $this->actingAsRole('team-lead');
        $admin = $this->actingAsRole('admin');
        $qa = $this->userWithRoles('qa');
        $other = $this->meeting(['name' => 'Kisumu 2026']);
        $sd14 = $this->card('SD-014', 14, $this->meeting);
        $sd77 = $this->card('SD-777', 7, $other);
        $janeShift = $this->shift($this->jane, $this->meeting);
        $maryShift = $this->shift($this->userWithRoles('editor'), $other);
        $clip = $this->clip($this->meeting, $this->jane);
        $issue = Issue::create(['issue_id' => 'ISS-0001', 'media_id' => $clip->id, 'reported_by' => $qa->id, 'type' => 'no_audio', 'severity' => 'critical', 'status' => 'open']);

        $this->recorded(self::DAY.' 07:00:00', 'event.activate', $admin, 'Event', $this->meeting->id);
        $this->recorded(self::DAY.' 08:00:00', 'shift.checked_in', $this->jane, 'Shift', $janeShift->id, ['by_themselves' => true]);
        $this->movement(self::DAY.' 09:10:00', $sd14, CustodyEvent::COPY_STARTED, $this->jane, $this->meeting, 40);
        $this->recorded(self::DAY.' 09:20:00', 'issue.report', $qa, 'Issue', $issue->id);
        $this->movement(self::DAY.' 10:00:00', $sd14, CustodyEvent::CLEARED, $this->jane, $this->meeting, 40);
        // Not of this meeting, not of this day, or not of the kinds the page shows
        $this->movement(self::DAY.' 09:30:00', $sd77, CustodyEvent::COPY_STARTED, $this->jane, $other, 12);
        $this->movement(self::DAY.' 08:30:00', $this->card('SD-888', 8, null), CustodyEvent::COPY_STARTED, $this->jane, null, 12);
        $this->movement('2026-12-29 23:50:00', $sd14, CustodyEvent::COPY_STARTED, $this->jane, $this->meeting, 40);
        $this->recorded(self::DAY.' 09:40:00', 'shift.checked_in', $this->jane, 'Shift', $maryShift->id, ['by_themselves' => true]);
        $this->recorded(self::DAY.' 09:45:00', 'media.playback', $qa, 'Media', $clip->id);

        $answer = $this->read();

        $this->assertSame(['cards' => 2, 'issues' => 1, 'shifts' => 1, 'meeting' => 1, 'all' => 5], $answer['counts']);
        $this->assertSame(['c', 'a', 'c', 'a', 'a'], array_map(fn ($one) => substr($one['id'], 0, 1), $answer['activities']), 'the newest first: a card cleared, an issue, a copy, an arrival, the start');
        [$cleared, $reported, $started, $arrived, $began] = $answer['activities'];

        $this->assertSame('cleared SD-014, camera 14: 40 clips', $cleared['sentence']);
        $this->assertSame(['id' => $this->jane->id, 'name' => 'Jane Doe'], $cleared['who']);
        $this->assertSame('SD-014, camera 14', $cleared['about']);
        $this->assertSame('cards', $cleared['kind']);
        $this->assertSame('reported issue ISS-0001 on a clip: no sound, serious', $reported['sentence']);
        $this->assertSame('ISS-0001', $reported['about']);
        $this->assertSame('started a copy from SD-014, camera 14: 40 clips', $started['sentence']);
        $this->assertSame('arrived', $arrived['sentence']);
        $this->assertSame($this->jane->id, $arrived['who']['id']);
        $this->assertSame('started the meeting', $began['sentence']);
        $this->assertSame($admin->id, $began['who']['id']);
        $this->assertFalse($answer['more']);

        // A kind on its own, and another day
        $issues = $this->read(['kind' => 'issues']);

        $this->assertCount(1, $issues['activities']);
        $this->assertSame('issue.report', $issues['activities'][0]['action']);
        $this->assertSame(['cards' => 2, 'issues' => 1, 'shifts' => 1, 'meeting' => 1, 'all' => 5], $issues['counts'], 'the counts stay the day\'s');

        $yesterday = $this->read(['day' => '2026-12-29']);

        $this->assertSame(['cards' => 1, 'issues' => 0, 'shifts' => 0, 'meeting' => 0, 'all' => 1], $yesterday['counts']);
        $this->assertSame('started a copy from SD-014, camera 14: 40 clips', $yesterday['activities'][0]['sentence']);

        // A page at a time: nothing shown twice, nothing left out
        $first = $this->read(['limit' => 2]);

        $this->assertTrue($first['more']);

        $second = $this->read(['limit' => 2, 'before' => end($first['activities'])['cursor']]);

        $this->assertTrue($second['more']);

        $third = $this->read(['limit' => 2, 'before' => end($second['activities'])['cursor']]);

        $this->assertFalse($third['more']);

        $seen = array_merge(array_column($first['activities'], 'id'), array_column($second['activities'], 'id'), array_column($third['activities'], 'id'));

        $this->assertSame(array_column($answer['activities'], 'id'), $seen, 'the pages, end to end, are the day');
    }

    public function test_a_group_leader_reads_their_own_rows_their_editors_and_the_meetings_own_steps_and_no_other_groups(): void
    {
        $rose = $this->userWithRoles('group-leader');
        $east = Group::create(['group_code' => 'GRP-'.Str::random(6), 'name' => 'East', 'event_id' => $this->meeting->id, 'is_active' => true, 'leader_id' => $rose->id]);
        $west = Group::create(['group_code' => 'GRP-'.Str::random(6), 'name' => 'West', 'event_id' => $this->meeting->id, 'is_active' => true]);
        $this->jane->groups()->attach($east->id);
        $mary = $this->userWithRoles('editor');
        $mary->update(['name' => 'Mary Wanjiku']);
        $mary->groups()->attach($west->id);
        $coordinator = $this->userWithRoles('team-lead');
        $qa = $this->userWithRoles('qa');
        $janeShift = $this->shift($this->jane, $this->meeting);
        $maryShift = $this->shift($mary, $this->meeting);
        $janeClip = $this->clip($this->meeting, $this->jane);
        $maryClip = $this->clip($this->meeting, $mary, ['filename' => 'C0002.MP4', 'original_filename' => 'C0002.MP4']);
        $janeIssue = Issue::create(['issue_id' => 'ISS-0001', 'media_id' => $janeClip->id, 'reported_by' => $qa->id, 'type' => 'blurry', 'severity' => 'medium', 'status' => 'open']);
        $maryIssue = Issue::create(['issue_id' => 'ISS-0002', 'media_id' => $maryClip->id, 'reported_by' => $qa->id, 'type' => 'blurry', 'severity' => 'medium', 'status' => 'open']);
        $janeSignoff = MeetingSignoff::create(['event_id' => $this->meeting->id, 'editor_id' => $this->jane->id, 'state' => 'open']);
        $marySignoff = MeetingSignoff::create(['event_id' => $this->meeting->id, 'editor_id' => $mary->id, 'state' => 'open']);
        $sd14 = $this->card('SD-014', 14, $this->meeting);
        $sd15 = $this->card('SD-015', 15, $this->meeting);

        $shown = [
            $this->recorded(self::DAY.' 07:00:00', 'event.activate', $coordinator, 'Event', $this->meeting->id),
            $this->recorded(self::DAY.' 08:10:00', 'shift.made', $coordinator, 'Shift', $janeShift->id, ['user_id' => $this->jane->id, 'user_name' => 'Jane Doe', 'shift_date' => self::DAY, 'start_time' => '08:00', 'end_time' => '16:00']),
            $this->recorded(self::DAY.' 09:00:00', 'issue.report', $qa, 'Issue', $janeIssue->id),
            $this->recorded(self::DAY.' 11:00:00', 'meeting.signoff_signed', $rose, 'MeetingSignoff', $janeSignoff->id),
        ];
        $hidden = [
            $this->recorded(self::DAY.' 08:20:00', 'shift.made', $coordinator, 'Shift', $maryShift->id, ['user_id' => $mary->id, 'user_name' => 'Mary Wanjiku', 'shift_date' => self::DAY, 'start_time' => '08:00', 'end_time' => '16:00']),
            $this->recorded(self::DAY.' 09:10:00', 'issue.report', $qa, 'Issue', $maryIssue->id),
            $this->recorded(self::DAY.' 11:10:00', 'meeting.signoff_signed', $this->userWithRoles('group-leader'), 'MeetingSignoff', $marySignoff->id),
        ];

        $this->movement(self::DAY.' 09:30:00', $sd14, CustodyEvent::COPY_STARTED, $this->jane, $this->meeting, 40);
        $this->movement(self::DAY.' 09:40:00', $sd15, CustodyEvent::COPY_STARTED, $mary, $this->meeting, 20);

        $this->actingAs($rose, 'api');

        $answer = $this->getJson('/api/activity-feed?event_id='.$this->meeting->id.'&day='.self::DAY)->assertOk()->json();
        $ids = array_column($answer['activities'], 'id');

        $this->assertEqualsCanonicalizing(['a'.$shown[0]->id, 'a'.$shown[1]->id, 'a'.$shown[2]->id, 'a'.$shown[3]->id], array_values(array_filter($ids, fn ($id) => str_starts_with($id, 'a'))), 'the meeting\'s start, their editor\'s shift and issue, their own sign-off');
        $this->assertNotContains('a'.$hidden[0]->id, $ids, 'another group\'s shift');
        $this->assertNotContains('a'.$hidden[1]->id, $ids, 'an issue on another group\'s clip');
        $this->assertNotContains('a'.$hidden[2]->id, $ids, 'another leader\'s sign-off');
        $this->assertSame(['cards' => 1, 'issues' => 1, 'shifts' => 1, 'meeting' => 2, 'all' => 5], $answer['counts']);
        $this->assertSame(['meeting', 'cards', 'issues', 'shifts', 'meeting'], array_column($answer['activities'], 'kind'), 'the newest first');

        // The coordinator, who looks after the meeting, reads it all
        $this->actingAs($coordinator, 'api');

        $all = $this->getJson('/api/activity-feed?event_id='.$this->meeting->id.'&day='.self::DAY)->assertOk()->json('counts');

        $this->assertSame(['cards' => 2, 'issues' => 2, 'shifts' => 2, 'meeting' => 3, 'all' => 9], $all);
    }

    public function test_an_editor_is_refused_and_without_a_meeting_there_is_nothing_to_read(): void
    {
        $this->actingAsRole('editor');

        $this->getJson('/api/activity-feed?event_id='.$this->meeting->id)->assertForbidden();

        $this->actingAsRole('admin');

        $this->getJson('/api/activity-feed?event_id=999999')->assertStatus(422);
        $this->getJson('/api/activity-feed?event_id='.$this->meeting->id.'&kind=other')->assertStatus(422);
        $this->getJson('/api/activity-feed/stats')->assertNotFound();

        // With the meeting over and none named, there is nothing to read
        $this->meeting->update(['status' => 'completed']);

        $this->getJson('/api/activity-feed')->assertStatus(409)->assertJsonPath('code', 'NO_ACTIVE_EVENT');
    }
}
