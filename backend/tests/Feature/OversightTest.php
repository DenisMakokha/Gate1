<?php

namespace Tests\Feature;

use App\Models\Agent;
use App\Models\AuditLog;
use App\Models\CustodyEvent;
use App\Models\DeviceMediaCopy;
use App\Models\Event;
use App\Models\Group;
use App\Models\Media;
use App\Models\Notification;
use App\Models\SdCard;
use App\Models\User;
use Carbon\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Str;
use Illuminate\Support\Facades\DB;
use Tests\ApiTestCase;
use Tests\Support\MakesClips;
use Tests\Support\SeedsOversight;

/**
 * Live oversight (docs/upgrade/05-oversight.md): every board number equals a direct count from
 * the database, a group leader sees only their own groups, and the export equals the board.
 */
class OversightTest extends ApiTestCase
{
    use MakesClips, SeedsOversight;

    private Event $event;

    private Group $east;

    private Group $west;

    private User $jane;

    private User $peter;

    private User $mary;

    private User $leaderEast;

    private User $leaderWest;

    private SdCard $sd014;

    private SdCard $sd007;

    protected function setUp(): void
    {
        parent::setUp();

        Cache::flush();

        $owner = User::factory()->create();
        $this->event = Event::create(['name' => 'Nairobi 2027', 'code' => 'NAIROBI-2027', 'start_date' => today(), 'created_by' => $owner->id, 'status' => 'active']);
        $seed = $this->seedBoard($this->event);

        foreach ($seed as $name => $thing) {
            $this->{$name} = $thing;
        }
    }

    public function test_the_headline_counts_what_the_records_say(): void
    {
        $this->actingAsRole('admin');

        $answer = $this->getJson('/api/oversight/overview?event_id='.$this->event->id);

        $answer->assertStatus(200);
        $this->assertSame(15, $answer->json('headline.loaded'));
        $this->assertSame(10, $answer->json('headline.renamed'));
        $this->assertSame(3, $answer->json('headline.undecided'));
        $this->assertSame(7, $answer->json('headline.on_nas'), 'one of Jane’s, one of Peter’s and all five of Mary’s');
        $this->assertSame(Media::where('event_id', $this->event->id)->count(), $answer->json('headline.loaded'));
        $this->assertSame(Media::where('event_id', $this->event->id)->where('tag_status', Media::TAG_PENDING)->where('ingest_state', Media::INGEST_LOCAL_VERIFIED)->count(), $answer->json('headline.undecided'));
        $this->assertSame(2, $answer->json('cards_in_hand'));
        $this->assertSame(1, $answer->json('cards_overdue'));
        $this->assertSame(1, $answer->json('editors_online'));
        $this->assertSame(3, $answer->json('editors_expected'));
        $this->assertSame('NAIROBI-2027', $answer->json('event.code'));
        $this->assertArrayHasKey('updated_at', $answer->json());

        // Every clip was taken in during this hour: one bucket, the hour as a true instant
        $hourly = $answer->json('hourly');

        $this->assertCount(1, $hourly);
        $this->assertSame([15], array_column($hourly, 'loaded'));
        $this->assertSame([0], array_column($hourly, 'renamed'));
        $this->assertSame(now()->startOfHour()->getTimestamp(), Carbon::parse($hourly[0]['hour'])->getTimestamp());
    }

