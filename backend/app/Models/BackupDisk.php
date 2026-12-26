<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\SoftDeletes;

class BackupDisk extends Model
{
    use HasFactory, SoftDeletes;

    protected $fillable = [
        'hardware_id',
        'name',
        'purpose',
        'capacity_bytes',
        'used_bytes',
        'status',
        'last_used_at',
    ];

    protected $casts = [
        'last_used_at' => 'datetime',
    ];

    public function backups()
    {
        return $this->hasMany(Backup::class);
    }

    /**
     * Two registries describe the same drives until they are merged: backup
     * records point at this table, while agents bind drives in backup_drives.
     * Registering a disk here keeps a matching drive there, and brings back
     * one that was retired.
     */
    public function matchingDrive(): BackupDrive
    {
        $drive = BackupDrive::firstOrNew(
            ['hardware_id' => $this->hardware_id],
            ['label' => $this->name],
        );

        $drive->fill([
            'capacity_bytes' => $drive->capacity_bytes ?: $this->capacity_bytes,
            'status' => 'active',
        ])->save();

        return $drive;
    }

    public function getUsagePercentageAttribute(): float
    {
        if ($this->capacity_bytes === 0) return 0;
        return round(($this->used_bytes / $this->capacity_bytes) * 100, 2);
    }

    public function getAvailableBytesAttribute(): int
    {
        return $this->capacity_bytes - $this->used_bytes;
    }

    public function isFull(): bool
    {
        return $this->usage_percentage >= 95;
    }
}
