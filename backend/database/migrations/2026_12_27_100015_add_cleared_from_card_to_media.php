<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * When a clip was deleted from its card (04, section 6). Until then the clip is
 * on the card as far as the server knows, and counts when the card is asked
 * what may be cleared. A camera numbers its files from the beginning again
 * after a format, so a clip cleared from its card is never taken for a file
 * the computer brought in before.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('media', function (Blueprint $table) {
            $table->timestamp('cleared_from_card_at')->nullable()->after('local_verified_at');
            $table->index(['sd_card_id', 'cleared_from_card_at']);
        });
    }

    public function down(): void
    {
        Schema::table('media', function (Blueprint $table) {
            $table->dropIndex(['sd_card_id', 'cleared_from_card_at']);
            $table->dropColumn('cleared_from_card_at');
        });
    }
};
