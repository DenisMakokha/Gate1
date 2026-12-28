<?php

namespace App\Console;

use Illuminate\Console\Scheduling\Schedule;
use Illuminate\Foundation\Console\Kernel as ConsoleKernel;

class Kernel extends ConsoleKernel
{
    protected function schedule(Schedule $schedule): void
    {
        // The local cleanup of closed meetings: begun and done, each said once (07, 6.4)
        $schedule->command('gate1:cleanup')
            ->everyFifteenMinutes()
            ->withoutOverlapping()
            ->runInBackground();

        // A closed meeting that may be archived, said once (07, 6.6)
        $schedule->command('gate1:retention')
            ->dailyAt('07:30')
            ->withoutOverlapping()
            ->runInBackground();

        // Uploads that stopped, and their part files
        $schedule->command('gate1:uploads:sweep')
            ->everyMinute()
            ->withoutOverlapping()
            ->runInBackground();

        // The close-out of each active meeting: sign-offs ready by themselves, the meeting moving towards closed
        $schedule->command('gate1:closeout')
            ->everyMinute()
            ->withoutOverlapping()
            ->runInBackground();

        // The rounds of the backup team: opened at their hours, settled as desks finish, told once (07, 6.3)
        $schedule->command('gate1:backup')
            ->everyMinute()
            ->withoutOverlapping()
            ->runInBackground();

        // What is true in each active meeting is told once; a warning still true is raised a level
        $schedule->command('gate1:alerts')
            ->everyMinute()
            ->withoutOverlapping()
            ->runInBackground();
    }

    protected function commands(): void
    {
        $this->load(__DIR__.'/Commands');
    }
}
