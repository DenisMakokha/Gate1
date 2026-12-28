<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * When a clip's sync last failed: "Sync failed for more than 15 minutes" needs the minute
 * (05-oversight, section 3.5). Set when the clip is marked failed; read only while it is.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('media', function (Blueprint $table) {
            $table->timestamp('storage_failed_at')->nullable()->after('storage_error');
            $table->index(['event_id', 'storage_state', 'storage_failed_at'], 'media_event_state_failed_at_index');
        });
    }

    public function down(): void
    {
        Schema::table('media', function (Blueprint $table) {
            $table->dropIndex('media_event_state_failed_at_index');
            $table->dropColumn('storage_failed_at');
        });
    }
};
