<?php

namespace Tests\Feature\Console;

use App\Models\AuditLog;
use App\Models\Role;
use App\Models\User;
use Database\Seeders\TestUserSeeder;
use Tests\ApiTestCase;

/**
 * The first setup seeded accounts whose password is printed in the repository.
 * A real server may still hold them.
 */
class SeededAccountsTest extends ApiTestCase
{
    public function test_it_lists_the_seeded_accounts_that_exist(): void
    {
        $this->seedTestAccounts();
        User::where('email', 'qa@gate1.com')->delete();
        User::where('email', 'backup@gate1.com')->update(['is_active' => false]);

        $this->artisan('gate1:seeded-accounts')
            ->expectsOutputToContain('Found 7 of 8; 6 switched on.')
            ->expectsOutputToContain('admin@gate1.com')
            ->expectsOutputToContain('Their password is public.')
            ->assertExitCode(0);

        // Looking changed nothing
        $this->assertTrue((bool) User::where('email', 'admin@gate1.com')->value('is_active'));
        $this->assertSame(0, AuditLog::where('action', 'user.seeded_accounts_switched_off')->count());
    }

    public function test_it_switches_the_found_accounts_off_and_records_it(): void
    {
        $this->seedTestAccounts();
        // A real administrator exists, so the seeded one can be switched off
        User::factory()->create()->roles()->attach(Role::where('slug', 'admin')->value('id'));

        $this->artisan('gate1:seeded-accounts', ['--deactivate' => true])
            ->expectsOutputToContain('Switched off 8 account(s).')
            ->assertExitCode(0);

        // They still exist, and can no longer sign in
        $this->assertSame(8, User::whereIn('email', array_keys(TestUserSeeder::ACCOUNTS))->count());
        $this->assertSame(0, User::whereIn('email', array_keys(TestUserSeeder::ACCOUNTS))->where('is_active', true)->count());

        $entry = AuditLog::where('action', 'user.seeded_accounts_switched_off')->firstOrFail();
        $this->assertEqualsCanonicalizing(array_keys(TestUserSeeder::ACCOUNTS), $entry->new_values['emails']);
    }

    public function test_it_refuses_to_leave_the_server_without_an_administrator(): void
    {
        $this->seedTestAccounts();
        // The seeded administrator is the only one
        User::where('email', '!=', 'admin@gate1.com')->delete();

        $this->artisan('gate1:seeded-accounts', ['--deactivate' => true])
            ->expectsOutputToContain('gate1:admin:create')
            ->assertExitCode(1);

        $this->assertTrue((bool) User::where('email', 'admin@gate1.com')->value('is_active'));
        $this->assertSame(0, AuditLog::where('action', 'user.seeded_accounts_switched_off')->count());
    }

    public function test_it_proceeds_once_another_administrator_exists(): void
    {
        $this->seedTestAccounts();
        User::factory()->create()->roles()->attach(Role::where('slug', 'admin')->value('id'));

        $this->artisan('gate1:seeded-accounts', ['--deactivate' => true])->assertExitCode(0);

        $this->assertFalse((bool) User::where('email', 'admin@gate1.com')->value('is_active'));
    }

    public function test_it_is_quiet_on_a_server_that_never_held_them(): void
    {
        $this->artisan('gate1:seeded-accounts', ['--deactivate' => true])
            ->expectsOutputToContain('Found 0 of 8; 0 switched on.')
            ->expectsOutputToContain('Nothing to switch off.')
            ->assertExitCode(0);

        $this->assertSame(0, AuditLog::count());
    }

    public function test_the_list_matches_what_the_seeder_creates(): void
    {
        preg_match_all("/'email' => '([^']+)'/", file_get_contents(database_path('seeders/TestUserSeeder.php')), $matches);

        $this->assertEqualsCanonicalizing(array_keys(TestUserSeeder::ACCOUNTS), $matches[1]);
    }

    /** Runs the seeder as a developer's machine would, on the test database. */
    private function seedTestAccounts(): void
    {
        $this->ensureRolesExist();
        $this->seed(TestUserSeeder::class);
    }
}
