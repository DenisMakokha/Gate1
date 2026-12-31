<?php

namespace Tests\Feature\Settings;

use App\Models\AuditLog;
use App\Models\SystemSetting;
use App\Services\EmailService;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use RuntimeException;
use Tests\ApiTestCase;

/**
 * The post the server hands its letters to (EmailService, on the mailer Laravel brings): a real SMTP
 * conversation with a post office the test keeps (tests/Support/mail-sink.php). Until 31 December
 * 2026 the service was written against PHPMailer, a library this project never had, and every test
 * stood in for its sending: with a post named, every letter was an error after the write it follows.
 */
class EmailPostTest extends ApiTestCase
{
    /** @var resource|null */
    private $sink;

    private string $office;

    protected function tearDown(): void
    {
        $this->closePostOffice();

        parent::tearDown();
    }

    public function test_a_letter_leaves_by_the_post_named_with_its_envelope_and_both_its_bodies(): void
    {
        $this->postOffice();
        SystemSetting::set('smtp_from_address', 'noreply@gate1.test', 'string', 'smtp');
        SystemSetting::set('smtp_from_name', 'Gate 1 Test', 'string', 'smtp');

        $sent = (new EmailService)->send('jane@example.com', 'A letter', '<p>Hi <strong>Jane</strong>.</p>');

        $letter = quoted_printable_decode($this->theLetter());

        $this->assertTrue($sent);
        $this->assertSame('MAIL FROM:<noreply@gate1.test>', $this->sinkLine($letter, 'X-Sink-From'));
        $this->assertSame('RCPT TO:<jane@example.com>', $this->sinkLine($letter, 'X-Sink-To'));
        $this->assertSame('none', $this->sinkLine($letter, 'X-Sink-As'), 'no password was named, so none was offered');
        $this->assertMatchesRegularExpression('/^From: Gate 1 Test <noreply@gate1\.test>/m', $letter);
        $this->assertMatchesRegularExpression('/^To: jane@example\.com/m', $letter);
        $this->assertMatchesRegularExpression('/^Subject: A letter/m', $letter);
        $this->assertStringContainsString('multipart/alternative', $letter);
        $this->assertStringContainsString('Hi <strong>Jane</strong>.', $letter, 'the page');
        $this->assertStringContainsString('Hi Jane.', $letter, 'and the words alone');
    }

    public function test_a_letter_goes_with_the_password_named_when_the_post_asks_for_one(): void
    {
        $this->postOffice(auth: true);
        SystemSetting::set('smtp_username', 'gate1@gate1.test', 'string', 'smtp');
        SystemSetting::set('smtp_password', 'a-secret', 'string', 'smtp');

        $this->assertTrue((new EmailService)->send('jane@example.com', 'A letter', '<p>Hi.</p>'));
        $this->assertSame('gate1@gate1.test', $this->sinkLine($this->theLetter(), 'X-Sink-As'));

        // Without the password the post asks for, the letter stays and the answer is false
        SystemSetting::set('smtp_username', '', 'string', 'smtp');

        $this->assertFalse((new EmailService)->send('jane@example.com', 'A letter', '<p>Hi.</p>'));
        $this->assertCount(1, glob("{$this->office}/*.eml"), 'the second letter stayed');
    }

    public function test_a_post_named_tls_that_stays_plain_is_refused_before_anything_is_entrusted_to_it(): void
    {
        $this->postOffice();

        // tls is what the setting says when nothing has been said
        SystemSetting::where('key', 'smtp_encryption')->delete();
        $service = new EmailService;

        $this->assertFalse($service->send('jane@example.com', 'A letter', '<p>Hi.</p>'));
        $this->assertSame(['success' => false, 'message' => 'The mail server did not encrypt the connection (no STARTTLS), and the security is set to TLS. Ask the provider which security the server offers; None sends everything unencrypted.'], $service->testConnection());
        $this->assertSame([], glob("{$this->office}/*.eml"), 'nothing was handed to the post');

        // Named none, the same post is spoken to
        SystemSetting::set('smtp_encryption', 'none', 'string', 'smtp');

        $this->assertTrue((new EmailService)->send('jane@example.com', 'A letter', '<p>Hi.</p>'));
    }

