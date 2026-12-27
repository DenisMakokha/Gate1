<?php

namespace Tests\Feature\Tagging;

use App\Jobs\RenameStoredClip;
use App\Models\AuditLog;
use App\Models\Media;
use App\Services\MediaStorageService;
use Illuminate\Filesystem\Filesystem;
use Illuminate\Support\Facades\Queue;
use RuntimeException;
use Tests\ApiTestCase;
use Tests\Support\MakesClips;

/**
 * A clip that is on the server already and is named again: its file takes the
 * new name, in its own folder, and nothing is overwritten. docs/upgrade/03-api.md,
 * section 5 (`renamed`, and a save of a stored clip).
 */
class RenameStoredClipTest extends ApiTestCase
{
    use MakesClips;

    private const VALUES = ['full_name' => 'Mary Wanjiku', 'age' => 34, 'condition' => 'asthma', 'region' => 'nairobi', 'consent_status' => 'yes'];

    private const NAMED = 'MARY_WANJIKU_34_ASTHMA_NAIROBI__7F3A91C2.mp4';

    /** The folder of the editor's clips in the meeting, inside the masters folder */
    private string $folder;

    private string $masters;

    private \App\Models\Agent $device;

    private \App\Models\Event $event;

    protected function setUp(): void
    {
        parent::setUp();

        $root = sys_get_temp_dir() . '/gate1-rename-' . \Illuminate\Support\Str::random(8);

        config(['gate1.media.masters_path' => $root . '/masters']);

        $this->masters = $root . '/masters';
        $this->editor = $this->actingAsRole('editor');
        $this->device = $this->device($this->editor);
        $this->event = $this->meeting();
        $this->folder = $this->event->code . '/' . $this->editor->id;

        $this->withHeader('X-Agent-Id', $this->device->agent_id);
    }

    protected function tearDown(): void
    {
        (new Filesystem)->deleteDirectory(dirname($this->masters));

        parent::tearDown();
    }

    /** A clip stored under `name`, with a file of those bytes in the masters folder and a copy on the device */
    private function stored(string $name, string $bytes = 'the file as it was stored'): Media
    {
        $path = $this->folder . '/' . $name;

        (new Filesystem)->ensureDirectoryExists($this->masters . '/' . $this->folder);
        file_put_contents($this->masters . '/' . $path, $bytes);

        $clip = $this->clip($this->event, $this->editor, ['clip_tag' => '7F3A91C2', 'tag_status' => Media::TAG_TAGGED, 'display_filename' => $name, 'storage_state' => Media::STORAGE_STORED, 'storage_path' => $path]);
        $this->copy($clip, $this->device, $this->editor, $this->event);

        return $clip;
    }

    public function test_a_stored_clip_named_again_has_its_file_renamed_in_its_folder_and_its_bytes_untouched(): void
    {
        $clip = $this->stored('C0001.MP4');

        $this->postJson("/api/agent/clips/{$clip->media_id}/tag", ['revision' => 1, 'values' => self::VALUES])->assertOk();

        $clip = $clip->fresh();

        $this->assertFileExists($this->masters . '/' . $this->folder . '/' . self::NAMED);
        $this->assertFileDoesNotExist($this->masters . '/' . $this->folder . '/C0001.MP4');
        $this->assertSame('the file as it was stored', file_get_contents($this->masters . '/' . $this->folder . '/' . self::NAMED));
        $this->assertSame($this->folder . '/' . self::NAMED, $clip->storage_path);
        $this->assertSame(Media::STORAGE_STORED, $clip->storage_state, 'Nothing is queued for upload: the bytes are on the server already.');
        $this->assertSame(AuditLog::where('action', 'media.renamed_on_server')->count(), 1);
    }

    public function test_a_name_another_file_has_gets_the_next_free_number_and_is_then_left_alone(): void
    {
        (new Filesystem)->ensureDirectoryExists($this->masters . '/' . $this->folder);
        file_put_contents($this->masters . '/' . $this->folder . '/' . self::NAMED, 'somebody else\'s file');
        $clip = $this->stored('C0001.MP4');

        $this->postJson("/api/agent/clips/{$clip->media_id}/tag", ['revision' => 1, 'values' => self::VALUES])->assertOk();

        $taken = $this->folder . '/' . 'MARY_WANJIKU_34_ASTHMA_NAIROBI__7F3A91C2--2.mp4';

        $this->assertSame($taken, $clip->fresh()->storage_path);
        $this->assertSame('the file as it was stored', file_get_contents($this->masters . '/' . $taken));
        $this->assertSame('somebody else\'s file', file_get_contents($this->masters . '/' . $this->folder . '/' . self::NAMED), 'The file that had the name keeps it, and its contents.');

        // Saved again under the same name (a note added): the file is already named so, number and all
        $this->postJson("/api/agent/clips/{$clip->media_id}/tag", ['revision' => 2, 'values' => self::VALUES + ['notes' => 'Second take']])->assertOk();

        $this->assertSame($taken, $clip->fresh()->storage_path);
        $this->assertFileExists($this->masters . '/' . $taken);
        $this->assertSame(1, AuditLog::where('action', 'media.renamed_on_server')->count());
    }

