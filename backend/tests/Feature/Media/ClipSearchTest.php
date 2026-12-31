<?php

namespace Tests\Feature\Media;

use App\Models\Event;
use App\Models\Media;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\ApiTestCase;
use Tests\Support\MakesClips;

/**
 * Finding clips by words among many (03, section 7; App\Services\ClipSearch): a whole code goes
 * straight to its clip; a word is found by its start from two letters and anywhere from three;
 * every word typed must be in the clip; the best matches come first and the newest among equals;
 * a misspelt name is offered its people, and the answer says so; the indexes serve every ask.
 *
 * Until 31 December 2026 a search read every row (`%word%` over five columns), a full code was the
 * slowest ask of all, and a miss found nothing.
 */
class ClipSearchTest extends ApiTestCase
{
    use MakesClips;

    private const PEOPLE = 1_200;

    private Event $event;

    private User $admin;

    protected function setUp(): void
    {
        parent::setUp();

        $this->event = $this->meeting();
        $this->admin = $this->actingAsRole('admin');

        $rows = [];

        for ($at = 0; $at < self::PEOPLE; $at++) {
            $rows[] = self::person($at) + ['event_id' => $this->event->id, 'editor_id' => $this->admin->id];
        }

        foreach (array_chunk($rows, 500) as $chunk) {
            Media::insert($chunk);
        }
    }

    /**
     * The clip number $at of a meeting: a person of eight, a condition of four, a region of four that
     * turns every five clips and an age that turns by sevens, so that no two of them always come together.
     */
    private static function person(int $at): array
    {
        $names = ['Wanjiku', 'Kamau', 'Otieno', 'Achieng', 'Kiptoo', 'Naliaka', 'Mwangi', 'Juma'];
        $conditions = ['Asthma', 'Diabetes', 'Hypertension', 'Malaria'];
        $regions = ['Nairobi', 'Mombasa', 'Kisumu', 'Nakuru'];
        $name = $names[$at % 8];
        $condition = $conditions[$at % 4];
        $region = $regions[intdiv($at, 5) % 4];
        $tag = strtoupper(substr(md5((string) $at), 0, 8));

        return [
            'media_id' => 'MED-'.$tag, 'clip_tag' => $tag,
            'filename' => strtoupper($name).'_'.(20 + ($at * 7) % 50).'_'.strtoupper($condition).'_'.strtoupper($region).'__'.$tag.'.MP4',
            'original_filename' => 'C'.str_pad((string) $at, 5, '0', STR_PAD_LEFT).'.MP4',
            'full_name' => 'Mary '.$name, 'age' => 20 + ($at * 7) % 50, 'condition' => $condition, 'region' => $region,
            'file_path' => '/Volumes/Work/Gate1/C'.$at.'.MP4', 'size_bytes' => 1000,
            'status' => 'indexed', 'ingest_state' => Media::INGEST_LOCAL_VERIFIED, 'tag_status' => Media::TAG_TAGGED,
            'created_at' => now()->subMinutes(self::PEOPLE - $at),
        ];
    }

    /** How many of the meeting's clips hold every word of a search, counted from the generator itself */
    private static function holding(string $q): int
    {
        $words = array_map(mb_strtolower(...), preg_split('/\s+/', mb_strtolower($q)));
        $found = 0;

        for ($at = 0; $at < self::PEOPLE; $at++) {
            $row = self::person($at);
            $text = mb_strtolower(implode(' ', [$row['full_name'], $row['condition'], $row['region']]));

            if (array_reduce($words, fn ($all, $word) => $all && str_contains($text, $word), true)) {
                $found++;
            }
        }

        return $found;
    }

    public function test_a_whole_code_goes_straight_to_its_clip_whatever_its_case_or_form(): void
    {
        $only = $this->getJson('/api/media/search?event_id='.$this->event->id.'&q='.Media::orderBy('id')->skip(700)->value('clip_tag'));

        $only->assertOk()->assertJsonPath('total', 1)->assertJsonPath('near', false);
        $this->assertSame(Media::orderBy('id')->skip(700)->value('media_id'), $only->json('clips.0.media_id'));

        $upper = $this->getJson('/api/media/search?event_id='.$this->event->id.'&q='.Str::lower(Media::orderBy('id')->skip(700)->value('media_id')));

        $upper->assertOk()->assertJsonPath('total', 1)->assertJsonPath('clips.0.media_id', Media::orderBy('id')->skip(700)->value('media_id'));

        // A code that is nobody's finds nothing, and offers nothing near
        $this->getJson('/api/media/search?event_id='.$this->event->id.'&q=ZZZZZZZZ')->assertOk()->assertJsonPath('total', 0)->assertJsonPath('near', false);
    }

