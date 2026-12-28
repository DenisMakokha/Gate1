<?php

namespace App\Console\Commands;

use App\Services\RetentionService;
use Illuminate\Console\Command;

/**
 * The clock's part in the retention report (07, 6.6): a meeting that may be archived
 * is said once to the administrators, the coordinator and the backup team. Nothing is
 * moved: the masters leave the server by hand, once an administrator has archived the
 * meeting as a record on Data protection.
 */
class RunRetention extends Command
{
    protected $signature = 'gate1:retention';

    protected $description = 'Say once when a closed meeting may be archived';

    public function handle(RetentionService $retention): int
    {
        $count = $retention->sweep();

        $this->info("Retention: {$count['announced']} meetings may be archived.");

        return self::SUCCESS;
    }
}
