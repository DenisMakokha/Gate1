<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * The retention report (docs/upgrade/02-data-model.md, section 2; 07, 6.6). A closed meeting is
 * archived as a record once every clip is on a backup disk in service and no copy is left on a
 * computer: who archived it and when, with a word; and when the clock first said it may be.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('events', function (Blueprint $table) {
            $table->timestamp('archived_at')->nullable();
            $table->foreignId('archived_by')->nullable()->constrained('users')->nullOnDelete();
            $table->text('archive_note')->nullable();
            $table->timestamp('retention_announced_at')->nullable();
        });
    }

    public function down(): void
    {
        Schema::table('events', function (Blueprint $table) {
            $table->dropConstrainedForeignId('archived_by');
            $table->dropColumn(['archived_at', 'archive_note', 'retention_announced_at']);
        });
    }
};
