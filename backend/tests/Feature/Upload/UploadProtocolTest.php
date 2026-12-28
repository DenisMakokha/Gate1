<?php

namespace Tests\Feature\Upload;

use App\Models\Agent;
use App\Models\AuditLog;
use App\Models\Event;
use App\Models\Media;
use App\Models\MediaUpload;
use App\Models\SystemSetting;
use App\Jobs\ProcessStoredClip;
use App\Models\User;
use App\Services\MediaStorageService;
use App\Services\UploadService;
use App\Support\UploadPolicy;
use Carbon\Carbon;
use Illuminate\Cache\RateLimiter;
use Illuminate\Http\Request;
use Illuminate\Filesystem\Filesystem;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Queue;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use Tests\ApiTestCase;

/**
 * The upload of a renamed clip from an editor's device to the server, in
 * pieces that can stop and continue. docs/upgrade/03-api.md, section 6.
 *
 * Files are written to a folder that exists only for the test.
 */
class UploadProtocolTest extends ApiTestCase
{
    /** One chunk, with the smallest chunk size the settings allow (1 MB). */
    private const CHUNK = 1048576;

    private string $root;

    private User $editor;

    private Agent $device;

    protected function setUp(): void
    {
        parent::setUp();

        $this->root = sys_get_temp_dir() . '/gate1-upload-' . Str::random(8);
        config([
            'gate1.media.masters_path' => $this->root . '/masters',
            'gate1.media.landing_path' => $this->root . '/landing',
        ]);

        $this->editor = $this->actingAsRole('editor');
        $this->device = $this->enrolledDevice($this->editor);

        SystemSetting::set('upload.chunk_mb', '1', 'integer', 'upload');

        // The work on a stored clip runs on its own queue; tests/Feature/Media/ProcessStoredClipTest.php covers it
        Queue::fake();
    }

    protected function tearDown(): void
    {
        Carbon::setTestNow();

        if (is_dir($this->root)) {
            (new Filesystem)->deleteDirectory($this->root);
        }

        parent::tearDown();
    }

    public function test_a_clip_kept_without_a_name_is_stored_under_the_meetings_untagged_folder_by_its_camera_name(): void
    {
        $content = 'KEPT-' . str_repeat('k', self::CHUNK - 4) . 'THE-END';
        // No name was ever given: what the camera called the file is all there is
        $clip = $this->clip($content, ['tag_status' => Media::TAG_UNTAGGED, 'tagged_at' => null, 'display_filename' => null, 'filename' => 'FILE0001.MP4', 'original_filename' => 'FILE0001.MP4']);

        $this->uploadFully($clip, $content)
            ->assertOk()
            ->assertJsonPath('storage_state', 'stored')
            ->assertJsonPath('storage_path', '2027-01-NAIROBI/untagged/FILE0001.mp4');

        $this->assertSame($content, file_get_contents($this->root . '/masters/2027-01-NAIROBI/untagged/FILE0001.mp4'));

        // Every card has a FILE0001: a second one is kept beside the first, never over it
        $twin = $this->clip(strrev($content), ['tag_status' => Media::TAG_UNTAGGED, 'tagged_at' => null, 'display_filename' => null, 'filename' => 'FILE0001.MP4', 'original_filename' => 'FILE0001.MP4']);

        $this->uploadFully($twin, strrev($content))->assertOk()->assertJsonPath('storage_path', '2027-01-NAIROBI/untagged/FILE0001--2.mp4');
        $this->assertSame($content, file_get_contents($this->root . '/masters/2027-01-NAIROBI/untagged/FILE0001.mp4'), 'the first is as it was');

        // A clip that is neither named nor kept is still refused
        $pending = $this->clip('PENDING', ['tag_status' => Media::TAG_PENDING, 'tagged_at' => null, 'display_filename' => null]);

        $this->initiate($pending, hash('sha256', 'PENDING'))->assertStatus(409)->assertJsonPath('error', 'clip_not_tagged');
    }

