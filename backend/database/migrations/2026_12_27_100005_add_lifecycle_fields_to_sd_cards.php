<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Where a card is: which volume it is, what state it is in, who holds it and
 * for which meeting. The existing hardware_id stays for rows that predate
 * volume identification.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('sd_cards', function (Blueprint $table) {
            $table->string('volume_id', 191)->nullable()->unique();
            $table->string('card_status', 32)->default('registered');
            $table->timestamp('last_seen_at')->nullable();
            $table->foreignId('last_agent_id')->nullable()->constrained('agents')->nullOnDelete();
            $table->foreignId('last_editor_id')->nullable()->constrained('users')->nullOnDelete();
            $table->foreignId('current_event_id')->nullable()->constrained('events')->nullOnDelete();
            $table->text('notes')->nullable();
        });
    }

    public function down(): void
    {
        Schema::table('sd_cards', function (Blueprint $table) {
            $table->dropConstrainedForeignId('current_event_id');
            $table->dropConstrainedForeignId('last_editor_id');
            $table->dropConstrainedForeignId('last_agent_id');
            $table->dropUnique(['volume_id']);
            // Dropping a reference drops its column as well
            $table->dropColumn(['volume_id', 'card_status', 'last_seen_at', 'notes']);
        });
    }
};
