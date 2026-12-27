<?php

namespace Tests\Feature\Schema;

use App\Models\Agent;
use App\Models\CameraSession;
use App\Models\CustodyEvent;
use App\Models\DeviceMediaCopy;
use App\Models\Event;
use App\Models\Media;
use App\Models\MediaUpload;
use App\Models\Role;
use App\Models\SdCard;
use App\Models\User;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\ApiTestCase;

/**
 * The schema of the upload flow. Rows that predate it must not show up in
 * the new counts or block the new device checks.
 */
class Phase1SchemaTest extends ApiTestCase
{
    /** The first migration of the new schema. It and everything after it are rolled back here, however many follow. */
    private const FIRST_NEW_SCHEMA_MIGRATION = '2026_12_27_100004_add_closeout_fields_to_events';

    public function test_rows_that_predate_the_schema_are_set_aside(): void
    {
        [$user, $event, $agent, $card, $session, $media] = $this->rowsAsTheyWereBefore();

        $this->assertSame(0, Artisan::call('migrate', ['--force' => true]));

        $clip = Media::find($media);
        $this->assertSame(Media::LEGACY, $clip->ingest_state);
        $this->assertSame(Media::LEGACY, $clip->tag_status);
        $this->assertSame(Media::LEGACY, $clip->storage_state);
        $this->assertSame(Media::PROXY_NOT_NEEDED, $clip->proxy_state);
        // The tag older clips already carry at the end of their id
        $this->assertSame('AB12CD34', $clip->clip_tag);

        $this->assertSame(CameraSession::STATE_LEGACY, CameraSession::find($session)->state);
        $this->assertTrue(Agent::find($agent)->isEnrolled(), 'No device in use is shut out on the day the column appears.');
        $this->assertSame(Event::CLOSEOUT_CLOSED, Event::find($event)->closeout_state);
        $this->assertSame(SdCard::REGISTERED, SdCard::find($card)->card_status);
    }

    public function test_new_rows_start_in_the_states_the_flow_expects(): void
    {
        $editor = User::factory()->create();
        $event = $this->meeting();

        $clip = $this->clip($event, $editor)->fresh();
        $this->assertSame(Media::INGEST_DISCOVERED, $clip->ingest_state);
        $this->assertSame(Media::TAG_PENDING, $clip->tag_status);
        $this->assertSame(Media::STORAGE_NOT_QUEUED, $clip->storage_state);
        $this->assertSame(Media::PROXY_PENDING, $clip->proxy_state);
        $this->assertSame(1, $clip->revision);
        $this->assertFalse($clip->broadcast_flagged);

        $session = CameraSession::create([
            'session_id' => 'CS-' . Str::random(10),
            'event_id' => $event->id,
            'sd_card_id' => $this->card()->id,
            'camera_number' => 3,
            'editor_id' => $editor->id,
            'device_id' => 'DEVICE-' . Str::random(6),
            'started_at' => now(),
        ]);
        $this->assertSame(CameraSession::STATE_ACTIVE, $session->fresh()->state);

        $device = $this->device($editor, 'DEVICE-NEW')->fresh();
        $this->assertSame(Agent::ENROLLMENT_PENDING, $device->enrollment_state);
        $this->assertSame(Agent::TYPE_EDITOR, $device->device_type);

        $this->assertSame(Event::CLOSEOUT_NOT_STARTED, $event->fresh()->closeout_state);
    }

    public function test_clips_from_before_stay_out_of_the_lists(): void
    {
        $editor = User::factory()->create();
        $event = $this->meeting();
        $old = $this->clip($event, $editor);
        $new = $this->clip($event, $editor);

        DB::table('media')->where('id', $old->id)->update(['ingest_state' => Media::LEGACY]);

        $this->assertTrue($old->fresh()->isLegacy());
        $this->assertSame([$new->id], Media::whereNotLegacy()->pluck('id')->all());
    }

    public function test_a_clip_has_one_copy_record_per_device(): void
    {
        $editor = User::factory()->create();
        $event = $this->meeting();
        $clip = $this->clip($event, $editor);
        $device = $this->device($editor);

        $this->copy($clip, $device, $editor, $event);

        $this->expectException(QueryException::class);
        $this->copy($clip, $device, $editor, $event);
    }

    public function test_copy_records_go_with_their_clip(): void
    {
        $editor = User::factory()->create();
        $event = $this->meeting();
        $clip = $this->clip($event, $editor);
        $device = $this->device($editor);

        $this->copy($clip, $device, $editor, $event);

        $clip->forceDelete();

        $this->assertSame(0, DeviceMediaCopy::count());
    }

    public function test_a_copy_counts_as_verified_only_with_a_full_hash(): void
    {
        $editor = User::factory()->create();
        $event = $this->meeting();
        $clip = $this->clip($event, $editor);
        $device = $this->device($editor);

        $copy = $this->copy($clip, $device, $editor, $event);
        $this->assertFalse($copy->isVerified());

        $copy->update(['sha256' => str_repeat('a', 64), 'verified_at' => now()]);
        $this->assertTrue($copy->fresh()->isVerified());

        // A quick hash from an older agent is not a verification
        $copy->update(['sha256' => 'abc123']);
        $this->assertFalse($copy->fresh()->isVerified());
    }

    public function test_a_clip_has_one_upload_and_its_token_is_not_shown(): void
    {
        $editor = User::factory()->create();
        $event = $this->meeting();
        $clip = $this->clip($event, $editor);
        $device = $this->device($editor);

        $this->upload($clip, $device, $editor);
        $this->assertTrue($clip->fresh()->upload->isActive());

        $this->assertArrayNotHasKey('token', $clip->fresh()->upload->toArray());

        $this->expectException(QueryException::class);
        $this->upload($clip, $device, $editor);
    }

