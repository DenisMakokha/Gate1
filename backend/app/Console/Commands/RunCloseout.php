<?php

namespace App\Console\Commands;

use App\Models\Event;
use App\Services\CloseoutService;
use Illuminate\Console\Command;

/**
 * The close-out of every active meeting, run every minute (docs/upgrade/05-oversight.md, section 6):
 * each sign-off becomes ready by itself when nothing is outstanding, the meeting moves from open to
 * in progress to ready, and a meeting whose last day has reached the close-out hour starts by itself
 * (a leader may start it earlier).
 */
class RunCloseout extends Command
{
    protected $signature = 'gate1:closeout {--event= : Only this meeting, by id}';

    protected $description = 'Bring the sign-offs and the meetings up to date';

    public function handle(CloseoutService $closeout): int
    {
        $meetings = $this->option('event') ? Event::whereKey((int) $this->option('event'))->get() : Event::where('status', 'active')->get();
        $started = 0;
        $ready = 0;
        $states = [];

        foreach ($meetings as $meeting) {
            if ($meeting->closeout_state === Event::CLOSEOUT_NOT_STARTED && $this->itsTime($meeting)) {
                $closeout->start(null, $meeting);
                $started++;
            }

            $count = $closeout->refresh($meeting);

            if ($count['became_ready'] > 0) {
                $ready++;
            }

            $states[] = $meeting->code.': '.$meeting->closeout_state;
        }

        $this->info('Close-out: '.($states === [] ? 'no active meeting.' : implode('; ', $states))." Started by itself: {$started}. Editors became ready: {$ready}.");

        return self::SUCCESS;
    }

    /** The meeting's last day has reached the hour set for pressing for the clips still to name: its close-out starts. */
    private function itsTime(Event $meeting): bool
    {
        $hour = (string) (\App\Models\SystemSetting::get('oversight.close_warning_time', '16:00') ?? '16:00');

        return $meeting->end_date !== null && $meeting->end_date->isSameDay(now()) && now()->format('H:i') >= $hour;
    }
}