    public function test_a_clip_arrives_in_chunks_and_is_stored_under_its_final_name(): void
    {
        $content = 'FIRST-' . str_repeat('a', self::CHUNK - 10) . 'THE-END';
        $clip = $this->clip($content);
        $hash = hash('sha256', $content);

        $init = $this->initiate($clip, $hash);
        $init->assertCreated()
            ->assertJsonPath('media_id', $clip->media_id)
            ->assertJsonPath('offset', 0)
            ->assertJsonPath('chunk_bytes', self::CHUNK)
            ->assertJsonPath('waiting', null);
        $token = $init->json('token');

        $this->assertSame(48, strlen($token), 'The token is a long random string.');
        $this->assertSame(hash('sha256', $token), DB::table('media_uploads')->value('token'), 'Only a hash of the token is kept.');
        $this->assertSame(Media::STORAGE_QUEUED, $clip->fresh()->storage_state);
        $this->assertSame($hash, $clip->fresh()->checksum, 'The hash the file must have is kept with the clip.');
        $this->assertSame(MediaUpload::INITIALIZED, MediaUpload::first()->state);

        $first = substr($content, 0, self::CHUNK);
        $second = substr($content, self::CHUNK);

        $this->sendChunk($clip, $token, 0, $first)->assertOk()->assertJsonPath('offset', self::CHUNK);
        $this->sendChunk($clip, $token, self::CHUNK, $second)->assertOk()->assertJsonPath('offset', strlen($content));

        $this->assertSame($content, file_get_contents($this->partOf($clip)));
        $this->assertSame(Media::STORAGE_UPLOADING, $clip->fresh()->storage_state);

        $this->complete($clip, $token)
            ->assertOk()
            ->assertJsonPath('storage_state', 'stored')
            ->assertJsonPath('duplicate_of', null)
            ->assertJsonPath('sha256', $hash)
            ->assertJsonPath('size_bytes', strlen($content))
            ->assertJsonPath('storage_path', '2027-01-NAIROBI/' . $this->editor->id . '/MARY_WANJIKU_34_ASTHMA_NAIROBI__' . $clip->clip_tag . '.mp4');

        $master = $this->root . '/masters/2027-01-NAIROBI/' . $this->editor->id . '/MARY_WANJIKU_34_ASTHMA_NAIROBI__' . $clip->clip_tag . '.mp4';
        $this->assertSame($content, file_get_contents($master));
        $this->assertSame([], glob($this->root . '/landing/*.part'), 'The part file is gone once the clip is stored.');

        $clip = $clip->fresh();
        $this->assertSame(Media::STORAGE_STORED, $clip->storage_state);
        $this->assertSame($hash, $clip->storage_sha256);
        $this->assertSame(strlen($content), (int) $clip->storage_bytes);
        $this->assertNotNull($clip->storage_verified_at);
        $this->assertSame(MediaUpload::COMPLETED, $clip->upload->state);

        $this->assertSame(1, AuditLog::where('action', 'media.upload_completed')->where('target_id', $clip->id)->count());
    }

    public function test_storing_a_clip_starts_its_preview_on_the_media_queue(): void
    {
        $clip = $this->clip('the file');

        $this->uploadFully($clip, 'the file')->assertOk();

        Queue::assertPushed(ProcessStoredClip::class, 1);
        Queue::assertPushed(ProcessStoredClip::class, fn (ProcessStoredClip $job) => $job->mediaId === $clip->id && $job->queue === 'media');
    }

    public function test_only_a_renamed_clip_is_uploaded(): void
    {
        $content = 'the file';
        $hash = hash('sha256', $content);

        $undecided = $this->clip($content, ['tag_status' => Media::TAG_PENDING, 'tagged_at' => null]);
        $this->initiate($undecided, $hash)->assertStatus(409)->assertJsonPath('error', 'clip_not_tagged');

        $discarded = $this->clip($content, ['tag_status' => Media::TAG_DISCARDED, 'tagged_at' => null, 'discard_reason' => 'out of focus']);
        $this->initiate($discarded, $hash)->assertStatus(409)->assertJsonPath('error', 'clip_discarded');

        $old = $this->clip($content, ['ingest_state' => Media::LEGACY]);
        $this->initiate($old, $hash)->assertStatus(409)->assertJsonPath('error', 'clip_not_tagged');

        $this->assertSame(0, MediaUpload::count());
        $this->assertDirectoryDoesNotExist($this->root . '/landing');
    }

    public function test_another_persons_clip_is_refused(): void
    {
        $someoneElse = $this->userWithRoles('editor');
        $clip = $this->clip('the file', [], $someoneElse);

        $this->initiate($clip, hash('sha256', 'the file'))->assertStatus(403)->assertJsonPath('error', 'not_your_clip');

        $this->assertSame(0, MediaUpload::count());
    }

    public function test_a_hash_that_is_not_a_sha256_is_refused(): void
    {
        $clip = $this->clip('the file');

        $this->initiate($clip, 'abc123')->assertStatus(422)->assertJsonValidationErrors('sha256');
        $this->postJson($this->url($clip, 'init'), ['size_bytes' => 0, 'sha256' => str_repeat('a', 64)], $this->headers($this->device))->assertStatus(422)->assertJsonValidationErrors('size_bytes');

        $this->assertSame(0, MediaUpload::count());
    }

