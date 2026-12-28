<?php

namespace Tests\Feature\Cleanup;

use App\Models\Agent;
use App\Models\AuditLog;
use App\Models\Backup;
use App\Models\BackupDrive;
use App\Models\DeviceMediaCopy;
use App\Models\Event;
use App\Models\Media;
use App\Models\Notification;
use App\Models\SystemSetting;
use App\Models\User;
use App\Services\CleanupService;
use Carbon\Carbon;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Testing\TestResponse;
use Tests\ApiTestCase;
use Tests\Support\MakesClips;

/**
 * Local cleanup after a meeting closes (07, 6.4; 06, S-19 and Gate 6). The server says what a
 * computer may clean and when, from its records: a clip somebody kept leaves a computer only
 * when it is on the server and on a backup disk with the server's hash, said when the copy goes
 * to the trash and again before it is purged; a disk lost in between puts the copy back. What
 * an administrator decides is the policy, and a hold or a start for one meeting.
 */
class LocalCleanupTest extends ApiTestCase
{
    use MakesClips;

    private const HASH = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

    private Event $meeting;

    private User $jane;

    private User $peter;

    private Agent $janesDevice;

    private Agent $petersDevice;

    private User $admin;

    protected function setUp(): void
    {
        parent::setUp();

        Carbon::setTestNow('2026-12-28 10:00:00');
        $this->meeting = $this->meeting(['code' => 'NAIROBI-2027', 'name' => 'Nairobi 2027']);
        $this->admin = $this->actingAsRole('admin');
        $this->jane = User::factory()->create(['name' => 'Jane Wanjiru']);
        $this->jane->roles()->attach(\App\Models\Role::firstOrCreate(['slug' => 'editor'], ['name' => 'Editor']));
        $this->peter = User::factory()->create(['name' => 'Peter Kamau']);
        $this->peter->roles()->attach(\App\Models\Role::firstOrCreate(['slug' => 'editor'], ['name' => 'Editor']));
        $this->janesDevice = $this->device($this->jane);
        $this->petersDevice = $this->device($this->peter);
    }

    protected function tearDown(): void
    {
        Carbon::setTestNow();

        parent::tearDown();
    }

    // ---------------------------------------------------------------- helpers

    private function aClip(User $editor, string $tag, array $over = []): Media
    {
        $clip = $this->clip($this->meeting, $editor, $over + [
            'media_id' => 'MED-'.$tag, 'clip_tag' => $tag, 'size_bytes' => 1000,
            'tag_status' => Media::TAG_TAGGED, 'display_filename' => "NAME_{$tag}.mp4", 'checksum' => self::HASH,
            'storage_state' => Media::STORAGE_STORED, 'storage_sha256' => self::HASH,
        ]);
        $this->copy($clip, $editor->id === $this->jane->id ? $this->janesDevice : $this->petersDevice, $editor, $this->meeting)
            ->forceFill(['path' => "/Volumes/Work/Gate1/{$tag}.mp4", 'sha256' => self::HASH])->save();

        return $clip;
    }

    /** A disk registered, marked and in service; lost or retired when asked. */
    private function disk(string $label, bool $lost = false, bool $retired = false): BackupDrive
    {
        return BackupDrive::create([
            'label' => $label, 'hardware_id' => 'USB-'.$label, 'fs_uuid' => 'UUID-'.$label, 'capacity_bytes' => 4000, 'free_bytes' => 3000, 'used_bytes' => 0,
            'status' => $retired ? BackupDrive::RETIRED : BackupDrive::ACTIVE, 'lost_at' => $lost ? now() : null,
            'marker_token' => 'token-'.$label, 'marked_at' => now()->subDay(), 'registered_by' => $this->admin->id, 'purpose' => 'primary',
        ]);
    }

    private function onDisk(Media $clip, BackupDrive $disk, bool $verified = true): Backup
    {
        return Backup::create(['media_id' => $clip->id, 'backup_drive_id' => $disk->id, 'backed_up_by' => $this->jane->id, 'backup_path' => 'Gate 1/'.$clip->display_filename, 'checksum' => self::HASH, 'is_verified' => $verified, 'verified_at' => now(), 'bytes' => 1000]);
    }

    private function close(Carbon $at): void
    {
        $this->meeting->forceFill(['closeout_state' => Event::CLOSEOUT_CLOSED, 'closed_at' => $at, 'closed_by' => $this->admin->id])->save();
    }

    private function policy(array $over = []): void
    {
        $settings = $over + ['enabled' => true, 'trash_after_days' => 1, 'purge_after_days' => 7, 'unkept' => true];

        foreach ($settings as $key => $value) {
            SystemSetting::set("cleanup.{$key}", is_bool($value) ? ($value ? '1' : '0') : (string) $value, is_bool($value) ? 'boolean' : 'integer', 'cleanup');
        }
    }

