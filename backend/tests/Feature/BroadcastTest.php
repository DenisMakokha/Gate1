<?php

namespace Tests\Feature;

use App\Models\AuditLog;
use App\Models\DownloadEvent;
use App\Models\Event;
use App\Models\Media;
use App\Models\SystemSetting;
use App\Models\User;
use Illuminate\Support\Str;
use Tests\ApiTestCase;
use Tests\Support\MakesClips;
use Tests\Support\SeedsOversight;

/**
 * The Broadcast library (docs/upgrade/03-api.md, section 7; 06, S-17 and AT-14): a clip with
 * consent no is not found, only the visible fields leave the server, flagging is the staff's, and
 * every download has its row.
 */
class BroadcastTest extends ApiTestCase
{
    use MakesClips, SeedsOversight;

    private const MEETING = 'NAIROBI-2027';

    private const ORIGINAL = 'THE FOOTAGE ITSELF';

    private string $root;

    private Event $event;

    private User $jane;

    /** A clip as the ingest and the editor leave it, with its file on the server */
    private function libraryClip(User $editor, array $over = []): Media
    {
        $mediaId = $over['media_id'] ?? 'MED-'.Str::random(8);
        $tag = $over['clip_tag'] ?? 'C0001';
        $this->writeFile($this->root.'/masters/'.self::MEETING."/{$editor->id}/{$mediaId}.mp4", self::ORIGINAL);
        $this->writeFile($this->root.'/proxies/'.self::MEETING."/{$mediaId}.mp4", 'THE PREVIEW');
        $this->writeFile($this->root.'/thumbs/'."{$mediaId}.jpg", 'THE PICTURE');

        return $this->aClip($this->event, $editor, $over + [
            'media_id' => $mediaId, 'clip_tag' => $tag,
            'tag_status' => Media::TAG_TAGGED, 'storage_state' => Media::STORAGE_STORED, 'consent_status' => Media::CONSENT_YES,
            'full_name' => 'Grace Wanjiru', 'age' => 34, 'condition' => 'asthma', 'region' => 'nairobi',
            'storage_path' => self::MEETING."/{$editor->id}/{$mediaId}.mp4", 'storage_sha256' => hash('sha256', self::ORIGINAL), 'storage_bytes' => strlen(self::ORIGINAL), 'storage_verified_at' => now(),
            'proxy_state' => Media::PROXY_READY, 'proxy_path' => self::MEETING."/{$mediaId}.mp4", 'thumbnail_path' => "{$mediaId}.jpg",
            'duration_seconds' => 95,
            // Written by the camera at noon today, in the meeting's time
            'source_mtime' => now()->setTime(12, 0)->getTimestamp() * 1000,
            'display_filename' => 'GRACE_WANJIRU_34_ASTHMA_NAIROBI__'.$tag.'.mp4',
        ]);
    }

    protected function setUp(): void
    {
        parent::setUp();

        $this->root = sys_get_temp_dir().'/gate1-broadcast-'.Str::random(8);
        config([
            'gate1.media.masters_path' => $this->root.'/masters',
            'gate1.media.proxies_path' => $this->root.'/proxies',
            'gate1.media.thumbs_path' => $this->root.'/thumbs',
            'gate1.media.x_accel_prefix' => '/gate1-files',
        ]);

        $owner = User::factory()->create();
        $this->event = Event::create(['name' => 'Nairobi 2027', 'code' => self::MEETING, 'start_date' => today(), 'created_by' => $owner->id, 'status' => 'active']);
        $this->jane = $this->person('editor', 'Jane W.');
    }

    protected function tearDown(): void
    {
        (new \Illuminate\Filesystem\Filesystem)->deleteDirectory($this->root);

        parent::tearDown();
    }

    private function writeFile(string $path, string $content): void
    {
        if (! is_dir(dirname($path)) && ! mkdir(dirname($path), 0775, true) && ! is_dir(dirname($path))) {
            throw new \RuntimeException('Could not create the folder of '.$path);
        }

        file_put_contents($path, $content);
    }

    private function searchAs(User $viewer, array $query = []): array
    {
        return $this->actingAs($viewer, 'api')->getJson('/api/broadcast/search?'.http_build_query($query))->json();
    }