    public function test_a_custody_event_is_recorded_and_never_edited(): void
    {
        $card = $this->card();

        $event = CustodyEvent::create([
            'sd_card_id' => $card->id,
            'type' => CustodyEvent::RECEIVED,
            'files_count' => 10,
            'bytes' => 58_000_000_000,
            'metadata' => ['reader' => 'USB-C'],
            'created_at' => now(),
        ]);

        $stored = DB::table('custody_events')->find($event->id);

        $this->assertSame('received', $stored->type);
        $this->assertObjectNotHasProperty('updated_at', $stored);
        $this->assertSame(['reader' => 'USB-C'], $event->fresh()->metadata);
        $this->assertSame(1, $card->fresh()->custodyEvents->count());
    }

    public function test_the_broadcast_role_exists(): void
    {
        $this->ensureRolesExist();

        $this->assertNotNull(Role::where('slug', 'broadcast')->first());
    }

    /** How many migrations have run since the new schema began. */
    private function migrationsOfTheNewSchema(): int
    {
        return DB::table('migrations')->where('migration', '>=', self::FIRST_NEW_SCHEMA_MIGRATION)->count();
    }

    /**
     * Rows in the shape they had before this schema, written with the new
     * columns absent. Returns their ids.
     */
    private function rowsAsTheyWereBefore(): array
    {
        $this->assertSame(0, Artisan::call('migrate:rollback', ['--step' => $this->migrationsOfTheNewSchema(), '--force' => true]));

        $editor = User::factory()->create();

        $event = DB::table('events')->insertGetId([
            'name' => 'Meeting before the change', 'code' => 'OLD-' . Str::random(6),
            'start_date' => today()->subDay(), 'end_date' => today()->subDay(),
            'status' => 'completed', 'created_by' => $editor->id,
            'created_at' => now(), 'updated_at' => now(),
        ]);

        $agent = DB::table('agents')->insertGetId([
            'agent_id' => 'EDT-' . Str::random(6), 'user_id' => $editor->id, 'device_id' => 'DEVICE-OLD',
            'token' => Str::random(64), 'status' => 'active', 'last_seen_at' => now()->subDay(),
            'created_at' => now(), 'updated_at' => now(),
        ]);

        $card = DB::table('sd_cards')->insertGetId([
            'hardware_id' => 'USB-OLD', 'sd_label' => 'OLD', 'camera_number' => 3,
            'created_at' => now(), 'updated_at' => now(),
        ]);

        $session = DB::table('camera_sessions')->insertGetId([
            'session_id' => 'CS-OLD', 'event_id' => $event, 'sd_card_id' => $card, 'camera_number' => 3,
            'editor_id' => $editor->id, 'device_id' => 'DEVICE-OLD', 'started_at' => now()->subDay(),
            'created_at' => now(), 'updated_at' => now(),
        ]);

        $media = DB::table('media')->insertGetId([
            'media_id' => 'MED-Ab12Cd34', 'filename' => 'MARY_WANJIKU_34_ASTHMA_NAIROBI.mp4',
            'original_filename' => 'MARY_WANJIKU_34_ASTHMA_NAIROBI.mp4', 'file_path' => 'D:/Gate1/x.mp4',
            'size_bytes' => 1000, 'event_id' => $event, 'editor_id' => $editor->id, 'status' => 'synced',
            'created_at' => now(), 'updated_at' => now(),
        ]);

        return [$editor->id, $event, $agent, $card, $session, $media];
    }

    private function device(User $editor, string $deviceId = 'DEVICE-A'): Agent
    {
        return Agent::create([
            'agent_id' => 'EDT-' . Str::random(6),
            'user_id' => $editor->id,
            'device_id' => $deviceId,
            'token' => Str::random(64),
        ]);
    }

    private function meeting(): Event
    {
        return Event::create([
            'name' => 'Test meeting', 'code' => 'TEST-' . Str::random(6), 'start_date' => today(),
            'created_by' => User::factory()->create()->id, 'status' => 'active',
        ]);
    }

    private function card(): SdCard
    {
        return SdCard::create(['hardware_id' => 'USB-' . Str::random(8), 'sd_label' => 'C3', 'camera_number' => 3]);
    }

    private function clip(Event $event, User $editor): Media
    {
        return Media::create([
            'media_id' => 'MED-' . Str::random(8),
            'filename' => 'MARY_WANJIKU_34_ASTHMA_NAIROBI.mp4',
            'original_filename' => 'MARY_WANJIKU_34_ASTHMA_NAIROBI.mp4',
            'file_path' => 'D:/Gate1/MARY_WANJIKU_34_ASTHMA_NAIROBI.mp4',
            'size_bytes' => 1000,
            'event_id' => $event->id,
            'editor_id' => $editor->id,
            'status' => 'synced',
        ]);
    }

    private function copy(Media $clip, Agent $device, User $editor, Event $event): DeviceMediaCopy
    {
        return DeviceMediaCopy::create([
            'media_id' => $clip->id, 'agent_id' => $device->id, 'event_id' => $event->id, 'editor_id' => $editor->id,
            'path' => 'D:/Gate1/' . $clip->filename, 'size_bytes' => 1000,
        ]);
    }

    private function upload(Media $clip, Agent $device, User $editor): MediaUpload
    {
        return MediaUpload::create([
            'media_id' => $clip->id, 'agent_id' => $device->id, 'editor_id' => $editor->id,
            'token' => hash('sha256', Str::random(32)), 'part_path' => '/tmp/x.part',
            'total_bytes' => 1000, 'chunk_size' => 16 * 1024 * 1024, 'expires_at' => now()->addDay(),
        ]);
    }
}
