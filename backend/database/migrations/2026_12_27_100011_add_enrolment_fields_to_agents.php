<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * A device joins the system by enrolling: an admin, or the rule for the
 * meeting, approves it; a revoked device is refused from then on. Devices
 * that predate this are treated as approved, so that none of them is shut
 * out on the day the columns appear.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('agents', function (Blueprint $table) {
            $table->string('device_type', 32)->default('editor');
            $table->string('enrollment_state', 32)->default('pending');
            $table->foreignId('enrolled_by')->nullable()->constrained('users')->nullOnDelete();
            $table->foreignId('approved_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamp('approved_at')->nullable();
            $table->timestamp('revoked_at')->nullable();
            $table->text('revoke_reason')->nullable();
            $table->string('last_ip', 45)->nullable();
            $table->string('os_version', 100)->nullable();
            $table->string('app_version', 50)->nullable();
            $table->text('working_root')->nullable();
            $table->string('disk_type', 16)->nullable();
            $table->unsignedBigInteger('free_disk_mb')->nullable();
            $table->boolean('encryption_enabled')->nullable();
            $table->string('pinned_ca_fp', 128)->nullable();
        });

        DB::table('agents')->update(['enrollment_state' => 'approved']);
    }

    public function down(): void
    {
        Schema::table('agents', function (Blueprint $table) {
            $table->dropConstrainedForeignId('approved_by');
            $table->dropConstrainedForeignId('enrolled_by');
            $table->dropColumn([
                'device_type', 'enrollment_state', 'approved_at', 'revoked_at', 'revoke_reason',
                'last_ip', 'os_version', 'app_version', 'working_root', 'disk_type',
                'free_disk_mb', 'encryption_enabled', 'pinned_ca_fp',
            ]);
        });
    }
};