    public function test_every_number_of_the_editor_board_equals_a_direct_count(): void
    {
        $this->actingAsRole('admin');

        $rows = collect($this->getJson('/api/oversight/editors?event_id='.$this->event->id)->json('editors'))->keyBy('user_id');

        foreach ([$this->jane, $this->peter, $this->mary] as $editor) {
            $mine = fn (array $where = []) => Media::where('event_id', $this->event->id)->where('editor_id', $editor->id)->where($where)->count();
            $row = $rows[$editor->id];
            $c = $row['counts'];

            $this->assertSame($mine(), $c['loaded'], 'loaded');
            $this->assertSame($mine(['ingest_state' => Media::INGEST_LOCAL_VERIFIED]), $c['verified'], 'verified');
            $this->assertSame($mine(['ingest_state' => Media::INGEST_COPY_FAILED]) + $mine(['ingest_state' => Media::INGEST_UNREADABLE]), $c['copy_failed'], 'copy failed');
            $this->assertSame($mine(['tag_status' => Media::TAG_TAGGED]), $c['renamed'], 'renamed');
            $this->assertSame($mine(['tag_status' => Media::TAG_DISCARDED]), $c['discarded'], 'discarded');
            $this->assertSame($mine(['tag_status' => Media::TAG_PENDING, 'ingest_state' => Media::INGEST_LOCAL_VERIFIED]), $c['undecided'], 'undecided');
            $this->assertSame($mine(['storage_state' => Media::STORAGE_QUEUED]), $c['sync_queued'], 'queued');
            $this->assertSame($mine(['storage_state' => Media::STORAGE_STORED]), $c['on_nas'], 'on nas');
            $this->assertSame($mine(['storage_state' => Media::STORAGE_FAILED]), $c['sync_failed'], 'sync failed');
            $this->assertSame((int) Media::where('event_id', $this->event->id)->where('editor_id', $editor->id)->whereIn('storage_state', [Media::STORAGE_QUEUED, Media::STORAGE_UPLOADING, Media::STORAGE_FAILED])->sum('size_bytes'), $c['backlog_bytes'], 'backlog');
        }

        $jane = $rows[$this->jane->id];
        $peter = $rows[$this->peter->id];
        $mary = $rows[$this->mary->id];

        $this->assertSame(7, $jane['counts']['loaded']);
        $this->assertSame(1, $jane['counts']['sync_stuck']);
        $this->assertSame(5000, $jane['counts']['backlog_bytes'], 'the queued 2,000 and the failed 3,000; clips without a name are not backlog yet');
        $this->assertSame(['label' => 'SD-014', 'minutes' => 25, 'overdue' => true], $jane['card']);
        $this->assertSame('online', $jane['presence']);
        $this->assertSame(['card_overdue', 'sync_stuck', 'copy_failed'], $jane['alerts']);
        $this->assertSame(0.5, $jane['decided_share'], 'three named of six decided or still to decide');

        $this->assertSame('stale', $peter['presence']);
        $this->assertSame(['label' => 'SD-007', 'minutes' => 5, 'overdue' => false], $peter['card']);
        $this->assertSame(['sync_failed', 'offline_with_undecided', 'no_encryption', 'hard_disk', 'low_disk'], $peter['alerts']);
        $this->assertSame(['type' => 'hdd', 'free_mb' => 10_000, 'encryption' => false], $peter['disk']);

        $this->assertSame('off', $mary['presence']);
        $this->assertSame([], $mary['alerts']);
        $this->assertSame(1, $mary['counts']['corrected']);
        $this->assertEquals(1.0, $mary['decided_share'], 'every clip Mary decided is named');

        // The rows with something to act on come first: the camera waiting for its card before a computer that is merely slow and nearly full
        $this->assertSame([$this->jane->id, $this->peter->id, $this->mary->id], $rows->pluck('user_id')->values()->all());
    }

