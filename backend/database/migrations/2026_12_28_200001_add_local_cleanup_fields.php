<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Local cleanup after a meeting closes (docs/upgrade/02-data-model.md, section 1.2; 07, 6.4).
 * A copy on a computer is moved to the computer's trash and, after the days the administrator
 * set, purged; both moments are kept on the copy, with where it went and why it was cleaned.
 * A meeting's cleanup may be held by an administrator, with the reason, or started at once.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('device_media_copies', function (Blueprint $table) {
            $table->timestamp('trashed_at')->nullable();
            $table->text('trash_path')->nullable();
            $table->timestamp('purged_at')->nullable();
            $table->string('cleanup_reason', 16)->nullable();
        });

        Schema::table('events', function (Blueprint $table) {
            $table->timestamp('cleanup_held_at')->nullable();
            $table->foreignId('cleanup_held_by')->nullable()->constrained('users')->nullOnDelete();
            $table->text('cleanup_hold_reason')->nullable();
            $table->timestamp('cleanup_started_at')->nullable();
            $table->timestamp('cleanup_announced_at')->nullable();
            $table->timestamp('cleanup_finished_at')->nullable();
        });
    }

    public function down(): void
    {
        Schema::table('events', function (Blueprint $table) {
            $table->dropConstrainedForeignId('cleanup_held_by');
            $table->dropColumn(['cleanup_held_at', 'cleanup_hold_reason', 'cleanup_started_at', 'cleanup_announced_at', 'cleanup_finished_at']);
        });

        Schema::table('device_media_copies', function (Blueprint $table) {
            $table->dropColumn(['trashed_at', 'trash_path', 'purged_at', 'cleanup_reason']);
        });
    }
};
