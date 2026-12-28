<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * The backup disks (07, 6.3; 06, section 5): the second copy of every renamed clip, on two or
 * three registered hard disks, made at each editor's computer, at set times, only for what is new.
 * A disk is registered by a backup lead with a label, marked the first time it is plugged in (a
 * marker file carries its token), and each editor has a current disk: the last one used at their
 * desk. Every run at a desk is kept, and every round of the day is a worksheet the team works
 * through. A copy (`backups`) counts only when its hash matched, and remembers which computer
 * made it, in which run, and when it was last read back.
 */
return new class extends Migration
{
    public function up(): void
    {
        // A disk is registered before any computer has seen it, so what it is by its hardware is
        // learned when it is first plugged in
        DB::statement('ALTER TABLE backup_drives ALTER COLUMN hardware_id DROP NOT NULL');

        Schema::table('backup_drives', function (Blueprint $table) {
            $table->string('marker_token', 48)->nullable()->unique();
            $table->string('registration_code', 16)->nullable()->unique();
            $table->foreignId('registered_by')->nullable()->constrained('users')->nullOnDelete();
            $table->string('filesystem', 16)->nullable();
            $table->bigInteger('free_bytes')->nullable();
            $table->timestamp('marked_at')->nullable();
            $table->timestamp('full_at')->nullable();
            $table->timestamp('last_seen_at')->nullable();
            $table->timestamp('attached_at')->nullable();
            $table->boolean('needs_check')->default(false);
            $table->text('note')->nullable();
        });

        Schema::create('backup_runs', function (Blueprint $table) {
            $table->id();
            $table->foreignId('event_id')->constrained()->cascadeOnDelete();
            $table->foreignId('backup_drive_id')->constrained()->cascadeOnDelete();
            $table->foreignId('user_id')->comment('the editor at whose desk')->constrained('users')->cascadeOnDelete();
            $table->foreignId('agent_id')->nullable()->constrained('agents')->nullOnDelete();
            $table->string('triggered', 16)->default('plug');
            $table->unsignedInteger('planned')->default(0);
            $table->unsignedInteger('copied')->default(0);
            $table->unsignedInteger('failed')->default(0);
            $table->unsignedInteger('skipped')->default(0);
            $table->unsignedBigInteger('bytes')->default(0);
            $table->timestamp('started_at');
            $table->timestamp('ended_at')->nullable();
            $table->string('end_reason', 24)->nullable();
            $table->text('failure')->nullable();
            $table->timestamps();

            $table->index(['event_id', 'started_at']);
            $table->index('backup_drive_id');
            $table->index(['user_id', 'started_at']);
        });

        Schema::table('backups', function (Blueprint $table) {
            $table->foreignId('agent_id')->nullable()->constrained('agents')->nullOnDelete();
            $table->foreignId('run_id')->nullable()->constrained('backup_runs')->nullOnDelete();
            $table->unsignedBigInteger('bytes')->nullable();
            $table->timestamp('checked_at')->nullable();
            $table->string('problem', 32)->nullable();
            $table->index('is_verified');
        });

        Schema::create('backup_drive_editors', function (Blueprint $table) {
            $table->id();
            $table->foreignId('backup_drive_id')->constrained()->cascadeOnDelete();
            $table->foreignId('user_id')->constrained('users')->cascadeOnDelete();
            $table->boolean('current')->default(false);
            $table->timestamp('first_at')->nullable();
            $table->timestamp('last_at')->nullable();
            $table->foreignId('assigned_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamp('assigned_at')->nullable();
            $table->timestamps();

            $table->unique(['backup_drive_id', 'user_id']);
            $table->index(['user_id', 'current']);
        });

        Schema::create('backup_rounds', function (Blueprint $table) {
            $table->id();
            $table->foreignId('event_id')->constrained()->cascadeOnDelete();
            $table->timestamp('at');
            $table->foreignId('user_id')->constrained('users')->cascadeOnDelete();
            $table->foreignId('backup_drive_id')->nullable()->constrained()->nullOnDelete();
            $table->unsignedInteger('new_clips')->default(0);
            $table->unsignedBigInteger('new_bytes')->default(0);
            $table->string('state', 16)->default('pending');
            $table->foreignId('run_id')->nullable()->constrained('backup_runs')->nullOnDelete();
            $table->text('reason')->nullable();
            $table->foreignId('by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamp('notified_at')->nullable();
            $table->timestamps();

            $table->unique(['event_id', 'at', 'user_id']);
            $table->index(['event_id', 'state']);
        });

        $settings = [
            ['key' => 'backup.round_times', 'value' => '13:00,18:00', 'type' => 'string', 'group' => 'backup', 'description' => 'The hours of the day, as HH:MM separated by commas, at which the backup team makes its rounds'],
            ['key' => 'backup.every_hours', 'value' => '12', 'type' => 'integer', 'group' => 'backup', 'description' => 'An editor with new clips and no backup for this long is shown as overdue'],
            ['key' => 'backup.verify_every_days', 'value' => '7', 'type' => 'integer', 'group' => 'backup', 'description' => 'A disk is read back, file by file, when it is plugged in after this many days'],
        ];

        foreach ($settings as $setting) {
            DB::table('system_settings')->insertOrIgnore($setting + ['created_at' => now(), 'updated_at' => now()]);
        }
    }

    public function down(): void
    {
        DB::table('system_settings')->whereIn('key', ['backup.round_times', 'backup.every_hours', 'backup.verify_every_days'])->delete();

        Schema::dropIfExists('backup_rounds');
        Schema::dropIfExists('backup_drive_editors');

        Schema::table('backups', function (Blueprint $table) {
            $table->dropIndex(['is_verified']);
            $table->dropConstrainedForeignId('run_id');
            $table->dropConstrainedForeignId('agent_id');
            $table->dropColumn(['bytes', 'checked_at', 'problem']);
        });

        Schema::dropIfExists('backup_runs');

        // The disks registered but never plugged in have nothing on them; a marked disk that the
        // computer told nothing of its hardware keeps the column from being required again
        DB::table('backup_drives')->whereNull('hardware_id')->whereNull('marker_token')->delete();

        Schema::table('backup_drives', function (Blueprint $table) {
            $table->dropUnique(['marker_token']);
            $table->dropUnique(['registration_code']);
            $table->dropConstrainedForeignId('registered_by');
            $table->dropColumn(['marker_token', 'registration_code', 'filesystem', 'free_bytes', 'marked_at', 'full_at', 'last_seen_at', 'attached_at', 'needs_check', 'note']);
        });

        DB::statement('ALTER TABLE backup_drives ALTER COLUMN hardware_id SET NOT NULL');
    }
};
