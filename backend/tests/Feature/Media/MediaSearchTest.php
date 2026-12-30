<?php

namespace Tests\Feature\Media;

use App\Models\AuditLog;
use App\Models\BackupDrive;
use App\Models\Event;
use App\Models\Group;
use App\Models\Issue;
use App\Models\Media;
use App\Models\User;
use Tests\ApiTestCase;
use Tests\Support\MakesClips;
use Tests\Support\SeedsOversight;

/**
 * Finding clips (03, section 7): by whom they are about, whatever the case of what was typed, and
 * by everything else a list can be narrowed by; by whoever runs the meeting, by QA over the whole
 * meeting, and by a group leader over their own editors' clips with no value of a person. One clip
 * is had by its code. Every answer says a code and a file, never a path.
 *
 * Until 30 December 2026 a group leader's search was a server error (the clip was asked for a
 * group it does not have); QA was answered only clips with an issue; the age asked for was ignored;
 * a page's rows never carried what the page showed of them; and the answers held whole clip and
 * issue rows, a server's path among them.
 */
class MediaSearchTest extends ApiTestCase
{
    use MakesClips, SeedsOversight;

    private Event $event;
    private Group $east;
    private Group $west;
    private User $leaderEast;
    private User $jane;
    private User $mary;
    private Media $marys;
    private Media $johns;
    private Media $offline;
    private Media $mary2;

    protected function setUp(): void
    {
        parent::setUp();

        $this->leaderEast = $this->person('group-leader', 'Leader East');
        $this->event = $this->meeting();
        $this->east = Group::create(['group_code' => 'GRP-EAST', 'name' => 'Nairobi East', 'event_id' => $this->event->id, 'leader_id' => $this->leaderEast->id]);
        $this->west = Group::create(['group_code' => 'GRP-WEST', 'name' => 'Coast', 'event_id' => $this->event->id, 'leader_id' => $this->person('group-leader', 'Leader West')->id]);
        $this->jane = $this->person('editor', 'Jane W.', $this->east);
        $this->mary = $this->person('editor', 'Mary N.', $this->west);
        $qa = $this->person('qa', 'Sam QA');

        $card = $this->seenCard($this->event, '14A', $this->jane, 4);
        // Brought in at known times today, and one two days ago, so that the newest first and the days do not depend on the clock
        $this->marys = $this->clip($this->event, $this->jane, ['media_id' => 'MED-MARYS', 'filename' => 'MARY_WANJIKU_34_ASTHMA_NAIROBI__C0001.MP4', 'display_filename' => 'Mary Wanjiku · 34 · Asthma · Nairobi.MP4', 'full_name' => 'Mary Wanjiku', 'age' => 34, 'condition' => 'Asthma', 'region' => 'Nairobi', 'tag_status' => Media::TAG_TAGGED, 'storage_state' => Media::STORAGE_STORED, 'proxy_state' => Media::PROXY_READY, 'camera_number' => 4, 'sd_card_id' => $card->id]);
        $this->broughtIn($this->marys, 9);
        $this->johns = $this->clip($this->event, $this->jane, ['media_id' => 'MED-JOHNS', 'filename' => 'JOHN_KAMAU_51_DIABETES_MOMBASA__C0002.MP4', 'full_name' => 'John Kamau', 'age' => 51, 'condition' => 'Diabetes', 'region' => 'Mombasa', 'tag_status' => Media::TAG_PENDING, 'storage_state' => Media::STORAGE_STORED, 'camera_number' => 4, 'sd_card_id' => $card->id]);
        $this->broughtIn($this->johns, 10);
        $removed = $this->clip($this->event, $this->mary, ['media_id' => 'MED-REMOVED', 'full_name' => 'Mary Naliaka', 'storage_state' => Media::STORAGE_REMOVED]);
        $this->broughtIn($removed, 10, 30);
        $this->mary2 = $this->clip($this->event, $this->mary, ['media_id' => 'MED-MARY2', 'full_name' => 'Mary Naliaka', 'tag_status' => Media::TAG_TAGGED, 'storage_state' => Media::STORAGE_STORED, 'proxy_state' => Media::PROXY_FAILED, 'broadcast_flagged' => true]);
        $this->broughtIn($this->mary2, 11);
        $this->offline = $this->clip($this->event, $this->mary, ['media_id' => 'MED-OFFLINE', 'full_name' => 'Mary Naliaka', 'storage_state' => Media::STORAGE_QUEUED]);
        $this->broughtIn($this->offline, 12);
        $old = $this->clip($this->event, $this->mary, ['media_id' => 'MED-OLD', 'full_name' => 'Mary Naliaka', 'tag_status' => Media::TAG_TAGGED, 'storage_state' => Media::STORAGE_STORED]);
        $this->broughtIn($old, 12, 0, 2);

        Issue::create(['issue_id' => 'ISS-1', 'media_id' => $this->johns->id, 'reported_by' => $qa->id, 'type' => 'no_audio', 'severity' => 'high', 'status' => 'open']);
        Issue::create(['issue_id' => 'ISS-2', 'media_id' => $this->marys->id, 'reported_by' => $qa->id, 'type' => 'blurry', 'severity' => 'low', 'status' => 'resolved']);
        $this->backupOnDisk($this->marys, $this->backupDisk('USB-1'), $this->jane);
    }

