<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\SoftDeletes;

class SdCard extends Model
{
    use HasFactory, SoftDeletes;

    /**
     * Where a card is. docs/upgrade/02-data-model.md, section 4.1, has the moves.
     * `cleared` is set only by the agent's clear report, `removed` only when
     * the system reports the volume gone.
     */
    public const REGISTERED = 'registered';
    public const RECEIVED = 'received';
    public const COPYING = 'copying';
    public const COPIED = 'copied';
    public const CLEAR_READY = 'clear_ready';
    public const CLEARED = 'cleared';
    public const REMOVED = 'removed';
    public const QUARANTINED = 'quarantined';
    public const LOST = 'lost';
    public const RELINKED = 'relinked';

    protected $fillable = [
        'hardware_id',
        'fs_uuid',
        'sd_label',
        'camera_id',
        'camera_number',
        'capacity_bytes',
        'status',
        'last_used_at',
        'volume_id',
        'card_status',
        'last_seen_at',
        'last_agent_id',
        'last_editor_id',
        'current_event_id',
        'notes',
    ];

    protected $casts = [
        'last_used_at' => 'datetime',
        'last_seen_at' => 'datetime',
    ];

    public function camera()
    {
        return $this->belongsTo(Camera::class);
    }

    public function cameraSessions()
    {
        return $this->hasMany(CameraSession::class);
    }

    public function media()
    {
        return $this->hasMany(Media::class);
    }

    public function custodyEvents()
    {
        return $this->hasMany(CustodyEvent::class);
    }

    public function lastAgent()
    {
        return $this->belongsTo(Agent::class, 'last_agent_id');
    }

    public function lastEditor()
    {
        return $this->belongsTo(User::class, 'last_editor_id');
    }

    public function currentEvent()
    {
        return $this->belongsTo(Event::class, 'current_event_id');
    }

    public function getDisplayLabelAttribute(): string
    {
        return $this->camera_number . $this->sd_label;
    }
}