    private function ask(Agent $device, string $method, string $url, array $body = []): TestResponse
    {
        return $this->actingAs($device->user, 'api')->withHeader('X-Agent-Id', $device->agent_id)->json($method, $url, $body);
    }

    private function plan(Agent $device): array
    {
        return $this->ask($device, 'GET', '/api/agent/cleanup/plan')->assertOk()->json();
    }

    /** What the plan says to do, as sets of media ids. */
    private function told(Agent $device, string $part): array
    {
        return array_column($this->plan($device)[$part], 'media_id');
    }

    /** The report sent; the caller reads the answer or asserts on it. */
    private function say(Agent $device, array $items): TestResponse
    {
        return $this->ask($device, 'POST', '/api/agent/cleanup/report', ['items' => $items])->assertOk();
    }

    private function beat(Agent $device): TestResponse
    {
        return $this->actingAs($device->user, 'api')->withHeader('X-Agent-Id', $device->agent_id)->postJson('/api/agent/device/heartbeat', []);
    }

    /** The report sent, and the server's answer. */
    private function hear(Agent $device, array $items): array
    {
        return $this->say($device, $items)->json();
    }

    private function stateOf(Media $clip, ?Agent $device = null): string
    {
        return DeviceMediaCopy::where('media_id', $clip->id)->where('agent_id', ($device ?? $this->janesDevice)->id)->value('state');
    }

    // ---------------------------------------------------------------- the policy

    public function test_the_policy_is_an_administrators_and_every_value_is_checked_before_anything_is_kept(): void
    {
        // Until an administrator says so, nothing is cleaned; the other numbers are the defaults
        $this->actingAs($this->admin, 'api')->getJson('/api/cleanup/policy')->assertOk()
            ->assertJsonPath('settings', ['enabled' => false, 'trash_after_days' => 3, 'purge_after_days' => 7, 'unkept' => true]);
        $this->actingAsRole('team-lead');
        $this->getJson('/api/cleanup/policy')->assertStatus(403);
        $this->actingAs($this->admin, 'api');
        $this->actingAsRole('backup-lead');
        $this->putJson('/api/cleanup/policy', ['enabled' => true])->assertStatus(403);
        $this->actingAs($this->admin, 'api');

        $this->actingAs($this->admin, 'api');
        $this->putJson('/api/cleanup/policy', ['enabled' => true, 'purge_after_days' => 0])->assertStatus(422)->assertJsonPath('error', 'bad_setting');
        $this->putJson('/api/cleanup/policy', ['trash_after_days' => 366])->assertStatus(422);
        $this->putJson('/api/cleanup/policy', ['trash_after_days' => 'soon'])->assertStatus(422);
        $this->putJson('/api/cleanup/policy', ['enabled' => 'yes'])->assertStatus(422);
        $this->putJson('/api/cleanup/policy', ['whatever' => 1])->assertStatus(422);
        $this->assertFalse((bool) SystemSetting::get('cleanup.enabled'), 'nothing was kept of a refused change');

        $this->putJson('/api/cleanup/policy', ['enabled' => true, 'trash_after_days' => '10', 'purge_after_days' => 14, 'unkept' => false])->assertOk()
            ->assertJsonPath('settings', ['enabled' => true, 'trash_after_days' => 10, 'purge_after_days' => 14, 'unkept' => false]);
        $this->assertDatabaseHas('audit_logs', ['action' => 'cleanup.settings', 'user_id' => $this->admin->id]);
        $this->assertDatabaseHas('system_settings', ['key' => 'cleanup.unkept', 'value' => '0']);
        $this->getJson('/api/cleanup/policy')->assertOk()->assertJsonPath('settings.trash_after_days', 10);
    }

