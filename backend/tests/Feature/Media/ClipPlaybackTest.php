<?php

namespace Tests\Feature\Media;

use App\Models\AuditLog;
use App\Models\Event;
use App\Models\Media;
use App\Models\User;
use Illuminate\Cache\RateLimiter;
use Illuminate\Filesystem\Filesystem;
use Illuminate\Http\Request;
use Illuminate\Support\Str;
use RuntimeException;
use Tests\ApiTestCase;

/**
 * Watching a clip that is on the server. A browser's video tag cannot send a
 * bearer token, so the people who may watch get signed links, and whoever
 * holds a link gets the file. docs/upgrade/03-api.md, section 7.
 */
class ClipPlaybackTest extends ApiTestCase
{
    private const MEETING = '2027-01-NAIROBI';

    private const ORIGINAL = 'THE FOOTAGE ITSELF';

    private string $root;

    protected function setUp(): void
    {
        parent::setUp();

        $this->root = sys_get_temp_dir() . '/gate1-play-' . Str::random(8);
        config([
            'gate1.media.masters_path' => $this->root . '/masters',
            'gate1.media.proxies_path' => $this->root . '/proxies',
            'gate1.media.thumbs_path' => $this->root . '/thumbs',
            'gate1.media.x_accel_prefix' => '/gate1-files',
        ]);
    }

    protected function tearDown(): void
    {
        \Carbon\Carbon::setTestNow();

        if (is_dir($this->root)) {
            (new Filesystem)->deleteDirectory($this->root);
        }

        parent::tearDown();
    }

    public function test_whoever_may_watch_gets_signed_links_that_last_ten_minutes(): void
    {
        $this->actingAsRole('admin');
        $clip = $this->storedClip();

        $response = $this->getJson("/api/clips/{$clip->media_id}/stream-url")->assertOk();

        $response->assertJsonPath('media_id', $clip->media_id)->assertJsonPath('proxy_state', 'ready');

        $this->assertSame(600.0, round(now()->floatDiffInSeconds(\Carbon\Carbon::parse($response->json('expires_at')))), 'The links last ten minutes.');

        $proxy = $response->json('proxy_url');
        $this->assertStringContainsString("/api/clips/{$clip->media_id}/file/proxy?", $proxy);
        $this->assertStringContainsString('signature=', $proxy);
        $this->assertStringContainsString("/file/original?", $response->json('original_url'));
        $this->assertStringContainsString("/file/thumb?", $response->json('thumb_url'));

        $this->assertSame(1, AuditLog::where('action', 'media.original_url_issued')->where('target_id', $clip->id)->count(), 'Every link to the footage itself is recorded.');
    }

    public function test_a_team_lead_and_broadcast_get_the_preview_only(): void
    {
        $clip = $this->storedClip();

        foreach (['team-lead', 'broadcast'] as $role) {
            $this->actingAsRole($role);

            $this->getJson("/api/clips/{$clip->media_id}/stream-url")
                ->assertOk("{$role} watches the preview.")
                ->assertJsonPath('original_url', null);

            $this->getJson("/api/clips/{$clip->media_id}/download-url")->assertOk();
        }

        $this->assertSame(0, AuditLog::where('action', 'media.original_url_issued')->count());
    }

    public function test_an_editor_watches_their_own_clips_and_nobody_elses(): void
    {
        $editor = $this->actingAsRole('editor');
        $own = $this->storedClip([], $editor);
        $someoneElses = $this->storedClip();

        $this->getJson("/api/clips/{$own->media_id}/stream-url")->assertOk()->assertJsonPath('proxy_state', 'ready');
        $this->getJson("/api/clips/{$own->media_id}/stream-url")->assertJsonPath('original_url', null, 'An editor has the footage on their own machine.');
        $this->getJson("/api/clips/{$someoneElses->media_id}/stream-url")->assertStatus(403)->assertJsonPath('error', 'not_your_clip');
        $this->getJson("/api/clips/{$someoneElses->media_id}/download-url")->assertStatus(403);
    }

    public function test_backup_staff_and_the_old_review_roles_are_held_to_their_roles(): void
    {
        $clip = $this->storedClip();

        foreach (['backup', 'backup-lead'] as $role) {
            $this->actingAsRole($role);

            $this->getJson("/api/clips/{$clip->media_id}/stream-url")->assertStatus(403, "{$role} does not watch footage.");
        }

        $this->actingAsRole('group-leader');

        $review = $this->getJson("/api/clips/{$clip->media_id}/stream-url")->assertOk();

        $this->assertNotNull($review->json('original_url'), 'A group leader reviews the footage itself.');
        $this->getJson("/api/clips/{$clip->media_id}/download-url")->assertStatus(403, 'Taking footage out is for Broadcast and the people who run the meeting.');
    }