    public function test_a_clip_with_consent_no_is_not_found_and_only_named_stored_clips_are(): void
    {
        $yes = $this->libraryClip($this->jane);
        $unknown = $this->libraryClip($this->jane, ['consent_status' => Media::CONSENT_UNKNOWN, 'clip_tag' => 'C0002']);
        $this->libraryClip($this->jane, ['consent_status' => Media::CONSENT_NO, 'clip_tag' => 'C0003']);
        $this->libraryClip($this->jane, ['tag_status' => Media::TAG_PENDING, 'clip_tag' => 'C0004']);
        $this->libraryClip($this->jane, ['storage_state' => Media::STORAGE_QUEUED, 'clip_tag' => 'C0005']);
        $this->libraryClip($this->jane, ['tag_status' => Media::TAG_DISCARDED, 'clip_tag' => 'C0006']);
        $removed = $this->libraryClip($this->jane, ['removed_from_storage_at' => now(), 'clip_tag' => 'C0007']);

        $answer = $this->searchAs($this->person('broadcast', 'Desk'));

        $this->assertSame(2, $answer['total']);
        $this->assertEqualsCanonicalizing([$yes->media_id, $unknown->media_id], array_column($answer['clips'], 'media_id'));
        $this->assertSame('NAIROBI-2027', $answer['event']['code']);
    }

    public function test_a_person_of_broadcast_sees_only_the_visible_fields(): void
    {
        $this->libraryClip($this->jane, ['consent_note' => 'said no to the phone', 'file_path' => '/Volumes/Work/Gate1/x.mp4', 'storage_path' => 'masters/NAIROBI-2027/x.mp4', 'camera_number' => 4, 'sd_label' => null]);

        $answer = $this->searchAs($this->person('broadcast', 'Desk'));
        $shown = $answer['clips'][0];

        $this->assertSame(['full_name', 'age', 'condition', 'region', 'event', 'date', 'clip_tag'], $answer['fields']);
        $this->assertSame(['media_id', 'filename', 'duration_seconds', 'size_bytes', 'flagged', 'flagged_at', 'thumb_url', 'proxy_url', 'proxy_state', 'expires_at', 'full_name', 'age', 'condition', 'region', 'event', 'date', 'clip_tag'], array_keys($shown));
        $this->assertSame('Grace Wanjiru', $shown['full_name']);
        $this->assertSame(34, $shown['age']);
        $this->assertSame('asthma', $shown['condition']);
        $this->assertSame('NAIROBI-2027', $shown['event']['code']);
        $this->assertSame('GRACE_WANJIRU_34_ASTHMA_NAIROBI__C0001.mp4', $shown['filename']);
        $this->assertSame(strlen(self::ORIGINAL), $shown['size_bytes']);
        $this->assertSame(today()->toDateString(), $shown['date']);
        $this->assertNotNull($shown['thumb_url']);
        $this->assertNotNull($shown['proxy_url']);
        $this->assertStringNotContainsString('consent', json_encode($shown));
        $this->assertStringNotContainsString('Volumes', json_encode($shown));
        $this->assertStringNotContainsString('camera', json_encode($shown));
    }

    public function test_the_search_filters_over_what_broadcast_may_see(): void
    {
        $older = $this->libraryClip($this->jane, ['clip_tag' => 'C0010', 'full_name' => 'Peter Kamau', 'age' => 52, 'condition' => 'diabetes', 'region' => 'mombasa']);
        $grace = $this->libraryClip($this->jane);

        $desk = $this->person('broadcast', 'Desk');

        $this->assertSame([$grace->media_id], array_column($this->searchAs($desk, ['q' => 'grace'])['clips'], 'media_id'));
        $this->assertSame([$older->media_id], array_column($this->searchAs($desk, ['condition' => 'diabetes'])['clips'], 'media_id'));
        $this->assertSame([$older->media_id], array_column($this->searchAs($desk, ['region' => 'mombasa'])['clips'], 'media_id'));
        $this->assertSame(0, $this->searchAs($desk, ['age_min' => 40, 'age_max' => 60, 'q' => 'grace'])['total']);
        $this->assertSame(1, $this->searchAs($desk, ['age_min' => 40])['total']);
        $this->assertSame(0, $this->searchAs($desk, ['date_from' => now()->addDay()->toDateString()])['total']);
        $this->assertSame(2, $this->searchAs($desk, ['date_from' => now()->toDateString()])['total']);
        // Two clips with the very same created time (the database keeps it to the second): the newest made first,
        // and one to a page, so a page never repeats or loses one
        Media::whereKey([$older->id, $grace->id])->update(['created_at' => now()->subMinute()->startOfSecond()]);

        $this->assertSame([$grace->media_id], array_column($this->searchAs($desk, ['per_page' => 1])['clips'], 'media_id'));
        $this->assertSame([$older->media_id], array_column($this->searchAs($desk, ['per_page' => 1, 'page' => 2])['clips'], 'media_id'));
        $this->assertSame(2, $this->searchAs($desk, ['per_page' => 1])['pages']);

        // A field Broadcast may not see cannot be searched
        SystemSetting::set('broadcast.visible_fields', ['event', 'date', 'clip_tag'], 'json', 'broadcast');
        $this->assertSame(0, $this->searchAs($desk, ['q' => 'grace'])['total']);
        $this->assertSame(2, $this->searchAs($desk, ['q' => 'C00'])['total']);
        $this->assertSame(['event', 'date', 'clip_tag'], $this->searchAs($desk)['fields']);
        $this->assertSame(2, $this->searchAs($desk, ['age_min' => 90])['total'], 'the age is not theirs to filter by');
    }

