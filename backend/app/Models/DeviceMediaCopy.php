<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/**
 * One clip on one device: where the copy is, its full hash, and whether it
 * is still there.
 */
class DeviceMediaCopy extends Model
{
    public const PRESENT = 'present';
    public const RENAMED = 'renamed';
    public const TRASHED = 'trashed';
    public const PURGED = 'purged';
    public const MISSING = 'missing';
    public const DELETED_BY_USER = 'deleted_by_user';

    protected $table = 'device_media_copies';

    protected $fillable = [
        'media_id',
        'agent_id',
        'event_id',
        'editor_id',
        'path',
        'sha256',
        'size_bytes',
        'state',
        'rename_count',
        'verified_at',
        'last_seen_at',
    ];

    protected $casts = [
        'verified_at' => 'datetime',
        'last_seen_at' => 'datetime',
    ];

    public function media()
    {
        return $this->belongsTo(Media::class);
    }

    public function agent()
    {
        return $this->belongsTo(Agent::class);
    }

    public function event()
    {
        return $this->belongsTo(Event::class);
    }

    public function editor()
    {
        return $this->belongsTo(User::class);
    }

    /** Agreed between the device and the server: a full SHA-256, and the moment they agreed. */
    public function isVerified(): bool
    {
        return $this->verified_at !== null && self::isFullHash($this->sha256);
    }

    /** A SHA-256 written as 64 hexadecimal characters; nothing shorter passes. */
    public static function isFullHash(?string $hash): bool
    {
        return is_string($hash) && preg_match('/^[a-f0-9]{64}$/', $hash) === 1;
    }
}
