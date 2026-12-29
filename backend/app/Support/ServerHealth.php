<?php

namespace App\Support;

use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Redis;
use Throwable;

/**
 * What the server can say about itself, read by the clock's rules for the server
 * (AlertService) and by the board's line about storage: the room left on the
 * volume that holds the masters, and whether Redis and the database take work.
 * Each reading is one method, so a test can stand in its own server.
 */
class ServerHealth
{
    /** The volume that holds the masters: free bytes, total bytes and the free share, or nulls when it cannot be read. @return array{free_bytes: ?int, total_bytes: ?int, free_share: ?float} */
    public function space(): array
    {
        $root = rtrim((string) config('gate1.media.masters_path', storage_path('app/masters')), '/');
        $free = @disk_free_space($root);
        $total = @disk_total_space($root);

        if ($free === false || $total === false || $total == 0) {
            return ['free_bytes' => null, 'total_bytes' => null, 'free_share' => null];
        }

        return ['free_bytes' => (int) $free, 'total_bytes' => (int) $total, 'free_share' => round($free / $total, 3)];
    }

    /** Whether Redis is in use on this server: where nothing is kept in it, there is nothing it can refuse. */
    public function redisInUse(): bool
    {
        return config('queue.default') === 'redis' || config('cache.default') === 'redis';
    }

    /**
     * Whether Redis takes a write now. False when it refuses one, as it does under
     * `noeviction` once its memory is full, and when it cannot be reached. The
     * clock's rule tells the administrators; nothing queued is lost either way,
     * since nothing is evicted, but no new work can be taken.
     */
    public function redisAcceptsWrites(): bool
    {
        if (! $this->redisInUse()) {
            return true;
        }

        try {
            Redis::connection()->set('gate1:health:probe', (string) now()->getTimestamp(), 'EX', 120);

            return true;
        } catch (Throwable) {
            return false;
        }
    }

    /** Whether the database answers a read. A write it refuses cannot be recorded as an alert; that failure is loud in the log and in every answer (06, section 8.6). */
    public function databaseAnswers(): bool
    {
        try {
            DB::select('select 1');

            return true;
        } catch (Throwable) {
            return false;
        }
    }
}