    public function test_asking_again_continues_the_upload_where_it_was(): void
    {
        $content = str_repeat('x', self::CHUNK + 500);
        $clip = $this->clip($content);
        $hash = hash('sha256', $content);

        $first = $this->initiate($clip, $hash)->json();
        $this->sendChunk($clip, $first['token'], 0, substr($content, 0, self::CHUNK))->assertOk();

        // A device that starts again has lost the token and asks once more
        $again = $this->initiate($clip, $hash)->assertCreated()->json();

        $this->assertSame($first['upload_id'], $again['upload_id']);
        $this->assertSame(self::CHUNK, $again['offset']);
        $this->assertNotSame($first['token'], $again['token']);
        $this->assertSame(1, MediaUpload::count());

        $this->sendChunk($clip, $first['token'], self::CHUNK, 'nope')->assertStatus(403)->assertJsonPath('error', 'upload_token_rejected');
        $this->sendChunk($clip, $again['token'], self::CHUNK, substr($content, self::CHUNK))->assertOk();

        $this->complete($clip, $again['token'])->assertOk()->assertJsonPath('storage_state', 'stored');
    }

    public function test_a_file_that_changed_since_its_copy_was_verified_is_refused(): void
    {
        $clip = $this->clip('the file');

        $this->initiate($clip, str_repeat('a', 64))->assertCreated();

        // The file on the device no longer has the hash it had when it was verified
        $this->initiate($clip, str_repeat('b', 64))->assertStatus(409)->assertJsonPath('error', 'file_changed_since_copy');
    }

    public function test_asking_again_after_giving_up_starts_a_new_upload(): void
    {
        $content = 'first' . str_repeat('x', self::CHUNK - 5) . 'rest';
        $clip = $this->clip($content);
        $hash = hash('sha256', $content);

        $first = $this->initiate($clip, $hash)->json();
        $this->sendChunk($clip, $first['token'], 0, substr($content, 0, self::CHUNK))->assertOk();
        $this->cancel($clip, $first['token'])->assertOk()->assertJsonPath('storage_state', 'queued');

        $this->assertSame(MediaUpload::CANCELLED, MediaUpload::first()->state);
        $this->assertSame([], glob($this->root . '/landing/*.part'));
        $this->assertSame(Media::STORAGE_QUEUED, $clip->fresh()->storage_state);

        $second = $this->initiate($clip, $hash)->assertCreated()->json();

        $this->assertNotSame($first['upload_id'], $second['upload_id']);
        $this->assertSame(0, $second['offset']);

        $this->sendChunk($clip, $first['token'], 0, $content)->assertStatus(403)->assertJsonPath('error', 'upload_token_rejected');
        $this->assertSame([], glob($this->root . '/landing/*.part'), 'The new upload has no bytes yet.');
    }

    public function test_a_clip_whose_file_is_already_stored_is_not_uploaded_again(): void
    {
        $content = 'the very same bytes';
        $this->uploadFully($this->clip($content, ['display_filename' => 'MARY_WANJIKU_34_ASTHMA_NAIROBI__11111111.mp4']), $content);

        // The same footage, copied again under another clip
        $twin = $this->clip($content, ['display_filename' => 'SAME_FOOTAGE__22222222.mp4']);
        $first = Media::where('storage_state', 'stored')->first();

        $this->initiate($twin, hash('sha256', $content))
            ->assertOk()
            ->assertJsonPath('duplicate_of', $first->media_id)
            ->assertJsonPath('storage_state', 'stored');

        $this->assertSame($first->storage_path, $twin->fresh()->storage_path);
        $this->assertSame(Media::STORAGE_STORED, $twin->fresh()->storage_state);
        $this->assertSame(1, MediaUpload::count(), 'Nothing was uploaded for the second clip.');
        $this->assertSame(1, AuditLog::where('action', 'media.upload_skipped_duplicate')->count());
    }

    public function test_a_stored_clip_answers_stored_when_asked_again(): void
    {
        $content = 'the file';
        $clip = $this->clip($content);
        $hash = hash('sha256', $content);

        $init = $this->initiate($clip, $hash)->json();
        $this->sendChunk($clip, $init['token'], 0, $content)->assertOk();

        // The answer to the first call was lost, so the device asks again
        $this->complete($clip, $init['token'])->assertOk()->assertJsonPath('storage_state', 'stored');
        $this->complete($clip, $init['token'])->assertOk()->assertJsonPath('storage_state', 'stored');
        $this->assertSame(1, AuditLog::where('action', 'media.upload_completed')->count());

        $this->initiate($clip, $hash)->assertOk()->assertJsonPath('duplicate_of', $clip->media_id);
        $this->assertSame(1, MediaUpload::count());
    }

    public function test_a_chunk_with_the_wrong_token_is_refused(): void
    {
        $clip = $this->clip('the file');
        $this->initiate($clip, hash('sha256', 'the file'))->assertCreated();

        $this->sendChunk($clip, 'not-the-token', 0, 'the file')->assertStatus(403)->assertJsonPath('error', 'upload_token_rejected');
        $this->complete($clip, 'not-the-token')->assertStatus(403)->assertJsonPath('error', 'upload_token_rejected');
        $this->cancel($clip, 'not-the-token')->assertStatus(403)->assertJsonPath('error', 'upload_token_rejected');

        $this->sendChunk($clip, '', 0, 'the file')->assertStatus(422)->assertJsonPath('error', 'upload_token_missing');
        $this->assertSame([], glob($this->root . '/landing/*.part'));
    }

