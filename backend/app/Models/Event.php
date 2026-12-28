<?php

namespace App\Models;

use App\Models\User;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\SoftDeletes;

class Event extends Model
{
    use HasFactory, SoftDeletes;

    protected $fillable = [
        'name',
        'code',
        'description',
        'location',
        'start_date',
        'end_date',
        'status',
        'created_by',
        'auto_delete_enabled',
        'auto_delete_date',
        'auto_delete_days_after_end',
        'media_deleted_at',
        'deletion_reason',
        'timezone',
        'closeout_state',
        'closeout_started_at',
        'closed_at',
        'archived_at',
        'archived_by',
        'archive_note',
        'retention_announced_at',
        'closed_by',
        'upload_untagged_allowed',
        'cleanup_held_at',
        'cleanup_held_by',
        'cleanup_hold_reason',
        'cleanup_started_at',
    ];

    /** Close-out of a meeting: who has not finished, and whether it may close. */
    public const CLOSEOUT_NOT_STARTED = 'not_started';
    public const CLOSEOUT_OPEN = 'open';
    public const CLOSEOUT_IN_PROGRESS = 'in_progress';
    public const CLOSEOUT_READY = 'ready';
    public const CLOSEOUT_CLOSED = 'closed';

    protected $appends = ['event_code'];

    protected $casts = [
        'start_date' => 'date',
        'end_date' => 'date',
        'auto_delete_date' => 'date',
        'auto_delete_enabled' => 'boolean',
        'media_deleted_at' => 'datetime',
        'closeout_started_at' => 'datetime',
        'closed_at' => 'datetime',
        'archived_at' => 'datetime',
        'retention_announced_at' => 'datetime',
        'upload_untagged_allowed' => 'boolean',
        'cleanup_held_at' => 'datetime',
        'cleanup_started_at' => 'datetime',
        'cleanup_announced_at' => 'datetime',
        'cleanup_finished_at' => 'datetime',
    ];

    /** The screens and the exports call the meeting's code "event_code". */
    public function getEventCodeAttribute()
    {
        return $this->code;
    }

    public function creator()
    {
        return $this->belongsTo(User::class, 'created_by');
    }

    /** Who closed the meeting (the close-out of Phase 6). */
    public function closedBy()
    {
        return $this->belongsTo(User::class, 'closed_by');
    }

    /** Who held the meeting's local cleanup, and why (07, 6.4). */
    /** Who archived the meeting as a record (6.6) */
    public function archivedBy()
    {
        return $this->belongsTo(User::class, 'archived_by');
    }

    public function cleanupHeldBy()
    {
        return $this->belongsTo(User::class, 'cleanup_held_by');
    }

    public function groups()
    {
        return $this->hasMany(Group::class);
    }

    public function cameraSessions()
    {
        return $this->hasMany(CameraSession::class);
    }

    public function media()
    {
        return $this->hasMany(Media::class);
    }

    public function healingCases()
    {
        return $this->hasMany(HealingCase::class);
    }

    public function isActive(): bool
    {
        return $this->status === 'active';
    }

    public function deletionTasks()
    {
        return $this->hasMany(MediaDeletionTask::class);
    }

    public function shouldAutoDelete(): bool
    {
        if (!$this->auto_delete_enabled || $this->media_deleted_at) {
            return false;
        }

        if ($this->auto_delete_date && $this->auto_delete_date->isPast()) {
            return true;
        }

        if ($this->auto_delete_days_after_end && $this->end_date) {
            $deleteDate = $this->end_date->addDays($this->auto_delete_days_after_end);
            return $deleteDate->isPast();
        }

        return false;
    }

    public function getAutoDeleteDateAttribute($value)
    {
        if ($value) {
            return \Carbon\Carbon::parse($value);
        }
        
        if ($this->auto_delete_days_after_end && $this->end_date) {
            return $this->end_date->addDays($this->auto_delete_days_after_end);
        }
        
        return null;
    }
}
