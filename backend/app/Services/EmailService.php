<?php

namespace App\Services;

use App\Models\SystemSetting;
use App\Support\Design;
use App\Support\Frontend;
use Illuminate\Support\Facades\Log;
use Symfony\Component\Mailer\Exception\TransportException;
use Symfony\Component\Mailer\Transport\Smtp\EsmtpTransport;
use Symfony\Component\Mailer\Transport\Smtp\Stream\SocketStream;
use Symfony\Component\Mime\Address;
use Symfony\Component\Mime\Email;
use Throwable;

/**
 * The letters the server sends, by the post the administrator names in Settings (SMTP).
 *
 * Until 31 December 2026 the service was written against PHPMailer, a library this project never
 * had: no server built from the repository could send a letter, and with a post named every letter
 * was an error after the write it follows (found with the rebuilt pages on a real server built from
 * the branch, once a post stood in for). It goes by the mailer Laravel itself brings. A letter that
 * cannot be built or sent is said in the log and answers false: the ask it follows is written
 * already, and stands.
 */
class EmailService
{
    protected array $config = [];

    public function __construct()
    {
        $this->loadConfig();
    }

    protected function loadConfig(): void
    {
        $this->config = SystemSetting::getGroup('smtp');
    }

    /**
     * The post the administrator named. ssl is encrypted from the first byte, on the port named
     * (465 usually); tls and none begin plain, and the mailer upgrades with STARTTLS whenever the
     * post offers it.
     */
    protected function post(): EsmtpTransport
    {
        $post = new EsmtpTransport(
            (string) $this->config['smtp_host'],
            (int) ($this->config['smtp_port'] ?? 587),
            ($this->config['smtp_encryption'] ?? 'tls') === 'ssl',
        );

        /** @var SocketStream $stream */
        $stream = $post->getStream();

        // A person is waiting on the ask the letter follows: ten seconds, not the minute a socket waits by default
        $stream->setTimeout(10);

        if (! empty($this->config['smtp_username'])) {
            $post->setUsername((string) $this->config['smtp_username']);
            $post->setPassword((string) ($this->config['smtp_password'] ?? ''));
        }

        return $post;
    }

    /**
     * The post is opened here, before anything is entrusted to it, and is spoken to as the setting
     * insists: with tls named, a post that stayed plain is refused.
     */
    protected function opened(EsmtpTransport $post): void
    {
        $post->start();

        /** @var SocketStream $stream */
        $stream = $post->getStream();

        if (($this->config['smtp_encryption'] ?? 'tls') === 'tls' && ! $stream->isTLS()) {
            throw new TransportException('The mail server did not encrypt the connection (no STARTTLS), and the security is set to TLS. Ask the provider which security the server offers; None sends everything unencrypted.');
        }
    }

    /** Whether a letter can leave this server at all: a mail server is named in the settings (Settings, Mail) */
    public function configured(): bool
    {
        return ! empty($this->config['smtp_host']);
    }

    public function send(string $to, string $subject, string $htmlBody, string $textBody = ''): bool
    {
        if (! $this->configured()) {
            // Said at the level every install keeps (LOG_LEVEL=error in .env.example): until 31 December 2026 this
            // was a warning, and a server without mail dropped every letter with nothing in its log
            Log::error("A letter was not sent: the server has no mail server set (Settings, Mail). To {$to}: {$subject}");

            return false;
        }

        $post = null;

        try {
            $this->opened($post = $this->post());

            $post->send((new Email)
                ->from(new Address(($this->config['smtp_from_address'] ?? null) ?: 'noreply@gate1system.org', ($this->config['smtp_from_name'] ?? null) ?: 'Gate 1 System'))
                ->to($to)
                ->subject($subject)
                ->html($htmlBody)
                ->text($textBody ?: $this->words($htmlBody)));

            Log::info("Email sent to {$to}: {$subject}");

            return true;
        } catch (Throwable $e) {
            Log::error('Email send error: '.$e->getMessage());

            return false;
        } finally {
            $post?->stop();
        }
    }

    public function sendPasswordReset(string $email, string $name, string $resetUrl): bool
    {
        return $this->deliver($email, 'Reset Your Password - Gate 1 System', 'password_reset', [
            'name' => $name,
            'reset_url' => $resetUrl,
            'expires' => '1 hour',
        ]);
    }

    public function sendRegistrationPending(string $email, string $name): bool
    {
        return $this->deliver($email, 'Registration Received - Gate 1 System', 'registration_pending', [
            'name' => $name,
        ]);
    }

    public function sendRegistrationApproved(string $email, string $name, ?string $groupName = null): bool
    {
        return $this->deliver($email, 'Your Account Has Been Approved - Gate 1 System', 'registration_approved', [
            'name' => $name,
            'group_name' => $groupName,
            'login_url' => Frontend::url().'/login',
        ]);
    }

    public function sendRegistrationRejected(string $email, string $name, ?string $reason = null): bool
    {
        return $this->deliver($email, 'Registration Update - Gate 1 System', 'registration_rejected', [
            'name' => $name,
            'reason' => $reason,
        ]);
    }