    public function test_a_chunk_at_the_wrong_offset_is_refused_with_the_servers_offset(): void
    {
        $content = str_repeat('y', self::CHUNK) . 'tail';
        $clip = $this->clip($content);
        $token = $this->initiate($clip, hash('sha256', $content))->json('token');

        $this->sendChunk($clip, $token, 7, 'the file')->assertStatus(409)
            ->assertJsonPath('error', 'offset_mismatch')
            ->assertJsonPath('offset', 0);

        // A chunk sent again because its answer was lost
        $this->sendChunk($clip, $token, 0, substr($content, 0, self::CHUNK))->assertOk();
        $this->sendChunk($clip, $token, 0, substr($content, 0, self::CHUNK))->assertStatus(409)->assertJsonPath('offset', self::CHUNK);
        $this->assertSame(substr($content, 0, self::CHUNK), file_get_contents($this->partOf($clip)), 'Nothing was written twice.');
    }

    public function test_chunks_that_do_not_fit_are_refused(): void
    {
        $content = str_repeat('z', self::CHUNK + 100);
        $clip = $this->clip($content);
        $token = $this->initiate($clip, hash('sha256', $content))->json('token');

        $this->sendChunk($clip, $token, 0, str_repeat('z', self::CHUNK + 1))->assertStatus(422)->assertJsonPath('error', 'chunk_too_large');
        $this->sendChunk($clip, $token, 0, '')->assertStatus(422)->assertJsonPath('error', 'empty_chunk');
        // A whole clip of three bytes cannot take a fourth
        $tiny = $this->clip('abc');
        $this->sendChunk($tiny, $this->initiate($tiny, hash('sha256', 'abc'))->json('token'), 0, 'abcd')->assertStatus(422)->assertJsonPath('error', 'chunk_exceeds_size');
        $this->sendChunk($clip, $token, 0, 'abc', null, ['HTTP_X_UPLOAD_OFFSET' => '-1'])->assertStatus(422)->assertJsonPath('error', 'offset_invalid');

        $this->assertSame([], glob($this->root . '/landing/*.part'));
    }

    public function test_a_file_that_does_not_hash_as_expected_is_rejected(): void
    {
        $clip = $this->clip('the file that was promised');
        $token = $this->initiate($clip, hash('sha256', 'the file that was promised'))->json('token');

        $this->sendChunk($clip, $token, 0, 'THE FILE THAT WAS PROMISED')->assertOk();

        $this->complete($clip, $token)
            ->assertStatus(422)
            ->assertJsonPath('error', 'hash_mismatch');

        $this->assertSame(MediaUpload::FAILED, MediaUpload::first()->state);
        $this->assertSame(Media::STORAGE_FAILED, $clip->fresh()->storage_state);
        $this->assertSame('hash_mismatch', $clip->fresh()->storage_error);
        $this->assertSame([], glob($this->root . '/landing/*.part'));
        $this->assertDirectoryDoesNotExist($this->root . '/masters');
        $this->assertSame(1, AuditLog::where('action', 'media.upload_failed')->count());
    }

    public function test_completing_before_everything_arrived_changes_nothing(): void
    {
        $content = str_repeat('q', self::CHUNK) . 'tail';
        $clip = $this->clip($content);
        $token = $this->initiate($clip, hash('sha256', $content))->json('token');

        $this->sendChunk($clip, $token, 0, substr($content, 0, self::CHUNK))->assertOk();

        $this->complete($clip, $token)
            ->assertStatus(422)
            ->assertJsonPath('error', 'upload_incomplete')
            ->assertJsonPath('offset', self::CHUNK)
            ->assertJsonPath('total_bytes', strlen($content));

        $this->assertSame(MediaUpload::UPLOADING, MediaUpload::first()->state, 'The upload can simply go on.');
        $this->assertFileExists($this->partOf($clip));

        $this->sendChunk($clip, $token, self::CHUNK, 'tail')->assertOk();
        $this->complete($clip, $token)->assertOk()->assertJsonPath('storage_state', 'stored');
    }

    public function test_what_is_on_disk_decides_the_offset(): void
    {
        $content = str_repeat('a', self::CHUNK) . 'tail';
        $clip = $this->clip($content);
        $token = $this->initiate($clip, hash('sha256', $content))->json('token');
        $part = $this->partOf($clip);

        // A request wrote bytes and stopped before it could record them
        $this->sendChunk($clip, $token, 0, substr($content, 0, self::CHUNK))->assertOk();
        file_put_contents($part, 'LEFTOVER', FILE_APPEND);

        $this->sendChunk($clip, $token, self::CHUNK, 'tail')->assertOk();
        $this->assertSame($content, file_get_contents($part), 'The leftover bytes were cut off before writing.');

        // The end of the file was lost, with a power cut or a replaced volume
        file_put_contents($part, substr($content, 0, 100));

        // The device believes it is at the end; it is told where the file really stops
        $this->sendChunk($clip, $token, strlen($content), 'tail')->assertStatus(409)->assertJsonPath('offset', 100);
        $this->assertSame(100, (int) MediaUpload::first()->offset, 'The record now says what is really there.');
    }