    public function test_a_clip_whose_only_copy_was_deleted_is_counted_until_it_is_on_the_server(): void
    {
        $lost = $this->aClip($this->event, $this->jane, ['tag_status' => Media::TAG_TAGGED, 'storage_state' => Media::STORAGE_FAILED]);
        $safe = $this->aClip($this->event, $this->jane, ['tag_status' => Media::TAG_TAGGED, 'storage_state' => Media::STORAGE_STORED]);
        $device = $this->deviceWith($this->jane);
        $copy = DeviceMediaCopy::create(['media_id' => $lost->id, 'agent_id' => $device->id, 'event_id' => $this->event->id, 'editor_id' => $this->jane->id, 'path' => '/x.mp4', 'size_bytes' => 1000, 'state' => DeviceMediaCopy::DELETED_BY_USER]);
        DeviceMediaCopy::create(['media_id' => $safe->id, 'agent_id' => $device->id, 'event_id' => $this->event->id, 'editor_id' => $this->jane->id, 'path' => '/y.mp4', 'size_bytes' => 1000, 'state' => DeviceMediaCopy::DELETED_BY_USER]);

        $this->actingAsRole('admin');
        $row = collect($this->getJson('/api/oversight/editors?event_id='.$this->event->id)->json('editors'))->firstWhere('user_id', $this->jane->id);

        $this->assertSame(1, $row['counts']['deleted_locally']);
        $this->assertContains('deleted_locally', $row['alerts']);
        $this->assertSame($lost->media_id, $this->getJson('/api/oversight/editors/'.$this->jane->id.'/clips?event_id='.$this->event->id.'&status=deleted_locally')->json('clips.0.media_id'));
        $this->assertDatabaseHas('device_media_copies', ['id' => $copy->id]);
    }

    public function test_the_group_board_aggregates_the_editors_of_each_group_with_the_busiest_group_first(): void
    {
        $this->actingAsRole('admin');

        $groups = $this->getJson('/api/oversight/groups?event_id='.$this->event->id)->json('groups');

        $this->assertSame(['Nairobi East', 'Coast'], array_column($groups, 'name'));
        $this->assertSame([2, 1], array_column($groups, 'editors_total'));
        $this->assertSame([1, 0], array_column($groups, 'editors_online'));
        $this->assertSame([2, 0], array_column($groups, 'cards_in_hand'));
        $this->assertSame([1, 0], array_column($groups, 'cards_overdue'));
        $this->assertSame(10, $groups[0]['loaded']);
        $this->assertSame(5, $groups[0]['renamed']);
        $this->assertSame(3, $groups[0]['undecided']);
        $this->assertSame(5, $groups[1]['loaded']);
        $this->assertSame(5, $groups[1]['on_nas']);
    }

    public function test_a_group_leader_sees_only_their_own_groups_and_cannot_reach_another_by_id(): void
    {
        $this->actingAs($this->leaderEast, 'api');

        $editors = $this->getJson('/api/oversight/editors?event_id='.$this->event->id);

        $editors->assertStatus(200);
        $this->assertEqualsCanonicalizing([$this->jane->id, $this->peter->id], array_column($editors->json('editors'), 'user_id'));

        $this->getJson('/api/oversight/editors?event_id='.$this->event->id.'&group_id='.$this->west->id)->assertStatus(403)->assertJsonPath('error', 'not_in_scope');
        $this->getJson('/api/oversight/editors/'.$this->mary->id.'/clips?event_id='.$this->event->id)->assertStatus(403)->assertJsonPath('error', 'not_in_scope');
        $this->postJson('/api/oversight/editors/'.$this->mary->id.'/nudge?event_id='.$this->event->id, [])->assertStatus(403);

        $groups = $this->getJson('/api/oversight/groups?event_id='.$this->event->id)->json('groups');

        $this->assertSame(['Nairobi East'], array_column($groups, 'name'));

        $overview = $this->getJson('/api/oversight/overview?event_id='.$this->event->id)->json();

        $this->assertSame(10, $overview['headline']['loaded']);
        $this->assertSame(2, $overview['editors_expected']);
    }

    public function test_the_coordinator_sees_every_group_and_an_editor_is_refused(): void
    {
        $this->actingAsRole('team-lead');

        $this->assertCount(2, $this->getJson('/api/oversight/groups?event_id='.$this->event->id)->json('groups'));

        $this->actingAs($this->jane, 'api');
        $this->getJson('/api/oversight/overview?event_id='.$this->event->id)->assertStatus(403);
    }