    /** The Settings page's test letter: a letter as the others, in the same look, saying that the post is reached */
    public function sendTestMail(string $email): bool
    {
        return $this->deliver($email, 'Test Email - Gate 1 System', 'test_mail', []);
    }

    /** The letter built in its two forms and handed to the post; one that cannot be built is said in the log, as one that cannot be sent is */
    protected function deliver(string $to, string $subject, string $template, array $data): bool
    {
        try {
            [$page, $words] = $this->letter($template, $data);

            return $this->send($to, $subject, $page, $words);
        } catch (Throwable $e) {
            Log::error("Email letter {$template} could not be built for {$to}: ".$e->getMessage());

            return false;
        }
    }

    public function testConnection(): array
    {
        if (empty($this->config['smtp_host'])) {
            return ['success' => false, 'message' => 'SMTP host not configured'];
        }

        $post = null;

        try {
            $this->opened($post = $this->post());

            return ['success' => true, 'message' => 'SMTP connection successful'];
        } catch (Throwable $e) {
            return ['success' => false, 'message' => $e->getMessage()];
        } finally {
            $post?->stop();
        }
    }

    /**
     * The letter in its two forms: the page, and the words alone for a reader that shows no page
     * (until 31 December 2026 that part was the page with its marks scraped off, and began with the page's style).
     *
     * @return array{string, string}
     */
    protected function letter(string $template, array $data): array
    {
        $appName = (string) SystemSetting::get('app_name', 'Gate 1 System');
        $appUrl = Frontend::url();

        // A letter is built when it is asked for, from what its own caller passes, and says what it was given as it
        // was typed, whatever characters it holds. Until 31 December 2026 the letters were built together on every
        // ask, and an undefined key being an error under Laravel, the first key another letter wanted threw: on a
        // real server no letter went out, and asking for an account, an approval, a refusal and a forgotten password
        // each ended in an error after the write it follows; the tests stood in for this service, so none had ever
        // built a letter. A group and a reason may be left out.
        $said = array_map(fn ($value) => e((string) $value), $data + ['group_name' => '', 'reason' => '']);
        $action = $this->action(...);

        $content = match ($template) {
            'password_reset' => "
                <h1>Reset Your Password</h1>
                <p>Hi {$said['name']},</p>
                <p>We received a request to reset your password. Click the button below to create a new password:</p>
                {$action('Reset Password', $said['reset_url'])}
                <p class='highlight'>This link will expire in {$said['expires']}. If you didn't request this, you can safely ignore this email.</p>
            ",

            'registration_pending' => "
                <h1>Registration Received</h1>
                <p>Hi {$said['name']},</p>
                <p>Thank you for registering with Gate 1 System. Your application has been received and is pending approval.</p>
                <p class='highlight'>An administrator will review your application shortly. You'll receive an email once your account has been approved.</p>
                <p>If you have any questions, please contact your supervisor or the system administrator.</p>
            ",

            'registration_approved' => "
                <h1>Welcome to Gate 1 System!</h1>
                <p>Hi {$said['name']},</p>
                <p>Great news! Your account has been approved and you can now access the system.</p>
                ".($said['group_name'] !== '' ? "<p class='highlight'>You have been assigned to: <strong>{$said['group_name']}</strong></p>" : '')."
                {$action('Login Now', $said['login_url'])}
                <p>If you have any questions, please contact your group leader or the system administrator.</p>
            ",

            'registration_rejected' => "
                <h1>Registration Update</h1>
                <p>Hi {$said['name']},</p>
                <p>We regret to inform you that your registration request could not be approved at this time.</p>
                ".($said['reason'] !== '' ? "<p class='highlight'><strong>Reason:</strong> {$said['reason']}</p>" : '').'
                <p>If you believe this was a mistake or have questions, please contact the system administrator.</p>
            ',

            'test_mail' => '
                <h1>Test Email</h1>
                <p>This is a test email from Gate 1 System. If you received this, the mail settings are configured correctly!</p>
            ',

            default => '<p>Email content not found.</p>',
        };

        return [$this->page($content, e($appName), e($appUrl)), $this->words($content)."\n\n{$appName}\n{$appUrl}\n"];
    }

