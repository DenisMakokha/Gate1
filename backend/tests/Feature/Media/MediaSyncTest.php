<?php

namespace Tests\Feature\Media;

use App\Models\AuditLog;
use App\Models\CameraSession;
use App\Models\Event;
use App\Models\Media;
use App\Models\SdCard;
use App\Models\User;
use Illuminate\Support\Str;
use RuntimeException;
use Tests\ApiTestCase;

/**
 * The agent registers every copied clip through these two routes. A clip that
 * is not indexed, or indexed under the wrong details, cannot be found by the
 * people who review the footage.
 */
class MediaSyncTest extends ApiTestCase
{
    public function test_a_file_without_a_checksum_is_indexed(): void
    {
        $event = $this->createEvent();
        $editor = $this->actingAsRole('editor');

        $response = $this->postJson('/api/media/sync', $this->singleFile($event, 'MARY_WANJIKU_34_ASTHMA_NAIROBI.mp4'));

        $response->assertOk()
            ->assertJsonPath('status', 'synced');

        $media = Media::where('media_id', $response->json('media_id'))->firstOrFail();

        $this->assertSame($editor->id, $media->editor_id);
        $this->assertSame($event->id, $media->event_id);
        $this->assertSame('Mary Wanjiku', $media->full_name);
        $this->assertSame(34, $media->age);
        $this->assertSame('asthma', $media->condition);
        $this->assertSame('nairobi', $media->region);
        $this->assertNull($media->checksum);
        $this->assertSame('valid', $media->parse_status);

        $this->assertSame(1, AuditLog::where('action', 'media.sync')->where('target_id', $media->id)->count());
    }

    public function test_a_clip_registered_here_is_set_aside_from_the_upload_flow(): void
    {
        $event = $this->createEvent();
        $this->actingAsRole('editor');

        $response = $this->postJson('/api/media/sync', $this->singleFile($event, 'MARY_WANJIKU_34_ASTHMA_NAIROBI.mp4'));

        $response->assertOk()->assertJsonPath('status', 'synced');

        $clip = Media::where('media_id', $response->json('media_id'))->firstOrFail();

        // This agent does not upload files, so none of its clips may count as waiting
        $this->assertTrue($clip->isLegacy());
        $this->assertSame(strtoupper(substr($clip->media_id, 4)), $clip->clip_tag);
        $this->assertSame(0, Media::whereNotLegacy()->count());
    }

    public function test_the_details_are_read_from_the_file_name_and_not_taken_from_the_caller(): void
    {
        $event = $this->createEvent();
        $this->actingAsRole('editor');

        // What the agent sends today for a name of two words: it reads the
        // first four parts of the name, so the details are shifted by one
        $this->postJson('/api/media/batch-sync', $this->batch($event, [
            $this->file('MARY_WANJIKU_34_ASTHMA_NAIROBI.mp4', [
                'parsed_metadata' => ['full_name' => 'MARY', 'condition' => '34', 'region' => 'asthma'],
            ]),
            $this->file('JOHN_OTIENO_61_HYPERTENSION_KISUMU.mp4'),
        ]))->assertOk()
            ->assertJsonPath('synced', 2)
            ->assertJsonPath('errors', 0);

        $mary = Media::where('filename', 'MARY_WANJIKU_34_ASTHMA_NAIROBI.mp4')->firstOrFail();
        $john = Media::where('filename', 'JOHN_OTIENO_61_HYPERTENSION_KISUMU.mp4')->firstOrFail();

        // Since 31 December 2026 a name is read by the tag form's template: a person's name as a person writes it, and a list's value as the list spells it
        $this->assertSame('Mary Wanjiku', $mary->full_name);
        $this->assertSame(34, $mary->age);
        $this->assertSame('asthma', $mary->condition);
        $this->assertSame('nairobi', $mary->region);
        $this->assertSame('valid', $mary->parse_status);

        $this->assertSame('John Otieno', $john->full_name);
        $this->assertSame(61, $john->age);
        $this->assertSame('hypertension', $john->condition);
        $this->assertSame('kisumu', $john->region);
    }

    public function test_a_file_that_was_never_renamed_is_indexed_as_needing_attention(): void
    {
        $event = $this->createEvent();
        $this->actingAsRole('editor');

        $response = $this->postJson('/api/media/sync', $this->singleFile($event, 'FILE0001.MP4'));

        $response->assertOk()->assertJsonPath('status', 'error');
        $this->assertSame(
            ['full_name', 'age', 'condition', 'region'],
            array_column($response->json('issues'), 'field'),
        );

        $media = Media::where('media_id', $response->json('media_id'))->firstOrFail();

        $this->assertSame('error', $media->parse_status);
        $this->assertNull($media->full_name);
    }

    public function test_spaces_in_a_file_name_are_reported_as_a_warning(): void
    {
        $event = $this->createEvent();
        $this->actingAsRole('editor');

        $response = $this->postJson('/api/media/sync', $this->singleFile($event, 'MARY WANJIKU_34_ASTHMA_NAIROBI.mp4'));

        $response->assertOk()
            ->assertJsonPath('status', 'warning')
            ->assertJsonPath('issues.0.field', 'format');

        $media = Media::where('media_id', $response->json('media_id'))->firstOrFail();

        $this->assertSame('warning', $media->parse_status);
        $this->assertSame('MARY WANJIKU', $media->full_name);
        $this->assertSame(34, $media->age);
    }

