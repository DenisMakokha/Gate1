<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/** A clip asked for from the server, and what came back when the download said it was done (03-api, section 7). */
class DownloadEvent extends Model
{
    protected $fillable = ['user_id', 'media_id', 'event_id', 'source', 'requested_at', 'completed_at', 'bytes', 'sha_ok', 'sha256', 'ip'];

    protected $casts = ['requested_at' => 'datetime', 'completed_at' => 'datetime', 'sha_ok' => 'boolean'];

    public function media()
    {
        return $this->belongsTo(Media::class);
    }

    public function user()
    {
        return $this->belongsTo(User::class);
    }
}
