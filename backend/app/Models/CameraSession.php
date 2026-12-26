<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;

class CameraSession extends Model
{
    use HasFactory;

    protected $fillable = [
        'session_id',
        'event_id',
        'sd_card_id',
        'camera_number',
        'editor_id',
        'device_id',
        'files_detected',
        'total_size_bytes',
        'files_copied',
        'files_pending',
        'status',
        'removal_decision',
        'started_at',
        'ended_at',
        'agent_id',
        'state',
        'bytes_total',
        'bytes_copied',
        'files_verified',
        'files_failed',
        'files_unreadable',
        'completed_at',
        'card_cleared_at',
    ];

    /** How a copy session went. Sessions that predate this are legacy. */
    public const STATE_ACTIVE = 'active';
    public const STATE_PAUSED_CARD_REMOVED = 'paused_card_removed';
    public const STATE_COMPLETED = 'completed';
    public const STATE_PARTIAL = 'partial';
    public const STATE_FAILED = 'failed';
    public const STATE_CANCELLED = 'cancelled';
    public const STATE_LEGACY = 'legacy';

    protected $casts = [
        'started_at' => 'datetime',
        'ended_at' => 'datetime',
        'completed_at' => 'datetime',
        'card_cleared_at' => 'datetime',
    ];

    public function agent()
    {
        return $this->belongsTo(Agent::class);
    }

    /** Sessions of the upload flow only. */
    public function scopeWhereNotLegacy($query)
    {
        return $query->where('state', '<>', self::STATE_LEGACY);
    }

    public function event()
    {
        return $this->belongsTo(Event::class);
    }

    public function sdCard()
    {
        return $this->belongsTo(SdCard::class);
    }

    public function editor()
    {
        return $this->belongsTo(User::class, 'editor_id');
    }

    public function media()
    {
        return $this->hasMany(Media::class);
    }

    public function isComplete(): bool
    {
        return $this->files_pending === 0;
    }

    public function getCopyProgressAttribute(): float
    {
        if ($this->files_detected === 0) return 100;
        return round(($this->files_copied / $this->files_detected) * 100, 2);
    }
}