    public function test_a_clip_without_its_files_has_no_links(): void
    {
        $this->actingAsRole('admin');

        // Indexed by the earlier agent: the file never reached the server
        $old = $this->storedClip(['storage_state' => Media::STORAGE_NOT_QUEUED, 'storage_path' => null, 'proxy_path' => null, 'thumbnail_path' => null, 'ingest_state' => Media::LEGACY, 'proxy_state' => Media::PROXY_NOT_NEEDED]);
        $this->getJson("/api/clips/{$old->media_id}/stream-url")->assertOk()
            ->assertJsonPath('proxy_url', null)->assertJsonPath('original_url', null)->assertJsonPath('thumb_url', null);

        // Stored a moment ago: the preview is still being made
        $fresh = $this->storedClip(['proxy_state' => Media::PROXY_PENDING]);
        $this->getJson("/api/clips/{$fresh->media_id}/stream-url")->assertOk()
            ->assertJsonPath('proxy_url', null)->assertJsonPath('proxy_state', 'pending');
        $this->assertNotNull($this->getJson("/api/clips/{$fresh->media_id}/stream-url")->json('thumb_url'));

        // The record says there is a preview, but the file is gone
        $lost = $this->storedClip();
        unlink($this->root . '/proxies/' . $lost->proxy_path);
        $this->getJson("/api/clips/{$lost->media_id}/stream-url")->assertOk()->assertJsonPath('proxy_url', null);
    }

    public function test_a_link_hands_the_file_to_nginx_for_the_clip_it_was_made_for(): void
    {
        $this->actingAsRole('admin');
        $clip = $this->storedClip();
        $links = $this->getJson("/api/clips/{$clip->media_id}/stream-url")->json();

        $this->get($links['proxy_url'])->assertOk()
            ->assertHeader('X-Accel-Redirect', '/gate1-files/proxies/' . $clip->proxy_path)
            ->assertHeader('Content-Type', 'video/mp4');

        $this->get($links['original_url'])->assertOk()
            ->assertHeader('X-Accel-Redirect', '/gate1-files/masters/' . $clip->storage_path);

        $this->get($links['thumb_url'])->assertOk()
            ->assertHeader('X-Accel-Redirect', '/gate1-files/thumbs/' . $clip->thumbnail_path)
            ->assertHeader('Content-Type', 'image/jpeg');
    }

    public function test_without_nginx_the_server_sends_the_file_itself(): void
    {
        config(['gate1.media.x_accel_prefix' => '']);

        $this->actingAsRole('admin');
        $clip = $this->storedClip();
        $links = $this->getJson("/api/clips/{$clip->media_id}/stream-url")->json();

        $file = $this->get($links['original_url']);

        $file->assertOk()
            ->assertHeader('Content-Type', 'video/mp4')
            ->assertHeaderMissing('X-Accel-Redirect');

        $this->assertSame(self::ORIGINAL, file_get_contents($file->baseResponse->getFile()->getPathname()));

        // A video tag asks for pieces
        $this->get($links['original_url'], ['Range' => 'bytes=0-3'])->assertStatus(206);
    }

    public function test_a_link_cannot_be_made_up_changed_or_kept(): void
    {
        $this->actingAsRole('admin');
        $clip = $this->storedClip();
        $links = $this->getJson("/api/clips/{$clip->media_id}/stream-url")->json();

        $base = "/api/clips/{$clip->media_id}/file/";

        // Without a signature
        $this->get($base . 'proxy')->assertStatus(403);
        $this->getJson($base . 'proxy')->assertStatus(403);

        // With a changed kind of file, a changed clip, or a made-up signature
        $query = parse_url($links['proxy_url'], PHP_URL_QUERY);
        $this->get($base . 'original?' . $query)->assertStatus(403);
        $this->get("/api/clips/MED-SOMEONE1/file/proxy?" . $query)->assertStatus(403);
        $this->get($base . 'proxy?expires=9999999999&signature=' . str_repeat('a', 40))->assertStatus(403);

        // After ten minutes
        $this->travel(11)->minutes();
        $this->get($links['proxy_url'])->assertStatus(403);

        // A kind of file that does not exist
        $this->travelBack();
        $this->get($base . 'secret?' . $query)->assertStatus(403);
    }

    public function test_the_playback_source_keeps_its_path_and_answers_with_the_new_fields(): void
    {
        $this->actingAsRole('admin');
        $ready = $this->storedClip();
        $old = $this->storedClip(['storage_state' => Media::STORAGE_NOT_QUEUED, 'storage_path' => null, 'ingest_state' => Media::LEGACY, 'proxy_state' => Media::PROXY_NOT_NEEDED]);
        $broken = $this->storedClip(['proxy_state' => Media::PROXY_FAILED]);
        $pending = $this->storedClip(['proxy_state' => Media::PROXY_PENDING]);

        $readyAnswer = $this->getJson("/api/media/{$ready->media_id}/playback-source")->assertOk();
        $readyAnswer->assertJsonPath('source.type', 'server_proxy')
            ->assertJsonPath('source.available', true)
            ->assertJsonPath('proxy_state', 'ready');
        $this->assertSame($readyAnswer->json('proxy_url'), $readyAnswer->json('source.url'), 'The players read "source"; it is the preview link.');

        $this->getJson("/api/media/{$old->media_id}/playback-source")->assertOk()
            ->assertJsonPath('source.type', 'offline')
            ->assertJsonPath('source.available', false)
            ->assertJsonPath('source.label', "Only on the editor's machine");

        $this->getJson("/api/media/{$broken->media_id}/playback-source")->assertOk()
            ->assertJsonPath('source.type', 'failed')
            ->assertJsonPath('source.available', false);

        $this->getJson("/api/media/{$pending->media_id}/playback-source")->assertOk()
            ->assertJsonPath('source.type', 'preparing')
            ->assertJsonPath('source.available', false);
    }