    public function test_the_status_call_tells_a_restarted_device_where_to_continue(): void
    {
        $content = str_repeat('b', self::CHUNK) . 'tail';
        $clip = $this->clip($content);
        $init = $this->initiate($clip, hash('sha256', $content))->json();
        $this->sendChunk($clip, $init['token'], 0, substr($content, 0, self::CHUNK))->assertOk();

        $this->getJson($this->url($clip), $this->headers($this->device))
            ->assertOk()
            ->assertJsonPath('upload_id', $init['upload_id'])
            ->assertJsonPath('offset', self::CHUNK)
            ->assertJsonPath('total_bytes', strlen($content))
            ->assertJsonPath('state', 'uploading')
            ->assertJsonPath('waiting', null);
    }

    public function test_uploads_wait_for_a_free_slot_and_are_told_their_place(): void
    {
        SystemSetting::set('upload.slots', '1', 'integer', 'upload');

        $content = str_repeat('c', self::CHUNK);
        $mary = $this->editor;
        $marys = $this->clip($content);
        $marysHash = hash('sha256', $content);
        $marysToken = $this->initiate($marys, $marysHash)->assertCreated()->json('token');
        $this->sendChunk($marys, $marysToken, 0, $content)->assertOk();

        $john = $this->userWithRoles('editor');
        $johnsDevice = $this->enrolledDevice($john);
        $johns = $this->clip($content, [], $john);
        $this->actingAs($john, 'api');

        // Mary's upload is the one place ahead of John's
        $johnsInit = $this->initiate($johns, $marysHash, $johnsDevice)->assertCreated();
        $johnsInit->assertJsonPath('waiting.queue_position', 2)->assertJsonPath('waiting.retry_after', 5);
        $johnsToken = $johnsInit->json('token');

        $this->sendChunk($johns, $johnsToken, 0, $content, $johnsDevice)
            ->assertStatus(429)
            ->assertJsonPath('error', 'upload_busy')
            ->assertJsonPath('reason', 'no_slot')
            ->assertJsonPath('queue_position', 2)
            ->assertJsonPath('retry_after', 5);

        // Mary's slot is free once her clip is stored
        $this->actingAs($mary, 'api');
        $this->complete($marys, $marysToken)->assertOk();
        $this->actingAs($john, 'api');

        $this->sendChunk($johns, $johnsToken, 0, $content, $johnsDevice)->assertOk();
    }

    public function test_one_device_cannot_take_more_than_its_share_of_the_slots(): void
    {
        SystemSetting::set('upload.parallel_per_editor', '1', 'integer', 'upload');

        $content = str_repeat('d', self::CHUNK);
        $first = $this->clip($content);
        $second = $this->clip($content, ['display_filename' => 'JOHN_OTIENO_61_HYPERTENSION_KISUMU__33333333.mp4']);
        $hash = hash('sha256', $content);

        $this->sendChunk($first, $this->initiate($first, $hash)->json('token'), 0, $content)->assertOk();

        $secondToken = $this->initiate($second, $hash)->json('token');
        $this->sendChunk($second, $secondToken, 0, $content)->assertStatus(429)->assertJsonPath('reason', 'no_slot');
    }

    public function test_a_device_that_sends_faster_than_it_may_is_held_back(): void
    {
        SystemSetting::set('upload.per_editor_mb_s', '1', 'integer', 'upload');

        // One megabyte a second, with two megabytes of room: two chunks go out at once, the third waits
        $content = str_repeat('e', 3 * self::CHUNK);
        $clip = $this->clip($content);
        $token = $this->initiate($clip, hash('sha256', $content))->json('token');

        $this->sendChunk($clip, $token, 0, substr($content, 0, self::CHUNK))->assertOk();
        $this->sendChunk($clip, $token, self::CHUNK, substr($content, self::CHUNK, self::CHUNK))->assertOk();

        $this->sendChunk($clip, $token, 2 * self::CHUNK, substr($content, 2 * self::CHUNK, self::CHUNK))
            ->assertStatus(429)
            ->assertJsonPath('reason', 'bandwidth');

        $this->travel(2)->seconds();

        $this->sendChunk($clip, $token, 2 * self::CHUNK, substr($content, 2 * self::CHUNK, self::CHUNK))->assertOk();

        // 0 lifts the limit altogether: another clip goes out three chunks at once
        SystemSetting::set('upload.per_editor_mb_s', '0', 'integer', 'upload');
        $free = $this->clip($content, ['display_filename' => 'JOHN_OTIENO_61_HYPERTENSION_KISUMU__55555555.mp4']);
        $freeToken = $this->initiate($free, hash('sha256', $content))->json('token');

        foreach ([0, 1, 2] as $index) {
            $this->sendChunk($free, $freeToken, $index * self::CHUNK, substr($content, $index * self::CHUNK, self::CHUNK))->assertOk();
        }
    }