    public function test_nothing_is_cleaned_while_the_policy_is_off_or_the_meeting_is_in_progress(): void
    {
        $clip = $this->aClip($this->jane, 'C0001');
        $this->onDisk($clip, $this->disk('ARCHIVE-1'));

        $this->assertSame(['trash' => [], 'purge' => [], 'put_back' => []], array_intersect_key($this->plan($this->janesDevice), ['trash' => 1, 'purge' => 1, 'put_back' => 1]));
        $this->beat($this->janesDevice)->assertOk()->assertJsonPath('cleanup_due', false);

        $this->policy();

        $this->assertSame([], $this->told($this->janesDevice, 'trash'), 'a meeting in progress keeps its clips on the computers');
        $this->beat($this->janesDevice)->assertOk()->assertJsonPath('cleanup_due', false);

        $this->close(now());

        $this->beat($this->janesDevice)->assertOk()->assertJsonPath('cleanup_due', true);
        $this->assertSame([], $this->told($this->janesDevice, 'trash'), 'closed yesterday, it waits the policy\'s day');
        $this->beat($this->petersDevice)->assertOk()->assertJsonPath('cleanup_due', false, 'a computer with nothing of a closed meeting is not asked');

        Carbon::setTestNow(now()->addDays(2));

        $plan = $this->plan($this->janesDevice);
        $this->assertSame(['MED-C0001'], array_column($plan['trash'], 'media_id'));
        $this->assertSame('closed', $plan['trash'][0]['why']);
        $this->assertSame('/Volumes/Work/Gate1/C0001.mp4', $plan['trash'][0]['path']);
        $this->assertSame('NAME_C0001.mp4', $plan['trash'][0]['filename']);
        $this->assertSame('Gate 1 Trash', $plan['trash_folder']);
        $this->assertFalse($plan['meetings'][0]['held']);
    }

    // ---------------------------------------------------------------- Gate 6

    public function test_a_clip_leaves_a_computer_only_when_it_is_on_the_server_and_on_a_disk(): void
    {
        $this->policy(['trash_after_days' => 0]);
        $inService = $this->disk('ARCHIVE-1');
        $lost = $this->disk('ARCHIVE-2', lost: true);
        $retired = $this->disk('ARCHIVE-3', retired: true);
        $readBackBadly = $this->disk('ARCHIVE-4');

        $safe = $this->aClip($this->jane, 'C0001');
        $this->onDisk($safe, $inService);
        $safeTwice = $this->aClip($this->jane, 'C0002');
        $this->onDisk($safeTwice, $inService);
        $this->onDisk($safeTwice, $lost);

        $noCopy = $this->aClip($this->jane, 'C0003');
        $onLost = $this->aClip($this->jane, 'C0004');
        $this->onDisk($onLost, $lost);
        $wrongHash = $this->aClip($this->jane, 'C0005');
        $this->onDisk($wrongHash, $readBackBadly, verified: false);
        $onRetired = $this->aClip($this->jane, 'C0006');
        $this->onDisk($onRetired, $retired);
        $notStored = $this->aClip($this->jane, 'C0007', ['storage_state' => Media::STORAGE_QUEUED, 'storage_sha256' => null]);
        $this->onDisk($notStored, $inService);
        $failedUpload = $this->aClip($this->jane, 'C0008', ['storage_state' => Media::STORAGE_FAILED]);
        $unnamedKept = $this->aClip($this->jane, 'C0009', ['tag_status' => Media::TAG_UNTAGGED, 'display_filename' => null]);
        $this->onDisk($unnamedKept, $inService);
        $legacy = $this->aClip($this->jane, 'C0010', ['tag_status' => Media::LEGACY, 'storage_state' => Media::LEGACY, 'ingest_state' => Media::LEGACY]);
        $this->onDisk($legacy, $inService);
        $setAside = $this->aClip($this->jane, 'C0011', ['tag_status' => Media::TAG_DISCARDED, 'storage_state' => Media::STORAGE_SKIPPED]);
        $neverNamed = $this->aClip($this->jane, 'C0012', ['tag_status' => Media::TAG_PENDING, 'storage_state' => Media::STORAGE_NOT_QUEUED]);

        $this->close(now());

        $this->assertSame(['MED-C0001', 'MED-C0002', 'MED-C0009', 'MED-C0011', 'MED-C0012'], $this->told($this->janesDevice, 'trash'));
        $this->assertSame(['MED-C0011', 'MED-C0012'], array_values(array_filter(array_map(fn ($one) => $one['why'] === 'unkept' ? $one['media_id'] : null, $this->plan($this->janesDevice)['trash']))));

        // The record of the board says the rest as kept back, with why in a count
        $this->actingAs($this->admin, 'api');
        $card = $this->getJson('/api/cleanup/board')->assertOk()->json('meetings.0');
        $this->actingAs($this->jane, 'api');
        $this->assertSame(5, $card['to_clean']);
        $this->assertSame(7, $card['kept_back']);
        $this->assertSame('cleaning', $card['state']);
        $this->assertSame(1, $card['with_copies']);

        // A computer that says it trashed what it may not is asked to put it back, and the copy is known to be in the trash meanwhile
        $answer = $this->hear($this->janesDevice, [
            ['media_id' => 'MED-C0003', 'action' => 'trashed', 'trash_path' => '/Volumes/Work/Gate1 Trash/NAIROBI-2027/C0003 C0003.mp4'],
            ['media_id' => 'MED-C0001', 'action' => 'trashed', 'trash_path' => '/Volumes/Work/Gate1 Trash/NAIROBI-2027/C0001 NAME_C0001.mp4'],
        ]);
        $this->assertSame('put_back', $answer['answered'][0]['action']);
        $this->assertFalse($answer['answered'][0]['ok']);
        $this->assertSame('keep_it', $answer['answered'][0]['error']);
        $this->assertSame('/Volumes/Work/Gate1 Trash/NAIROBI-2027/C0003 C0003.mp4', $answer['answered'][0]['trash_path']);
        $this->assertTrue($answer['answered'][1]['ok']);
        $this->assertSame(1, $answer['trashed']);
        $this->assertSame(DeviceMediaCopy::TRASHED, $this->stateOf($noCopy));
        $this->assertSame(DeviceMediaCopy::TRASHED, $this->stateOf($safe));

        // Put back as asked: the copy is on the computer again, as it was, and nothing more is said of it
        $this->say($this->janesDevice, [['media_id' => 'MED-C0003', 'action' => 'put_back']])->assertOk();
        $this->assertSame(DeviceMediaCopy::PRESENT, $this->stateOf($noCopy));
        $this->assertNull(DeviceMediaCopy::where('media_id', $noCopy->id)->value('trash_path'));
        $this->assertNotContains('MED-C0003', $this->told($this->janesDevice, 'trash'));
        $this->assertNotContains('MED-C0003', $this->told($this->janesDevice, 'put_back'));

        // The plan itself puts back a copy in the trash whose clip is no longer on a disk
        $this->say($this->janesDevice, [['media_id' => 'MED-C0001', 'action' => 'purged', 'trash_path' => 'x']])->assertOk()->assertJsonPath('answered.0.ok', false)->assertJsonPath('answered.0.error', 'too_soon');
        $this->assertSame(DeviceMediaCopy::TRASHED, $this->stateOf($safe), 'not purged: its days are not over');
        $this->actingAs($this->admin, 'api')->postJson('/api/backup/disks/'.$inService->id.'/lost', ['note' => 'Gone.'])->assertOk();
        $this->assertSame(['MED-C0001'], $this->told($this->janesDevice, 'put_back'));
        $this->assertSame([], $this->told($this->janesDevice, 'purge'));
    }