    public function test_undecided_is_zero_exactly_when_every_verified_clip_is_named_or_set_aside(): void
    {
        $this->actingAsRole('admin');

        $undecided = fn () => $this->getJson('/api/oversight/overview?event_id='.$this->event->id)->json('headline.undecided');

        $this->assertSame(3, $undecided());

        Media::where('event_id', $this->event->id)->where('tag_status', Media::TAG_PENDING)->where('ingest_state', Media::INGEST_LOCAL_VERIFIED)->update(['tag_status' => Media::TAG_TAGGED]);
        Cache::flush();

        $this->assertSame(0, $undecided());

        // A clip whose copy failed is not "undecided": there is nothing to name yet
        $this->assertSame(1, Media::where('event_id', $this->event->id)->where('tag_status', Media::TAG_PENDING)->count());
    }

    public function test_the_exceptions_list_says_what_to_do_now_most_severe_first(): void
    {
        $this->actingAsRole('admin');

        $list = $this->getJson('/api/oversight/exceptions?event_id='.$this->event->id)->json();

        $types = array_column($list['exceptions'], 'type');

        $this->assertSame($list['total'], count($list['exceptions']));
        $this->assertContains('card_overdue', $types);
        $this->assertSame(['warning', 'info'], array_values(array_unique(array_column($list['exceptions'], 'severity'))), 'nothing here is critical: the card is 25 minutes in hand, not 40');

        $card = collect($list['exceptions'])->firstWhere('type', 'card_overdue');

        $this->assertSame('Jane W.', $card['editor']['name']);
        $this->assertSame('nudge', $card['action']);

        $this->assertSame(1, collect($list['exceptions'])->where('type', 'sync_stuck')->count(), 'only Jane’s failed clip is older than fifteen minutes');
        $this->assertSame(1, collect($list['exceptions'])->where('type', 'copy_problem')->count());
        $peters = collect($list['exceptions'])->where('editor.id', $this->peter->id);

        $this->assertEqualsCanonicalizing(['hard_disk', 'low_disk', 'no_encryption'], $peters->pluck('risk')->filter()->values()->all());
        $this->assertSame(1, $peters->where('type', 'offline_with_undecided')->count());
        $this->assertArrayHasKey('phone', $peters->firstWhere('type', 'offline_with_undecided'), 'the number to call travels with the exception');
        $this->assertSame(0, $peters->where('type', 'sync_stuck')->count(), 'a failure of five minutes is not stuck yet');
        $this->assertSame([], collect($list['exceptions'])->where('editor.id', $this->mary->id)->all());
    }

    public function test_the_clip_list_is_the_clips_behind_a_number_newest_first(): void
    {
        $first = Media::where('editor_id', $this->jane->id)->where('tag_status', Media::TAG_PENDING)->where('ingest_state', Media::INGEST_LOCAL_VERIFIED)->first();
        Media::whereKey($first->id)->update(['created_at' => now()->subHour()]);

        $this->actingAsRole('admin');
        $list = $this->getJson('/api/oversight/editors/'.$this->jane->id.'/clips?event_id='.$this->event->id.'&status=undecided');

        $list->assertStatus(200);
        $this->assertCount(2, $list->json('clips'));
        $this->assertSame($first->media_id, $list->json('clips.1.media_id'), 'the one copied an hour ago comes second');
        $this->assertSame('pending', $list->json('clips.0.tag_status'));
        $this->assertSame(['media_id', 'clip_tag', 'filename', 'ingest_state', 'tag_status', 'storage_state', 'size_bytes', 'copied_at', 'storage_failed_at'], array_keys($list->json('clips.0')));

        $failed = $this->getJson('/api/oversight/editors/'.$this->jane->id.'/clips?event_id='.$this->event->id.'&status=failed');
        $this->assertCount(2, $failed->json('clips'));
        $this->assertCount(2, $this->getJson('/api/oversight/editors/'.$this->jane->id.'/clips?event_id='.$this->event->id.'&status=unsynced')->json('clips'));
        $this->getJson('/api/oversight/editors/'.$this->jane->id.'/clips?event_id='.$this->event->id.'&status=nonsense')->assertStatus(422);
    }