    public function test_when_the_storage_cannot_be_written_the_device_is_told_to_wait(): void
    {
        // A folder path that can never be a folder: a file is in the way
        $this->makeFolder($this->root);
        touch($this->root . '/blocked');
        config(['gate1.media.landing_path' => $this->root . '/blocked/landing']);

        $clip = $this->clip('the file');

        $this->initiate($clip, hash('sha256', 'the file'))
            ->assertStatus(503)
            ->assertJsonPath('error', 'storage_unavailable')
            ->assertJsonPath('retry_after', 120);

        $this->assertSame(Media::STORAGE_NOT_QUEUED, $clip->fresh()->storage_state);
        $this->assertSame(0, MediaUpload::count());
    }

    public function test_the_sweeper_removes_what_stopped_and_finishes_what_was_left(): void
    {
        $content = str_repeat('f', self::CHUNK) . 'tail';
        $hash = hash('sha256', $content);

        // An upload that stopped a day ago
        $stopped = $this->clip($content, ['display_filename' => 'A__11111111.mp4']);
        $this->sendChunk($stopped, $this->initiate($stopped, $hash)->json('token'), 0, substr($content, 0, self::CHUNK))->assertOk();
        $stoppedPart = $this->partOf($stopped);
        $this->assertFileExists($stoppedPart);

        // An upload whose check was cut short when the server stopped
        $interrupted = $this->clip($content, ['display_filename' => 'B__22222222.mp4']);
        $this->sendInPieces($interrupted, $this->initiate($interrupted, $hash)->json('token'), $content);
        DB::table('media_uploads')->where('media_id', $interrupted->id)->update([
            'state' => MediaUpload::VERIFYING,
            'updated_at' => now()->subMinutes(31),
            'expires_at' => now()->addHours(26),
        ]);

        // A part file that belongs to nothing, from an upload that was replaced
        $this->makeFolder($this->root . '/landing');
        file_put_contents($this->root . '/landing/999999.part', 'nobody');

        $this->travel(25)->hours();

        // An upload that is going on now
        $live = $this->clip($content, ['display_filename' => 'C__33333333.mp4']);
        $liveToken = $this->initiate($live, $hash)->json('token');
        $this->sendChunk($live, $liveToken, 0, substr($content, 0, self::CHUNK))->assertOk();

        $this->artisan('gate1:uploads:sweep')
            ->expectsOutputToContain('Uploads that stopped: 1. Finished: 1. Part files removed: 1.')
            ->assertExitCode(0);

        $this->assertSame(MediaUpload::EXPIRED, $stopped->fresh()->upload->state);
        $this->assertFileDoesNotExist($stoppedPart);
        $this->assertSame(Media::STORAGE_QUEUED, $stopped->fresh()->storage_state, 'Nothing is lost: the clip waits to be asked for again.');

        $this->assertSame(MediaUpload::COMPLETED, $interrupted->fresh()->upload->state);
        $this->assertFileExists($this->root . '/masters/2027-01-NAIROBI/' . $this->editor->id . '/B__22222222.mp4');

        $this->assertSame(MediaUpload::UPLOADING, $live->fresh()->upload->state);
        $this->assertFileExists($this->partOf($live));

        // Running again finds nothing to do
        $this->artisan('gate1:uploads:sweep')->expectsOutputToContain('stopped: 0. Finished: 0. Part files removed: 0.');
    }

    public function test_the_device_must_be_known_and_allowed(): void
    {
        $clip = $this->clip('the file');
        $hash = hash('sha256', 'the file');
        $url = $this->url($clip, 'init');

        $this->postJson($url, ['size_bytes' => 8, 'sha256' => $hash])->assertStatus(403)->assertJsonPath('error', 'device_required');

        $this->postJson($url, ['size_bytes' => 8, 'sha256' => $hash], ['X-Agent-Id' => 'EDT-NOPE'])->assertStatus(403)->assertJsonPath('error', 'device_not_recognised');

        $someoneElses = $this->enrolledDevice($this->userWithRoles('editor'));
        $this->postJson($url, ['size_bytes' => 8, 'sha256' => $hash], ['X-Agent-Id' => $someoneElses->agent_id])
            ->assertStatus(403)
            ->assertJsonPath('error', 'device_not_recognised');

        foreach ([['pending', 'device_pending'], ['revoked', 'device_revoked']] as [$state, $error]) {
            $this->device->fill(['enrollment_state' => $state])->save();

            $this->postJson($url, ['size_bytes' => 8, 'sha256' => $hash], $this->headers($this->device))->assertStatus(403)->assertJsonPath('error', $error);
        }

        $this->assertSame(0, MediaUpload::count());
    }