    public function test_whether_the_clips_nobody_kept_are_cleaned_is_the_administrators_choice(): void
    {
        $this->policy(['trash_after_days' => 0, 'unkept' => false]);
        $setAside = $this->aClip($this->jane, 'C0011', ['tag_status' => Media::TAG_DISCARDED, 'storage_state' => Media::STORAGE_SKIPPED]);
        $neverNamed = $this->aClip($this->jane, 'C0012', ['tag_status' => Media::TAG_PENDING, 'storage_state' => Media::STORAGE_NOT_QUEUED]);
        $kept = $this->aClip($this->jane, 'C0001');
        $this->onDisk($kept, $this->disk('ARCHIVE-1'));
        $this->close(now());

        $this->assertSame(['MED-C0001'], $this->told($this->janesDevice, 'trash'));

        // Switched on later: what nobody kept goes too; a copy of one already in the trash, from when it was off, stays put until then
        $this->policy(['trash_after_days' => 0, 'unkept' => true]);
        $this->assertSame(['MED-C0011', 'MED-C0012', 'MED-C0001'], $this->told($this->janesDevice, 'trash'), 'as the copies are kept, oldest first');
        $this->say($this->janesDevice, [['media_id' => 'MED-C0011', 'action' => 'trashed', 'trash_path' => '/trash/C0011.mp4']]);

        // Switched off while a copy is in the trash: it goes back, since it is the only copy there is
        $this->policy(['trash_after_days' => 0, 'unkept' => false]);
        $this->assertSame(['MED-C0011'], $this->told($this->janesDevice, 'put_back'));
    }

    // ---------------------------------------------------------------- the days of a cleanup

