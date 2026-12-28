<?php

namespace Tests\Feature\Backup;

use App\Models\Backup;
use App\Models\BackupDrive;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Tests\ApiTestCase;
use Tests\Support\MakesClips;

/**
 * One registry of drives (02, section 2.9; 07, 6.3). The merge keeps every disk and every record,
 * and the ways of the earlier registry still work, on drives.
 */
class DriveRegistryTest extends ApiTestCase
{
    use MakesClips;

    public function test_the_merge_keeps_every_disk_and_every_record(): void
    {
        // Back to the two registries, with what a meeting leaves in them: the migrations after the merge roll back first, one at a time until the old table is back (whatever is added later), then the merge
        for ($steps = 0; $steps < 12 && ! Schema::hasTable('backup_disks'); $steps++) {
            $this->artisan('migrate:rollback', ['--step' => 1])->assertSuccessful();
        }

        $this->assertGreaterThan(0, $steps, 'something was rolled back');
        $this->assertTrue(Schema::hasTable('backup_disks'), 'back to the two registries');

        $meeting = $this->meeting();
        $editor = \App\Models\User::factory()->create();
        $clip = $this->clip($meeting, $editor);
        $now = now();

        $kept = DB::table('backup_disks')->insertGetId(['hardware_id' => 'USB-KEEP-1', 'name' => 'Archive disk', 'purpose' => 'offsite', 'capacity_bytes' => 4000, 'used_bytes' => 300, 'status' => 'active', 'created_at' => $now, 'updated_at' => $now]);
        $retired = DB::table('backup_disks')->insertGetId(['hardware_id' => 'USB-OLD-2', 'name' => 'Old disk', 'purpose' => 'primary', 'capacity_bytes' => 1000, 'used_bytes' => 1000, 'status' => 'retired', 'created_at' => $now, 'updated_at' => $now]);

        // A drive an agent bound, which is the same hardware as the first disk
        DB::table('backup_drives')->insert(['hardware_id' => 'USB-KEEP-1', 'fs_uuid' => 'FFFF-KEEP-1', 'status' => 'active', 'created_at' => $now, 'updated_at' => $now]);

        foreach ([[$kept, true], [$retired, false]] as [$diskId, $verified]) {
            DB::table('backups')->insert(['media_id' => $clip->id, 'backup_disk_id' => $diskId, 'backed_up_by' => $editor->id, 'backup_path' => '/Volumes/X/C0001.MP4', 'is_verified' => $verified, 'created_at' => $now, 'updated_at' => $now]);
        }

        $this->artisan('migrate', ['--force' => true])->assertSuccessful();

        $this->assertFalse(Schema::hasTable('backup_disks'));
        $this->assertSame(['USB-KEEP-1', 'USB-OLD-2'], BackupDrive::orderBy('hardware_id')->pluck('hardware_id')->all(), 'one drive for each hardware, never two');

        $one = BackupDrive::where('hardware_id', 'USB-KEEP-1')->first();

        $this->assertSame('Archive disk', $one->display_label, 'the name backup staff gave it');
        $this->assertSame('FFFF-KEEP-1', $one->fs_uuid, 'what the agent said of it is kept');
        $this->assertSame('offsite', $one->purpose);
        $this->assertSame(4000, $one->capacity_bytes);
        $this->assertSame(300, $one->used_bytes);
        $this->assertFalse($one->marked(), 'registered, and marked the first time it is plugged in (6.3)');
        $this->assertFalse($one->inService(), 'and so not in service until then');

        $two = BackupDrive::where('hardware_id', 'USB-OLD-2')->first();

        $this->assertSame('retired', $two->status, 'a disk that was retired is a drive that is');
        $this->assertFalse($two->inService());

        $this->assertSame(
            Backup::join('backup_drives', 'backup_drives.id', '=', 'backups.backup_drive_id')->orderBy('backup_drives.hardware_id')->pluck('backups.is_verified')->all(),
            [true, false],
            'every record still points at its own drive, verified as it was'
        );
        $this->assertSame('NO', DB::selectOne("select is_nullable from information_schema.columns where table_name = 'backups' and column_name = 'backup_drive_id'")->is_nullable);
    }

    public function test_backup_staff_register_a_drive_once_and_a_record_and_its_check_work_on_it(): void
    {
        $staff = $this->actingAsRole('backup');

        $first = $this->postJson('/api/backup/disk/register', ['hardware_id' => 'USB-FFFF-6666', 'name' => 'Archive disk', 'purpose' => 'offsite', 'capacity_bytes' => 4000])
            ->assertStatus(200)
            ->assertJsonPath('status', 'registered')
            ->assertJsonPath('name', 'Archive disk');

        $this->assertSame($first->json('backup_drive_id'), $first->json('disk_id'), 'the earlier name of the id is the id');
        $this->assertSame(1, BackupDrive::count());

        // Registering it again is the same drive, not a second one
        $again = $this->postJson('/api/backup/disk/register', ['hardware_id' => 'USB-FFFF-6666', 'name' => 'Archive disk, desk drawer', 'purpose' => 'offsite', 'capacity_bytes' => 4000])->assertStatus(200);

        $this->assertSame($first->json('backup_drive_id'), $again->json('backup_drive_id'));
        $this->assertSame(1, BackupDrive::count());
        $this->assertSame('Archive disk, desk drawer', BackupDrive::first()->display_label);

        $meeting = $this->meeting();
        $clip = $this->clip($meeting, \App\Models\User::factory()->create());
        $drive = $first->json('backup_drive_id');

        // A record with the id under its earlier name, and its check under its new one
        $this->postJson('/api/backup/create', ['media_id' => $clip->media_id, 'backup_disk_id' => $drive, 'backup_path' => '/Volumes/Archive/C0001.MP4', 'checksum' => 'abc'])->assertStatus(200)->assertJsonPath('status', 'backed_up');
        $this->assertSame(1000, (int) BackupDrive::first()->used_bytes, 'the drive holds what was put on it');
        $this->postJson('/api/backup/verify', ['media_id' => $clip->media_id, 'backup_drive_id' => $drive, 'checksum' => 'abc'])->assertStatus(200)->assertJsonPath('status', 'verified');

        $this->assertTrue(Backup::first()->is_verified);
        $this->assertDatabaseHas('audit_logs', ['action' => 'backup_drive.register', 'user_id' => $staff->id, 'target_id' => $drive]);

        // The answers that list drives still say a name
        $coverage = $this->getJson('/api/backup/coverage')->assertStatus(200);

        $this->assertSame('Archive disk, desk drawer', $coverage->json('disks.0.name'));
        $this->assertSame(1, $coverage->json('disks.0.verified_backups'));
    }

    public function test_the_earlier_agents_way_to_bind_a_drive_is_gone(): void
    {
        $this->actingAsRole('editor');

        $this->postJson('/api/agent/backup-drive/bind', ['hardware_id' => 'USB-AAAA-1111', 'label' => 'Mary drive'])->assertStatus(404);
        $this->getJson('/api/agent/backup-drives')->assertStatus(404);
        $this->postJson('/api/backup/disk/register', ['hardware_id' => 'USB-AAAA-1111', 'name' => 'Mine'])->assertStatus(403);
        $this->assertSame(0, BackupDrive::count(), 'only the storage team registers a drive');
    }
}