    /**
     * The page around a letter, in the design's own look (App\Support\Design: one file for the dashboard, the agent
     * window and the letters, so that none of the three drifts from the others): the product's header as every
     * screen shows it, the mark and the name, so that the person knows who wrote (08, section 5); the letter; the
     * server's name and address. The page is tables, which a mail program that draws nothing else still shows.
     * Where the tokens cannot be read, every colour falls back to none, and the letter goes out uncoloured.
     */
    protected function page(string $content, string $appName, string $appUrl): string
    {
        $ink = Design::color('ink') ?? 'inherit';
        $muted = Design::color('inkMuted') ?? 'inherit';
        $canvas = Design::color('canvas') ?? 'transparent';
        $surface = Design::color('surface') ?? 'transparent';
        $border = Design::color('border') ?? 'transparent';
        $primary = Design::color('primary');
        $soft = Design::color('primarySoft') ?? 'transparent';
        $font = Design::font() ?? 'sans-serif';
        $control = Design::radius('control') ?? '0';
        $card = Design::radius('card') ?? '0';
        $shadow = Design::shadow() ?? 'none';

        $link = $primary === null ? '' : "color: {$primary};";
        $mark = $primary === null ? '' : "background: {$primary}; color: ".($surface === 'transparent' ? 'inherit' : $surface).';';
        $note = $primary === null ? '' : "border-left: 4px solid {$primary};";

        return "
            <!DOCTYPE html>
            <html lang='en'>
            <head>
                <meta charset='UTF-8'>
                <meta name='viewport' content='width=device-width, initial-scale=1.0'>
                <style>
                    body { margin: 0; padding: 0; background-color: {$canvas}; font-family: {$font}; color: {$ink}; }
                    .room { padding: 40px 20px; }
                    .card { max-width: 560px; background: {$surface}; border: 1px solid {$border}; border-radius: {$card}px; box-shadow: {$shadow}; }
                    .inner { padding: 36px 40px; }
                    .brand { margin: 0 0 28px; }
                    .mark { width: 32px; height: 32px; border-radius: {$control}px; {$mark} font-size: 13px; font-weight: 600; line-height: 32px; text-align: center; vertical-align: middle; }
                    .name { padding-left: 10px; font-size: 13px; font-weight: 600; line-height: 16px; vertical-align: middle; }
                    h1 { margin: 0 0 20px; font-size: 20px; line-height: 28px; font-weight: 600; color: {$ink}; }
                    p { margin: 0 0 16px; font-size: 16px; line-height: 26px; }
                    .highlight { background: {$soft}; {$note} padding: 14px 16px; border-radius: 0 {$control}px {$control}px 0; margin: 20px 0; }
                    .foot { margin-top: 28px; }
                    .foot td { border-top: 1px solid {$border}; padding-top: 20px; }
                    .foot p { margin: 0 0 4px; font-size: 13px; line-height: 18px; color: {$muted}; }
                    .foot a { {$link} }
                </style>
            </head>
            <body>
                <table role='presentation' cellpadding='0' cellspacing='0' border='0' width='100%'>
                    <tr>
                        <td class='room'>
                            <table role='presentation' class='card' cellpadding='0' cellspacing='0' border='0' align='center' width='100%'>
                                <tr>
                                    <td class='inner'>
                                        <table role='presentation' class='brand' cellpadding='0' cellspacing='0' border='0'>
                                            <tr>
                                                <td class='mark'>G1</td>
                                                <td class='name'>{$appName}</td>
                                            </tr>
                                        </table>
                                        {$content}
                                        <table role='presentation' class='foot' cellpadding='0' cellspacing='0' border='0' width='100%'>
                                            <tr>
                                                <td>
                                                    <p>&copy; ".date('Y')." {$appName}. All rights reserved.</p>
                                                    <p><a href='{$appUrl}'>{$appUrl}</a></p>
                                                </td>
                                            </tr>
                                        </table>
                                    </td>
                                </tr>
                            </table>
                        </td>
                    </tr>
                </table>
            </body>
            </html>
        ";
    }

    /** A letter's one action: a table cell that carries its colour in an attribute too, for the mail programs that read no style sheet */
    protected function action(string $label, string $href): string
    {
        $primary = Design::color('primary');
        $radius = Design::radius('control') ?? '0';
        $font = Design::font() ?? 'sans-serif';

        return "<table role='presentation' cellpadding='0' cellspacing='0' border='0' style='margin: 24px 0 20px;'>
            <tr>
                <td".($primary === null ? '' : " bgcolor='{$primary}'").">
                    <a href='{$href}' style='display: inline-block; padding: 12px 24px; border-radius: {$radius}px; background: ".($primary ?? 'transparent').'; color: '.($primary === null ? 'inherit' : (Design::color('surface') ?? 'inherit'))."; font-family: {$font}; font-size: 14px; font-weight: 600; line-height: 20px; text-decoration: none;'>{$label}</a>
                </td>
            </tr>
        </table>";
    }

    /** HTML as words: the heading on its own line, a paragraph a paragraph, and each link spelled out after its label */
    protected function words(string $html): string
    {
        $html = (string) preg_replace('~<style\b.*?</style>~s', '', $html);
        $html = (string) preg_replace_callback("~<a href='([^']*)'[^>]*>(.*?)</a>~s", fn (array $found) => $found[1] === $found[2] ? $found[1] : "{$found[2]}: {$found[1]}", $html);
        $html = (string) preg_replace('~</(p|h1|div|tr|table)>~i', "\n\n", $html);

        $words = html_entity_decode(strip_tags($html), ENT_QUOTES | ENT_HTML5, 'UTF-8');
        $words = (string) preg_replace('~^[ \t]+|[ \t]+$~m', '', $words);

        return trim((string) preg_replace("~\n{3,}~", "\n\n", $words));
    }
}