    public function test_a_day_of_cleanup_from_the_closing_to_the_purge_with_a_disk_lost_in_between(): void
    {
        $this->policy(['trash_after_days' => 1, 'purge_after_days' => 7]);
        $disk = $this->disk('ARCHIVE-1');
        $clip = $this->aClip($this->jane, 'C0001');
        $this->onDisk($clip, $disk);
        $other = $this->aClip($this->peter, 'P0001');
        $this->onDisk($other, $disk);
        $this->close(now()->setTime(18, 0));

        $this->assertSame([], $this->told($this->janesDevice, 'trash'), 'the day of the closing: it waits');

        // The next day at six: the copy goes to the trash, and the record says where and why
        Carbon::setTestNow('2026-12-29 18:00:00');
        $this->assertSame(['MED-C0001'], $this->told($this->janesDevice, 'trash'));
        $answer = $this->hear($this->janesDevice, [['media_id' => 'MED-C0001', 'action' => 'trashed', 'trash_path' => '/Volumes/Work/Gate1 Trash/NAIROBI-2027/C0001 NAME_C0001.mp4']]);
        $this->assertTrue($answer['answered'][0]['ok']);
        $copy = DeviceMediaCopy::where('media_id', $clip->id)->first();
        $this->assertSame(DeviceMediaCopy::TRASHED, $copy->state);
        $this->assertSame('closed', $copy->cleanup_reason);
        $this->assertNotNull($copy->trashed_at);
        $this->assertDatabaseHas('audit_logs', ['action' => 'media.copy_trashed', 'user_id' => $this->jane->id]);
        $this->assertNull($clip->fresh()->deleted_locally_at, 'in the trash is not gone');

        // Said again (a report retried): it stands as it was, and nothing is written twice; the purge waits its days
        $this->say($this->janesDevice, [['media_id' => 'MED-C0001', 'action' => 'trashed', 'trash_path' => '/elsewhere.mp4']])->assertOk()->assertJsonPath('answered.0.ok', true)->assertJsonPath('trashed', 0);
        $this->assertSame('/Volumes/Work/Gate1 Trash/NAIROBI-2027/C0001 NAME_C0001.mp4', $copy->fresh()->trash_path);
        $this->assertSame([], $this->told($this->janesDevice, 'purge'));
        $this->actingAs($this->admin, 'api');
        $card = $this->getJson('/api/cleanup/board')->assertOk()->json('meetings.0');
        $this->assertSame('cleaning', $card['state']);
        $this->assertSame(1, $card['in_trash']);
        $this->assertSame(Carbon::parse('2026-12-29 18:00:00')->addDays(7)->toISOString(), $card['purge_from'], 'the first purge: the first copy\'s seven days');

        // The disk is lost before the purge: the copy is put back, since it is the second copy again
        Carbon::setTestNow('2027-01-06 09:00:00');
        $this->actingAs($this->admin, 'api')->postJson('/api/backup/disks/'.$disk->id.'/lost', ['note' => 'Left in a taxi.'])->assertOk();
        $this->assertSame(['MED-C0001'], $this->told($this->janesDevice, 'put_back'));
        $this->assertSame([], $this->told($this->janesDevice, 'purge'));
        $this->say($this->janesDevice, [['media_id' => 'MED-C0001', 'action' => 'purged']])->assertOk()->assertJsonPath('answered.0.action', 'put_back')->assertJsonPath('answered.0.path', '/Volumes/Work/Gate1/C0001.mp4');
        $this->assertSame(DeviceMediaCopy::TRASHED, $this->stateOf($clip), 'the server\'s word is put_back: still in the trash until the computer says');
        $this->say($this->janesDevice, [['media_id' => 'MED-C0001', 'action' => 'put_back']])->assertOk()->assertJsonPath('put_back', 1);
        $this->assertSame(DeviceMediaCopy::PRESENT, $this->stateOf($clip));
        $this->assertNull(DeviceMediaCopy::where('media_id', $clip->id)->value('trashed_at'));
        $this->assertDatabaseHas('audit_logs', ['action' => 'media.copy_put_back']);
        $this->actingAs($this->admin, 'api');
        $card = $this->getJson('/api/cleanup/board')->assertOk()->json('meetings.0');
        $this->assertSame(2, $card['kept_back'], 'Jane’s, put back, and Peter’s, on the lost disk too');
        $this->assertSame(0, $card['in_trash']);

        // Found and read back: the copy may go to the trash again, and this time it is purged when its days are over
        $this->actingAs($this->admin, 'api');
        $this->postJson('/api/backup/disks/'.$disk->id.'/found')->assertOk();
        $disk->forceFill(['lost_at' => null, 'needs_check' => false])->save();
        $this->assertSame(['MED-C0001'], $this->told($this->janesDevice, 'trash'));
        $this->say($this->janesDevice, [['media_id' => 'MED-C0001', 'action' => 'trashed', 'trash_path' => '/Volumes/Work/Gate1 Trash/NAIROBI-2027/C0001 NAME_C0001.mp4']]);
        $this->assertSame([], $this->told($this->janesDevice, 'purge'));

        Carbon::setTestNow('2027-01-13 09:00:00');
        $purge = $this->plan($this->janesDevice)['purge'];
        $this->assertSame(['MED-C0001'], array_column($purge, 'media_id'));
        $this->assertSame('/Volumes/Work/Gate1 Trash/NAIROBI-2027/C0001 NAME_C0001.mp4', $purge[0]['trash_path']);
        $this->say($this->janesDevice, [['media_id' => 'MED-C0001', 'action' => 'purged']])->assertOk()->assertJsonPath('purged', 1);
        $this->assertSame(DeviceMediaCopy::PURGED, $this->stateOf($clip));
        $this->assertNotNull($clip->fresh()->deleted_locally_at);
        $this->assertDatabaseHas('audit_logs', ['action' => 'media.copy_purged']);
        $this->assertSame(['trash' => [], 'purge' => [], 'put_back' => []], array_intersect_key($this->plan($this->janesDevice), ['trash' => 1, 'purge' => 1, 'put_back' => 1]));

        // The computer's word holds no copy any more, and the leaders' board does not count it as lost
        $this->actingAs($this->jane, 'api')->withHeader('X-Agent-Id', $this->janesDevice->agent_id);
        $this->getJson('/api/agent/clips')->assertOk()->assertJsonMissing(['media_id' => 'MED-C0001']);
        $this->actingAs($this->admin, 'api');
        $card = $this->getJson('/api/cleanup/board')->assertOk()->json('meetings.0');
        $this->assertSame('cleaning', $card['state'], 'Peter’s computer still holds its copy');
        $this->assertSame(1, $card['purged']);
        $this->assertSame(0, $card['gone']);

        // Peter's computer does the same, and the meeting is done
        $this->say($this->petersDevice, [['media_id' => 'MED-P0001', 'action' => 'trashed', 'trash_path' => '/trash/P0001.mp4']]);
        $this->assertSame([], $this->told($this->petersDevice, 'purge'), 'seven days in the trash first');
        Carbon::setTestNow(now()->addDays(7));
        $this->assertSame(['MED-P0001'], $this->told($this->petersDevice, 'purge'));
        $this->say($this->petersDevice, [['media_id' => 'MED-P0001', 'action' => 'purged']])->assertOk()->assertJsonPath('purged', 1);
        $this->actingAs($this->admin, 'api');
        $card = $this->getJson('/api/cleanup/board')->assertOk()->json('meetings.0');
        $this->assertSame('done', $card['state']);
        $this->assertSame(2, $card['purged']);
        $this->assertSame(0, $card['with_copies']);
    }

