<?php

namespace Tests\Feature\Backup;

use App\Models\BackupDisk;
use App\Models\BackupDrive;
use Tests\ApiTestCase;

/**
 * Two registries describe the same drives until they are merged. Registering a
 * drive in one must produce its counterpart in the other.
 */
class DriveRegistriesTest extends ApiTestCase
{
    public function test_binding_a_drive_as_an_editor_creates_its_disk_record(): void
    {
        $editor = $this->actingAsRole('editor');

        $response = $this->postJson('/api/agent/backup-drive/bind', [
            'hardware_id' => 'USB-AAAA-1111',
            'label' => 'Mary drive',
            'capacity_bytes' => 2000000000000,
        ]);

        $response->assertStatus(200)
            ->assertJsonPath('status', 'bound')
            ->assertJsonPath('display_label', 'Mary drive');

        $drive = BackupDrive::where('hardware_id', 'USB-AAAA-1111')->first();
        $disk = BackupDisk::find($response->json('disk_id'));

        $this->assertSame($editor->id, $drive->bound_by_user_id);
        $this->assertSame($drive->id, $response->json('backup_drive_id'));

        $this->assertNotNull($disk);
        $this->assertSame('USB-AAAA-1111', $disk->hardware_id);
        $this->assertSame('Mary drive', $disk->name);
        $this->assertSame('active', $disk->status);
        $this->assertSame(2000000000000, (int) $disk->capacity_bytes);

        // Binding the same drive again does not create a second record
        $again = $this->postJson('/api/agent/backup-drive/bind', ['hardware_id' => 'USB-AAAA-1111', 'label' => 'Mary drive']);

        $this->assertSame($response->json('disk_id'), $again->json('disk_id'));
        $this->assertSame(1, BackupDrive::count());
        $this->assertSame(1, BackupDisk::count());
    }

    public function test_a_drive_without_a_label_gets_a_readable_name(): void
    {
        $this->actingAsRole('editor');

        $this->postJson('/api/agent/backup-drive/bind', ['hardware_id' => 'USB-BBBB-2222'])->assertStatus(200);

        $this->assertSame('Drive USB-BBBB-2222', BackupDisk::where('hardware_id', 'USB-BBBB-2222')->value('name'));
    }

    public function test_another_editor_cannot_take_over_a_bound_drive(): void
    {
        $this->actingAsRole('editor');
        $this->postJson('/api/agent/backup-drive/bind', ['hardware_id' => 'USB-CCCC-3333', 'label' => 'Original'])->assertStatus(200);
        $originalOwnerId = BackupDrive::where('hardware_id', 'USB-CCCC-3333')->value('bound_by_user_id');

        $other = $this->actingAsRole('editor');

        $this->postJson('/api/agent/backup-drive/bind', ['hardware_id' => 'USB-CCCC-3333', 'label' => 'Stolen'])
            ->assertStatus(409)
            ->assertJsonPath('error', 'drive_already_bound');

        $drive = BackupDrive::where('hardware_id', 'USB-CCCC-3333')->first();

        $this->assertSame($originalOwnerId, $drive->bound_by_user_id);
        $this->assertSame('Original', $drive->label);
        $this->assertNotSame($other->id, $drive->bound_by_user_id);
    }

    public function test_the_editor_who_bound_a_drive_can_bind_it_again(): void
    {
        $editor = $this->actingAsRole('editor');

        $this->postJson('/api/agent/backup-drive/bind', ['hardware_id' => 'USB-DDDD-4444', 'label' => 'Mine'])->assertStatus(200);
        $this->postJson('/api/agent/backup-drive/bind', ['hardware_id' => 'USB-DDDD-4444', 'label' => 'Renamed'])->assertStatus(200);

        $this->assertSame($editor->id, BackupDrive::where('hardware_id', 'USB-DDDD-4444')->value('bound_by_user_id'));
        $this->assertSame('Renamed', BackupDrive::where('hardware_id', 'USB-DDDD-4444')->value('label'));
    }

    public function test_staff_who_run_the_meeting_may_rebind_a_drive(): void
    {
        $this->actingAsRole('editor');
        $this->postJson('/api/agent/backup-drive/bind', ['hardware_id' => 'USB-EEEE-5555', 'label' => 'Old'])->assertStatus(200);

        $lead = $this->actingAsRole('team-lead');

        $this->postJson('/api/agent/backup-drive/bind', ['hardware_id' => 'USB-EEEE-5555', 'label' => 'Reassigned'])->assertStatus(200);

        $this->assertSame($lead->id, BackupDrive::where('hardware_id', 'USB-EEEE-5555')->value('bound_by_user_id'));
    }

    public function test_registering_a_disk_as_backup_staff_creates_its_drive_record(): void
    {
        $this->actingAsRole('backup');

        $response = $this->postJson('/api/backup/disk/register', [
            'hardware_id' => 'USB-FFFF-6666',
            'name' => 'Archive disk',
            'purpose' => 'offsite',
            'capacity_bytes' => 4000000000000,
        ]);

        $response->assertStatus(200)->assertJsonPath('status', 'registered');

        $drive = BackupDrive::find($response->json('drive_id'));

        $this->assertNotNull($drive);
        $this->assertSame('USB-FFFF-6666', $drive->hardware_id);
        $this->assertSame('Archive disk', $drive->label);
        $this->assertSame('active', $drive->status);
        $this->assertSame(4000000000000, (int) $drive->capacity_bytes);
    }

    public function test_binding_a_drive_again_bring_back_a_retired_disk(): void
    {
        $disk = BackupDisk::create(['hardware_id' => 'USB-GGGG-7777', 'name' => 'Old disk', 'status' => 'retired']);
        $disk->delete();

        $this->actingAsRole('editor');

        $response = $this->postJson('/api/agent/backup-drive/bind', ['hardware_id' => 'USB-GGGG-7777', 'label' => 'Back in service']);

        $restored = BackupDisk::withTrashed()->find($disk->id);

        $this->assertSame($disk->id, $response->json('disk_id'));
        $this->assertNull($restored->deleted_at);
        $this->assertSame('active', $restored->status);
        // The name backup staff gave the disk is kept; an editor's label does not rename it
        $this->assertSame('Old disk', $restored->name);
        $this->assertSame(1, BackupDisk::withTrashed()->count());
    }
}