    public function test_a_search_finds_a_name_whatever_its_case_and_narrows_by_everything_a_list_can_ask(): void
    {
        $this->actingAsRole('admin');

        $this->assertSame(['MED-MARYS'], $this->found(['full_name' => 'wanjiku']));
        $this->assertSame(['MED-MARYS'], $this->found(['q' => 'marys']), 'by the code');
        $this->assertSame(['MED-MARYS'], $this->found(['q' => 'asthma_nairobi']), 'by the file');
        $this->assertSame(['MED-MARYS'], $this->found(['q' => 'Wanjiku']), 'by the name, in the one box');
        $this->assertSame(['MED-MARYS'], $this->found(['condition' => 'asthma', 'region' => 'NAIROBI']));
        $this->assertSame([], $this->found(['full_name' => 'wanjiku', 'region' => 'mombasa']));

        // Until 30 December 2026 the age asked for was ignored
        $this->assertSame(['MED-MARYS'], $this->found(['age' => 34]));
        $this->assertSame(['MED-JOHNS'], $this->found(['age' => '51', 'q' => 'john']));
        $this->assertSame(['MED-JOHNS', 'MED-MARYS'], $this->found(['camera_number' => 4]), 'the newest first');
        $this->assertSame(['MED-JOHNS', 'MED-MARYS'], $this->found(['card' => '14']));
        $this->assertSame(['MED-JOHNS', 'MED-MARYS'], $this->found(['editor' => 'jane']), 'an editor by part of their name');
        $this->assertSame(['MED-JOHNS', 'MED-MARYS'], $this->found(['editor_id' => $this->jane->id]));
        $this->assertSame(['MED-JOHNS', 'MED-MARYS'], $this->found(['group' => 'EAST']), 'a group by its code: a clip has no group, its editor has');
        $this->assertSame(['MED-OFFLINE', 'MED-MARY2', 'MED-OLD'], $this->found(['group_id' => $this->west->id]));
        $this->assertSame(['MED-JOHNS', 'MED-MARYS'], $this->found(['issue' => 'any']));
        $this->assertSame(['MED-JOHNS'], $this->found(['issue' => 'open']));
        $this->assertSame(['MED-JOHNS'], $this->found(['issue_type' => 'no_audio']));
        $this->assertSame(['MED-JOHNS'], $this->found(['issue_status' => 'open']));
        $this->assertSame(['MED-OFFLINE', 'MED-MARY2', 'MED-JOHNS', 'MED-MARYS'], $this->found(['date_from' => now()->toDateString()]), 'brought in from today');
        $this->assertSame(['MED-OFFLINE', 'MED-MARY2', 'MED-JOHNS', 'MED-MARYS'], $this->found(['date_from' => now()->subDay()->toDateString()]), 'from yesterday');
        $this->assertSame(['MED-OLD'], $this->found(['date_to' => now()->subDays(2)->toDateString()]), 'up to the day before yesterday');
        $this->assertSame(['MED-OLD'], $this->found(['date_from' => now()->subDays(2)->toDateString(), 'date_to' => now()->subDays(2)->toDateString()]), 'one day, from and to');
        $this->assertSame([], $this->found(['date_from' => now()->addDay()->toDateString()]));
        $this->assertSame([], $this->found(['q' => 'nobody']));
    }

