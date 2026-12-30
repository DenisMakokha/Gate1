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
        $result = AuditLog::verify();

        if ($result['problem'] !== null) {
            $this->error($result['problem']);

            return self::FAILURE;
        }

        $this->info("Audit log verified: {$result['checked']} entries form an unbroken chain.");
        $this->line('Last entry hash: ' . ($result['last_hash'] ?? 'none'));

        return self::SUCCESS;
    }
}