    public function test_the_export_is_the_editor_board_as_a_file(): void
    {
        $this->actingAsRole('admin');

        $board = $this->getJson('/api/oversight/editors?event_id='.$this->event->id)->json('editors');
        $response = $this->get('/api/oversight/export?event_id='.$this->event->id);

        $response->assertStatus(200);
        $response->assertHeader('content-type', 'text/csv; charset=UTF-8');

        $lines = array_map(fn ($line) => str_getcsv($line, ',', '"', '\\'), array_filter(explode("\n", trim($response->getContent()))));
        $jane = collect($board)->firstWhere('user_id', $this->jane->id);
        $row = collect($lines)->firstWhere(1, $jane['agent_id']);

        $this->assertStringContainsString('meeting NAIROBI-2027', $lines[0][0]);
        $this->assertSame(['editor', 'agent_id', 'presence', 'card', 'card_minutes', 'card_overdue', 'loaded', 'copying', 'verified', 'copy_failed', 'renamed', 'corrected', 'discarded', 'undecided', 'sync_queued', 'syncing', 'on_nas', 'sync_failed', 'deleted_locally', 'backlog_bytes', 'decided_share', 'disk'], $lines[1]);
        $this->assertSame('Jane W.', $row[0]);
        $this->assertSame('online', $row[2]);
        $this->assertSame('SD-014', $row[3]);
        $this->assertSame('yes', $row[5]);
        $this->assertSame((string) $jane['counts']['loaded'], $row[6]);
        $this->assertSame((string) $jane['counts']['undecided'], $row[13]);
        $this->assertSame((string) $jane['counts']['on_nas'], $row[16]);
        $this->assertCount(3, array_slice($lines, 2));
    }

    public function test_a_nudge_reaches_the_editor_as_a_notification_and_is_audited(): void
    {
        $this->actingAs($this->leaderEast, 'api');

        $nudge = $this->postJson('/api/oversight/editors/'.$this->jane->id.'/nudge?event_id='.$this->event->id, ['message' => 'Card SD-014 is needed at camera 4']);

        $nudge->assertStatus(201);
        $this->assertDatabaseHas('notifications', ['user_id' => $this->jane->id, 'type' => 'nudge', 'body' => 'Card SD-014 is needed at camera 4']);
        $this->assertDatabaseHas('audit_logs', ['action' => 'oversight.nudge', 'target_id' => $this->jane->id]);

        // Without words of their own, the leader's nudge still says something
        $this->postJson('/api/oversight/editors/'.$this->jane->id.'/nudge?event_id='.$this->event->id, [])->assertStatus(201);
        $this->assertDatabaseHas('notifications', ['user_id' => $this->jane->id, 'body' => 'Your leader asks you to look at Gate 1 now.']);

        $this->actingAs($this->jane, 'api');
        $mine = $this->getJson('/api/notifications');

        $mine->assertStatus(200);
        $this->assertSame(2, $mine->json('unread'));
        $this->assertCount(2, $mine->json('notifications'));

        $this->postJson('/api/notifications/'.$mine->json('notifications.0.id').'/read')->assertStatus(200);
        $this->assertSame(1, $this->getJson('/api/notifications')->json('unread'));
        $this->assertSame(1, Notification::where('user_id', $this->jane->id)->whereNull('read_at')->count());

        $this->postJson('/api/notifications/read-all')->assertStatus(200)->assertJsonPath('read', 1);
        $this->assertSame(0, $this->getJson('/api/notifications')->json('unread'));

        // Another person's notification is not theirs to read
        $this->actingAs($this->leaderEast, 'api');
        $again = $this->postJson('/api/oversight/editors/'.$this->jane->id.'/nudge?event_id='.$this->event->id, [])->json('notification.id');

        $this->actingAs($this->mary, 'api');
        $this->postJson('/api/notifications/'.$again.'/read')->assertStatus(404);
        $this->assertSame(0, Notification::where('user_id', $this->jane->id)->where('id', $again)->whereNotNull('read_at')->count());
    }

