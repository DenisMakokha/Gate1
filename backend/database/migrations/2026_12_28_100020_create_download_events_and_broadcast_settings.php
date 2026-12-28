<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * What Broadcast takes out (docs/upgrade/03-api.md, section 7): one row per clip asked for, with
 * what came back when the download said it was done. And the fields a person of Broadcast may see,
 * the one rule of 06's S-17; the list is the document's until an administrator sets another.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('download_events', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->constrained()->onDelete('cascade');
            $table->foreignId('media_id')->constrained()->onDelete('cascade');
            $table->foreignId('event_id')->nullable()->constrained()->onDelete('set null');
            $table->string('source', 16)->default('single');
            $table->timestamp('requested_at');
            $table->timestamp('completed_at')->nullable();
            $table->unsignedBigInteger('bytes')->nullable();
            $table->boolean('sha_ok')->nullable();
            $table->string('sha256', 64)->nullable();
            $table->string('ip', 45)->nullable();
            $table->timestamps();
            $table->index(['media_id', 'requested_at']);
            $table->index(['user_id', 'requested_at']);
        });

        DB::table('system_settings')->insertOrIgnore([
            'key' => 'broadcast.visible_fields', 'value' => json_encode(['full_name', 'age', 'condition', 'region', 'event', 'date', 'clip_tag']), 'type' => 'json', 'group' => 'broadcast',
            'description' => 'What a person of Broadcast may see of a clip; the order is the one shown',
            'created_at' => now(), 'updated_at' => now(),
        ]);
    }

    public function down(): void
    {
        Schema::dropIfExists('download_events');
        DB::table('system_settings')->where('key', 'broadcast.visible_fields')->delete();
    }
};
