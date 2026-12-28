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

/**
 * Live oversight (docs/upgrade/05-oversight.md): every board number equals a direct count from
 * the database, a group leader sees only their own groups, and the export equals the board.
 */
class OversightTest extends ApiTestCase
{
    use MakesClips;

    private Event $event;

    private Group $east;

    private Group $west;

    private User $jane;

    private User $peter;

    private User $mary;

    private User $leaderEast;

    protected function setUp(): void
    {
        parent::setUp();

        Cache::flush();

        $owner = User::factory()->create();
        $this->event = Event::create(['name' => 'Nairobi 2027', 'code' => 'NAIROBI-2027', 'start_date' => today(), 'created_by' => $owner->id, 'status' => 'active']);
        $this->leaderEast = $this->person('group-leader', 'Leader East');
        $leaderWest = $this->person('group-leader', 'Leader West');
        $this->east = Group::create(['group_code' => 'GRP-E', 'name' => 'Nairobi East', 'event_id' => $this->event->id, 'leader_id' => $this->leaderEast->id]);
        $this->west = Group::create(['group_code' => 'GRP-W', 'name' => 'Coast', 'event_id' => $this->event->id, 'leader_id' => $leaderWest->id]);

        $this->jane = $this->person('editor', 'Jane W.', $this->east);
        $this->peter = $this->person('editor', 'Peter K.', $this->east);
        $this->mary = $this->person('editor', 'Mary N.', $this->west);

        // Jane: three named (one on the server, one queued, one failed twenty minutes ago), two waiting for a name, one set aside, one whose copy failed
        $this->aClip($this->jane, ['tag_status' => Media::TAG_TAGGED, 'storage_state' => Media::STORAGE_STORED, 'size_bytes' => 1000]);
        $this->aClip($this->jane, ['tag_status' => Media::TAG_TAGGED, 'storage_state' => Media::STORAGE_QUEUED, 'size_bytes' => 2000]);
        $this->aClip($this->jane, ['tag_status' => Media::TAG_TAGGED, 'storage_state' => Media::STORAGE_FAILED, 'storage_failed_at' => now()->subMinutes(20), 'size_bytes' => 3000]);
        $this->aClip($this->jane);
        $this->aClip($this->jane);
        $this->aClip($this->jane, ['tag_status' => Media::TAG_DISCARDED]);
        $this->aClip($this->jane, ['ingest_state' => Media::INGEST_COPY_FAILED, 'tag_status' => Media::TAG_PENDING]);

        // Peter: two named (one on the server, one failed five minutes ago), one waiting
        $this->aClip($this->peter, ['tag_status' => Media::TAG_TAGGED, 'storage_state' => Media::STORAGE_STORED]);
        $this->aClip($this->peter, ['tag_status' => Media::TAG_TAGGED, 'storage_state' => Media::STORAGE_FAILED, 'storage_failed_at' => now()->subMinutes(5)]);
        $this->aClip($this->peter);

        // Mary: five named, all on the server, one of them corrected
        for ($at = 0; $at < 4; $at++) {
            $this->aClip($this->mary, ['tag_status' => Media::TAG_TAGGED, 'storage_state' => Media::STORAGE_STORED]);
        }
        $this->aClip($this->mary, ['tag_status' => Media::TAG_TAGGED, 'storage_state' => Media::STORAGE_STORED, 'revision' => 3]);

        // Cards: SD-014 in Jane's computer for 25 minutes, copied (overdue); SD-007 in Peter's for 5 minutes (fine); SD-003 taken out
        $sd014 = $this->card('SD-014', $this->jane, SdCard::COPIED, [CustodyEvent::RECEIVED => 25, CustodyEvent::COPY_STARTED => 24, CustodyEvent::COPY_COMPLETED => 23]);
        $sd007 = $this->card('SD-007', $this->peter, SdCard::COPIED, [CustodyEvent::RECEIVED => 5, CustodyEvent::COPY_STARTED => 4, CustodyEvent::COPY_COMPLETED => 3]);
        $this->card('SD-003', $this->mary, SdCard::REMOVED, [CustodyEvent::RECEIVED => 60, CustodyEvent::CLEARED => 50, CustodyEvent::REMOVED => 40]);

        // Devices: Jane online on an SSD with room and a lock; Peter stale on a hard disk with 10 GB and no lock; Mary none
        $this->device($this->jane, ['last_seen_at' => now()->subSeconds(10), 'disk_type' => 'ssd', 'free_disk_mb' => 500_000, 'encryption_enabled' => true]);
        $this->device($this->peter, ['last_seen_at' => now()->subMinutes(2), 'disk_type' => 'hdd', 'free_disk_mb' => 10_000, 'encryption_enabled' => false]);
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
        $lost = $this->aClip($this->jane, ['tag_status' => Media::TAG_TAGGED, 'storage_state' => Media::STORAGE_FAILED]);
        $safe = $this->aClip($this->jane, ['tag_status' => Media::TAG_TAGGED, 'storage_state' => Media::STORAGE_STORED]);
        $device = $this->device($this->jane);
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
        $first->update(['created_at' => now()->subHour()]);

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

    public function test_a_board_is_counted_once_every_five_seconds(): void
    {
        $this->actingAsRole('admin');
        $url = '/api/oversight/overview?event_id='.$this->event->id;

        $this->assertSame(15, $this->getJson($url)->json('headline.loaded'));

        // A change behind the cache is not seen until it lives out
        $this->aClip($this->mary);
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

    private function person(string $role, string $name, ?Group $group = null): User
    {
        $user = $this->userWithRoles($role);
        $user->forceFill(['name' => $name])->save();

        if ($group) {
            DB::table('group_members')->insert(['group_id' => $group->id, 'user_id' => $user->id, 'created_at' => now(), 'updated_at' => now()]);
        }

        return $user;
    }

    private function aClip(User $editor, array $over = []): Media
    {
        return $this->clip($this->event, $editor, $over + ['tag_status' => Media::TAG_PENDING]);
    }

    /** A card with its custody events, the latest `minutes` ago, held by `editor` */
    private function card(string $label, User $editor, string $status, array $events): SdCard
    {
        $card = SdCard::create([
            'hardware_id' => 'HW-'.Str::random(8), 'sd_label' => $label, 'camera_number' => (int) filter_var($label, FILTER_SANITIZE_NUMBER_INT),
            'card_status' => $status, 'last_editor_id' => $editor->id, 'current_event_id' => $this->event->id, 'volume_id' => 'V-'.Str::random(6),
        ]);

        foreach ($events as $type => $ago) {
            CustodyEvent::create(['sd_card_id' => $card->id, 'event_id' => $this->event->id, 'user_id' => $editor->id, 'type' => $type, 'files_count' => 1, 'created_at' => now()->subMinutes($ago)]);
        }

        return $card;
    }

    private function device(User $editor, array $over = []): Agent
    {
        $device = Agent::create($over + [
            'agent_id' => 'EDT-'.Str::random(6), 'user_id' => $editor->id, 'device_id' => 'DEV-'.Str::random(6), 'device_name' => $editor->name.'’s Mac', 'os' => 'macos',
            'app_version' => '3.0.0', 'device_type' => 'editor', 'token' => Str::random(40), 'enrollment_state' => Agent::ENROLLMENT_APPROVED, 'approved_at' => now(),
        ]);

        return $device;
    }
}
