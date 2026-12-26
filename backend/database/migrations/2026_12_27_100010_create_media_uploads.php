<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * An upload that can stop and continue: how many bytes the server has
 * accepted, and a token the agent presents with every chunk.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('media_uploads', function (Blueprint $table) {
            $table->id();
            $table->foreignId('media_id')->unique()->constrained()->cascadeOnDelete();
            $table->foreignId('agent_id')->constrained('agents')->cascadeOnDelete();
            $table->foreignId('editor_id')->constrained('users')->cascadeOnDelete();
            $table->string('token', 64)->unique();
            $table->text('part_path');
            $table->unsignedBigInteger('offset')->default(0);
            $table->unsignedBigInteger('total_bytes');
            $table->unsignedInteger('chunk_size');
            $table->string('state', 32)->default('initialized');
            $table->integer('priority')->default(0);
            $table->timestamp('slot_acquired_at')->nullable();
            $table->timestamp('last_chunk_at')->nullable();
            $table->text('error')->nullable();
            $table->timestamp('expires_at');
            $table->timestamps();

            $table->index(['state', 'priority']);
            $table->index('agent_id');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('media_uploads');
    }
};