    public function test_roles_that_do_not_upload_are_refused(): void
    {
        $this->actingAsRole('qa');
        $clip = $this->clip('the file');

        $this->initiate($clip, hash('sha256', 'the file'))->assertStatus(403);
    }

    public function test_another_device_cannot_take_over_an_upload(): void
    {
        $content = 'the file';
        $clip = $this->clip($content);
        $hash = hash('sha256', $content);
        $token = $this->initiate($clip, $hash)->json('token');

        $otherDevice = $this->enrolledDevice($this->editor);

        $this->initiate($clip, $hash, $otherDevice)->assertStatus(409)->assertJsonPath('error', 'upload_in_progress');
        $this->sendChunk($clip, $token, 0, $content, $otherDevice)->assertStatus(409)->assertJsonPath('error', 'upload_in_progress');
        $this->getJson($this->url($clip), $this->headers($otherDevice))->assertStatus(409)->assertJsonPath('error', 'upload_in_progress');
    }

    public function test_a_clip_is_stored_under_a_name_that_cannot_lead_out_of_its_folder(): void
    {
        $content = 'the file';
        $clip = $this->clip($content, [
            'display_filename' => '..\\..\\etc\\passwd',
        ], $this->editor, 'MARY_WANJIKU_34_ASTHMA_NAIROBI.MP4');

        // Only the last part of the name is used, with the ending of the file it came from
        $this->uploadFully($clip, $content)->assertOk()->assertJsonPath('storage_path', '2027-01-NAIROBI/' . $this->editor->id . '/passwd.mp4');

        $this->assertSame($content, file_get_contents($this->root . '/masters/2027-01-NAIROBI/' . $this->editor->id . '/passwd.mp4'));
        $this->assertSame(['2027-01-NAIROBI'], array_map('basename', glob($this->root . '/masters/*')));

        $event = Event::first();
        $event->fill(['code' => '..'])->save();
        $this->assertSame($this->root . '/masters/event-' . $event->id . '/9/MARY__AB12CD34.mp4', app(MediaStorageService::class)->masterPath($event, 9, 'MARY__AB12CD34.mp4', 'AB12CD34'));
    }

    public function test_a_stored_clip_is_never_overwritten(): void
    {
        $content = 'the new upload';
        $clip = $this->clip($content, ['display_filename' => 'SAME_NAME__44444444.mp4']);
        $target = $this->root . '/masters/2027-01-NAIROBI/' . $this->editor->id . '/SAME_NAME__44444444.mp4';

        // A file is already there from an earlier upload of this clip that was recorded as failed
        $this->makeFolder(dirname($target));
        file_put_contents($target, 'THE EARLIER FILE');

        $this->uploadFully($clip, $content)
            ->assertOk()
            ->assertJsonPath('storage_path', '2027-01-NAIROBI/' . $this->editor->id . '/SAME_NAME__44444444--2.mp4');

        $this->assertSame('THE EARLIER FILE', file_get_contents($target));
        $this->assertSame($content, file_get_contents(substr($target, 0, -4) . '--2.mp4'));
    }

    public function test_clips_are_copied_across_when_landing_is_on_another_volume(): void
    {
        $this->app->instance(MediaStorageService::class, new class extends MediaStorageService {
            protected function sameVolume(string $folderA, string $folderB): bool
            {
                return false;
            }
        });
        $this->app->forgetInstance(UploadService::class);

        $content = 'the file';
        $clip = $this->clip($content);

        $this->uploadFully($clip, $content)->assertOk()->assertJsonPath('storage_state', 'stored');

        $folder = $this->root . '/masters/2027-01-NAIROBI/' . $this->editor->id;
        $this->assertSame($content, file_get_contents($folder . '/MARY_WANJIKU_34_ASTHMA_NAIROBI__' . $clip->clip_tag . '.mp4'));
        $this->assertSame([], glob($folder . '/*.incoming'), 'Nothing half-placed is left behind.');
        $this->assertSame([], glob($this->root . '/landing/*'));
    }

    public function test_chunks_are_not_counted_against_the_request_limit(): void
    {
        $limiter = app(RateLimiter::class)->limiter('api');

        $chunk = Request::create('/api/agent/clips/MED-1/upload', 'PUT');
        $init = Request::create('/api/agent/clips/MED-1/upload/init', 'POST');

        $this->assertSame(PHP_INT_MAX, $limiter($chunk)->maxAttempts, 'No limit by count.');
        $this->assertSame(240, $limiter($init)->maxAttempts, 'Every other call counts as before.');
    }