    public function test_broadcast_the_administrator_and_the_coordinator_may_search_and_nobody_else(): void
    {
        $this->libraryClip($this->jane);

        $this->assertSame(1, $this->searchAs($this->person('broadcast', 'Desk'))['total']);
        $this->assertSame(1, $this->searchAs($this->person('admin', 'Admin'))['total']);
        $this->assertSame(1, $this->searchAs($this->person('team-lead', 'Coordinator'))['total']);

        foreach (['group-leader', 'qa', 'qa-lead', 'editor', 'backup'] as $role) {
            $this->actingAs($this->person($role, 'Someone'), 'api')->getJson('/api/broadcast/search')->assertStatus(403);
        }
    }

    public function test_the_flagged_queue_is_what_was_flagged_latest_first(): void
    {
        $first = $this->libraryClip($this->jane, ['clip_tag' => 'C0011']);
        $second = $this->libraryClip($this->jane, ['clip_tag' => 'C0012']);
        $this->libraryClip($this->jane, ['clip_tag' => 'C0013']);

        $leader = $this->person('group-leader', 'Leader');

        $this->actingAs($leader, 'api');
        $this->postJson('/api/clips/'.$first->media_id.'/flag')->assertStatus(200)->assertJsonPath('clip.flagged', true);
        $this->travel(1)->minutes();
        $this->postJson('/api/clips/'.$second->media_id.'/flag')->assertStatus(200);

        $queue = $this->actingAs($this->person('broadcast', 'Desk'), 'api')->getJson('/api/broadcast/flagged')->json();

        $this->assertSame([$second->media_id, $first->media_id], array_column($queue['clips'], 'media_id'));
        $this->assertSame(2, $queue['total']);
        $this->assertSame([$second->media_id, $first->media_id], array_column($this->searchAs($this->person('broadcast', 'Desk'), ['flagged' => '1'])['clips'], 'media_id'));
        $this->assertSame(1, $this->searchAs($this->person('broadcast', 'Desk'), ['flagged' => '0'])['total']);
        $this->assertDatabaseHas('audit_logs', ['action' => 'media.flagged', 'target_id' => $first->id, 'user_id' => $leader->id]);
    }

    public function test_two_clips_flagged_in_the_same_second_keep_a_fixed_order(): void
    {
        $early = $this->libraryClip($this->jane, ['clip_tag' => 'C0021']);
        $late = $this->libraryClip($this->jane, ['clip_tag' => 'C0022']);

        $this->actingAs($this->person('group-leader', 'Leader'), 'api');
        $this->postJson('/api/clips/'.$early->media_id.'/flag')->assertStatus(200);
        $this->postJson('/api/clips/'.$late->media_id.'/flag')->assertStatus(200);

        $desk = $this->person('broadcast', 'Desk');

        $this->assertSame([$late->media_id, $early->media_id], array_column($this->searchAs($desk, ['flagged' => '1'])['clips'], 'media_id'));
        $queue = $this->actingAs($desk, 'api')->getJson('/api/broadcast/flagged')->json();

        $this->assertSame([$late->media_id, $early->media_id], array_column($queue['clips'], 'media_id'));
    }

