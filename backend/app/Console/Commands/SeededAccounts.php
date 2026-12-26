<?php

namespace App\Console\Commands;

use App\Models\AuditLog;
use App\Models\User;
use Database\Seeders\TestUserSeeder;
use Illuminate\Console\Command;

/**
 * The first setup could seed eight accounts whose password is printed in the
 * repository. Seeding no longer runs on a real server, but accounts created
 * back then are still there. This finds them and, when asked, switches them
 * off. Nothing is deleted: an administrator can switch an account back on.
 */
class SeededAccounts extends Command
{
    protected $signature = 'gate1:seeded-accounts
        {--deactivate : Switch the found accounts off}';

    protected $description = 'Find the accounts the first setup created with a known password';

    public function handle(): int
    {
        $emails = array_keys(TestUserSeeder::ACCOUNTS);

        $accounts = User::whereIn('email', $emails)->get()->keyBy('email');

        $rows = [];
        foreach (TestUserSeeder::ACCOUNTS as $email => $role) {
            $account = $accounts->get($email);
            $rows[] = [
                $email,
                $role,
                $account ? 'yes' : 'no',
                $account ? ($account->is_active ? 'on' : 'off') : '-',
                $account ? ($account->roles->pluck('slug')->implode(', ') ?: 'none') : '-',
            ];
        }

        $this->table(['Account', 'Role it was given', 'On this server', 'Switched on', 'Roles now'], $rows);

        $switchedOn = $accounts->filter(fn (User $account) => $account->is_active)->values();

        $this->line('Found ' . $accounts->count() . ' of ' . count($emails) . '; ' . $switchedOn->count() . ' switched on.');

        if (! $this->option('deactivate')) {
            if ($switchedOn->isNotEmpty()) {
                $this->warn('Their password is public. Run this command again with --deactivate to switch them off.');
            }

            return self::SUCCESS;
        }

        if ($switchedOn->isEmpty()) {
            $this->info('Nothing to switch off.');

            return self::SUCCESS;
        }

        // Never leave the server without an administrator
        $administratorsLeft = User::whereHas('roles', fn ($query) => $query->where('slug', 'admin'))
            ->where('is_active', true)
            ->where('approval_status', 'approved')
            ->whereNotIn('id', $switchedOn->pluck('id'))
            ->count();

        if ($administratorsLeft === 0) {
            $this->error('Switching these off would leave no administrator. Create one first: php artisan gate1:admin:create');

            return self::FAILURE;
        }

        User::whereIn('id', $switchedOn->pluck('id'))->update(['is_active' => false]);

        AuditLog::log('user.seeded_accounts_switched_off', null, 'User', null, null, [
            'emails' => $switchedOn->pluck('email')->values(),
            'by' => 'gate1:seeded-accounts --deactivate',
        ]);

        $this->info('Switched off ' . $switchedOn->count() . ' account(s). They still exist; an administrator can switch one back on from Users.');

        return self::SUCCESS;
    }
}
