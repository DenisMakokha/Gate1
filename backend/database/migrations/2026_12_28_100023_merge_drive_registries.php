<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * One registry of drives (docs/upgrade/02-data-model.md, section 2.9; 07, 6.3). Until now backup
 * records pointed at `backup_disks`, while agents bound drives in `backup_drives`, and a stop-gap
 * kept a counterpart of each in the other. The drives are the registry: every disk becomes a
 * drive, every backup record points at it, and the drive learns what Phase 6 needs of it (what it
 * is for, where it is kept and by whom, when it was last read back and when it is due again, which
 * station it is attached to, and whether it was lost).
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('backup_drives', function (Blueprint $table) {
            $table->string('purpose', 16)->default('secondary');
            $table->bigInteger('used_bytes')->default(0);
            $table->string('location')->nullable();
            $table->string('custodian')->nullable();
            $table->timestamp('next_verification_at')->nullable();
            $table->timestamp('last_verified_at')->nullable();
            $table->foreignId('attached_to_agent_id')->nullable()->constrained('agents')->nullOnDelete();
            $table->timestamp('lost_at')->nullable();
        });

        Schema::table('backups', function (Blueprint $table) {
            $table->unsignedBigInteger('backup_drive_id')->nullable();
        });

        if (Schema::hasTable('backup_disks')) {
            foreach (DB::table('backup_disks')->orderBy('id')->get() as $disk) {
                $retired = $disk->deleted_at !== null || $disk->status === 'retired';
                $drive = DB::table('backup_drives')->where('hardware_id', $disk->hardware_id)->first();

                if ($drive === null) {
                    $driveId = DB::table('backup_drives')->insertGetId([
                        'hardware_id' => $disk->hardware_id,
                        'label' => $disk->name,
                        'capacity_bytes' => $disk->capacity_bytes,
                        'status' => $retired ? 'retired' : 'active',
                        'last_used_at' => $disk->last_used_at,
                        'purpose' => $disk->purpose,
                        'used_bytes' => (int) $disk->used_bytes,
                        'created_at' => $disk->created_at,
                        'updated_at' => $disk->updated_at,
                    ]);
                } else {
                    $driveId = $drive->id;

                    // What backup staff wrote of the disk is kept; the label a station gave the drive is not written over
                    DB::table('backup_drives')->where('id', $driveId)->update([
                        'label' => $drive->label !== null && $drive->label !== '' ? $drive->label : $disk->name,
                        'capacity_bytes' => $drive->capacity_bytes ?: $disk->capacity_bytes,
                        'status' => $retired ? 'retired' : $drive->status,
                        'last_used_at' => $drive->last_used_at ?: $disk->last_used_at,
                        'purpose' => $disk->purpose,
                        'used_bytes' => (int) $disk->used_bytes,
                    ]);
                }

                DB::table('backups')->where('backup_disk_id', $disk->id)->update(['backup_drive_id' => $driveId]);
            }

            Schema::table('backups', function (Blueprint $table) {
                $table->dropForeign(['backup_disk_id']);
                $table->dropUnique(['media_id', 'backup_disk_id']);
                $table->dropIndex(['backup_disk_id', 'is_verified']);
                $table->dropColumn('backup_disk_id');
            });

            Schema::dropIfExists('backup_disks');
        }

        // A record that kept no disk points at no drive: nothing may be left that way
        DB::table('backups')->whereNull('backup_drive_id')->delete();
        DB::statement('ALTER TABLE backups ALTER COLUMN backup_drive_id SET NOT NULL');

        Schema::table('backups', function (Blueprint $table) {
            $table->foreign('backup_drive_id')->references('id')->on('backup_drives')->cascadeOnDelete();
            $table->unique(['media_id', 'backup_drive_id']);
            $table->index(['backup_drive_id', 'is_verified']);
        });
    }

    public function down(): void
    {
        Schema::table('backups', function (Blueprint $table) {
            $table->dropForeign(['backup_drive_id']);
            $table->dropUnique(['media_id', 'backup_drive_id']);
            $table->dropIndex(['backup_drive_id', 'is_verified']);
            $table->unsignedBigInteger('backup_disk_id')->nullable();
        });

        Schema::create('backup_disks', function (Blueprint $table) {
            $table->id();
            $table->string('hardware_id')->unique();
            $table->string('name');
            $table->enum('purpose', ['primary', 'secondary', 'offsite'])->default('primary');
            $table->bigInteger('capacity_bytes')->nullable();
            $table->bigInteger('used_bytes')->default(0);
            $table->enum('status', ['active', 'full', 'retired', 'error'])->default('active');
            $table->timestamp('last_used_at')->nullable();
            $table->timestamps();
            $table->softDeletes();
        });

        foreach (DB::table('backup_drives')->orderBy('id')->get() as $drive) {
            $diskId = DB::table('backup_disks')->insertGetId([
                'hardware_id' => $drive->hardware_id,
                'name' => $drive->label !== null && $drive->label !== '' ? $drive->label : "Drive {$drive->hardware_id}",
                'purpose' => in_array($drive->purpose, ['primary', 'secondary', 'offsite'], true) ? $drive->purpose : 'secondary',
                'capacity_bytes' => $drive->capacity_bytes,
                'used_bytes' => (int) $drive->used_bytes,
                'status' => $drive->status === 'retired' ? 'retired' : 'active',
                'last_used_at' => $drive->last_used_at,
                'deleted_at' => $drive->status === 'retired' ? now() : null,
                'created_at' => $drive->created_at,
                'updated_at' => $drive->updated_at,
            ]);

            DB::table('backups')->where('backup_drive_id', $drive->id)->update(['backup_disk_id' => $diskId]);
        }

        DB::statement('ALTER TABLE backups ALTER COLUMN backup_disk_id SET NOT NULL');

        Schema::table('backups', function (Blueprint $table) {
            $table->foreign('backup_disk_id')->references('id')->on('backup_disks')->cascadeOnDelete();
            $table->unique(['media_id', 'backup_disk_id']);
            $table->index(['backup_disk_id', 'is_verified']);
            $table->dropColumn('backup_drive_id');
        });

        Schema::table('backup_drives', function (Blueprint $table) {
            $table->dropConstrainedForeignId('attached_to_agent_id');
            $table->dropColumn(['purpose', 'used_bytes', 'location', 'custodian', 'next_verification_at', 'last_verified_at', 'lost_at']);
        });
    }
};