    public function test_an_editor_sees_their_own_numbers_as_the_board_counts_them(): void
    {
        $this->actingAs($this->jane, 'api');
        $agentId = $this->postJson('/api/agent/enrol', [
            'device_id' => 'DEVICE-JANE', 'device_name' => 'Jane’s Mac', 'os' => 'macos', 'os_version' => '15.1', 'app_version' => '3.0.0',
            'working_root' => '/Volumes/Work/Gate1', 'disk_type' => 'ssd', 'encryption_enabled' => true,
        ])->json('agent_id');

        $answer = $this->getJson('/api/agent/oversight/me', ['X-Agent-Id' => $agentId]);

        $answer->assertStatus(200);
        $this->assertSame('NAIROBI-2027', $answer->json('event.code'));
        $this->assertSame(7, $answer->json('counts.loaded'));
        $this->assertSame(3, $answer->json('counts.renamed'));
        $this->assertSame(2, $answer->json('counts.undecided'));
        $this->assertSame(1, $answer->json('counts.on_nas'));
        $this->assertSame(['card_overdue', 'sync_stuck', 'copy_failed'], $answer->json('alerts'));
        $this->assertSame('SD-014', $answer->json('card.label'));

        // Only this editor: Peter's and Mary's clips are not in it. The leader's board says the same of Jane
        $this->actingAsRole('admin');
        $board = collect($this->getJson('/api/oversight/editors?event_id='.$this->event->id)->json('editors'))->firstWhere('user_id', $this->jane->id);

        $this->assertEquals($board['counts'], $answer->json('counts'));
    }

    public function test_a_board_is_counted_once_every_five_seconds(): void
    {
        $this->actingAsRole('admin');
        $url = '/api/oversight/overview?event_id='.$this->event->id;

        $this->assertSame(15, $this->getJson($url)->json('headline.loaded'));

        // A change behind the cache is not seen until it lives out
        $this->aClip($this->event, $this->mary);
        $this->assertSame(15, $this->getJson($url)->json('headline.loaded'));

        Cache::flush();
        $this->assertSame(16, $this->getJson($url)->json('headline.loaded'));
    }

    public function test_the_editor_board_answers_quickly_for_a_hundred_editors_and_thirty_thousand_clips(): void
    {
        $rows = [];
        $now = now();

        for ($at = 0; $at < 100; $at++) {
            $editor = $this->person('editor', 'Editor '.$at, $this->east);

            for ($clip = 0; $clip < 300; $clip++) {
                $rows[] = [
                    'media_id' => 'MED-'.Str::random(8), 'clip_tag' => Str::random(8), 'filename' => 'C.MP4', 'original_filename' => 'C.MP4', 'file_path' => '/c.mp4', 'size_bytes' => 1000,
                    'event_id' => $this->event->id, 'editor_id' => $editor->id, 'status' => 'indexed', 'ingest_state' => Media::INGEST_LOCAL_VERIFIED, 'tag_status' => $clip % 3 === 0 ? Media::TAG_PENDING : Media::TAG_TAGGED,
                    'storage_state' => $clip % 3 === 1 ? Media::STORAGE_STORED : Media::STORAGE_QUEUED, 'created_at' => $now, 'updated_at' => $now,
                ];
            }
        }

        foreach (array_chunk($rows, 2000) as $chunk) {
            DB::table('media')->insert($chunk);
        }

        $this->actingAsRole('admin');
        $started = microtime(true);
        $answer = $this->getJson('/api/oversight/editors?event_id='.$this->event->id);
        $ms = (microtime(true) - $started) * 1000;

        $answer->assertStatus(200);
        $this->assertCount(103, $answer->json('editors'));
        fwrite(STDERR, "\neditor board of 103 editors and 30,015 clips answered in ".round($ms).' ms on the test runner\n');
        $this->assertLessThan(5000, $ms, 'the grouped query must stay one query, not one per editor');
    }
}
