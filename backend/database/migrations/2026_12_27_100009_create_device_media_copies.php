<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * One row per clip per device: where the copy is, its full hash, and whether
 * it is still there. This is what makes "undecided", "deleted locally" and a
 * later cleanup exact.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('device_media_copies', function (Blueprint $table) {
            $table->id();
            $table->foreignId('media_id')->constrained()->cascadeOnDelete();
            $table->foreignId('agent_id')->constrained('agents')->cascadeOnDelete();
            $table->foreignId('event_id')->constrained()->cascadeOnDelete();
            $table->foreignId('editor_id')->constrained('users')->cascadeOnDelete();
            $table->text('path');
            $table->string('sha256', 64)->nullable(); // a hash, not padded: char(64) would pad a shorter value
            $table->unsignedBigInteger('size_bytes')->default(0);
            $table->string('state', 32)->default('present');
            $table->unsignedInteger('rename_count')->default(0);
            $table->timestamp('verified_at')->nullable();
            $table->timestamp('last_seen_at')->nullable();
            $table->timestamps();

            $table->unique(['media_id', 'agent_id']);
            $table->index(['agent_id', 'state']);
            $table->index(['editor_id', 'state']);
            $table->index(['event_id', 'state']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('device_media_copies');
    }
};
