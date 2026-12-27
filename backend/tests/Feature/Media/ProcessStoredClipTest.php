<?php

namespace Tests\Feature\Media;

use App\Jobs\ProcessStoredClip;
use App\Models\Event;
use App\Models\Media;
use App\Models\SystemSetting;
use App\Models\User;
use App\Services\FfmpegService;
use App\Services\MediaStorageService;
use Illuminate\Filesystem\Filesystem;
use Illuminate\Support\Str;
use RuntimeException;
use Symfony\Component\Process\Process;
use Tests\ApiTestCase;

/**
 * What happens to a clip once it is stored: the server reads it, takes a
 * picture out of it for the lists, and makes the preview everyone watches.
 *
 * Runs the real ffmpeg, on a two-second clip the test makes itself. No real
 * footage is involved.
 */
class ProcessStoredClipTest extends ApiTestCase
{
    private const MEETING = '2027-01-NAIROBI';

    private string $root;

    private User $editor;

    protected function setUp(): void
    {
        parent::setUp();

        $this->root = sys_get_temp_dir() . '/gate1-media-' . Str::random(8);
        config([
            'gate1.media.masters_path' => $this->root . '/masters',
            'gate1.media.landing_path' => $this->root . '/landing',
            'gate1.media.proxies_path' => $this->root . '/proxies',
            'gate1.media.thumbs_path' => $this->root . '/thumbs',
            'gate1.media.ffmpeg_dir' => '',
        ]);

        $this->editor = $this->actingAsRole('editor');
    }

    protected function tearDown(): void
    {
        if (is_dir($this->root)) {
            (new Filesystem)->deleteDirectory($this->root);
        }

        parent::tearDown();
    }

    public function test_a_stored_clip_is_read_pictured_and_made_into_a_preview(): void
    {
        $path = self::MEETING . '/' . $this->editor->id . '/CLIP__A1B2C3D4.mp4';
        $this->makeClip($this->root . '/masters/' . $path);
        $clip = $this->storedClip($path);

        ProcessStoredClip::dispatchSync($clip->id);

        $clip = $clip->fresh();

        $this->assertSame(Media::PROXY_READY, $clip->proxy_state);
        $this->assertSame(2, $clip->duration_seconds);
        $this->assertSame(320, $clip->width);
        $this->assertSame(240, $clip->height);
        $this->assertSame('h264', $clip->codec);
        $this->assertSame('mp4', $clip->container);

        $this->assertSame($clip->media_id . '.jpg', $clip->thumbnail_path);
        $this->assertFileExists($this->root . '/thumbs/' . $clip->media_id . '.jpg');

        $this->assertSame(self::MEETING . '/' . $clip->media_id . '.mp4', $clip->proxy_path);
        $this->assertFileExists($this->root . '/proxies/' . $clip->proxy_path);

        // The preview is a film any browser plays
        $preview = (new FfmpegService)->probe($this->root . '/proxies/' . $clip->proxy_path);
        $this->assertSame('h264', $preview['codec']);
        $this->assertSame('mp4', $preview['container']);
        $this->assertSame(240, $preview['height'], 'A clip lower than the setting stays as it is.');
        $this->assertSame(320, $preview['width']);
        $this->assertSame(2, $preview['duration_seconds']);
    }

    public function test_running_again_leaves_a_clip_with_its_preview_alone(): void
    {
        $path = self::MEETING . '/' . $this->editor->id . '/CLIP__A1B2C3D4.mp4';
        $this->makeClip($this->root . '/masters/' . $path);
        $clip = $this->storedClip($path);

        ProcessStoredClip::dispatchSync($clip->id);

        $preview = $this->root . '/proxies/' . $clip->fresh()->proxy_path;
        $made = filemtime($preview);

        ProcessStoredClip::dispatchSync($clip->id);

        // Making it again would cost the server an hour for nothing
        $this->assertSame($made, filemtime($preview));
        $this->assertSame(Media::PROXY_READY, $clip->fresh()->proxy_state);
    }

    public function test_a_clip_that_failed_once_is_made_when_the_work_runs_again(): void
    {
        $path = self::MEETING . '/' . $this->editor->id . '/CLIP__A1B2C3D4.mp4';
        $this->makeClip($this->root . '/masters/' . $path);
        $clip = $this->storedClip($path, ['proxy_state' => Media::PROXY_FAILED]);

        ProcessStoredClip::dispatchSync($clip->id);

        $this->assertSame(Media::PROXY_READY, $clip->fresh()->proxy_state);
    }

    public function test_with_previews_switched_off_the_clip_is_read_and_pictured_all_the_same(): void
    {
        SystemSetting::set('proxy.enabled', 'false', 'boolean', 'proxy');

        $path = self::MEETING . '/' . $this->editor->id . '/CLIP__A1B2C3D4.mp4';
        $this->makeClip($this->root . '/masters/' . $path);
        $clip = $this->storedClip($path);

        ProcessStoredClip::dispatchSync($clip->id);

        $clip = $clip->fresh();
        $this->assertSame(Media::PROXY_NOT_NEEDED, $clip->proxy_state);
        $this->assertNull($clip->proxy_path);
        $this->assertSame(320, $clip->width);
        $this->assertSame($clip->media_id . '.jpg', $clip->thumbnail_path);
        $this->assertDirectoryDoesNotExist($this->root . '/proxies');
    }

