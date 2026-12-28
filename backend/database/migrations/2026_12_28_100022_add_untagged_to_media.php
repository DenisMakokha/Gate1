<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Upload as untagged (docs/upgrade/05-oversight.md, section 6; 03-api.md, "Close-out"): a clip an
 * administrator decided to keep although nobody will name it. Why, and by whom, is kept with the
 * clip; the audit row per clip is the record.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('media', function (Blueprint $table) {
            $table->text('untagged_reason')->nullable();
            $table->foreignId('untagged_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamp('untagged_at')->nullable();
        });
    }

    public function down(): void
    {
        Schema::table('media', function (Blueprint $table) {
            $table->dropConstrainedForeignId('untagged_by');
            $table->dropColumn(['untagged_reason', 'untagged_at']);
        });
    }
};