    public function test_upload_settings_fall_back_and_stay_within_range(): void
    {
        // The chunk size is the one this test set; the rest are the defaults
        $this->assertSame(['slots' => 8, 'chunk_bytes' => self::CHUNK, 'per_editor_mb_s' => 60, 'parallel_per_editor' => 2], UploadPolicy::current()->toConfig());

        // An administrator types something the server cannot work with
        SystemSetting::set('upload.slots', '0', 'integer', 'upload');
        SystemSetting::set('upload.chunk_mb', '1000', 'integer', 'upload');
        SystemSetting::set('upload.parallel_per_editor', '50', 'integer', 'upload');
        SystemSetting::set('upload.per_editor_mb_s', '', 'integer', 'upload');

        $this->assertSame(['slots' => 1, 'chunk_bytes' => 64 * 1048576, 'per_editor_mb_s' => 60, 'parallel_per_editor' => 1], UploadPolicy::current()->toConfig());
    }

    private function enrolledDevice(User $owner): Agent
    {
        return Agent::create([
            'agent_id' => 'EDT-' . Str::random(6),
            'user_id' => $owner->id,
            'device_id' => 'DEVICE-' . Str::random(6),
            'token' => Str::random(64),
            'enrollment_state' => Agent::ENROLLMENT_APPROVED,
        ]);
    }

    /** A clip copied from a card and renamed, as Phase 2 and 3 leave it. */
    private function clip(string $content, array $extra = [], ?User $editor = null, ?string $originalName = null): Media
    {
        $editor ??= $this->editor;
        $event = Event::first() ?? Event::create([
            'name' => 'Meeting', 'code' => '2027-01-NAIROBI', 'start_date' => today(),
            'created_by' => $editor->id, 'status' => 'active',
        ]);

        $mediaId = 'MED-' . Str::random(8);
        $name = $originalName ?? 'MARY_WANJIKU_34_ASTHMA_NAIROBI__' . substr($mediaId, 4) . '.mp4';

        return Media::create(array_replace([
            'media_id' => $mediaId,
            'clip_tag' => substr($mediaId, 4),
            'filename' => $name,
            'original_filename' => $name,
            'display_filename' => $name,
            'file_path' => 'D:/Gate1/' . $name,
            'size_bytes' => strlen($content),
            'event_id' => $event->id,
            'editor_id' => $editor->id,
            'status' => 'indexed',
            'ingest_state' => Media::INGEST_LOCAL_VERIFIED,
            'tag_status' => Media::TAG_TAGGED,
            'tagged_at' => now(),
            'renamed_at' => now(),
        ], $extra));
    }

    private function uploadFully(Media $clip, string $content, ?Agent $device = null): TestResponse
    {
        $token = $this->initiate($clip, hash('sha256', $content), $device)->json('token');
        $this->sendInPieces($clip, $token, $content, $device);

        return $this->complete($clip, $token, $device);
    }

    private function sendInPieces(Media $clip, string $token, string $content, ?Agent $device = null): void
    {
        foreach (str_split($content, self::CHUNK) as $index => $piece) {
            $this->sendChunk($clip, $token, $index * self::CHUNK, $piece, $device)->assertOk();
        }
    }

    private function initiate(Media $clip, string $sha256, ?Agent $device = null): TestResponse
    {
        return $this->postJson(
            $this->url($clip, 'init'),
            ['size_bytes' => (int) $clip->size_bytes, 'sha256' => $sha256],
            $this->headers($device ?? $this->device),
        );
    }

    private function sendChunk(Media $clip, string $token, int $offset, string $content, ?Agent $device = null, array $server = []): TestResponse
    {
        return $this->call('PUT', $this->url($clip), [], [], [], $server + [
            'CONTENT_TYPE' => 'application/octet-stream',
            'HTTP_X_AGENT_ID' => ($device ?? $this->device)->agent_id,
            'HTTP_X_UPLOAD_TOKEN' => $token,
            'HTTP_X_UPLOAD_OFFSET' => (string) $offset,
        ], $content);
    }

    private function complete(Media $clip, string $token, ?Agent $device = null): TestResponse
    {
        return $this->postJson($this->url($clip, 'complete'), [], $this->headers($device ?? $this->device, $token));
    }

    private function cancel(Media $clip, string $token): TestResponse
    {
        return $this->postJson($this->url($clip, 'cancel'), [], $this->headers($this->device, $token));
    }

    /** Where the upload's bytes land. The name follows the upload's id, which no test can predict. */
    private function partOf(Media $clip): string
    {
        return (string) $clip->fresh()->upload->part_path;
    }

    private function url(Media $clip, string $suffix = ''): string
    {
        return '/api/agent/clips/' . $clip->media_id . '/upload' . ($suffix === '' ? '' : '/' . $suffix);
    }

    private function headers(Agent $device, ?string $token = null): array
    {
        return array_filter(['X-Agent-Id' => $device->agent_id, 'X-Upload-Token' => $token], fn ($value) => $value !== null);
    }

    private function makeFolder(string $path): void
    {
        if (! is_dir($path) && ! mkdir($path, 0775, true) && ! is_dir($path)) {
            throw new \RuntimeException("Could not create {$path}");
        }
    }
}
