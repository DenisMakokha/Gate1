<?php

namespace App\Services;

use App\Models\Media;
use Illuminate\Database\Eloquent\Builder;

/**
 * Finding clips by words (03, section 7): the one place a search is made of what a person typed.
 *
 * What a person types is read as words, and a clip is found when every word is in it: by the word's
 * start (PostgreSQL's text search over `search_vector`, which two letters are enough for) or
 * anywhere in a word (the trigram index over `search_text`, from three letters). A whole clip code
 * goes straight to the clip by its unique index. The best matches come first: the clip itself, then
 * a person, a condition or a region named exactly, then clips whose words begin as typed, then the
 * rest; among equals the newest. When nothing has every word, people whose names are close are
 * offered instead, and the answer says so.
 *
 * Until 31 December 2026 a search was `%word%` over five columns and the newest first: no index
 * could serve it, a full code was the slowest ask of all, and a miss found nothing near.
 */
final class ClipSearch
{
    /** A word shorter than this is not searched for: it would be nearly every clip */
    public const MIN = 2;

    /** The words of what was typed: letters and digits, lower case, each once, each at most 40 letters */
    public static function words(string $typed): array
    {
        preg_match_all('/[\p{L}\p{N}]{2,40}/u', mb_strtolower($typed), $found);

        return array_values(array_unique($found[0]));
    }

    /** A whole clip's code as people write it (7F3A91C2, med-7f3a91c2), or null: the code as the table keeps it, upper case */
    public static function codeOf(string $typed): ?string
    {
        $typed = mb_strtoupper(trim($typed));

        if (preg_match('/^MED-[A-Z0-9]{4,12}$/', $typed)) {
            return $typed;
        }

        return preg_match('/^[A-Z0-9]{8}$/', $typed) ? 'MED-'.$typed : null;
    }

    /** Whether what was typed is too short to search for: one letter, or none */
    public static function tooShort(string $typed): bool
    {
        return mb_strlen(trim($typed)) < self::MIN;
    }

    /**
     * Narrows the clips to those that have every word, the best first. An added column, `relevance`,
     * says how good a match each is; the caller orders by it.
     *
     * @param  Builder<Media>  $clips
     * @return Builder<Media>
     */
    public function narrow(Builder $clips, string $typed): Builder
    {
        if (($code = self::codeOf($typed)) !== null) {
            return $this->ordered($clips, 'case when upper(media.media_id) = ? then 1000 when upper(media.clip_tag) = ? then 1000 else 0 end', [$code, substr($code, 4)])
                ->where(fn ($part) => $part->where('media.media_id', $code)->orWhere('media.clip_tag', substr($code, 4)));
        }

        $words = self::words($typed);
        $clips = $clips->where(function ($part) use ($words): void {
            // Every word, each by its start and (from three letters) anywhere; all of them must be in the clip
            foreach ($words as $word) {
                $part->where(fn ($one) => $one
                    ->whereRaw("media.search_vector @@ to_tsquery('simple', ?)", [$word.':*'])
                    ->when(mb_strlen($word) >= 3, fn ($anywhere) => $anywhere->orWhere('media.search_text', 'ilike', '%'.$word.'%')));
            }
        });

        $starts = implode(' & ', array_map(fn ($word) => $word.':*', $words));

        return $this->ordered($clips, "case
            when lower(media.full_name) = ? or lower(media.condition) = ? or lower(media.region) = ? then 500
            when media.search_vector @@ to_tsquery('simple', ?) then 400
            else 300 end", [mb_strtolower(trim($typed)), mb_strtolower(trim($typed)), mb_strtolower(trim($typed)), $starts]);
    }

    /**
     * The people whose names are close to what was typed, the closest first, for when nothing has
     * every word: a misspelt name finds its person. Only a name is read closely; a code is exact.
     * How alike is enough is PostgreSQL's own rule for `%` (three letters in ten, by default), which
     * the trigram index serves.
     *
     * @param  Builder<Media>  $clips
     * @return Builder<Media>
     */
    public function nearly(Builder $clips, string $typed): Builder
    {
        $typed = mb_strtolower(trim($typed));

        // The clip's columns stay in the select: a selectRaw alone would answer only its own column
        return $clips->addSelect('*')->whereRaw('media.full_name % ?', [$typed])
            ->selectRaw('similarity(media.full_name, ?) as closeness', [$typed])
            ->orderByRaw('closeness desc')->orderByDesc('media.created_at')->orderByDesc('media.id');
    }

    /**
     * The same column on both roads, so a list is ordered alike: `relevance` says how good a match is
     * and the newest comes first among equals.
     *
     * @param  Builder<Media>  $clips
     * @return Builder<Media>
     */
    private function ordered(Builder $clips, string $relevance, array $bindings): Builder
    {
        return $clips->addSelect('*')->selectRaw('('.$relevance.') as relevance', $bindings)
            ->orderByRaw('relevance desc, media.created_at desc, media.id desc');
    }
}
