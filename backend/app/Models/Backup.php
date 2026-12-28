<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;

class Backup extends Model
{
    use HasFactory;

    protected $fillable = [
        'media_id',
        'backup_drive_id',
        'backed_up_by',
        'backup_path',
        'checksum',
        'is_verified',
        'verified_by',
        'verified_at',
        'agent_id',
        'run_id',
        'bytes',
        'checked_at',
        'problem',
        'erase_asked_at',
        'erased_at',
    ];

    protected $casts = [
        'is_verified' => 'boolean',
        'verified_at' => 'datetime',
        'checked_at' => 'datetime',
        'erase_asked_at' => 'datetime',
        'erased_at' => 'datetime',
        'bytes' => 'integer',
    ];

    public function media()
    {
        return $this->belongsTo(Media::class);
    }

    /** The drive the replica is on */
    public function backupDrive()
    {
        return $this->belongsTo(BackupDrive::class);
    }

    public function run()
    {
        return $this->belongsTo(BackupRun::class);
    }

    public function agent()
    {
        return $this->belongsTo(Agent::class);
    }

    public function backedUpBy()
    {
        return $this->belongsTo(User::class, 'backed_up_by');
    }

    public function verifiedBy()
    {
        return $this->belongsTo(User::class, 'verified_by');
    }

    public function verify(User $user): void
    {
        $this->update([
            'is_verified' => true,
            'verified_by' => $user->id,
            'verified_at' => now(),
        ]);
    }
}