    public function test_a_word_is_found_by_its_start_from_two_letters_and_anywhere_from_three_and_every_word_must_be_there(): void
    {
        // Two letters: by the start of a word (wanjiku); three: anywhere (anjik)
        $this->assertSame(self::PEOPLE / 8, $this->found('wa'));
        $this->assertSame(self::PEOPLE / 8, $this->found('anjik'));
        // Two letters inside a word are not a search
        $this->assertSame(0, $this->found('nj'));

        // Several words: all of them, whatever their case and order, and fewer than any one of them
        $this->assertLessThan(self::PEOPLE / 8, self::holding('wanjiku mombasa'));
        $this->assertGreaterThan(0, self::holding('wanjiku mombasa'));
        $this->assertSame(self::holding('wanjiku mombasa'), $this->found('wanjiku mombasa'));
        $this->assertSame(self::holding('wanjiku mombasa'), $this->found('mombasa WANJIKU'));
        // A word nobody has: nothing has both, so the people close to the name are offered instead, and the answer says so
        $miss = $this->getJson('/api/media/search?event_id='.$this->event->id.'&q=wanjiku zanzibar')->assertOk();
        $miss->assertJsonPath('near', true)->assertJsonPath('total', self::PEOPLE / 8);
    }

    public function test_the_best_matches_come_first_and_the_newest_among_equals(): void
    {
        // A person named exactly comes before those whose name merely contains the word
        $exact = $this->clip($this->event, $this->admin, ['full_name' => 'Wanjiku', 'filename' => 'C9999.MP4']);
        $newest = $this->clip($this->event, $this->admin, ['full_name' => 'Wanjiku Owino', 'filename' => 'C9998.MP4']);

        $found = $this->getJson('/api/media/search?event_id='.$this->event->id.'&q=wanjiku');

        $found->assertOk()->assertJsonPath('total', self::PEOPLE / 8 + 2);
        $this->assertSame($exact->media_id, $found->json('clips.0.media_id'), 'a person named exactly is first');
        // Among the rest, whose words begin as typed, the newest first
        $this->assertSame($newest->media_id, $found->json('clips.1.media_id'));

        // A condition named exactly: every asthma clip, an exact condition above the clips that merely hold the word
        $found = $this->getJson('/api/media/search?event_id='.$this->event->id.'&q=asthma');
        $found->assertOk()->assertJsonPath('total', self::PEOPLE / 4);
    }

    public function test_a_misspelt_name_is_offered_its_people_and_the_answer_says_so(): void
    {
        $near = $this->getJson('/api/media/search?event_id='.$this->event->id.'&q=wanjiko');

        $near->assertOk()->assertJsonPath('near', true)->assertJsonPath('total', self::PEOPLE / 8);
        $this->assertStringContainsString('Wanjiku', $near->json('clips.0.person.full_name'));

        // A word that is near nobody offers nothing, and says so
        $this->getJson('/api/media/search?event_id='.$this->event->id.'&q=zzzzzzzzz')->assertOk()->assertJsonPath('near', false)->assertJsonPath('total', 0);
    }

    public function test_one_letter_is_refused_in_words(): void
    {
        $this->getJson('/api/media/search?event_id='.$this->event->id.'&q=w')->assertStatus(422)->assertJsonPath('errors.q.0', 'Type at least two letters.');
    }

    public function test_the_indexes_serve_every_ask(): void
    {
        // With the table read in no other way allowed, the plans must go through the indexes made for them
        DB::statement('SET enable_seqscan = off');
        $plan = fn (string $sql) => collect(DB::select('EXPLAIN '.$sql))->pluck('QUERY PLAN')->implode("\n");

        $this->assertStringContainsString('media_search_text_trgm', $plan("SELECT * FROM media WHERE media.search_text ILIKE '%anjik%'"));
        $this->assertStringContainsString('media_search_vector_gin', $plan("SELECT * FROM media WHERE media.search_vector @@ to_tsquery('simple', 'wa:*')"));
        $this->assertStringContainsString('media_full_name_trgm', $plan("SELECT * FROM media WHERE media.full_name % 'wanjiko'"));
        // And the whole search as the service makes it
        $this->assertStringContainsString('media_search_vector_gin', $plan("SELECT * FROM media WHERE (media.search_vector @@ to_tsquery('simple', 'anjik:*') or media.search_text ilike '%anjik%')"));
    }

    public function test_the_counts_are_held_for_a_scope_so_a_search_typed_does_not_count_eight_times_a_letter(): void
    {
        $mediaCounts = fn () => count(array_filter(DB::getQueryLog(), fn ($line) => str_contains($line['query'], 'count(') && str_contains($line['query'], 'from "media"')));

        DB::enableQueryLog();
        $this->getJson('/api/media/search?event_id='.$this->event->id.'&q=wanjiku')->assertOk()->assertJsonPath('counts.all', self::PEOPLE);
        $first = $mediaCounts();

        DB::flushQueryLog();
        $this->getJson('/api/media/search?event_id='.$this->event->id.'&q=kamau')->assertOk()->assertJsonPath('counts.all', self::PEOPLE);
        $again = $mediaCounts();

        $this->assertSame(9, $first, 'eight counts and the search\'s own');
        $this->assertSame(1, $again, 'a search held by the search counts its own matches alone');
        DB::disableQueryLog();
    }

    /** How many clips a search finds, it being answered */
    private function found(string $q): int
    {
        return $this->getJson('/api/media/search?event_id='.$this->event->id.'&q='.urlencode($q))->assertOk()->json('total');
    }
}
