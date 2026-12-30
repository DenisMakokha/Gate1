<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * An escalation kept on the issue itself (03, section 7; 05, section 5): who escalated it, when,
 * and their reason. Until 30 December 2026 these lived only in a notification and in an audit row,
 * so the issue opened later said nothing of why it stood escalated. The latest escalation stands;
 * every one of them is in the audit.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('issues', function (Blueprint $table) {
            $table->foreignId('escalated_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamp('escalated_at')->nullable();
            $table->text('escalation_reason')->nullable();
        });
    }

    public function down(): void
    {
        Schema::table('issues', function (Blueprint $table) {
            $table->dropConstrainedForeignId('escalated_by');
            $table->dropColumn(['escalated_at', 'escalation_reason']);
        });
    }
};