    public function test_a_recording_copied_twice_into_the_same_meeting_is_indexed_once(): void
    {
        $event = $this->createEvent();
        $this->actingAsRole('editor');

        $checksum = ['checksum' => str_repeat('a', 64)];

        $first = $this->postJson('/api/media/sync', $this->singleFile($event, 'MARY_WANJIKU_34_ASTHMA_NAIROBI.mp4', $checksum))
            ->assertOk()->json('media_id');

        $this->postJson('/api/media/sync', $this->singleFile($event, 'MARY_WANJIKU_34_ASTHMA_NAIROBI.mp4', $checksum))
            ->assertStatus(409)
            ->assertJsonPath('status', 'duplicate')
            ->assertJsonPath('existing_media_id', $first);

        $this->assertSame(1, Media::count());
        // Nothing was recorded a second time
        $this->assertSame(1, AuditLog::where('action', 'media.sync')->count());
    }

    public function test_the_same_recording_in_another_meeting_is_indexed(): void
    {
        $this->actingAsRole('editor');

        $checksum = ['checksum' => str_repeat('b', 64)];

        $this->postJson('/api/media/sync', $this->singleFile($this->createEvent(), 'MARY_WANJIKU_34_ASTHMA_NAIROBI.mp4', $checksum))
            ->assertOk()->assertJsonPath('status', 'synced');
        $this->postJson('/api/media/sync', $this->singleFile($this->createEvent(), 'MARY_WANJIKU_34_ASTHMA_NAIROBI.mp4', $checksum))
            ->assertOk()->assertJsonPath('status', 'synced');

        $this->assertSame(2, Media::count());
    }

    public function test_a_batch_reports_each_file_and_keeps_the_ones_that_could_be_saved(): void
    {
        $event = $this->createEvent();
        $this->actingAsRole('editor');

        $response = $this->postJson('/api/media/batch-sync', $this->batch($event, [
            // The agent's own shape: a flat record
            $this->file('MARY_WANJIKU_34_ASTHMA_NAIROBI.mp4', ['checksum' => str_repeat('c', 64)]),
            // The same recording again, in the wrapped shape
            ['file' => $this->file('MARY_WANJIKU_34_ASTHMA_NAIROBI.mp4', ['checksum' => str_repeat('c', 64)])],
            // Never renamed: saved, and flagged
            $this->file('FILE0001.MP4'),
            // Incomplete record: not saved, and reported
            ['filename' => 'JOHN_OTIENO_61_HYPERTENSION_KISUMU.mp4', 'type' => 'before'],
            // Not a record at all
            'MARY_WANJIKU_34_ASTHMA_NAIROBI.mp4',
            $this->file('PETER_MBUGUA_45_DIABETES_MOMBASA.mp4'),
        ]));

        $response->assertOk()
            ->assertJsonPath('synced', 2)
            ->assertJsonPath('warnings', 0)
            ->assertJsonPath('errors', 3)
            ->assertJsonPath('duplicates', 1);

        $this->assertSame(
            ['synced', 'duplicate', 'error', 'error', 'error', 'synced'],
            array_column($response->json('results'), 'status'),
        );
        $this->assertSame(
            [
                'MARY_WANJIKU_34_ASTHMA_NAIROBI.mp4',
                'MARY_WANJIKU_34_ASTHMA_NAIROBI.mp4',
                'FILE0001.MP4',
                'JOHN_OTIENO_61_HYPERTENSION_KISUMU.mp4',
                '',
                'PETER_MBUGUA_45_DIABETES_MOMBASA.mp4',
            ],
            array_column($response->json('results'), 'filename'),
        );

        $incomplete = $response->json('results.3');
        $this->assertSame('The file record is incomplete or invalid.', $incomplete['message']);
        $this->assertContains('file.size_bytes', array_column($incomplete['issues'], 'field'));

        // Each result says whether the server has the file on record
        $this->assertSame(
            [true, true, true, false, false, true],
            array_column($response->json('results'), 'recorded'),
        );

        // Three rows: the two synced files and the flagged one
        $this->assertSame(3, Media::count());
        $this->assertSame(1, Media::where('filename', 'PETER_MBUGUA_45_DIABETES_MOMBASA.mp4')->count());
    }

    public function test_an_unexpected_failure_on_one_file_does_not_take_the_batch_down(): void
    {
        $event = $this->createEvent();
        $this->actingAsRole('editor');

        Media::saving(function (Media $media) {
            if ($media->filename === 'BAD.mp4') {
                throw new RuntimeException('simulated storage failure');
            }
        });

        $response = $this->postJson('/api/media/batch-sync', $this->batch($event, [
            $this->file('MARY_WANJIKU_34_ASTHMA_NAIROBI.mp4'),
            $this->file('BAD.mp4'),
            $this->file('PETER_MBUGUA_45_DIABETES_MOMBASA.mp4'),
        ]));

        $response->assertOk()
            ->assertJsonPath('synced', 2)
            ->assertJsonPath('errors', 1)
            ->assertJsonPath('results.1.filename', 'BAD.mp4')
            ->assertJsonPath('results.1.message', 'The file could not be recorded.');

        $this->assertSame(2, Media::count());
        $this->assertSame(2, AuditLog::where('action', 'media.sync')->count());
    }

