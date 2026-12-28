<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * An editor's clips are on a disk (07, 6.3): which disk is the editor's current one (the last used
 * at their desk, the one the team brings next), and when it was first and last used there.
 */
class BackupDriveEditor extends Model
{
    protected $table = 'backup_drive_editors';

    protected $fillable = ['backup_drive_id', 'user_id', 'current', 'first_at', 'last_at', 'assigned_by', 'assigned_at'];

    protected $casts = ['current' => 'boolean', 'first_at' => 'datetime', 'last_at' => 'datetime', 'assigned_at' => 'datetime'];

    public function drive(): BelongsTo
    {
        return $this->belongsTo(BackupDrive::class, 'backup_drive_id');
    }

    public function editor(): BelongsTo
    {
        return $this->belongsTo(User::class, 'user_id');
    }
}