    public function test_whether_the_post_answers_is_said_and_asking_is_not_sending(): void
    {
        $this->assertSame(['success' => false, 'message' => 'SMTP host not configured'], (new EmailService)->testConnection());

        $this->postOffice();

        $this->assertSame(['success' => true, 'message' => 'SMTP connection successful'], (new EmailService)->testConnection());
        $this->assertSame([], glob("{$this->office}/*.eml"));

        // A post that is not there
        SystemSetting::set('smtp_port', 1, 'integer', 'smtp');

        $absent = (new EmailService)->testConnection();

        $this->assertFalse($absent['success']);
        $this->assertStringContainsString('127.0.0.1:1', $absent['message']);
    }

    public function test_a_letter_that_cannot_be_built_or_sent_is_said_in_the_log_and_answers_false(): void
    {
        $this->postOffice();
        Log::spy();

        // An address the mailer refuses
        $this->assertFalse((new EmailService)->send('not an address', 'A letter', '<p>Hi.</p>'));
        $this->assertSame([], glob("{$this->office}/*.eml"));

        // A letter the service cannot build
        $broken = new class extends EmailService
        {
            protected function letter(string $template, array $data): array
            {
                throw new RuntimeException('the page of the letter is missing');
            }
        };

        $this->assertFalse($broken->sendRegistrationPending('jane@example.com', 'Jane'));

        Log::shouldHaveReceived('error')->twice();
        Log::shouldHaveReceived('error', ['Email letter registration_pending could not be built for jane@example.com: the page of the letter is missing'])->once();
    }

    public function test_the_settings_page_s_test_letter_goes_and_its_answer_says_so(): void
    {
        $this->actingAsRole('admin');

        $this->postJson('/api/settings/smtp/test', ['email' => 'admin@gate1.test'])
            ->assertStatus(400)
            ->assertExactJson(['success' => false, 'message' => 'Connection failed: SMTP host not configured']);

        $this->postOffice();

        $this->postJson('/api/settings/smtp/test', ['email' => 'admin@gate1.test'])
            ->assertOk()
            ->assertExactJson(['success' => true, 'message' => 'Test email sent successfully to admin@gate1.test']);

        $letter = quoted_printable_decode($this->theLetter());

        $this->assertMatchesRegularExpression('/^Subject: A test letter - Gate 1 System/m', $letter);
        $this->assertStringContainsString("<td class='mark'>G1</td>", $letter, 'a letter as the others, in the design\'s look');
        $this->assertStringContainsString('the server can send mail.', $letter);
        $this->assertSame(1, AuditLog::where('action', 'settings.smtp_test')->count());
    }

    /** The post office the test keeps, on a port of its own, and the server's mail pointed at it, as a plain post; `auth` says it asks for a password first */
    private function postOffice(bool $auth = false): void
    {
        $this->office = sys_get_temp_dir().'/gate1-mail-'.Str::random(6);
        $port = random_int(20_000, 40_000);

        $this->sink = proc_open(
            [PHP_BINARY, base_path('tests/Support/mail-sink.php'), (string) $port, $this->office, ...($auth ? ['--auth'] : [])],
            [1 => ['file', 'php://stdout', 'w'], 2 => ['file', 'php://stderr', 'w']],
            $pipes,
        );

        // Up to ten seconds, for a loaded machine starts the process slowly (CI, run 52905347503); and no
        // longer than the process lives, when the port it was given could not be listened on
        for ($try = 0; $try < 500 && ! file_exists("{$this->office}/open") && proc_get_status($this->sink)['running']; $try++) {
            usleep(20_000);
        }

        $this->assertFileExists("{$this->office}/open", 'the post office opened');

        SystemSetting::set('smtp_host', '127.0.0.1', 'string', 'smtp');
        SystemSetting::set('smtp_port', $port, 'integer', 'smtp');
        SystemSetting::set('smtp_encryption', 'none', 'string', 'smtp');
    }

    /** The one letter the post office kept */
    private function theLetter(): string
    {
        $kept = glob("{$this->office}/*.eml");

        $this->assertCount(1, $kept, 'one letter was kept');

        return file_get_contents($kept[0]);
    }

    private function sinkLine(string $letter, string $name): string
    {
        preg_match('/^'.preg_quote($name, '/').': (.*)$/m', $letter, $found);

        return $found[1] ?? '';
    }

    private function closePostOffice(): void
    {
        if (is_resource($this->sink)) {
            proc_terminate($this->sink);
            proc_close($this->sink);
        }

        if (isset($this->office) && is_dir($this->office)) {
            foreach (glob("{$this->office}/*") ?: [] as $file) {
                unlink($file);
            }

            rmdir($this->office);
        }
    }
}