    public function test_a_batch_larger_than_two_hundred_files_is_refused(): void
    {
        $event = $this->createEvent();
        $this->actingAsRole('editor');

        $files = array_map(fn ($n) => $this->file("PERSON_{$n}_30_ASTHMA_NAIROBI.mp4"), range(1, 201));

        $this->postJson('/api/media/batch-sync', $this->batch($event, $files))->assertStatus(422);

        $this->assertSame(0, Media::count());
    }

    public function test_a_request_that_is_not_a_usable_batch_is_refused(): void
    {
        $event = $this->createEvent();
        $this->actingAsRole('editor');

        $this->postJson('/api/media/batch-sync', $this->batch($event, []))->assertStatus(422);

        $unknownMeeting = $this->batch($event, [$this->file('MARY_WANJIKU_34_ASTHMA_NAIROBI.mp4')]);
        $unknownMeeting['event_id'] = 999999;
        $this->postJson('/api/media/batch-sync', $unknownMeeting)->assertStatus(422);

        $this->assertSame(0, Media::count());
    }

    public function test_the_copied_file_count_of_another_editors_session_is_not_moved(): void
    {
        $session = $this->createSession($this->createEditor());

        $this->actingAsRole('editor');

        $this->postJson('/api/media/sync', $this->singleFile($session->event, 'MARY_WANJIKU_34_ASTHMA_NAIROBI.mp4', [], [
            'camera_session_id' => $session->id,
        ]))->assertOk()->assertJsonPath('status', 'synced');

        $this->assertSame(0, (int) $session->fresh()->files_copied);
    }

    public function test_a_file_counts_on_its_own_session(): void
    {
        $editor = $this->actingAsRole('editor');
        $session = $this->createSession($editor);

        $this->postJson('/api/media/sync', $this->singleFile($session->event, 'MARY_WANJIKU_34_ASTHMA_NAIROBI.mp4', [], [
            'camera_session_id' => $session->id,
        ]))->assertOk();

        $this->assertSame(1, (int) $session->fresh()->files_copied);
        $this->assertSame($session->id, Media::first()->camera_session_id);
    }

    public function test_staff_who_run_the_meeting_may_report_a_file_on_any_session(): void
    {
        $session = $this->createSession($this->createEditor());

        $this->actingAsRole('team-lead');

        $this->postJson('/api/media/sync', $this->singleFile($session->event, 'MARY_WANJIKU_34_ASTHMA_NAIROBI.mp4', [], [
            'camera_session_id' => $session->id,
        ]))->assertOk();

        $this->assertSame(1, (int) $session->fresh()->files_copied);
    }

    private function createEditor(): User
    {
        return User::factory()->create();
    }

    private function createEvent(): Event
    {
        return Event::create([
            'name' => 'Test meeting',
            'code' => 'TEST-' . Str::random(6),
            'start_date' => today(),
            'created_by' => $this->createEditor()->id,
            'status' => 'active',
        ]);
    }

    private function createSession(User $editor): CameraSession
    {
        $card = SdCard::create([
            'hardware_id' => 'USB-' . Str::random(10),
            'camera_number' => 3,
            'sd_label' => 'C3',
        ]);

        return CameraSession::create([
            'session_id' => 'CS-' . Str::random(10),
            'event_id' => $this->createEvent()->id,
            'sd_card_id' => $card->id,
            'camera_number' => 3,
            'editor_id' => $editor->id,
            'device_id' => 'DEVICE-' . Str::random(6),
            'files_detected' => 10,
            'started_at' => now(),
        ]);
    }

    /**
     * One file record in the shape the agent sends.
     */
    private function file(string $filename, array $overrides = []): array
    {
        return $overrides + [
            'filename' => $filename,
            'original_path' => 'D:/Gate1/2026-12-26/' . $filename,
            'type' => 'before',
            'size_bytes' => 104857600,
            'checksum' => null,
            'created_at' => '2026-12-26T10:00:00.123Z',
            'parsed_metadata' => [],
        ];
    }

    /**
     * One request to the single-file route.
     */
    private function singleFile(Event $event, string $filename, array $file = [], array $request = []): array
    {
        return $request + $this->copy($event) + ['file' => $this->file($filename, $file)];
    }

    /**
     * One request to the batch route.
     */
    private function batch(Event $event, array $files): array
    {
        return $this->copy($event) + ['files' => $files];
    }

    /**
     * The details of the copy that are sent with every request.
     */
    private function copy(Event $event): array
    {
        return [
            'agent_id' => 'EDT-001',
            'device_id' => 'DEVICE-TEST',
            'event_id' => $event->id,
            'camera_number' => 3,
            'sd_card_id' => null,
        ];
    }
}
