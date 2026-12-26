<?php

namespace App\Console\Commands;

use App\Models\AuditLog;
use App\Models\Media;
use App\Support\ClipName;
use Illuminate\Console\Command;

/**
 * Clips indexed before the server read names itself may carry the person's
 * details shifted by one word: MARY_WANJIKU_34_ASTHMA_NAIROBI was stored as
 * condition "34" and region "ASTHMA". This reads every name again with the
 * rule used at indexing and corrects the rows that differ. Nothing changes
 * unless --apply is given.
 */
class ReparseClipDetails extends Command
{
    protected $signature = 'gate1:media:reparse
        {--apply : Correct the clips whose details differ; without it, only report}
        {--event= : Only the clips of this meeting}';

    protected $description = "Read the person's details of indexed clips again from their file names";

    private const DETAILS = ['full_name', 'age', 'condition', 'region'];

    private const EXAMPLES_SHOWN = 10;

    public function handle(): int
    {
        $apply = (bool) $this->option('apply');
        $event = $this->option('event');

        $checked = 0;
        $changed = [];
        $examples = [];

        $clips = Media::query()->orderBy('id');
        if ($event) {
            $clips->where('event_id', $event);
        }

        $clips->chunkById(500, function ($clips) use ($apply, &$checked, &$changed, &$examples) {
            foreach ($clips as $clip) {
                $checked++;

                $details = ClipName::read($clip->filename);
                $review = ClipName::review($clip->filename);
                $differences = [];

                foreach (self::DETAILS as $field) {
                    if (($clip->{$field} ?? null) != ($details[$field] ?? null)) {
                        $differences[$field] = [$clip->{$field}, $details[$field]];
                    }
                }

                if ($clip->parse_status !== $review['status'] || json_encode($clip->parse_issues) !== json_encode($review['issues'])) {
                    $differences['review'] = [$clip->parse_status, $review['status']];
                }

                if ($differences === []) {
                    continue;
                }

                $changed[] = $clip->id;
                if (count($examples) < self::EXAMPLES_SHOWN) {
                    $examples[] = ['clip' => $clip, 'differences' => $differences];
                }

                if ($apply) {
                    $clip->update($details + [
                        'parse_status' => $review['status'],
                        'parse_issues' => $review['issues'],
                    ]);
                }
            }
        });

        $this->line('Clips checked: ' . number_format($checked));
        $this->line(($apply ? 'Clips changed: ' : 'Clips that would change: ') . number_format(count($changed)));

        foreach ($examples as $example) {
            $this->line("  {$example['clip']->media_id}  {$example['clip']->filename}");
            foreach ($example['differences'] as $field => [$before, $after]) {
                $this->line('    ' . str_pad($field . ':', 12) . $this->show($before) . '  ->  ' . $this->show($after));
            }
        }

        if (count($changed) > count($examples)) {
            $this->line('  ... ' . number_format(count($changed) - count($examples)) . ' more');
        }

        if ($apply && count($changed) > 0) {
            AuditLog::log('media.details_reparsed', null, 'Media', null, null, [
                'clips_checked' => $checked,
                'clips_changed' => count($changed),
                'event_id' => $event ? (int) $event : null,
                'by' => 'gate1:media:reparse',
            ]);
        } elseif (! $apply && count($changed) > 0) {
            $this->info('Nothing was changed. Run the command again with --apply to correct these clips.');
        }

        return self::SUCCESS;
    }

    private function show(mixed $value): string
    {
        return json_encode($value, JSON_UNESCAPED_SLASHES);
    }
}
