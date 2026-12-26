<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * The healing-case screen records a testimony with a description, the date
     * it happened, the group that took it, and whether it has been published.
     * The table had none of these, so the screen could never work.
     *
     * Condition and region become optional: they are welcome details, not a
     * condition for recording a testimony.
     */
    public function up(): void
    {
        Schema::table('healing_cases', function (Blueprint $table) {
            $table->foreignId('group_id')->nullable()->after('event_id')->constrained()->nullOnDelete();
            $table->text('description')->nullable()->after('region');
            $table->date('healing_date')->nullable()->after('description');
            $table->timestamp('published_at')->nullable()->after('verification_notes');

            $table->index('group_id');
            $table->index('published_at');
        });

        DB::statement('ALTER TABLE healing_cases ALTER COLUMN condition DROP NOT NULL');
        DB::statement('ALTER TABLE healing_cases ALTER COLUMN region DROP NOT NULL');
    }

    public function down(): void
    {
        Schema::table('healing_cases', function (Blueprint $table) {
            $table->dropIndex(['published_at']);
            $table->dropIndex(['group_id']);
            $table->dropConstrainedForeignId('group_id');
            $table->dropColumn(['description', 'healing_date', 'published_at']);
        });

        DB::statement("UPDATE healing_cases SET condition = '' WHERE condition IS NULL");
        DB::statement("UPDATE healing_cases SET region = '' WHERE region IS NULL");
        DB::statement('ALTER TABLE healing_cases ALTER COLUMN condition SET NOT NULL');
        DB::statement('ALTER TABLE healing_cases ALTER COLUMN region SET NOT NULL');
    }
};
