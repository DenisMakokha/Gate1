<?php

namespace Tests\Feature\Console;

use App\Models\AuditLog;
use App\Models\User;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Hash;
use Tests\ApiTestCase;

class CreateAdminUserTest extends ApiTestCase
{
    public function test_creates_an_approved_administrator_who_can_sign_in_with_the_given_password(): void
    {
        $this->artisan('gate1:admin:create', [
            '--name' => 'Ada Lovelace',
            '--email' => 'Ada@Example.com',
            '--password' => 'a-long-password',
        ])
            ->expectsOutputToContain('Administrator created.')
            ->assertExitCode(0);

        $user = User::where('email', 'ada@example.com')->first();

        $this->assertNotNull($user, 'The email is stored in lower case.');
        $this->assertTrue($user->isAdmin());
        $this->assertTrue($user->is_active);
        $this->assertSame('approved', $user->approval_status);
        $this->assertTrue(Hash::check('a-long-password', $user->password));
    }

    public function test_generates_a_strong_password_and_prints_it_once(): void
    {
        $exitCode = Artisan::call('gate1:admin:create', [
            '--name' => 'Ada Lovelace',
            '--email' => 'ada@example.com',
        ]);

        $output = Artisan::output();

        $this->assertSame(0, $exitCode);
        $this->assertStringContainsString('shown only once', $output);

        // The table shows the email and the password side by side.
        preg_match('/\|\s*ada@example\.com\s*\|\s*([A-Za-z0-9]{16})\s*\|/', $output, $matches);
        $this->assertCount(2, $matches, 'A sixteen-character password is printed next to the email.');

        $this->assertTrue(Hash::check($matches[1], User::where('email', 'ada@example.com')->value('password')));
    }

    public function test_refuses_an_email_that_already_exists(): void
    {
        User::factory()->create(['email' => 'ada@example.com']);

        $this->artisan('gate1:admin:create', [
            '--name' => 'Impostor',
            '--email' => 'ada@example.com',
            '--password' => 'a-long-password',
        ])
            ->expectsOutputToContain('already exists')
            ->assertExitCode(1);

        $this->assertSame(1, User::count());
        $this->assertFalse(User::first()->isAdmin());
    }

    public function test_refuses_an_invalid_email(): void
    {
        $this->artisan('gate1:admin:create', [
            '--name' => 'Ada',
            '--email' => 'not-an-email',
            '--password' => 'a-long-password',
        ])->assertExitCode(1);

        $this->assertSame(0, User::count());
    }

    public function test_refuses_a_short_password(): void
    {
        $this->artisan('gate1:admin:create', [
            '--name' => 'Ada',
            '--email' => 'ada@example.com',
            '--password' => 'short',
        ])->assertExitCode(1);

        $this->assertSame(0, User::count());
    }

    public function test_records_the_creation_in_the_audit_log(): void
    {
        $this->artisan('gate1:admin:create', [
            '--name' => 'Ada',
            '--email' => 'ada@example.com',
            '--password' => 'a-long-password',
        ])->assertExitCode(0);

        $entry = AuditLog::where('action', 'user.admin_created')->first();

        $this->assertNotNull($entry);
        $this->assertSame('ada@example.com', $entry->new_values['email']);
    }
}
