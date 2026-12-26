<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * A camera session is one card insertion that copies. These columns say how
 * it went, in bytes and files the server counted itself. Sessions that
 * predate this are marked legacy, so that none of them counts as running.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('camera_sessions', function (Blueprint $table) {
            $table->foreignId('agent_id')->nullable()->constrained('agents')->nullOnDelete();
            $table->string('state', 32)->default('legacy');
            $table->unsignedBigInteger('bytes_total')->default(0);
            $table->unsignedBigInteger('bytes_copied')->default(0);
            $table->unsignedInteger('files_verified')->default(0);
            $table->unsignedInteger('files_failed')->default(0);
            $table->unsignedInteger('files_unreadable')->default(0);
            $table->timestamp('completed_at')->nullable();
            $table->timestamp('card_cleared_at')->nullable();
        });

        // Rows that existed when the column was added are legacy; new sessions start active
        DB::statement("ALTER TABLE camera_sessions ALTER COLUMN state SET DEFAULT 'active'");
    }

    public function down(): void
    {
        Schema::table('camera_sessions', function (Blueprint $table) {
            $table->dropConstrainedForeignId('agent_id');
            $table->dropColumn([
                'state', 'bytes_total', 'bytes_copied', 'files_verified', 'files_failed', 'files_unreadable',
                'completed_at', 'card_cleared_at',
            ]);
        });
    }
};
