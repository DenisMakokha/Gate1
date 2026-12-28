<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Close-out state per editor per meeting (docs/upgrade/02-data-model.md, section 1.6). One row for
 * every editor with clips in a meeting, made when its close-out starts.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('meeting_signoffs', function (Blueprint $table) {
            $table->id();
            $table->foreignId('event_id')->constrained('events')->cascadeOnDelete();
            $table->foreignId('editor_id')->constrained('users')->cascadeOnDelete();
            $table->string('state', 32)->default('open');
            $table->unsignedInteger('undecided_count')->default(0);
            $table->unsignedInteger('sync_pending_count')->default(0);
            $table->unsignedInteger('uploaded_untagged_count')->default(0);
            $table->text('exempt_reason')->nullable();
            $table->foreignId('signed_off_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamp('signed_off_at')->nullable();
            // When nothing was left outstanding by itself, so a sign-off waiting to be signed can be told apart
            $table->timestamp('ready_at')->nullable();
            $table->timestamps();
            $table->unique(['event_id', 'editor_id']);
        });

        // Whether a sign-off still open keeps the meeting from closing (02, section 3)
        DB::table('system_settings')->insertOrIgnore([
            'key' => 'closeout.block_close', 'value' => '1', 'type' => 'boolean', 'group' => 'closeout',
            'description' => 'Whether a sign-off still open keeps the meeting from closing',
            'created_at' => now(), 'updated_at' => now(),
        ]);
    }

    public function down(): void
    {
        DB::table('system_settings')->where('key', 'closeout.block_close')->delete();
        Schema::dropIfExists('meeting_signoffs');
    }
};
