<?php

namespace App\Console\Commands;

use App\Services\AlertService;
use Illuminate\Console\Command;

/**
 * The alerts of live oversight (05-oversight, section 5), run every minute for every active
 * meeting: what is true is told once to the people who act on it, a warning still true after
 * the SLA is raised a level and the next role up is told, and what is no longer true is closed.
 */
class RunAlerts extends Command
{
    protected $signature = 'gate1:alerts {--event= : Only this meeting, by id}';

    protected $description = 'Tell the leaders, the coordinator and the administrators what is true now';

    public function handle(AlertService $alerts): int
    {
        $count = $alerts->run($this->option('event') ? \App\Models\Event::find((int) $this->option('event')) : null);

        $this->info("Alerts told: {$count['told']}. Raised a level: {$count['escalated']}. Closed: {$count['closed']}.");

        return self::SUCCESS;
    }
}
