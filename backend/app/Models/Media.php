<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\SoftDeletes;

class Media extends Model
{
    use HasFactory, SoftDeletes;

    /**
     * The states of a clip, in plain words. A new state never needs a change
     * to the tables. docs/upgrade/02-data-model.md, section 4, has the moves.
     */
    public const LEGACY = 'legacy';

    public const INGEST_DISCOVERED = 'discovered';
    public const INGEST_COPYING = 'copying';
    public const INGEST_LOCAL_VERIFIED = 'local_verified';
    public const INGEST_COPY_FAILED = 'copy_failed';
    public const INGEST_UNREADABLE = 'unreadable';

    public const TAG_PENDING = 'pending';
    public const TAG_TAGGED = 'tagged';
    public const TAG_DISCARDED = 'discarded';
    /** Kept without a name by an administrator's decision (05, section 6): queued as it is, never named, never shown to Broadcast */
    public const TAG_UNTAGGED = 'untagged';

    public const STORAGE_NOT_QUEUED = 'not_queued';
    public const STORAGE_QUEUED = 'queued';
    public const STORAGE_UPLOADING = 'uploading';
    public const STORAGE_STORED = 'stored';
    public const STORAGE_FAILED = 'failed';
    public const STORAGE_SKIPPED = 'skipped';
    /** Gone from the server by a removal request two administrators decided (6.5): in no count and in no list, never uploaded again */
    public const STORAGE_REMOVED = 'removed';

    public const PROXY_PENDING = 'pending';
    public const PROXY_PROCESSING = 'processing';
    public const PROXY_READY = 'ready';
    public const PROXY_FAILED = 'failed';
    public const PROXY_NOT_NEEDED = 'not_needed';

    public const CONSENT_YES = 'yes';
    public const CONSENT_NO = 'no';
    public const CONSENT_UNKNOWN = 'unknown';

    protected $fillable = [
        'media_id',
        'clip_tag',
        'ingest_state',
        'ingest_error',
        'source_path',
        'source_mtime',
        'local_verified_at',
        'cleared_from_card_at',
        'tag_status',
        'tagged_at',
        'untagged_reason',
        'untagged_by',
        'untagged_at',
        'discarded_at',
        'renamed_at',
        'discard_reason',
        'consent_status',
        'consent_note',
        'extra_metadata',
        'form_version',
        'revision',
        'display_filename',
        'storage_state',
        'storage_path',
        'storage_sha256',
        'storage_bytes',
        'storage_verified_at',
        'upload_priority',
        'upload_queued_at',
        'storage_error',
        'storage_failed_at',
        'proxy_state',
        'proxy_path',
        'duration_seconds',
        'width',
        'height',
        'codec',
        'container',
        'broadcast_flagged',
        'flagged_at',
        'flagged_by',
        'deleted_locally_at',
        'removal_requested_at',
        'removed_from_storage_at',
        'filename',
        'original_filename',
        'file_path',
        'checksum',
        'size_bytes',
        'type',
        'full_name',
        'age',
        'condition',
        'region',
        'event_id',
        'editor_id',
        'camera_session_id',
        'camera_number',
        'sd_card_id',
        'status',
        'parse_status',
        'parse_issues',
        'thumbnail_path',
        'device_id',
    ];

    protected $casts = [
        'parse_issues' => 'array',
        'extra_metadata' => 'array',
        'revision' => 'integer',
        'upload_priority' => 'integer',
        'local_verified_at' => 'datetime',
        'cleared_from_card_at' => 'datetime',
        'tagged_at' => 'datetime',
        'discarded_at' => 'datetime',
        'untagged_at' => 'datetime',
        'renamed_at' => 'datetime',
        'storage_verified_at' => 'datetime',
        'storage_failed_at' => 'datetime',
        'upload_queued_at' => 'datetime',
        'broadcast_flagged' => 'boolean',
        'flagged_at' => 'datetime',
        'deleted_locally_at' => 'datetime',
        'removal_requested_at' => 'datetime',
        'removed_from_storage_at' => 'datetime',
    ];

    /**
     * A clip indexed before the upload flow existed. Its file never reaches
     * the server, so it stays out of every count.
     */
    public function isLegacy(): bool
    {
        return $this->ingest_state === self::LEGACY;
    }

    /** Clips of the upload flow only. */
    public function scopeWhereNotLegacy($query)
    {
        return $query->where('ingest_state', '<>', self::LEGACY);
    }

    public function deviceMediaCopies()
    {
        return $this->hasMany(DeviceMediaCopy::class);
    }

    public function upload()
    {
        return $this->hasOne(MediaUpload::class);
    }

    public function event()
    {
        return $this->belongsTo(Event::class);
    }

    /** Who decided this clip is kept without a name. */
    public function untaggedBy()
    {
        return $this->belongsTo(User::class, 'untagged_by');
    }

    public function editor()
    {
        return $this->belongsTo(User::class, 'editor_id');
    }

    public function cameraSession()
    {
        return $this->belongsTo(CameraSession::class);
    }

    public function sdCard()
    {
        return $this->belongsTo(SdCard::class);
    }

    public function issues()
    {
        return $this->hasMany(Issue::class);
    }

    public function backups()
    {
        return $this->hasMany(Backup::class);
    }

    /** Every save of the tag form, the earliest first. */
    public function revisions()
    {
        return $this->hasMany(MediaMetadataRevision::class)->orderBy('revision');
    }

    /** The values the clip carries now, as they were last saved; none for a clip never tagged. */
    public function latestRevision()
    {
        return $this->hasOne(MediaMetadataRevision::class)->ofMany('revision', 'max');
    }

    public function beforeHealingCase()
    {
        return $this->hasOne(HealingCase::class, 'before_media_id');
    }

    public function afterHealingCase()
    {
        return $this->hasOne(HealingCase::class, 'after_media_id');
    }

    public function hasIssues(): bool
    {
        return $this->issues()->whereIn('status', ['open', 'acknowledged', 'in_progress'])->exists();
    }

    public function isBackedUp(): bool
    {
        return $this->backups()->where('is_verified', true)->exists();
    }

    public function getSizeFormattedAttribute(): string
    {
        $bytes = $this->size_bytes;
        $units = ['B', 'KB', 'MB', 'GB'];
        $i = 0;
        while ($bytes >= 1024 && $i < count($units) - 1) {
            $bytes /= 1024;
            $i++;
        }
        return round($bytes, 2) . ' ' . $units[$i];
    }
}
