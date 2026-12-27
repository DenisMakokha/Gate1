<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Every save of the tag form for a clip (02, section 1.4): the values as they
 * were saved, the name the clip got from them, who saved them and from where.
 * The rows are a history: written, never changed.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('media_metadata_revisions', function (Blueprint $table) {
            $table->id();
            $table->foreignId('media_id')->constrained()->cascadeOnDelete();
            $table->unsignedInteger('revision');
            $table->json('values_json');
            $table->string('filename');
            $table->foreignId('edited_by')->constrained('users')->nullOnDelete();
            $table->foreignId('edited_by_agent_id')->nullable()->constrained('agents')->nullOnDelete();
            $table->string('source', 16);
            $table->text('reason')->nullable();
            $table->timestamp('created_at');

            $table->unique(['media_id', 'revision']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('media_metadata_revisions');
    }
};