    // ---------------------------------------------------------------- what an administrator does about one meeting

    public function test_an_administrator_may_hold_a_cleanup_release_it_and_start_it_now(): void
    {
        $this->policy(['trash_after_days' => 10, 'purge_after_days' => 7]);
        $clip = $this->aClip($this->jane, 'C0001');
        $this->onDisk($clip, $this->disk('ARCHIVE-1'));
        $url = '/api/cleanup/meetings/'.$this->meeting->id;

        $this->postJson($url.'/hold', ['reason' => 'Legal asked to wait.'])->assertStatus(409)->assertJsonPath('error', 'meeting_open');
        $this->close(now()->subDays(2));
        $this->actingAsRole('team-lead');
        $this->postJson($url.'/hold', ['reason' => 'Legal asked to wait.'])->assertStatus(403);
        $this->actingAs($this->admin, 'api');
        $this->postJson($url.'/hold', ['reason' => '   '])->assertStatus(422)->assertJsonPath('error', 'reason_required');

        $held = $this->postJson($url.'/hold', ['reason' => 'Legal asked to wait.'])->assertOk()->json('meeting');
        $this->assertSame('held', $held['state']);
        $this->assertSame('Legal asked to wait.', $held['held']['reason']);
        $this->assertSame($this->admin->name, $held['held']['by']);
        $this->assertNull($held['trash_from']);
        $this->assertTrue($held['may_release']);
        $this->assertFalse($held['may_hold']);
        $this->assertDatabaseHas('audit_logs', ['action' => 'meeting.cleanup_held', 'reason' => 'Legal asked to wait.']);

        // Held: the plan says nothing, even for a copy already in the trash whose days are over
        $this->assertSame([], $this->told($this->janesDevice, 'trash'));
        $this->actingAs($this->admin, 'api');
        $this->postJson($url.'/start', [])->assertStatus(409)->assertJsonPath('error', 'held');
        $this->postJson($url.'/hold', ['reason' => 'again'])->assertOk();

        $this->postJson($url.'/release', [])->assertOk()->assertJsonPath('meeting.state', 'waiting')->assertJsonPath('meeting.trash_from', now()->addDays(8)->toISOString());
        $this->postJson($url.'/release', [])->assertStatus(409)->assertJsonPath('error', 'not_held');
        $this->assertDatabaseHas('audit_logs', ['action' => 'meeting.cleanup_released']);

        // Started now: the copies may go today, whatever the day set
        $this->actingAs($this->admin, 'api');
        $this->postJson($url.'/start', [])->assertOk()->assertJsonPath('meeting.state', 'cleaning')->assertJsonPath('meeting.trash_from', now()->toISOString())->assertJsonPath('meeting.may_start', false);
        $this->postJson($url.'/start', [])->assertStatus(409)->assertJsonPath('error', 'already_started');
        $this->assertSame(['MED-C0001'], $this->told($this->janesDevice, 'trash'));
        $this->assertDatabaseHas('audit_logs', ['action' => 'meeting.cleanup_started']);
    }