    public function test_the_coordinator_finds_every_clip_qa_the_whole_meeting_and_a_leader_their_own_editors_with_no_value_of_a_person(): void
    {
        $this->actingAsRole('team-lead');
        $this->assertSame(5, $this->getJson('/api/media/search')->assertOk()->json('total'), 'without a meeting named, every clip not removed');
        $this->assertTrue($this->getJson('/api/media/search?event_id=' . $this->event->id)->json('person'));

        // Until 30 December 2026 QA was answered only clips with an issue
        $this->actingAsRole('qa');
        $this->getJson('/api/media/search')->assertStatus(422)->assertJsonPath('error', 'event_id is required');
        $qa = $this->getJson('/api/media/search?event_id=' . $this->event->id)->assertOk();

        $this->assertSame(['MED-OFFLINE', 'MED-MARY2', 'MED-JOHNS', 'MED-MARYS', 'MED-OLD'], $qa->json('clips.*.media_id'));
        $this->assertSame(51, $qa->json('clips.2.person.age'), 'QA reads the person');

        // Until 30 December 2026 this was a server error: the clip was asked for a group it does not have
        $this->actingAs($this->leaderEast, 'api');
        $answer = $this->getJson('/api/media/search?event_id=' . $this->event->id)->assertOk();

        $this->assertSame(['MED-JOHNS', 'MED-MARYS'], $answer->json('clips.*.media_id'), 'Jane’s clips, none of Mary’s');
        $this->assertFalse($answer->json('person'));
        $this->assertNull($answer->json('clips.0.person'), 'a leader reads no value of a person');
        $this->assertSame('GRP-EAST', $answer->json('clips.0.group.group_code'));
        $this->assertSame(['MED-MARYS'], $this->found(['full_name' => 'wanjiku']), 'a leader may narrow by a name and still reads none of it');
        $this->getJson('/api/media/MED-MARY2')->assertNotFound();

        $this->actingAsRole('editor');
        $this->getJson('/api/media/search?event_id=' . $this->event->id)->assertStatus(403);
        $this->getJson('/api/media/MED-MARYS')->assertStatus(403);
    }

    public function test_every_answer_says_a_code_and_a_file_and_what_the_page_shows_and_never_a_path(): void
    {
        $this->actingAsRole('team-lead');

        $answer = $this->getJson('/api/media/search?event_id=' . $this->event->id . '&q=MARYS')->assertOk();
        $row = $answer->json('clips.0');

        $this->assertSame([
            'media_id', 'clip_tag', 'file', 'camera_number', 'card', 'editor', 'group', 'person', 'named', 'naming', 'on_server', 'removed', 'backed_up', 'flagged', 'consent_no', 'watching', 'issues', 'brought_in', 'size_bytes',
        ], array_keys($row));
        $this->assertSame('Mary Wanjiku · 34 · Asthma · Nairobi.MP4', $row['file'], 'the name the server shows, else the file');
        $this->assertSame('14A', $row['card']);
        $this->assertSame('Jane W.', $row['editor']['name']);
        $this->assertSame(['full_name', 'age', 'condition', 'region', 'consent'], array_keys($row['person']));
        $this->assertTrue($row['named']);
        $this->assertTrue($row['on_server']);
        $this->assertFalse($row['removed']);
        $this->assertTrue($row['backed_up']);
        $this->assertFalse($row['flagged']);
        $this->assertFalse($row['consent_no']);
        $this->assertSame('ready', $row['watching']);
        $this->assertSame(0, $row['issues']['open'], 'a resolved issue is not one still standing');
        $this->assertSame([], $row['issues']['list'], 'a list carries the issues still standing alone');
        $this->assertSame(['page' => 1, 'per_page' => 50, 'pages' => 1, 'total' => 1], array_intersect_key($answer->json(), ['page' => 1, 'per_page' => 1, 'pages' => 1, 'total' => 1]));

        // What the old page showed of every row, and the old answer never carried: the copy on a disk, the flag, where it may be watched from
        $by = collect($this->getJson('/api/media/search?event_id=' . $this->event->id)->json('clips'))->keyBy('media_id');

        $this->assertSame('failed', $by['MED-MARY2']['watching']);
        $this->assertTrue($by['MED-MARY2']['flagged']);
        $this->assertFalse($by['MED-MARY2']['backed_up']);
        $this->assertFalse($by['MED-MARY2']['consent_no'], 'a consent never written is not a no');
        $this->assertSame('offline', $by['MED-OFFLINE']['watching']);
        $this->assertFalse($by['MED-OFFLINE']['on_server']);
        $this->assertFalse($by['MED-JOHNS']['named']);
        $this->assertSame(1, $by['MED-JOHNS']['issues']['open']);
        $this->assertSame('high', $by['MED-JOHNS']['issues']['list'][0]['severity']);
        $this->assertStringNotContainsString('/Volumes/', $this->getJson('/api/media/search?event_id=' . $this->event->id)->getContent(), 'never a path');
        $this->assertStringNotContainsString('file_path', $this->getJson('/api/media/search?event_id=' . $this->event->id)->getContent());

        $this->actingAsRole('admin');
        $this->getJson('/api/media/search?age=200')->assertStatus(422);
        $this->getJson('/api/media/search?per_page=0')->assertStatus(422);
        $this->getJson('/api/media/search?issue=weird')->assertStatus(422);
    }

