<?php

namespace Tests\Feature\Accounts;

use App\Models\SystemSetting;
use App\Models\User;
use App\Services\EmailService;
use App\Support\Frontend;
use Tests\ApiTestCase;

/**
 * Where the dashboard lives, as the server says it in a mail or a link (03, section 2).
 * Until 29 December 2026 the setting's seeded default was a developer's address,
 * `http://localhost:3000`, and the password reset, the invitation and the approval
 * mailed from a real server all led there.
 */
class DashboardAddressTest extends ApiTestCase
{
    public function test_the_address_is_the_administrators_when_it_is_a_real_one_else_the_installers_else_the_servers_own_and_never_a_developers(): void
    {
        config(['app.url' => 'https://gate1.local', 'app.frontend_url' => 'https://gate1.local/dashboard']);

        // The default seeded by the migration is a developer's: it is no setting
        SystemSetting::set('app_url', 'http://localhost:3000');
        $this->assertNull(Frontend::setting());
        $this->assertSame('https://gate1.local/dashboard', Frontend::url(), 'the installer\'s');

        // The installer's is a developer's too: the server's own address, where the installer serves the dashboard
        config(['app.frontend_url' => 'http://localhost:5173']);
        $this->assertSame('https://gate1.local/dashboard', Frontend::url());

        // The administrator's wins, without its last slash
        SystemSetting::set('app_url', 'https://dashboard.gate1.local/');
        $this->assertSame('https://dashboard.gate1.local', Frontend::url());

        // Nothing at all: the server's own address, never a default of the developer's
        SystemSetting::set('app_url', '');
        config(['app.frontend_url' => '']);
        $this->assertSame('https://gate1.local/dashboard', Frontend::url());
        $this->assertNull(Frontend::real('http://127.0.0.1:8080'));
        $this->assertSame('http://127.0.0.2:8080', Frontend::real('http://127.0.0.2:8080'), 'the port of another machine is no developer\'s address');
    }

    public function test_a_password_reset_mailed_from_a_server_leads_to_that_servers_dashboard(): void
    {
        config(['app.url' => 'https://gate1.local', 'app.frontend_url' => 'https://gate1.local/dashboard']);
        SystemSetting::set('app_url', 'http://localhost:3000');
        User::factory()->create(['email' => 'rose@example.com', 'name' => 'Rose Awiti']);

        $mailed = $this->app->instance(EmailService::class, new class extends EmailService {
            public array $reset = [];

            public function sendPasswordReset(string $email, string $name, string $resetUrl): bool
            {
                $this->reset[] = [$email, $resetUrl];

                return true;
            }
        });

        $this->postJson('/api/auth/forgot-password', ['email' => 'rose@example.com'])->assertOk();

        $this->assertCount(1, $mailed->reset);
        $this->assertSame('rose@example.com', $mailed->reset[0][0]);
        $this->assertStringStartsWith('https://gate1.local/dashboard/reset-password?token=', $mailed->reset[0][1], 'the dashboard of this server, not a developer\'s machine');
    }

    public function test_settings_read_the_address_in_use_and_keep_an_empty_or_a_developers_address_as_no_setting(): void
    {
        $this->actingAsRole('admin');
        config(['app.url' => 'https://gate1.local', 'app.frontend_url' => 'https://gate1.local/dashboard']);
        SystemSetting::set('app_url', 'http://localhost:3000');

        $read = $this->getJson('/api/settings/general')->assertOk();

        $this->assertSame('', $read->json('app_url'), 'the default seeded is not shown as a setting');
        $this->assertSame('https://gate1.local/dashboard', $read->json('app_url_in_use'), 'what is used is said');

        $this->putJson('/api/settings/general', ['app_name' => 'Gate 1', 'app_url' => 'https://dashboard.gate1.local', 'require_approval' => true, 'allow_self_registration' => false])->assertOk();
        $this->assertSame('https://dashboard.gate1.local', $this->getJson('/api/settings/general')->assertOk()->json('app_url'));

        // A developer's address kept as none, and the installer's used again
        $this->putJson('/api/settings/general', ['app_name' => 'Gate 1', 'app_url' => 'http://localhost:3000', 'require_approval' => true, 'allow_self_registration' => false])->assertOk();
        $this->assertNull(SystemSetting::get('app_url'));
        $this->assertSame('https://gate1.local/dashboard', Frontend::url());

        // Nothing that is not an address
        $this->putJson('/api/settings/general', ['app_name' => 'Gate 1', 'app_url' => 'not an address', 'require_approval' => true, 'allow_self_registration' => false])->assertStatus(422)->assertJsonValidationErrors('app_url');
    }
}