    // ---------------------------------------------------------------- the board and the clock

    public function test_the_board_says_what_is_on_every_computer_and_who_may_read_it(): void
    {
        $this->policy(['trash_after_days' => 0]);
        $disk = $this->disk('ARCHIVE-1');
        $janes = $this->aClip($this->jane, 'C0001');
        $this->onDisk($janes, $disk);
        $kept = $this->aClip($this->jane, 'C0002');
        $peters = $this->aClip($this->peter, 'P0001');
        $this->onDisk($peters, $disk);
        $gone = $this->aClip($this->jane, 'C0003');
        $this->onDisk($gone, $disk);
        DeviceMediaCopy::where('media_id', $gone->id)->update(['state' => DeviceMediaCopy::DELETED_BY_USER]);
        $this->janesDevice->forceFill(['last_seen_at' => now()])->save();
        $this->petersDevice->forceFill(['last_seen_at' => now()->subHour()])->save();

        // In progress: the meeting is on the board, and says when its cleanup would run
        $this->actingAsRole('team-lead');
        $this->getJson('/api/cleanup/board')->assertOk()->assertJsonPath('meetings.0.state', 'open')->assertJsonPath('meetings.0.in_progress', true);
        $this->actingAsRole('group-leader');
        $this->getJson('/api/cleanup/board')->assertStatus(403);
        $this->actingAsRole('editor');
        $this->getJson('/api/cleanup/board')->assertStatus(403);
        $this->actingAs($this->admin, 'api');
        $this->getJson('/api/cleanup/board')->assertOk()->assertJsonPath('policy.enabled', true);

        $this->close(now()->subDay());
        $this->say($this->janesDevice, [['media_id' => 'MED-C0001', 'action' => 'trashed', 'trash_path' => '/trash/C0001.mp4']]);
        $this->actingAs($this->admin, 'api');

        $board = $this->getJson('/api/cleanup/board')->assertOk()->json();
        $this->assertSame('cleaning', $board['meetings'][0]['state']);
        $this->assertSame(2, $board['meetings'][0]['with_copies']);
        $this->assertSame(1, $board['meetings'][0]['to_clean'], 'Peter\'s, on his computer; Jane\'s is in the trash already');
        $this->assertSame(1, $board['meetings'][0]['in_trash']);
        $this->assertSame(2, $board['meetings'][0]['on_computer']);
        $this->assertSame(1, $board['meetings'][0]['kept_back'], 'one with no copy on a disk');
        $this->assertSame(1, $board['meetings'][0]['gone']);

        [$janesRow, $petersRow] = $board['meetings'][0]['computers'];
        $this->assertSame('Jane Wanjiru', $janesRow['editor']);
        $this->assertTrue($janesRow['online']);
        $this->assertSame(1, $janesRow['in_trash']);
        $this->assertSame(1, $janesRow['kept_back']);
        $this->assertSame(1, $janesRow['gone']);
        $this->assertSame('Peter Kamau', $petersRow['editor']);
        $this->assertFalse($petersRow['online']);
        $this->assertSame(1, $petersRow['to_clean']);

        // Only the meetings asked for
        $this->getJson('/api/cleanup/board?event_id='.$this->meeting->id)->assertOk()->assertJsonCount(1, 'meetings');
    }

