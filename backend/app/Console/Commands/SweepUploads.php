<?php

namespace App\Console\Commands;

use App\Services\UploadService;
use Illuminate\Console\Command;

/**
 * Housekeeping of uploads, run every minute: an upload that stopped loses
 * its part file (the clip waits for the device to ask again), one that was
 * left half-checked when the server stopped is finished, and part files
 * that belong to no upload are removed.
 */
class SweepUploads extends Command
{
    protected $signature = 'gate1:uploads:sweep';

    protected $description = 'Remove the part files of uploads that stopped and finish those left half-checked';

    public function handle(UploadService $uploads): int
    {
        $count = $uploads->sweep();

        $this->info(
            "Uploads that stopped: {$count['expired']}. Finished: {$count['finished']}. "
            . "Part files removed: {$count['removed']}."
        );

        return self::SUCCESS;
    }
}
