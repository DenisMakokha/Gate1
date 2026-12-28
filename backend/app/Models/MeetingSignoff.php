<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/**
 * Close-out state per editor per meeting (docs/upgrade/02-data-model.md, section 1.6): open while
 * clips are undecided or on their way to the server, ready by itself when nothing is outstanding,
 * signed off by a leader, or exempt by an administrator with a reason.
 */
class MeetingSignoff extends Model
{
    public const OPEN = 'open';

    public const READY = 'ready';

    public const SIGNED_OFF = 'signed_off';

    public const EXEMPT = 'exempt';

    protected $table = 'meeting_signoffs';

    protected $fillable = [
        'event_id', 'editor_id', 'state', 'undecided_count', 'sync_pending_count', 'uploaded_untagged_count',
        'exempt_reason', 'signed_off_by', 'signed_off_at', 'ready_at',
    ];

    protected $casts = [
        'undecided_count' => 'integer',
        'sync_pending_count' => 'integer',
        'uploaded_untagged_count' => 'integer',
        'signed_off_at' => 'datetime',
        'ready_at' => 'datetime',
    ];

    public function event()
    {
        return $this->belongsTo(Event::class);
    }

    public function editor()
    {
        return $this->belongsTo(User::class, 'editor_id');
    }

    public function signedOffBy()
    {
        return $this->belongsTo(User::class, 'signed_off_by');
    }
}