    public function test_the_clock_says_once_when_a_cleanup_begins_and_once_when_it_is_done(): void
    {
        $this->policy(['trash_after_days' => 1, 'purge_after_days' => 7]);
        $clip = $this->aClip($this->jane, 'C0001');
        $this->onDisk($clip, $this->disk('ARCHIVE-1'));
        $this->close(now());
        $lead = $this->actingAsRole('team-lead');
        $this->actingAs($this->admin, 'api');

        $this->assertSame(['announced' => 0, 'finished' => 0], app(CleanupService::class)->sweep());

        Carbon::setTestNow(now()->addDay()->addMinute());
        $this->assertSame(['announced' => 1, 'finished' => 0], app(CleanupService::class)->sweep());
        $this->assertSame(['announced' => 0, 'finished' => 0], app(CleanupService::class)->sweep(), 'said once');
        $this->assertDatabaseHas('audit_logs', ['action' => 'meeting.cleanup_announced']);
        foreach ([$this->admin, $lead] as $person) {
            $this->assertDatabaseHas('notifications', ['user_id' => $person->id, 'type' => 'cleanup', 'title' => 'Local cleanup of Nairobi 2027 starts today']);
        }
        $this->assertSame(2, Notification::where('type', 'cleanup')->count(), 'the administrator and the coordinator, nobody else');

        $this->say($this->janesDevice, [['media_id' => 'MED-C0001', 'action' => 'trashed', 'trash_path' => '/trash/C0001.mp4']]);
        $this->assertSame(['announced' => 0, 'finished' => 0], app(CleanupService::class)->sweep(), 'a copy in the trash is not done');

        Carbon::setTestNow(now()->addDays(8));
        $this->assertSame(['announced' => 0, 'finished' => 0], app(CleanupService::class)->sweep(), 'nor one waiting to be purged');
        $this->say($this->janesDevice, [['media_id' => 'MED-C0001', 'action' => 'purged']]);
        $this->assertSame(['announced' => 0, 'finished' => 1], app(CleanupService::class)->sweep());
        $this->assertSame(['announced' => 0, 'finished' => 0], app(CleanupService::class)->sweep());
        $this->assertDatabaseHas('audit_logs', ['action' => 'meeting.cleanup_finished']);
        $this->assertDatabaseHas('notifications', ['user_id' => $lead->id, 'title' => 'Local cleanup of Nairobi 2027 is done']);
        $this->assertNotNull($this->meeting->fresh()->cleanup_finished_at);

        // The command is on the clock, and says the same
        $this->artisan('gate1:cleanup')->expectsOutputToContain('0 announced, 0 finished')->assertSuccessful();
    }

    // ---------------------------------------------------------------- the report

    public function test_a_report_is_read_for_this_computer_only_and_keeps_what_went_wrong(): void
    {
        $this->policy(['trash_after_days' => 0]);
        $disk = $this->disk('ARCHIVE-1');
        $janes = $this->aClip($this->jane, 'C0001');
        $this->onDisk($janes, $disk);
        $peters = $this->aClip($this->peter, 'P0001');
        $this->onDisk($peters, $disk);
        $this->close(now());

        $answer = $this->hear($this->janesDevice, [
            ['media_id' => 'MED-P0001', 'action' => 'trashed', 'trash_path' => '/trash/P0001.mp4'],
            ['media_id' => 'MED-NOPE', 'action' => 'trashed', 'trash_path' => '/trash/nope.mp4'],
            ['media_id' => 'MED-C0001', 'action' => 'failed', 'error' => 'EBUSY: resource busy or locked'],
        ]);
        $this->assertSame('clip_not_here', $answer['answered'][0]['error']);
        $this->assertSame('clip_not_here', $answer['answered'][1]['error']);
        $this->assertSame('EBUSY: resource busy or locked', $answer['answered'][2]['error']);
        $this->assertSame(1, $answer['failed']);
        $this->assertSame(DeviceMediaCopy::PRESENT, $this->stateOf($peters, $this->petersDevice));
        $this->assertSame(DeviceMediaCopy::PRESENT, $this->stateOf($janes));
        $this->assertSame(['MED-C0001'], $this->told($this->janesDevice, 'trash'), 'asked again');

        // Not on the computer when the cleanup came for it: gone, and not by the cleanup
        $answer = $this->hear($this->janesDevice, [['media_id' => 'MED-C0001', 'action' => 'missing']]);
        $this->assertTrue($answer['answered'][0]['ok']);
        $this->assertSame(1, $answer['missing']);
        $this->assertSame(DeviceMediaCopy::MISSING, $this->stateOf($janes));
        $this->assertDatabaseHas('audit_logs', ['action' => 'media.copy_missing']);

        $this->ask($this->janesDevice, 'POST', '/api/agent/cleanup/report', ['items' => [['media_id' => 'MED-C0001', 'action' => 'explode']]])->assertStatus(422);
        $this->ask($this->janesDevice, 'POST', '/api/agent/cleanup/report', ['items' => []])->assertStatus(422);
    }

    public function test_the_earlier_deletion_of_a_meeting_s_clips_is_gone_with_its_endpoints(): void
    {
        $this->getJson('/api/media-deletion/status')->assertNotFound();
        $this->postJson('/api/media-deletion/tasks/complete', ['task_id' => 1, 'device_id' => 'DEVICE-1', 'status' => 'completed'])->assertNotFound();
        $this->postJson('/api/media-deletion/event/1/trigger', ['confirm' => true, 'reason' => 'a reason long enough'])->assertNotFound();
        $this->assertArrayNotHasKey('media:process-deletion', Artisan::all());
        $this->assertArrayHasKey('gate1:cleanup', Artisan::all());
        $this->assertNull(config('gate1.media_deletion_enabled'));
    }
}
