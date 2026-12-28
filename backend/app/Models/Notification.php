<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/** One thing the server tells a person in the app (05-oversight, section 5). */
class Notification extends Model
{
    protected $fillable = ['user_id', 'type', 'severity', 'title', 'body', 'data', 'read_at'];

    protected $casts = ['data' => 'array', 'read_at' => 'datetime'];

    public function user()
    {
        return $this->belongsTo(User::class);
    }
}
