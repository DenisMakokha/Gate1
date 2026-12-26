<?php

namespace App\Console\Commands;

use App\Models\AuditLog;
use Illuminate\Console\Command;

class VerifyAuditLog extends Command
{
    protected $signature = 'gate1:audit-verify';

    protected $description = 'Check that the audit log is complete and unchanged since it was written';

    public function handle(): int
    {
        $checked = 0;
        $previousHash = null;

        foreach (AuditLog::whereNotNull('entry_hash')->orderBy('id')->cursor() as $entry) {
            if (! hash_equals($entry->recomputedHash(), $entry->entry_hash)) {
                $this->error("Audit entry {$entry->id} does not match its own hash: its contents were changed.");

                return self::FAILURE;
            }

            if ($entry->prev_hash !== $previousHash) {
                $this->error("Audit entry {$entry->id} does not follow the entry before it: an entry was removed or inserted out of turn.");

                return self::FAILURE;
            }

            $previousHash = $entry->entry_hash;
            $checked++;
        }

        $this->info("Audit log verified: {$checked} entries form an unbroken chain.");
        $this->line('Last entry hash: ' . ($previousHash ?? 'none'));

        return self::SUCCESS;
    }
}
