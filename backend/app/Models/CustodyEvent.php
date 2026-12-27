<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/**
 * One physical movement of a card. Rows are never changed; a correction is
 * a new event.
 */
class CustodyEvent extends Model
{
    public const REGISTERED = 'registered';
    public const RELINKED = 'relinked';
    public const RECEIVED = 'received';
    public const COPY_STARTED = 'copy_started';
    public const COPY_PAUSED = 'copy_paused';
    public const COPY_RESUMED = 'copy_resumed';
    public const COPY_COMPLETED = 'copy_completed';
    public const COPY_CANCELLED = 'copy_cancelled';
    public const VERIFIED = 'verified';
    public const PARTIAL = 'partial';
    public const CLEAR_READY = 'clear_ready';
    public const CLEARED = 'cleared';
    public const REMOVED = 'removed';
    public const QUARANTINED = 'quarantined';
    public const LOST = 'lost';

    /** A custody event is recorded; it is never edited. */
    public const UPDATED_AT = null;

    protected $fillable = [
        'sd_card_id',
        'event_id',
        'user_id',
        'agent_id',
        'type',
        'files_count',
        'bytes',
        'note',
        'metadata',
        'created_at',
    ];

    protected $casts = [
        'metadata' => 'array',
        'created_at' => 'datetime',
    ];

    public function sdCard()
    {
        return $this->belongsTo(SdCard::class);
    }

    public function event()
    {
        return $this->belongsTo(Event::class);
    }

    public function user()
    {
        return $this->belongsTo(User::class);
    }

    public function agent()
    {
        return $this->belongsTo(Agent::class);
    }
}