    public function test_a_download_link_comes_with_what_the_download_is_checked_against(): void
    {
        $this->actingAsRole('broadcast');
        $clip = $this->storedClip();

        $this->getJson("/api/clips/{$clip->media_id}/download-url")
            ->assertOk()
            ->assertJsonPath('filename', 'MARY_WANJIKU_34_ASTHMA_NAIROBI__' . $clip->clip_tag . '.mp4')
            ->assertJsonPath('size_bytes', strlen(self::ORIGINAL))
            ->assertJsonPath('sha256', hash('sha256', self::ORIGINAL));

        $this->assertSame(600.0, round(now()->floatDiffInSeconds(\Carbon\Carbon::parse($this->getJson("/api/clips/{$clip->media_id}/download-url")->json('expires_at')))));

        $this->assertSame(2, AuditLog::where('action', 'media.download_url')->where('target_id', $clip->id)->count(), 'Each link asked for is recorded.');

        $this->actingAsRole('admin');

        $this->getJson("/api/clips/MED-UNKNOWN/download-url")->assertStatus(404);
        $this->getJson("/api/clips/{$this->storedClip(['storage_state' => Media::STORAGE_UPLOADING])->media_id}/download-url")
            ->assertStatus(409)
            ->assertJsonPath('error', 'not_stored');
    }

    public function test_files_are_not_counted_against_the_request_limit(): void
    {
        $limiter = app(RateLimiter::class)->limiter('api');

        $file = Request::create('/api/clips/MED-1/file/proxy', 'GET');
        $other = Request::create('/api/clips/MED-1/stream-url', 'GET');

        $this->assertSame(PHP_INT_MAX, $limiter($file)->maxAttempts, 'A video tag asks for many ranges.');
        $this->assertSame(240, $limiter($other)->maxAttempts);
    }

    /** A clip stored with its preview and its picture, as the upload and the media job leave it. */
    private function storedClip(array $extra = [], ?User $editor = null): Media
    {
        $editor ??= $this->userWithRoles('editor');
        $event = Event::first() ?? Event::create([
            'name' => 'Meeting', 'code' => self::MEETING, 'start_date' => today(),
            'created_by' => $editor->id, 'status' => 'active',
        ]);

        $mediaId = 'MED-' . Str::random(8);
        $tag = substr($mediaId, 4);

        $this->writeFile($this->root . '/masters/' . self::MEETING . "/{$editor->id}/{$mediaId}.mp4", self::ORIGINAL);
        $this->writeFile($this->root . '/proxies/' . self::MEETING . "/{$mediaId}.mp4", 'THE PREVIEW');
        $this->writeFile($this->root . '/thumbs/' . "{$mediaId}.jpg", 'THE PICTURE');

        return Media::create(array_replace([
            'media_id' => $mediaId,
            'clip_tag' => $tag,
            'filename' => 'MARY_WANJIKU_34_ASTHMA_NAIROBI__' . $tag . '.mp4',
            'original_filename' => 'FILE0001.MP4',
            'file_path' => 'D:/Gate1/x.mp4',
            'display_filename' => 'MARY_WANJIKU_34_ASTHMA_NAIROBI__' . $tag . '.mp4',
            'size_bytes' => strlen(self::ORIGINAL),
            'event_id' => $event->id,
            'editor_id' => $editor->id,
            'status' => 'synced',
            'ingest_state' => Media::INGEST_LOCAL_VERIFIED,
            'tag_status' => Media::TAG_TAGGED,
            'storage_state' => Media::STORAGE_STORED,
            'storage_path' => self::MEETING . "/{$editor->id}/{$mediaId}.mp4",
            'storage_sha256' => hash('sha256', self::ORIGINAL),
            'storage_bytes' => strlen(self::ORIGINAL),
            'storage_verified_at' => now(),
            'proxy_state' => Media::PROXY_READY,
            'proxy_path' => self::MEETING . "/{$mediaId}.mp4",
            'thumbnail_path' => "{$mediaId}.jpg",
        ], $extra));
    }

    private function writeFile(string $path, string $content): void
    {
        if (! is_dir(dirname($path)) && ! mkdir(dirname($path), 0775, true) && ! is_dir(dirname($path))) {
            throw new RuntimeException('Could not create the folder of ' . $path);
        }

        file_put_contents($path, $content);
    }
}