    public function test_one_clip_is_had_by_its_code_with_its_issues_and_its_meeting_and_the_record_says_who_read_it(): void
    {
        $this->actingAsRole('qa');
        $admin = $this->actingAsRole('admin');

        $answer = $this->getJson('/api/media/MED-MARYS')->assertOk();

        $this->assertSame('MED-MARYS', $answer->json('clip.media_id'));
        $this->assertSame('Test meeting', $answer->json('clip.meeting.name'));
        $this->assertSame('blurry', $answer->json('clip.issues.list.0.type'), 'one clip opened says every issue, the standing first');
        $this->assertSame('resolved', $answer->json('clip.issues.list.0.status'));
        $this->assertSame('Sam QA', $answer->json('clip.issues.list.0.reported_by.name'));
        $this->assertSame(1, AuditLog::where('action', 'media.view')->where('user_id', $admin->id)->count());

        // A clip removed from the server is in no list, is found, and says so
        $this->assertSame([], $this->found(['q' => 'REMOVED']));
        $this->getJson('/api/media/MED-REMOVED')->assertOk()->assertJsonPath('clip.removed', true)->assertJsonPath('clip.watching', 'removed');
        $this->getJson('/api/media/MED-NOBODY')->assertNotFound();
    }

    public function test_a_search_is_paged_and_a_search_is_recorded(): void
    {
        $this->actingAsRole('team-lead');

        $first = $this->getJson('/api/media/search?event_id=' . $this->event->id . '&per_page=2')->assertOk();

        $this->assertSame(['page' => 1, 'pages' => 3, 'total' => 5], array_intersect_key($first->json(), ['page' => 1, 'pages' => 1, 'total' => 1]));
        $this->assertSame(['MED-OFFLINE', 'MED-MARY2'], $first->json('clips.*.media_id'));
        $this->assertSame(['MED-JOHNS', 'MED-MARYS'], $this->getJson('/api/media/search?event_id=' . $this->event->id . '&per_page=2&page=2')->json('clips.*.media_id'), 'the removed clip is in no page');
        $this->assertSame(['MED-OLD'], $this->getJson('/api/media/search?event_id=' . $this->event->id . '&per_page=2&page=3')->json('clips.*.media_id'), 'the last page holds what is left');
        $this->found(['q' => 'mary']);
        $this->assertSame('mary', AuditLog::where('action', 'media.search')->orderByDesc('id')->value('new_values')['filters']['q'], 'who looked for what is the record');
    }

    /** When a clip came in: at an hour today, or that many days before */
    private function broughtIn(Media $clip, int $hour, int $minute = 0, int $daysBefore = 0): void
    {
        $clip->forceFill(['created_at' => today()->setTime($hour, $minute)->subDays($daysBefore)])->save();
    }

    public function test_the_library_counts_what_there_is_of_each_standing_whole_and_narrows_by_standing(): void
    {
        $this->actingAsRole('admin');
        $counts = ['all' => 5, 'named' => 3, 'to_name' => 2, 'on_server' => 4, 'backed_up' => 1, 'open_issue' => 1, 'flagged' => 1, 'removed' => 1];

        $this->assertSame($counts, $this->getJson('/api/media/search?event_id=' . $this->event->id)->json('counts'));
        $this->assertSame($counts, $this->getJson('/api/media/search?event_id=' . $this->event->id . '&q=nobody')->json('counts'), 'whole, whatever else is narrowed, so that the tabs can say what there is');

        $this->assertSame(['MED-MARY2', 'MED-MARYS', 'MED-OLD'], $this->found(['named' => '1']));
        $this->assertSame(['MED-OFFLINE', 'MED-JOHNS'], $this->found(['named' => '0']), 'still to name');
        $this->assertSame(['MED-MARY2', 'MED-JOHNS', 'MED-MARYS', 'MED-OLD'], $this->found(['on_server' => '1']));
        $this->assertSame(['MED-OFFLINE'], $this->found(['on_server' => '0']));
        $this->assertSame(['MED-MARYS'], $this->found(['backed_up' => '1']));
        $this->assertSame(['MED-OFFLINE', 'MED-MARY2', 'MED-JOHNS', 'MED-OLD'], $this->found(['backed_up' => '0']));
        $this->assertSame(['MED-JOHNS'], $this->found(['issue' => 'open']));
        $this->assertSame(['MED-MARY2'], $this->found(['flagged' => '1']));
        $this->assertSame(['MED-OFFLINE', 'MED-JOHNS', 'MED-MARYS', 'MED-OLD'], $this->found(['flagged' => '0']));
        $this->assertSame(['MED-MARY2', 'MED-MARYS'], $this->found(['named' => '1', 'on_server' => '1', 'date_from' => now()->toDateString()]), 'standing and days together: Mary’s two on the server today, the one from two days ago left out');
        $this->assertSame([], $this->found(['named' => '1', 'backed_up' => '1', 'q' => 'kamau']));

        // The removed are a list of their own when they are asked for
        $this->assertSame(['MED-REMOVED'], $this->found(['removed' => '1']));
        $this->assertSame(['MED-REMOVED'], $this->found(['removed' => '1', 'on_server' => '0']));

        // Whoever runs the meeting, without a meeting named: every clip's standing
        $this->assertSame($counts, $this->getJson('/api/media/search')->json('counts'));
    }

