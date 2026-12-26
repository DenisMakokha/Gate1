<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * The clip's way through the system: copied in, named, uploaded to the
 * server, prepared for playback, flagged for broadcast, and one day removed.
 *
 * Clips that predate this are marked legacy in all three states. None of
 * their files ever reaches the server, so they stay out of every count.
 *
 * From here on, checksum is the full SHA-256 of the source file.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('media', function (Blueprint $table) {
            // Identity: the short tag that is part of every file name
            $table->string('clip_tag', 8)->nullable()->unique();

            // Copy: from the card to the editor's computer
            $table->string('ingest_state', 32)->default('discovered');
            $table->text('ingest_error')->nullable();
            $table->text('source_path')->nullable();
            $table->bigInteger('source_mtime')->nullable();
            $table->timestamp('local_verified_at')->nullable();

            // Name
            $table->string('tag_status', 32)->default('pending');
            $table->timestamp('tagged_at')->nullable();
            $table->timestamp('discarded_at')->nullable();
            $table->timestamp('renamed_at')->nullable();
            $table->text('discard_reason')->nullable();
            $table->string('consent_status', 16)->nullable();
            $table->text('consent_note')->nullable();
            $table->json('extra_metadata')->nullable();
            $table->unsignedInteger('form_version')->nullable();
            $table->unsignedInteger('revision')->default(1);
            $table->text('display_filename')->nullable();

            // Sync: from the editor's computer to the server
            $table->string('storage_state', 32)->default('not_queued');
            $table->text('storage_path')->nullable();
            $table->string('storage_sha256', 64)->nullable(); // a hash, not padded: char(64) would pad a shorter value
            $table->unsignedBigInteger('storage_bytes')->nullable();
            $table->timestamp('storage_verified_at')->nullable();
            $table->integer('upload_priority')->default(0);
            $table->timestamp('upload_queued_at')->nullable();
            $table->text('storage_error')->nullable();

            // Derived: the smaller copy the server makes for playback
            $table->string('proxy_state', 32)->default('pending');
            $table->text('proxy_path')->nullable();
            $table->unsignedInteger('duration_seconds')->nullable();
            $table->unsignedInteger('width')->nullable();
            $table->unsignedInteger('height')->nullable();
            $table->string('codec', 64)->nullable();
            $table->string('container', 32)->nullable();

            // Broadcast
            $table->boolean('broadcast_flagged')->default(false);
            $table->timestamp('flagged_at')->nullable();
            $table->foreignId('flagged_by')->nullable()->constrained('users')->nullOnDelete();

            // Lifecycle
            $table->timestamp('deleted_locally_at')->nullable();
            $table->timestamp('removal_requested_at')->nullable();
            $table->timestamp('removed_from_storage_at')->nullable();

            $table->index(['event_id', 'editor_id', 'ingest_state']);
            $table->index(['event_id', 'editor_id', 'tag_status']);
            $table->index(['storage_state', 'upload_priority']);
            $table->index(['event_id', 'broadcast_flagged']);
            $table->index('camera_session_id');
            $table->index('sd_card_id');
        });

        DB::table('media')->update([
            'ingest_state' => 'legacy',
            'tag_status' => 'legacy',
            'storage_state' => 'legacy',
            'proxy_state' => 'not_needed',
        ]);

        // Older clips already carry the tag at the end of their id: MED-XXXXXXXX
        DB::statement("UPDATE media SET clip_tag = UPPER(SUBSTRING(media_id FROM 5)) WHERE media_id ~ '^MED-.{8}$'");
    }

    public function down(): void
    {
        Schema::table('media', function (Blueprint $table) {
            $table->dropIndex(['event_id', 'editor_id', 'ingest_state']);
            $table->dropIndex(['event_id', 'editor_id', 'tag_status']);
            $table->dropIndex(['storage_state', 'upload_priority']);
            $table->dropIndex(['event_id', 'broadcast_flagged']);
            $table->dropIndex(['camera_session_id']);
            $table->dropIndex(['sd_card_id']);
            $table->dropUnique(['clip_tag']);
            $table->dropConstrainedForeignId('flagged_by');
            $table->dropColumn([
                'clip_tag',
                'ingest_state', 'ingest_error', 'source_path', 'source_mtime', 'local_verified_at',
                'tag_status', 'tagged_at', 'discarded_at', 'renamed_at', 'discard_reason',
                'consent_status', 'consent_note', 'extra_metadata', 'form_version', 'revision', 'display_filename',
                'storage_state', 'storage_path', 'storage_sha256', 'storage_bytes', 'storage_verified_at',
                'upload_priority', 'upload_queued_at', 'storage_error',
                'proxy_state', 'proxy_path', 'duration_seconds', 'width', 'height', 'codec', 'container',
                'broadcast_flagged', 'flagged_at',
                'deleted_locally_at', 'removal_requested_at', 'removed_from_storage_at',
            ]);
        });
    }
};
