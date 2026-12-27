<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * One save of the tag form for a clip (02, section 1.4): the values as they
 * were saved, the name the clip got from them, and who saved them, from the
 * agent or from the web.
 */
class MediaMetadataRevision extends Model
{
    public const SOURCE_AGENT = 'agent';

    public const SOURCE_WEB = 'web';

    public const CREATED_AT = 'created_at';

    public const UPDATED_AT = null;

    protected $table = 'media_metadata_revisions';

    protected $fillable = ['media_id', 'revision', 'values_json', 'filename', 'edited_by', 'edited_by_agent_id', 'source', 'reason', 'created_at'];

    protected $casts = ['values_json' => 'array', 'revision' => 'integer', 'created_at' => 'datetime'];

    public function media(): BelongsTo
    {
        return $this->belongsTo(Media::class);
    }

    public function editor(): BelongsTo
    {
        return $this->belongsTo(User::class, 'edited_by');
    }

    public function device(): BelongsTo
    {
        return $this->belongsTo(Agent::class, 'edited_by_agent_id');
    }
}
