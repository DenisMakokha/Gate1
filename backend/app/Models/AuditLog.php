<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Facades\DB;

class AuditLog extends Model
{
    /** Number of the database lock that lets one writer at a time append to the chain. */
    private const CHAIN_LOCK_KEY = 4021977001;

    /** Fields whose values are part of an entry's hash, in this order. */
    private const HASHED_FIELDS = [
        'user_id', 'user_role', 'action', 'target_type', 'target_id',
        'old_values', 'new_values', 'reason', 'ip_address', 'user_agent', 'device_id', 'created_at',
    ];

    public $timestamps = false;

    protected $fillable = [
        'user_id',
        'user_role',
        'action',
        'target_type',
        'target_id',
        'old_values',
        'new_values',
        'reason',
        'ip_address',
        'user_agent',
        'device_id',
        'created_at',
        'prev_hash',
        'entry_hash',
    ];

    protected $appends = ['entity_type', 'entity_id'];

    protected $casts = [
        'old_values' => 'array',
        'new_values' => 'array',
        'created_at' => 'datetime',
        'target_id' => 'integer',
    ];

    /** The screens call the target an "entity". */
    public function getEntityTypeAttribute()
    {
        return $this->target_type;
    }

    public function getEntityIdAttribute()
    {
        return $this->target_id;
    }

    public function user()
    {
        return $this->belongsTo(User::class);
    }

    public static function log(
        string $action,
        ?User $user = null,
        ?string $targetType = null,
        ?int $targetId = null,
        ?array $oldValues = null,
        ?array $newValues = null,
        ?string $reason = null
    ): self {
        // The column keeps whole seconds; a fraction would be rounded by the
        // database and no longer match the hash.
        $createdAt = now()->startOfSecond();

        $entry = new self([
            'user_id' => $user?->id,
            'user_role' => $user?->roles->first()?->slug,
            'action' => $action,
            'target_type' => $targetType,
            'target_id' => $targetId,
            'old_values' => $oldValues,
            'new_values' => $newValues,
            'reason' => $reason,
            'ip_address' => request()->ip(),
            'user_agent' => request()->userAgent(),
            'device_id' => request()->header('X-Device-ID'),
            'created_at' => $createdAt,
        ]);

        return DB::transaction(function () use ($entry) {
            DB::select('SELECT pg_advisory_xact_lock(?)', [self::CHAIN_LOCK_KEY]);

            $previousHash = self::whereNotNull('entry_hash')->orderByDesc('id')->value('entry_hash');

            $entry->prev_hash = $previousHash;
            $entry->entry_hash = self::hashOf($entry, $previousHash);

            $entry->save();

            return $entry;
        });
    }

    /** Hash of an entry's contents together with the hash of the entry before it. */
    public static function hashOf(self $entry, ?string $previousHash): string
    {
        $parts = [];

        foreach (self::HASHED_FIELDS as $field) {
            $value = $entry->getAttribute($field);

            if ($value === null) {
                $parts[] = '';
            } elseif ($field === 'created_at') {
                $parts[] = $value->format('Y-m-d H:i:s');
            } elseif (is_array($value)) {
                $parts[] = json_encode($value, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) ?: '';
            } else {
                $parts[] = (string) $value;
            }
        }

        return hash('sha256', ($previousHash ?? '') . "\n" . implode("\n", $parts));
    }

    /** Recomputes this entry's hash from what is stored now. */
    public function recomputedHash(): string
    {
        return self::hashOf($this, $this->prev_hash);
    }

    /**
     * Whether the record is whole: every entry still matches its own hash, and every entry
     * follows the one before it. Walks the whole chain, so it is run when an administrator asks
     * for it, never on every reading of the record.
     *
     * @return array{verified: bool, checked: int, problem: ?string, problem_entry: ?int, last_hash: ?string}
     */
    public static function verify(): array
    {
        $checked = 0;
        $previousHash = null;

        foreach (self::whereNotNull('entry_hash')->orderBy('id')->cursor() as $entry) {
            if (! hash_equals($entry->recomputedHash(), $entry->entry_hash)) {
                return [
                    'verified' => false, 'checked' => $checked,
                    'problem' => "Audit entry {$entry->id} does not match its own hash: its contents were changed.",
                    'problem_entry' => $entry->id, 'last_hash' => $previousHash,
                ];
            }

            if ($entry->prev_hash !== $previousHash) {
                return [
                    'verified' => false, 'checked' => $checked,
                    'problem' => "Audit entry {$entry->id} does not follow the entry before it: an entry was removed or inserted out of turn.",
                    'problem_entry' => $entry->id, 'last_hash' => $previousHash,
                ];
            }

            $previousHash = $entry->entry_hash;
            $checked++;
        }

        return ['verified' => true, 'checked' => $checked, 'problem' => null, 'problem_entry' => null, 'last_hash' => $previousHash];
    }
}
