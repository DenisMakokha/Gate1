<?php

namespace App\Console\Commands;

use App\Services\CleanupService;
use Illuminate\Console\Command;

/**
 * The clock's part in the local cleanup (07, 6.4): a meeting whose cleanup begins
 * today is said once to the administrators and the coordinator, and one whose
 * computers are clean is said done once. The computers do the cleaning, each
 * when it asks for its plan; this only keeps the record and tells the people.
 */
class RunCleanup extends Command
{
    protected $signature = 'gate1:cleanup';

    protected $description = 'Say once when a meeting\'s local cleanup begins, and once when it is done';

    public function handle(CleanupService $cleanup): int
    {
        $count = $cleanup->sweep();

        $this->info("Local cleanup: {$count['announced']} announced, {$count['finished']} finished.");

        return self::SUCCESS;
    }
}