    public function test_any_of_the_staff_may_flag_and_unflag_broadcast_may_not_and_the_library_is_the_limit(): void
    {
        $grace = $this->libraryClip($this->jane);
        $queued = $this->libraryClip($this->jane, ['storage_state' => Media::STORAGE_QUEUED, 'clip_tag' => 'C0020']);
        $no = $this->libraryClip($this->jane, ['consent_status' => Media::CONSENT_NO, 'clip_tag' => 'C0021']);

        $this->actingAs($this->person('broadcast', 'Desk'), 'api')->postJson('/api/clips/'.$grace->media_id.'/flag')->assertStatus(403);

        foreach (['editor', 'qa', 'group-leader', 'team-lead', 'admin', 'backup-lead'] as $role) {
            $this->actingAs($this->person($role, 'Staff '.$role), 'api')->postJson('/api/clips/'.$grace->media_id.'/flag')->assertStatus(200)->assertJsonPath('clip.flagged', true);
        }

        $this->actingAs($this->person('editor', 'Editor'), 'api')->deleteJson('/api/clips/'.$grace->media_id.'/flag')->assertStatus(200)->assertJsonPath('clip.flagged', false);
        $this->assertNull($grace->fresh()->flagged_at);
        $this->assertDatabaseHas('audit_logs', ['action' => 'media.unflagged', 'target_id' => $grace->id]);

        $this->postJson('/api/clips/'.$queued->media_id.'/flag')->assertStatus(409)->assertJsonPath('error', 'not_in_library');
        $this->postJson('/api/clips/'.$no->media_id.'/flag')->assertStatus(409)->assertJsonPath('error', 'consent_no');
        $this->postJson('/api/clips/MED-unknown/flag')->assertStatus(404);
    }

    public function test_downloads_are_a_manifest_of_signed_links_with_a_row_each_and_what_is_missing_is_named(): void
    {
        $one = $this->libraryClip($this->jane, ['clip_tag' => 'C0030']);
        $two = $this->libraryClip($this->jane, ['clip_tag' => 'C0031']);
        $no = $this->libraryClip($this->jane, ['consent_status' => Media::CONSENT_NO, 'clip_tag' => 'C0032']);

        $desk = $this->person('broadcast', 'Desk');

        $taken = $this->actingAs($desk, 'api')->postJson('/api/broadcast/downloads', ['media_ids' => [$one->media_id, $two->media_id, $no->media_id, 'MED-nothing', $one->media_id]])
            ->assertStatus(200)
            ->assertJsonCount(2, 'manifest')
            ->assertJsonCount(2, 'missing');

        $this->assertSame(['media_id', 'url', 'expires_at', 'filename', 'size_bytes', 'sha256'], array_keys($taken->json('manifest.0')));
        $this->assertSame(DownloadEvent::where('user_id', $desk->id)->where('source', 'manifest')->count(), 2);
        $this->assertSame('not_in_library', $taken->json('missing.0.reason'));
        $this->assertStringContainsString($one->media_id, $taken->json('manifest.0.url') . $taken->json('manifest.1.url'));
        $this->assertDatabaseHas('audit_logs', ['action' => 'media.download_manifest', 'user_id' => $desk->id]);

        // The download says it is done, and what came back is kept
        $done = $this->postJson('/api/clips/'.$one->media_id.'/download-complete', ['bytes' => 5000, 'sha_ok' => true])->assertStatus(200);

        $row = DownloadEvent::where('media_id', $one->id)->first();

        $this->assertNotNull($row->completed_at);
        $this->assertSame(5000, (int) $row->bytes);
        $this->assertTrue($row->sha_ok);
        $this->assertSame($row->id, $done->json('download.id'));

        // A hash that does not match is kept as such, and said in the audit
        $this->postJson('/api/clips/'.$two->media_id.'/download-complete', ['bytes' => 4999, 'sha_ok' => false])->assertStatus(200);
        $this->assertDatabaseHas('audit_logs', ['action' => 'media.download_sha_mismatch', 'target_id' => $two->id]);

        // Nothing more is open for the first clip
        $this->postJson('/api/clips/'.$one->media_id.'/download-complete', ['bytes' => 1, 'sha_ok' => true])->assertStatus(404)->assertJsonPath('error', 'no_download');

        $this->postJson('/api/broadcast/downloads', ['media_ids' => []])->assertStatus(422);
        $this->actingAs($this->jane, 'api')->postJson('/api/broadcast/downloads', ['media_ids' => [$one->media_id]])->assertStatus(403);
    }

    public function test_one_clip_taken_out_by_its_link_has_its_row_too(): void
    {
        $one = $this->libraryClip($this->jane);

        $this->actingAs($this->person('broadcast', 'Desk'), 'api')->getJson('/api/clips/'.$one->media_id.'/download-url')->assertStatus(200);

        $this->assertSame(1, DownloadEvent::where('media_id', $one->id)->where('source', 'single')->count());
    }

    public function test_without_a_meeting_the_library_says_so(): void
    {
        $this->event->update(['status' => 'completed']);

        $this->actingAs($this->person('broadcast', 'Desk'), 'api')->getJson('/api/broadcast/search')->assertStatus(404)->assertJsonPath('error', 'no_active_event');
        $this->getJson('/api/broadcast/flagged')->assertStatus(404);
    }
}
