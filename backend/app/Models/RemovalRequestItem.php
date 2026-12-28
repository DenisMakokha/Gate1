<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/** One clip of a removal request: what was asked to go, where it was, and what became of it. */
class RemovalRequestItem extends Model
{
    /** Not yet carried out */
    public const PENDING = 'pending';

    /** The files were there and are gone */
    public const REMOVED = 'removed';

    /** Nothing was there any more when the job came: said so, and the clip is removed all the same */
    public const ALREADY_GONE = 'already_gone';

    /** The files could not be removed: said why; the clip stays as it was */
    public const FAILED = 'failed';

    public const STATES = [self::PENDING, self::REMOVED, self::ALREADY_GONE, self::FAILED];

    public $timestamps = false;

    protected $fillable = [
        'removal_request_id',
        'media_id',
        'state',
        'storage_path',
        'proxy_path',
        'bytes',
        'error',
        'removed_at',
    ];

    protected $casts = [
        'bytes' => 'integer',
        'removed_at' => 'datetime',
    ];

    public function request()
    {
        return $this->belongsTo(RemovalRequest::class, 'removal_request_id');
    }

    public function media()
    {
        return $this->belongsTo(Media::class);
    }
}
