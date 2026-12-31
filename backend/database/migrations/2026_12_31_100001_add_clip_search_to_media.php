<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * The words of a clip as search reads them (App\Services\ClipSearch), kept beside the clip and
 * indexed, so that finding a clip among tens of thousands is a lookup and not a reading of every
 * row. Until 31 December 2026 a search was `%word%` over five columns, which no index can serve.
 *
 * Two columns the database fills itself, so they can never disagree with the clip:
 *  - search_text: every word a clip is known by, its code first;
 *  - search_vector: the same words for PostgreSQL's text search, which finds a word by its start.
 * Two indexes: a trigram index over search_text, which finds letters anywhere in a word (three
 * letters or more), and a GIN index over search_vector, which finds a word by its first two.
 * A third over the person's name alone, for the close matches offered when nothing is found.
 *
 * pg_trgm is in every official PostgreSQL image (the NAS stack's and CI's among them).
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::statement('CREATE EXTENSION IF NOT EXISTS pg_trgm');

        // Joined with || and coalesce, which are immutable as a generated column must be; concat_ws is stable, since it may call any type's output function
        $words = fn (array $columns) => implode(" || ' ' || ", array_map(fn ($column) => "coalesce({$column}, '')", $columns));

        DB::statement('ALTER TABLE media ADD COLUMN search_text text GENERATED ALWAYS AS ('.$words(['media_id', 'clip_tag', 'filename', 'display_filename', 'full_name', 'condition', 'region']).') STORED');
        DB::statement("ALTER TABLE media ADD COLUMN search_vector tsvector GENERATED ALWAYS AS (to_tsvector('simple', ".$words(['full_name', 'filename', 'clip_tag', 'media_id', 'condition', 'region']).')) STORED');

        DB::statement('CREATE INDEX media_search_text_trgm ON media USING gin (search_text gin_trgm_ops)');
        DB::statement('CREATE INDEX media_search_vector_gin ON media USING gin (search_vector)');
        DB::statement('CREATE INDEX media_full_name_trgm ON media USING gin (full_name gin_trgm_ops)');
    }

    public function down(): void
    {
        DB::statement('DROP INDEX IF EXISTS media_full_name_trgm');
        DB::statement('DROP INDEX IF EXISTS media_search_vector_gin');
        DB::statement('DROP INDEX IF EXISTS media_search_text_trgm');

        Schema::table('media', function () {
            DB::statement('ALTER TABLE media DROP COLUMN IF EXISTS search_vector');
            DB::statement('ALTER TABLE media DROP COLUMN IF EXISTS search_text');
        });
    }
};
