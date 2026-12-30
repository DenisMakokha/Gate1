<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * A camera is of a meeting. Its code and its number are unique within the
     * meeting, not over every meeting: until 30 December 2026 they were unique
     * over all of them, so the second meeting could not have a camera 1.
     */
    public function up(): void
    {
        Schema::table('cameras', function (Blueprint $table) {
            $table->dropUnique(['camera_number']);
            $table->dropUnique(['camera_id']);
        });

        Schema::table('cameras', function (Blueprint $table) {
            $table->unique(['event_id', 'camera_number']);
            $table->unique(['event_id', 'camera_id']);
        });
    }

    public function down(): void
    {
        Schema::table('cameras', function (Blueprint $table) {
            $table->dropUnique(['event_id', 'camera_number']);
            $table->dropUnique(['event_id', 'camera_id']);
        });

        Schema::table('cameras', function (Blueprint $table) {
            $table->unique(['camera_number']);
            $table->unique(['camera_id']);
        });
    }
};
