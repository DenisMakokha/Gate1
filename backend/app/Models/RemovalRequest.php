<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/**
 * An administrator's request that clips leave the server, with the reason; carried out
 * only once a second administrator approves (07, 6.5; 06, S-18).
 */
class RemovalRequest extends Model
{
    /** Asked for, waiting for a second administrator */
    public const REQUESTED = 'requested';

    /** Approved; the files are being removed */
    public const APPROVED = 'approved';

    /** Carried out: every file the server had is gone, or said why one stayed */
    public const DONE = 'done';

    /** The job gave up; said why, and it may be asked again */
    public const FAILED = 'failed';

    /** A second administrator refused it */
    public const REFUSED = 'refused';

    /** Whoever asked for it took it back before it was approved */
    public const CANCELLED = 'cancelled';

    public const STATES = [self::REQUESTED, self::APPROVED, self::DONE, self::FAILED, self::REFUSED, self::CANCELLED];

    protected $fillable = [
        'code',
        'event_id',
        'reason',
        'state',
        'requested_by',
        'requested_at',
        'reviewed_by',
        'reviewed_at',
        'review_note',
        'done_at',
        'clips',
        'bytes',
        'error',
    ];

    protected $casts = [
        'requested_at' => 'datetime',
        'reviewed_at' => 'datetime',
        'done_at' => 'datetime',
        'clips' => 'integer',
        'bytes' => 'integer',
    ];

    public function items()
    {
        return $this->hasMany(RemovalRequestItem::class)->orderBy('id');
    }

    public function requestedBy()
    {
        return $this->belongsTo(User::class, 'requested_by');
    }

    public function reviewedBy()
    {
        return $this->belongsTo(User::class, 'reviewed_by');
    }

    public function event()
    {
        return $this->belongsTo(Event::class);
    }

    /** Still waiting to be approved, refused or taken back: nothing has been removed. */
    public function isOpen(): bool
    {
        return $this->state === self::REQUESTED;
    }

    /** Approved or done: the decision is taken and cannot be undone. */
    public function isDecided(): bool
    {
        return in_array($this->state, [self::APPROVED, self::DONE, self::FAILED], true);
    }
}