    public function test_a_file_another_clip_is_stored_by_keeps_its_name_and_that_is_kept_with_the_clip(): void
    {
        $clip = $this->stored('C0001.MP4');
        $twin = $this->clip($this->event, $this->editor, ['clip_tag' => 'A1B2C3D4', 'tag_status' => Media::TAG_TAGGED, 'display_filename' => 'C0001.MP4', 'storage_state' => Media::STORAGE_STORED, 'storage_path' => $clip->storage_path]);

        $this->postJson("/api/agent/clips/{$clip->media_id}/tag", ['revision' => 1, 'values' => self::VALUES])->assertOk();

        $this->assertFileExists($this->masters . '/' . $this->folder . '/C0001.MP4', 'One file serves both clips, so it is not moved.');
        $this->assertSame($clip->storage_path, $clip->fresh()->storage_path);
        $this->assertSame($clip->storage_path, $twin->fresh()->storage_path);
        $this->assertSame(self::NAMED, $clip->fresh()->display_filename, 'The clip is named all the same.');

        $kept = AuditLog::where('action', 'media.file_kept')->first();

        $this->assertNotNull($kept);
        $this->assertSame($twin->media_id, $kept->new_values['shared_with']);
    }

    public function test_a_clip_not_on_the_server_queues_nothing(): void
    {
        Queue::fake();

        $clip = $this->clip($this->event, $this->editor, ['clip_tag' => '7F3A91C2']);
        $this->copy($clip, $this->device, $this->editor, $this->event);

        $this->postJson("/api/agent/clips/{$clip->media_id}/tag", ['revision' => 1, 'values' => self::VALUES])->assertOk();

        Queue::assertNotPushed(RenameStoredClip::class);
        $this->assertSame(Media::STORAGE_QUEUED, $clip->fresh()->storage_state);
    }

    public function test_a_stored_file_that_is_not_there_is_said_and_tried_again(): void
    {
        Queue::fake();

        $clip = $this->stored('C0001.MP4');
        unlink($this->masters . '/' . $this->folder . '/C0001.MP4');

        $this->postJson("/api/agent/clips/{$clip->media_id}/tag", ['revision' => 1, 'values' => self::VALUES])->assertOk();

        Queue::assertPushed(RenameStoredClip::class, 1);

        $this->expectException(RuntimeException::class);
        $this->expectExceptionMessage('is missing');

        (new RenameStoredClip($clip->id))->handle(app(MediaStorageService::class));
    }

    public function test_the_job_refuses_to_touch_anything_outside_the_masters_folder_or_to_overwrite(): void
    {
        $storage = app(MediaStorageService::class);
        $outside = dirname($this->masters) . '/elsewhere.txt';

        (new Filesystem)->ensureDirectoryExists(dirname($this->masters));
        (new Filesystem)->ensureDirectoryExists($this->masters . '/' . $this->folder);
        file_put_contents($outside, 'not a master');
        file_put_contents($this->masters . '/' . $this->folder . '/a.txt', 'a');
        file_put_contents($this->masters . '/' . $this->folder . '/b.txt', 'b');

        try {
            $storage->renameMaster($outside, $this->masters . '/x.txt');
            $this->fail('A file outside the masters folder was accepted.');
        } catch (RuntimeException $e) {
            $this->assertStringContainsString('not inside the masters folder', $e->getMessage());
        }

        $this->assertFileExists($outside);

        try {
            $storage->renameMaster($this->masters . '/' . $this->folder . '/a.txt', $this->masters . '/' . $this->folder . '/b.txt');
            $this->fail('A file was overwritten.');
        } catch (RuntimeException $e) {
            $this->assertStringContainsString('already exists', $e->getMessage());
        }

        $this->assertSame('a', file_get_contents($this->masters . '/' . $this->folder . '/a.txt'));
        $this->assertSame('b', file_get_contents($this->masters . '/' . $this->folder . '/b.txt'));
    }

    public function test_a_file_s_name_is_known_to_carry_the_clip_s_name_with_or_without_a_number(): void
    {
        $this->assertTrue(MediaStorageService::carriesName(self::NAMED, self::NAMED));
        $this->assertTrue(MediaStorageService::carriesName('MARY_WANJIKU_34_ASTHMA_NAIROBI__7F3A91C2--2.mp4', self::NAMED));
        $this->assertFalse(MediaStorageService::carriesName('MARY_WANJIKU_34_ASTHMA_NAIROBI__7F3A91C2.mp4', 'MARY_WANJIKU_34_ASTHMA_NAIROBI__A1B2C3D4.mp4'));
        $this->assertFalse(MediaStorageService::carriesName('C0001.MP4', self::NAMED));
        $this->assertFalse(MediaStorageService::carriesName('MARY_WANJIKU_34_ASTHMA_NAIROBI__7F3A91C2--2.mov', self::NAMED), 'Another ending is another name.');
        $this->assertTrue(MediaStorageService::carriesName('NAME', 'NAME'), 'A name without an ending.');
        $this->assertTrue(MediaStorageService::carriesName('NAME--3', 'NAME'));
    }
}