    public function test_a_clip_is_on_a_disk_only_when_a_disk_in_service_holds_a_copy_and_only_what_nobody_decided_is_still_to_name(): void
    {
        $this->actingAsRole('admin');

        $inService = BackupDrive::where('label', 'USB-1')->first();
        $lost = $this->backupDisk('USB-LOST');
        $lost->forceFill(['lost_at' => now()->subHour()])->save();
        $retired = $this->backupDisk('USB-OLD');
        $retired->forceFill(['status' => BackupDrive::RETIRED])->save();
        $never = $this->backupDisk('USB-NEW');
        $never->forceFill(['marker_token' => null, 'marked_at' => null])->save();
        $old = Media::where('media_id', 'MED-OLD')->first();

        // Verified copies on disks that are not in service, and one whose hash did not match on the disk that is
        $this->backupOnDisk($this->mary2, $lost, $this->jane);
        $this->backupOnDisk($old, $retired, $this->jane);
        $this->backupOnDisk($old, $never, $this->jane);
        $this->backupOnDisk($this->mary2, $inService, $this->jane, false);
        // A clip an administrator kept without a name, and one set aside: both decided
        $this->clip($this->event, $this->jane, ['media_id' => 'MED-KEPT', 'full_name' => 'Mary Naliaka', 'tag_status' => Media::TAG_UNTAGGED]);
        $this->clip($this->event, $this->jane, ['media_id' => 'MED-ASIDE', 'full_name' => 'Mary Naliaka', 'tag_status' => Media::TAG_DISCARDED]);

        $answer = $this->getJson('/api/media/search?' . http_build_query(['event_id' => $this->event->id, 'per_page' => 100]))->assertOk();

        $this->assertSame(7, $answer->json('counts.all'));
        $this->assertSame(3, $answer->json('counts.named'));
        $this->assertSame(2, $answer->json('counts.to_name'), 'the two clips nobody has decided on; a clip kept without a name and one set aside are not still to name');
        $this->assertSame(1, $answer->json('counts.backed_up'), 'as the Backup page counts it: a copy on a lost, a retired or a never-marked disk, or one whose hash did not match, is no copy');

        $this->assertSame(['MED-MARYS'], $this->found(['backed_up' => '1']));
        $this->assertSame(['MED-OFFLINE', 'MED-JOHNS'], $this->found(['named' => '0']), 'still to name, and no more');

        $rows = collect($answer->json('clips'))->keyBy('media_id');

        $this->assertSame(['named' => true, 'naming' => 'named', 'backed_up' => true], array_intersect_key($rows['MED-MARYS'], ['named' => 1, 'naming' => 1, 'backed_up' => 1]));
        $this->assertSame(['named' => true, 'naming' => 'named', 'backed_up' => false], array_intersect_key($rows['MED-MARY2'], ['named' => 1, 'naming' => 1, 'backed_up' => 1]));
        $this->assertSame(['named' => false, 'naming' => 'to_name'], array_intersect_key($rows['MED-JOHNS'], ['named' => 1, 'naming' => 1]));
        $this->assertSame(['named' => false, 'naming' => 'kept_unnamed'], array_intersect_key($rows['MED-KEPT'], ['named' => 1, 'naming' => 1]));
        $this->assertSame(['named' => false, 'naming' => 'set_aside'], array_intersect_key($rows['MED-ASIDE'], ['named' => 1, 'naming' => 1]));
    }

    /** @return string[] */
    private function found(array $filters = []): array
    {
        return $this->getJson('/api/media/search?' . http_build_query(['event_id' => $this->event->id] + $filters))->assertOk()->json('clips.*.media_id');
    }
}
