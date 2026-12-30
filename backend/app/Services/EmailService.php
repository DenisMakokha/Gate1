<?php

namespace App\Services;

use App\Models\SystemSetting;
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
            throw new TransportException('The post did not encrypt the connection (no STARTTLS), and the setting says tls.');
        }
    }

    public function send(string $to, string $subject, string $htmlBody, string $textBody = ''): bool
    {
        if (empty($this->config['smtp_host'])) {
            Log::warning('SMTP not configured, email not sent to: '.$to);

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

        $baseStyle = '
            body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; line-height: 1.6; color: #333; margin: 0; padding: 0; background-color: #f5f5f5; }
            .container { max-width: 600px; margin: 0 auto; padding: 40px 20px; }
            .card { background: #ffffff; border-radius: 12px; box-shadow: 0 4px 6px rgba(0,0,0,0.1); padding: 40px; }
            .logo { text-align: center; margin-bottom: 30px; }
            .logo-box { display: inline-block; background: linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%); color: white; font-weight: bold; font-size: 24px; padding: 12px 20px; border-radius: 12px; }
            h1 { color: #1a1a1a; font-size: 24px; margin: 0 0 20px; }
            p { margin: 0 0 16px; color: #4a4a4a; }
            .button { display: inline-block; background: linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%); color: white !important; text-decoration: none; padding: 14px 32px; border-radius: 8px; font-weight: 600; margin: 20px 0; }
            .button:hover { opacity: 0.9; }
            .footer { text-align: center; margin-top: 30px; padding-top: 20px; border-top: 1px solid #eee; color: #888; font-size: 13px; }
            .highlight { background: #f0f9ff; border-left: 4px solid #6366f1; padding: 16px; border-radius: 0 8px 8px 0; margin: 20px 0; }
        ';

        // A letter is built when it is asked for, from what its own caller passes, and says what it was given as it
        // was typed, whatever characters it holds. Until 31 December 2026 the letters were built together on every
        // ask, and an undefined key being an error under Laravel, the first key another letter wanted threw: on a
        // real server no letter went out, and asking for an account, an approval, a refusal and a forgotten password
        // each ended in an error after the write it follows; the tests stood in for this service, so none had ever
        // built a letter. A group and a reason may be left out.
        $said = array_map(fn ($value) => e((string) $value), $data + ['group_name' => '', 'reason' => '']);

        $content = match ($template) {
            'password_reset' => "
                <h1>Reset Your Password</h1>
                <p>Hi {$said['name']},</p>
                <p>We received a request to reset your password. Click the button below to create a new password:</p>
                <p style='text-align: center;'>
                    <a href='{$said['reset_url']}' class='button'>Reset Password</a>
                </p>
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
                <p style='text-align: center;'>
                    <a href='{$said['login_url']}' class='button'>Login Now</a>
                </p>
                <p>If you have any questions, please contact your group leader or the system administrator.</p>
            ",

            'registration_rejected' => "
                <h1>Registration Update</h1>
                <p>Hi {$said['name']},</p>
                <p>We regret to inform you that your registration request could not be approved at this time.</p>
                ".($said['reason'] !== '' ? "<p class='highlight'><strong>Reason:</strong> {$said['reason']}</p>" : '').'
                <p>If you believe this was a mistake or have questions, please contact the system administrator.</p>
            ',

            default => '<p>Email content not found.</p>',
        };

        $page = "
            <!DOCTYPE html>
            <html>
            <head>
                <meta charset='UTF-8'>
                <meta name='viewport' content='width=device-width, initial-scale=1.0'>
                <style>{$baseStyle}</style>
            </head>
            <body>
                <div class='container'>
                    <div class='card'>
                        <div class='logo'>
                            <span class='logo-box'>G1</span>
                        </div>
                        {$content}
                        <div class='footer'>
                            <p>&copy; ".date('Y').' '.e($appName).". All rights reserved.</p>
                            <p><a href='".e($appUrl)."' style='color: #6366f1;'>".e($appUrl).'</a></p>
                        </div>
                    </div>
                </div>
            </body>
            </html>
        ';

        return [$page, $this->words($content)."\n\n{$appName}\n{$appUrl}\n"];
    }

    /** HTML as words: the heading on its own line, a paragraph a paragraph, and each link spelled out after its label */
    protected function words(string $html): string
    {
        $html = (string) preg_replace('~<style\b.*?</style>~s', '', $html);
        $html = (string) preg_replace_callback("~<a href='([^']*)'[^>]*>(.*?)</a>~s", fn (array $found) => $found[1] === $found[2] ? $found[1] : "{$found[2]}: {$found[1]}", $html);
        $html = (string) preg_replace('~</(p|h1|div)>~i', "\n\n", $html);

        $words = html_entity_decode(strip_tags($html), ENT_QUOTES | ENT_HTML5, 'UTF-8');
        $words = (string) preg_replace('~^[ \t]+|[ \t]+$~m', '', $words);

        return trim((string) preg_replace("~\n{3,}~", "\n\n", $words));
    }
}
