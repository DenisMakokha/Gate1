<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\SoftDeletes;

class Agent extends Model
{
    use HasFactory, SoftDeletes;

    protected $fillable = [
        'agent_id',
        'user_id',
        'device_id',
        'device_name',
        'os',
        'agent_version',
        'token',
        'status',
        'sync_mode',
        'watched_folders',
        'latency_ms',
        'last_seen_at',
        'clips_copied_today',
        'clips_renamed_today',
        'clips_backed_up_today',
        'clips_copied_total',
        'clips_renamed_total',
        'clips_backed_up_total',
        'metrics_date',
        'device_type',
        'enrollment_state',
        'enrolled_by',
        'approved_by',
        'approved_at',
        'revoked_at',
        'revoke_reason',
        'last_ip',
        'os_version',
        'app_version',
        'working_root',
        'disk_type',
        'free_disk_mb',
        'encryption_enabled',
        'pinned_ca_fp',
    ];

    /** A device that copies cards, or a backup station. */
    public const TYPE_EDITOR = 'editor';
    public const TYPE_BACKUP_STATION = 'backup_station';

    /** A device joins by enrolling; a revoked device is refused from then on. */
    public const ENROLLMENT_PENDING = 'pending';
    public const ENROLLMENT_APPROVED = 'approved';
    public const ENROLLMENT_REVOKED = 'revoked';

    public const DISK_SSD = 'ssd';
    public const DISK_HDD = 'hdd';
    public const DISK_UNKNOWN = 'unknown';

    protected $hidden = [
        'token',
    ];

    protected $casts = [
        'watched_folders' => 'array',
        'last_seen_at' => 'datetime',
        'metrics_date' => 'date',
        'approved_at' => 'datetime',
        'revoked_at' => 'datetime',
        'encryption_enabled' => 'boolean',
    ];

    public function isEnrolled(): bool
    {
        return $this->enrollment_state === self::ENROLLMENT_APPROVED;
    }

    /** Withdrawn by an administrator, now or before devices had a state of their own. */
    public function isRevoked(): bool
    {
        return $this->enrollment_state === self::ENROLLMENT_REVOKED || $this->status === 'revoked';
    }

    public function user()
    {
        return $this->belongsTo(User::class);
    }

    public function isOnline(): bool
    {
        if (!$this->last_seen_at) return false;
        return $this->last_seen_at->diffInMinutes(now()) < 2;
    }

    public function getStatusDisplayAttribute(): string
    {
        if ($this->status === 'revoked') return 'revoked';
        return $this->isOnline() ? 'online' : 'offline';
    }
}
