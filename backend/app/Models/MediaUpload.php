<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/**
 * An upload of one clip that can stop and continue.
 */
class MediaUpload extends Model
{
    public const INITIALIZED = 'initialized';
    public const UPLOADING = 'uploading';
    public const VERIFYING = 'verifying';
    public const COMPLETED = 'completed';
    public const FAILED = 'failed';
    public const CANCELLED = 'cancelled';
    public const EXPIRED = 'expired';

    protected $table = 'media_uploads';

    protected $hidden = [
        'token',
    ];

    protected $fillable = [
        'media_id',
        'agent_id',
        'editor_id',
        'token',
        'part_path',
        'offset',
        'total_bytes',
        'chunk_size',
        'state',
        'priority',
        'slot_acquired_at',
        'last_chunk_at',
        'error',
        'expires_at',
    ];

    protected $casts = [
        'offset' => 'integer',
        'total_bytes' => 'integer',
        'chunk_size' => 'integer',
        'priority' => 'integer',
        'slot_acquired_at' => 'datetime',
        'last_chunk_at' => 'datetime',
        'expires_at' => 'datetime',
    ];

    public function media()
    {
        return $this->belongsTo(Media::class);
    }

    public function agent()
    {
        return $this->belongsTo(Agent::class);
    }

    public function editor()
    {
        return $this->belongsTo(User::class);
    }

    public function isActive(): bool
    {
        return in_array($this->state, [self::INITIALIZED, self::UPLOADING, self::VERIFYING], true);
    }
}
