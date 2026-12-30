<?php

namespace Tests\Feature\Settings;

use App\Models\AuditLog;
use App\Models\SystemSetting;
use Tests\ApiTestCase;

/**
 * The server's mail as the Settings page saves it (03, the settings routes): what the page reads, what
 * a save keeps, and how a save that cannot be taken is refused. Until 31 December 2026 the refusals were
 * the framework's own, with the field's raw name ("The smtp from address field is required."), which the
 * page shows under the field as it is; nothing had tested a save here.
 */
class MailSettingsTest extends ApiTestCase
{
    public function test_the_mail_settings_are_read_as_the_page_shows_them_and_only_by_an_administrator(): void
    {
        $this->actingAsRole('editor');

        $this->getJson('/api/settings/smtp')->assertForbidden();

        $this->actingAsRole('admin');

        // As the installer leaves them: no post, the port and the security and the name of the letters ready
        $this->getJson('/api/settings/smtp')->assertOk()->assertExactJson([
            'smtp_host' => '', 'smtp_port' => 587, 'smtp_username' => '', 'smtp_password' => '', 'smtp_encryption' => 'tls',
            'smtp_from_address' => '', 'smtp_from_name' => 'Gate 1 System',
        ]);
    }

    public function test_a_save_keeps_what_was_given_and_the_password_it_was_not_given_and_is_recorded(): void
    {
        $this->actingAsRole('admin');
        SystemSetting::set('smtp_password', 'a-secret', 'encrypted', 'smtp');

        $this->putJson('/api/settings/smtp', $this->mail())->assertOk()->assertExactJson(['message' => 'SMTP settings updated successfully']);

        // A kept password is read as kept, never read back
        $this->getJson('/api/settings/smtp')->assertOk()->assertExactJson(['smtp_password' => '••••••••'] + $this->mail());
        $this->assertSame('a-secret', SystemSetting::getGroup('smtp')['smtp_password']);

        // A new password is kept, and the mask read as "keep it"
        $this->putJson('/api/settings/smtp', $this->mail(['smtp_password' => '••••••••']))->assertOk();
        $this->assertSame('a-secret', SystemSetting::getGroup('smtp')['smtp_password']);
        $this->putJson('/api/settings/smtp', $this->mail(['smtp_password' => 'a-new-secret']))->assertOk();
        $this->assertSame('a-new-secret', SystemSetting::getGroup('smtp')['smtp_password']);

        $this->assertSame(3, AuditLog::where('action', 'settings.smtp_update')->count());
    }

    public function test_a_save_that_cannot_be_taken_is_refused_under_its_field_in_the_page_s_own_words(): void
    {
        $this->actingAsRole('admin');
        $before = SystemSetting::getGroup('smtp');

        $this->putJson('/api/settings/smtp', [])->assertStatus(422)
            ->assertJsonPath('errors.smtp_host.0', 'Say the mail server.')
            ->assertJsonPath('errors.smtp_port.0', 'Say the port.')
            ->assertJsonPath('errors.smtp_encryption.0', 'Choose the security.')
            ->assertJsonPath('errors.smtp_from_address.0', 'Say the from address.')
            ->assertJsonPath('errors.smtp_from_name.0', 'Say the from name.');

        $this->putJson('/api/settings/smtp', $this->mail(['smtp_port' => 'five']))->assertStatus(422)->assertJsonPath('errors.smtp_port.0', 'The port is a number.');
        $this->putJson('/api/settings/smtp', $this->mail(['smtp_port' => 70000]))->assertStatus(422)->assertJsonPath('errors.smtp_port.0', 'The port is a number from 1 to 65535.');
        $this->putJson('/api/settings/smtp', $this->mail(['smtp_encryption' => 'starttls']))->assertStatus(422)->assertJsonPath('errors.smtp_encryption.0', 'Choose TLS, SSL or None.');
        $this->putJson('/api/settings/smtp', $this->mail(['smtp_from_address' => 'not an address']))->assertStatus(422)->assertJsonPath('errors.smtp_from_address.0', 'The from address is not an email address.');

        $this->assertEquals($before, SystemSetting::getGroup('smtp'), 'nothing of what was refused was saved');
        $this->assertSame(0, AuditLog::where('action', 'settings.smtp_update')->count());

        // Only an administrator may save
        $this->actingAsRole('team-lead');

        $this->putJson('/api/settings/smtp', $this->mail())->assertForbidden();
    }

    public function test_the_general_settings_refuse_in_the_page_s_own_words_too(): void
    {
        $this->actingAsRole('admin');

        $this->putJson('/api/settings/general', ['app_name' => '', 'app_url' => 'not an address', 'require_approval' => true, 'allow_self_registration' => true])
            ->assertStatus(422)
            ->assertJsonPath('errors.app_name.0', 'Say what the server calls itself.')
            ->assertJsonPath('errors.app_url.0', "The dashboard's address is not an address.");
    }

    /** A save the server takes; `over` changes what is given */
    private function mail(array $over = []): array
    {
        return $over + [
            'smtp_host' => 'smtp.example.com', 'smtp_port' => 587, 'smtp_username' => 'gate1@example.com', 'smtp_password' => '',
            'smtp_encryption' => 'tls', 'smtp_from_address' => 'gate1@example.com', 'smtp_from_name' => 'Gate 1',
        ];
    }
}
