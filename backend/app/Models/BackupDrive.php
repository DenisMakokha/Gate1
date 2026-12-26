<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class BackupDrive extends Model
{
    use HasFactory;

    protected $fillable = [
        'hardware_id',
        'fs_uuid',
        'label',
        'serial_number',
        'capacity_bytes',
        'status',
        'last_used_at',
        'bound_by_user_id',
    ];

    protected $casts = [
        'capacity_bytes' => 'integer',
        'last_used_at' => 'datetime',
    ];

    public function boundByUser(): BelongsTo
    {
        return $this->belongsTo(User::class, 'bound_by_user_id');
    }

    public function getDisplayLabelAttribute(): string
    {
        if ($this->label) {
            return $this->label;
        }
        return 'Backup Drive ' . $this->id;
    }

    /**
     * The counterpart of BackupDisk::matchingDrive(): a drive bound by an agent
     * also exists as a disk, so that backup records always find it.
     */
    public function matchingDisk(): BackupDisk
    {
        $disk = BackupDisk::withTrashed()->where('hardware_id', $this->hardware_id)->first()
            ?? new BackupDisk([
                'hardware_id' => $this->hardware_id,
                'name' => $this->label ?: "Drive {$this->hardware_id}",
                'purpose' => 'secondary',
            ]);

        $disk->fill([
            'capacity_bytes' => $disk->capacity_bytes ?: $this->capacity_bytes,
            'status' => 'active',
            'last_used_at' => now(),
        ]);

        $disk->deleted_at = null;
        $disk->save();

        return $disk;
    }
}
