<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\SoftDeletes;

class HealingCase extends Model
{
    use HasFactory, SoftDeletes;

    /** The verification outcomes a reviewer may record. */
    public const VERIFICATION_STATUSES = ['pending', 'confirmed', 'partial', 'not_confirmed'];

    protected $fillable = [
        'case_id',
        'event_id',
        'group_id',
        'person_name',
        'age',
        'condition',
        'region',
        'description',
        'healing_date',
        'before_media_id',
        'after_media_id',
        'verification_status',
        'verified_by',
        'verified_at',
        'verification_notes',
        'published_at',
    ];

    protected $appends = ['status'];

    protected $casts = [
        'healing_date' => 'date',
        'verified_at' => 'datetime',
        'published_at' => 'datetime',
    ];

    public function event()
    {
        return $this->belongsTo(Event::class);
    }

    public function group()
    {
        return $this->belongsTo(Group::class);
    }

    public function beforeMedia()
    {
        return $this->belongsTo(Media::class, 'before_media_id');
    }

    public function afterMedia()
    {
        return $this->belongsTo(Media::class, 'after_media_id');
    }

    public function verifier()
    {
        return $this->belongsTo(User::class, 'verified_by');
    }

    public function isLinked(): bool
    {
        return $this->before_media_id && $this->after_media_id;
    }

    public function isVerified(): bool
    {
        return $this->verification_status === 'confirmed';
    }

    public function isPublished(): bool
    {
        return $this->published_at !== null;
    }

    /** The three stages the screens work with: pending, verified, published. */
    public function getStatusAttribute(): string
    {
        if ($this->isPublished()) {
            return 'published';
        }

        return $this->isVerified() ? 'verified' : 'pending';
    }

    /** Cases in the stage the screens call "status". */
    public function scopeWithStatus(Builder $query, string $status): Builder
    {
        return match ($status) {
            'published' => $query->whereNotNull('published_at'),
            'verified' => $query->whereNull('published_at')->where('verification_status', 'confirmed'),
            'pending' => $query->whereNull('published_at')->where('verification_status', '!=', 'confirmed'),
            default => $query->whereRaw('1 = 0'),
        };
    }

    public function scopeVisibleTo(Builder $query, User $user): Builder
    {
        // A group leader works with the cases of their own groups
        if ($user->isGroupLeader() && ! $user->hasOperationalAccess()) {
            $query->where(fn ($q) => $q->whereIn('group_id', $user->ledGroups()->select('id'))->orWhereNull('group_id'));
        }

        return $query;
    }
}