    public function test_a_file_that_is_not_a_clip_is_marked_failed_without_being_tried_again(): void
    {
        $path = self::MEETING . '/' . $this->editor->id . '/NOT_A_CLIP.mp4';
        $this->writeFile($this->root . '/masters/' . $path, 'these are not moving pictures');
        $clip = $this->storedClip($path);

        // Nothing is thrown: a second attempt could not change the file
        ProcessStoredClip::dispatchSync($clip->id);

        $this->assertSame(Media::PROXY_FAILED, $clip->fresh()->proxy_state);
        $this->assertSame(Media::STORAGE_STORED, $clip->fresh()->storage_state, 'The clip itself is safe.');
        $this->assertNull($clip->fresh()->thumbnail_path);
    }

    public function test_without_ffmpeg_the_attempt_fails_and_the_clip_is_marked_after_the_last_one(): void
    {
        $path = self::MEETING . '/' . $this->editor->id . '/CLIP__A1B2C3D4.mp4';
        $this->makeClip($this->root . '/masters/' . $path);
        $clip = $this->storedClip($path);
        $other = $this->storedClip(self::MEETING . '/' . $this->editor->id . '/OTHER__E5F6A7B8.mp4', ['proxy_state' => Media::PROXY_PENDING]);

        config(['gate1.media.ffmpeg_dir' => $this->root . '/no-ffmpeg-here']);
        $job = new ProcessStoredClip($clip->id);

        try {
            $job->handle(app(MediaStorageService::class), app(FfmpegService::class));
            $this->fail('The job must fail while ffmpeg is missing, so that it is tried again once ffmpeg is there.');
        } catch (RuntimeException $e) {
            $this->assertStringContainsString('ffmpeg is not installed', $e->getMessage());
        }

        // What the queue does after the last attempt
        $job->failed(new RuntimeException('last attempt'));

        $this->assertSame(Media::PROXY_FAILED, $clip->fresh()->proxy_state);
        $this->assertSame(Media::PROXY_PENDING, $other->fresh()->proxy_state, 'No other clip is touched.');
    }

    public function test_a_clip_whose_file_is_gone_from_the_server_fails(): void
    {
        $clip = $this->storedClip(self::MEETING . '/' . $this->editor->id . '/GONE.mp4');

        $this->expectException(RuntimeException::class);
        $this->expectExceptionMessage('is missing');

        ProcessStoredClip::dispatchSync($clip->id);
    }

    public function test_a_clip_that_is_not_stored_is_left_alone(): void
    {
        $clip = $this->storedClip(self::MEETING . '/' . $this->editor->id . '/STILL-UPLOADING.mp4', ['storage_state' => Media::STORAGE_UPLOADING]);

        ProcessStoredClip::dispatchSync($clip->id);

        $this->assertSame(Media::PROXY_PENDING, $clip->fresh()->proxy_state);
    }

    /** Makes a two-second clip with ffmpeg's own test picture and tone. */
    private function makeClip(string $path): void
    {
        $this->writeFile($path, '');

        $process = Process::fromShellCommandline(
            'ffmpeg -hide_banner -loglevel error -f lavfi -i testsrc=duration=2:size=320x240:rate=10'
            . ' -f lavfi -i sine=frequency=440:duration=2 -c:v libx264 -pix_fmt yuv420p -c:a aac -y "$TARGET"',
            null,
            ['TARGET' => $path],
        );
        $process->run();

        $this->assertTrue($process->isSuccessful(), 'ffmpeg could not make the test clip: ' . $process->getErrorOutput());
    }

    private function writeFile(string $path, string $content): void
    {
        if (! is_dir(dirname($path)) && ! mkdir(dirname($path), 0775, true) && ! is_dir(dirname($path))) {
            throw new RuntimeException('Could not create the folder of ' . $path);
        }

        file_put_contents($path, $content);
    }

    /** A clip as the upload leaves it: stored and verified, waiting for its preview. */
    private function storedClip(string $storedPath, array $extra = []): Media
    {
        $event = Event::first() ?? Event::create([
            'name' => 'Meeting', 'code' => self::MEETING, 'start_date' => today(),
            'created_by' => $this->editor->id, 'status' => 'active',
        ]);

        $mediaId = 'MED-' . Str::random(8);

        return Media::create(array_replace([
            'media_id' => $mediaId,
            'clip_tag' => substr($mediaId, 4),
            'filename' => 'CLIP__' . substr($mediaId, 4) . '.mp4',
            'original_filename' => 'FILE0001.MP4',
            'file_path' => 'D:/Gate1/CLIP.mp4',
            'display_filename' => 'CLIP__' . substr($mediaId, 4) . '.mp4',
            'size_bytes' => 1000,
            'event_id' => $event->id,
            'editor_id' => $this->editor->id,
            'status' => 'synced',
            'ingest_state' => Media::INGEST_LOCAL_VERIFIED,
            'tag_status' => Media::TAG_TAGGED,
            'storage_state' => Media::STORAGE_STORED,
            'storage_path' => $storedPath,
            'storage_sha256' => hash('sha256', 'the file'),
            'storage_bytes' => 1000,
            'storage_verified_at' => now(),
        ], $extra));
    }
}
