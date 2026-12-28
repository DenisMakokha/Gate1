<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * One run at an editor's desk (07, 6.3): a disk was plugged in, and the clips of that editor not
 * yet on it were copied. Kept whole, with how it ended, so that a shift can be read back.
 */
class BackupRun extends Model
{
    public const FINISHED = 'finished';

    public const DISK_REMOVED = 'disk_removed';

    public const STOPPED = 'stopped';

    public const DISK_FULL = 'disk_full';

    protected $fillable = [
        'event_id', 'backup_drive_id', 'user_id', 'agent_id', 'triggered', 'planned', 'copied', 'failed', 'skipped', 'bytes',
        'started_at', 'ended_at', 'end_reason', 'failure',
    ];

    protected $casts = [
        'planned' => 'integer', 'copied' => 'integer', 'failed' => 'integer', 'skipped' => 'integer', 'bytes' => 'integer',
        'started_at' => 'datetime', 'ended_at' => 'datetime',
    ];

    public function drive(): BelongsTo
    {
        return $this->belongsTo(BackupDrive::class, 'backup_drive_id');
    }

    public function editor(): BelongsTo
    {
        return $this->belongsTo(User::class, 'user_id');
    }

    public function agent(): BelongsTo
    {
        return $this->belongsTo(Agent::class);
    }

    public function isOpen(): bool
    {
        return $this->ended_at === null;
    }
}
