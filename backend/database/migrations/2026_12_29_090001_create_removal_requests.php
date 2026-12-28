<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Removal requests (docs/upgrade/02-data-model.md, section 1.11; 07, 6.5; 06, S-18). A clip
 * leaves the server only when an administrator asks for it with a reason and a second
 * administrator approves: the request, what became of each of its clips, and who decided.
 * A copy on a backup disk is asked to be erased when its clip is removed, and says when it
 * was, since a disk is only touched when it is plugged in at a desk.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('removal_requests', function (Blueprint $table) {
            $table->id();
            $table->string('code', 24)->unique();
            $table->foreignId('event_id')->nullable()->constrained()->nullOnDelete();
            $table->text('reason');
            $table->string('state', 16)->index();
            $table->foreignId('requested_by')->constrained('users');
            $table->timestamp('requested_at');
            $table->foreignId('reviewed_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamp('reviewed_at')->nullable();
            $table->text('review_note')->nullable();
            $table->timestamp('done_at')->nullable();
            $table->unsignedInteger('clips')->default(0);
            $table->unsignedBigInteger('bytes')->default(0);
            $table->string('error', 500)->nullable();
            $table->timestamps();
        });

        Schema::create('removal_request_items', function (Blueprint $table) {
            $table->id();
            $table->foreignId('removal_request_id')->constrained()->cascadeOnDelete();
            $table->foreignId('media_id')->constrained()->cascadeOnDelete();
            $table->string('state', 16);
            $table->text('storage_path')->nullable();
            $table->text('proxy_path')->nullable();
            $table->unsignedBigInteger('bytes')->default(0);
            $table->string('error', 500)->nullable();
            $table->timestamp('removed_at')->nullable();
            $table->unique(['removal_request_id', 'media_id']);
        });

        Schema::table('backups', function (Blueprint $table) {
            $table->timestamp('erase_asked_at')->nullable();
            $table->timestamp('erased_at')->nullable();
            $table->index(['backup_drive_id', 'erased_at']);
        });
    }

    public function down(): void
    {
        Schema::table('backups', function (Blueprint $table) {
            $table->dropIndex(['backup_drive_id', 'erased_at']);
            $table->dropColumn(['erase_asked_at', 'erased_at']);
        });

        Schema::dropIfExists('removal_request_items');
        Schema::dropIfExists('removal_requests');
    }
};
