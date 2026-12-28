<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * One editor's line of one round of a day (07, 6.3): the round the backup team works through at a
 * set hour, with the disk to bring and what was new when the round opened; settled when a run
 * ended at that desk, or marked skipped with a reason, or missed.
 */
class BackupRound extends Model
{
    public const PENDING = 'pending';

    public const DONE = 'done';

    public const PARTIAL = 'partial';

    public const SKIPPED = 'skipped';

    public const MISSED = 'missed';

    protected $table = 'backup_rounds';

    protected $fillable = ['event_id', 'at', 'user_id', 'backup_drive_id', 'new_clips', 'new_bytes', 'state', 'run_id', 'reason', 'by', 'notified_at'];

    protected $casts = ['at' => 'datetime', 'new_clips' => 'integer', 'new_bytes' => 'integer', 'notified_at' => 'datetime'];

    public function run(): BelongsTo
    {
        return $this->belongsTo(BackupRun::class);
    }

    public function editor(): BelongsTo
    {
        return $this->belongsTo(User::class, 'user_id');
    }
}
