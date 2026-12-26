<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Close-out of a meeting: who has not finished, and whether the meeting may
 * close. Meetings that predate this are closed as far as close-out is
 * concerned: there is nothing left for it to check.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('events', function (Blueprint $table) {
            $table->string('timezone', 64)->default('Africa/Nairobi');
            $table->string('closeout_state', 32)->default('not_started');
            $table->timestamp('closeout_started_at')->nullable();
            $table->timestamp('closed_at')->nullable();
            $table->foreignId('closed_by')->nullable()->constrained('users')->nullOnDelete();
            $table->boolean('upload_untagged_allowed')->default(false);
        });

        DB::table('events')->update(['closeout_state' => 'closed']);
    }

    public function down(): void
    {
        Schema::table('events', function (Blueprint $table) {
            $table->dropConstrainedForeignId('closed_by');
            $table->dropColumn(['timezone', 'closeout_state', 'closeout_started_at', 'closed_at', 'upload_untagged_allowed']);
        });
    }
};
