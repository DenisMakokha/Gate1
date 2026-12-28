<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

/**
 * A drive that holds replicas of the masters (02, section 2.9; 06, section 5): one registry, since
 * Phase 6. A person of the storage team registers it with what it is for, where it is kept and by
 * whom; a backup station says of it what the computer sees (its ids, its size) and when it is
 * attached; the server says when it was last read back, when it is due again, and whether it was lost.
 */
class BackupDrive extends Model
{
    use HasFactory;

    public const ACTIVE = 'active';

    public const RETIRED = 'retired';

    public const PURPOSES = ['primary', 'secondary', 'offsite'];

    protected $fillable = [
        'hardware_id',
        'fs_uuid',
        'label',
        'serial_number',
        'capacity_bytes',
        'status',
        'last_used_at',
        'bound_by_user_id',
        'purpose',
        'used_bytes',
        'location',
        'custodian',
        'next_verification_at',
        'last_verified_at',
        'attached_to_agent_id',
        'lost_at',
        'marker_token',
        'registration_code',
        'registered_by',
        'filesystem',
        'free_bytes',
        'marked_at',
        'full_at',
        'last_seen_at',
        'attached_at',
        'needs_check',
        'note',
    ];

    protected $casts = [
        'capacity_bytes' => 'integer',
        'used_bytes' => 'integer',
        'last_used_at' => 'datetime',
        'next_verification_at' => 'datetime',
        'last_verified_at' => 'datetime',
        'lost_at' => 'datetime',
        'free_bytes' => 'integer',
        'marked_at' => 'datetime',
        'full_at' => 'datetime',
        'last_seen_at' => 'datetime',
        'attached_at' => 'datetime',
        'needs_check' => 'boolean',
    ];

    public function backups(): HasMany
    {
        return $this->hasMany(Backup::class);
    }

    public function boundByUser(): BelongsTo
    {
        return $this->belongsTo(User::class, 'bound_by_user_id');
    }

    public function registeredBy(): BelongsTo
    {
        return $this->belongsTo(User::class, 'registered_by');
    }

    /** The editors whose clips are on the drive, with which of them it is the current disk */
    public function editors()
    {
        return $this->hasMany(BackupDriveEditor::class);
    }

    public function runs()
    {
        return $this->hasMany(BackupRun::class);
    }

    /** The backup station the drive is attached to, while it is */
    public function attachedTo(): BelongsTo
    {
        return $this->belongsTo(Agent::class, 'attached_to_agent_id');
    }

    public function getDisplayLabelAttribute(): string
    {
        if ($this->label) {
            return $this->label;
        }

        return 'Backup Drive '.$this->id;
    }

    /** The name the answers of the earlier registry gave a drive, kept for the pages that still read it */
    public function getNameAttribute(): string
    {
        return $this->display_label;
    }

    public function getUsagePercentageAttribute(): float
    {
        if (! $this->capacity_bytes) {
            return 0;
        }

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

    /** The disk was marked: a marker file on it carries its token, so any computer knows it. */
    public function marked(): bool
    {
        return $this->marker_token !== null;
    }

    /**
     * The disk is in service: registered and marked, not retired, not lost, and not waiting to be
     * read back after it was found. Only such a disk is written to, and only its copies count.
     */
    public function inService(): bool
    {
        return $this->status === self::ACTIVE && $this->lost_at === null && ! $this->needs_check && $this->marked();
    }

    /** How the dashboard speaks of the disk: unmarked, in service, lost, to be checked, retired. */
    public function getStateAttribute(): string
    {
        if ($this->status === self::RETIRED) {
            return 'retired';
        }

        if ($this->lost_at !== null) {
            return 'lost';
        }

        if (! $this->marked()) {
            return 'unmarked';
        }

        return $this->needs_check ? 'needs_check' : 'in_service';
    }

    /** The disk is marked but not yet written to: registered and waiting to be plugged in the first time. */
    public function getFreeBytesKnownAttribute(): bool
    {
        return $this->free_bytes !== null;
    }

    /** The day it was to be read back again has come and gone. */
    public function verificationDue(): bool
    {
        return $this->next_verification_at !== null && $this->next_verification_at->isPast();
    }
}
