<?php

namespace Tests\Feature\Backup;

use App\Models\Backup;
use App\Models\BackupDrive;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Tests\ApiTestCase;
use Tests\Support\MakesClips;

/**
 * One registry of drives (02, section 2.9; 07, 6.3). The merge keeps every disk and every record.
 * The ways of the earlier registry, kept in 6.3 for the pages that read them, went with those pages
 * on 30 December 2026 (BackupCoverageTest holds what is gone).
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

    public function test_the_earlier_agents_way_to_bind_a_drive_is_gone(): void
    {
        $this->actingAsRole('editor');

        $this->postJson('/api/agent/backup-drive/bind', ['hardware_id' => 'USB-AAAA-1111', 'label' => 'Mary drive'])->assertStatus(404);
        $this->getJson('/api/agent/backup-drives')->assertStatus(404);
        $this->postJson('/api/backup/disk/register', ['hardware_id' => 'USB-AAAA-1111', 'name' => 'Mine'])->assertStatus(404);
        $this->postJson('/api/backup/disks', ['label' => 'MARY-1'])->assertStatus(403);
        $this->assertSame(0, BackupDrive::count(), 'only the storage team registers a drive');
    }
}
