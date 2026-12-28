<?php

namespace App\Jobs;

use App\Models\RemovalRequest;
use App\Services\RemovalService;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Log;

/**
 * Carries out an approved removal request (07, 6.5; 06, S-18): removes the master, the
 * preview and the picture of each of its clips, and marks the clip removed. The copies on
 * computers and on backup disks go by their own ways (04, section 17; 03, "Backup disks").
 *
 * Safe to run again: a clip that is removed already is left alone. A file that will not go
 * is said on its item and the rest go on; the request may then be asked again from the page.
 * If the whole run fails, the request is left approved and says why, so that it is neither
 * believed done nor forgotten.
 */
class RemoveStoredClips implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    /** The first attempts may fail for a reason that goes away (the file being read); then it counts as failed. */
    public int $tries = 3;

    public array $backoff = [30, 120];

    public int $timeout = 600;

    public function __construct(public readonly int $requestId)
    {
    }

    public function handle(RemovalService $removals): void
    {
        $request = RemovalRequest::find($this->requestId);

        if ($request === null || ! $request->isDecided()) {
            return;
        }

        $removals->carryOut($request);
    }

    public function failed(\Throwable $e): void
    {
        $request = RemovalRequest::find($this->requestId);

        if ($request === null) {
            return;
        }

        $request->forceFill(['state' => RemovalRequest::FAILED, 'error' => mb_substr('The removal could not run: '.$e->getMessage(), 0, 500)])->save();

        Log::error('A removal request could not be carried out', ['request' => $this->requestId, 'error' => $e->getMessage()]);
    }
}
