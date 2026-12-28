<?php

namespace App\Console\Commands;

use App\Models\Event;
use App\Services\BackupService;
use Illuminate\Console\Command;

/**
 * The rounds of the backup team, run every minute (docs/upgrade/07-delivery-plan.md, 6.3): a round
 * opens at its hour with a line for every editor with clips not on their disk, a line is settled
 * as a run ends at that desk or the round's window closes, and the leads are told once how it went.
 */
class RunBackup extends Command
{
    protected $signature = 'gate1:backup {--event= : Only this meeting, by id}';

    protected $description = 'Open and settle the backup rounds of the day';

    public function handle(BackupService $backup): int
    {
        $meetings = $this->option('event') ? Event::whereKey((int) $this->option('event'))->get() : Event::where('status', 'active')->get();
        $lines = [];

        foreach ($meetings as $meeting) {
            $count = $backup->rounds($meeting);
            $lines[] = $meeting->code.": opened {$count['opened']}, settled {$count['settled']}, told {$count['told']}.";
        }

        $this->info('Backup rounds: '.($lines === [] ? 'no active meeting.' : implode(' ', $lines)));

        return self::SUCCESS;
    }
}
