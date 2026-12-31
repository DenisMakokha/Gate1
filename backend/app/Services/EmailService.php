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

    /** What the server calls itself in its letters (Settings, General); the installer's name until it is set */
    protected function appName(): string
    {
        return (string) SystemSetting::get('app_name', 'Gate 1 System');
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
        return $this->deliver($email, 'Choose a new password', 'password_reset', [
            'name' => $name,
            'reset_url' => $resetUrl,
            'expires' => '1 hour',
        ]);
    }

    public function sendRegistrationPending(string $email, string $name): bool
    {
        return $this->deliver($email, 'We have your ask for an account', 'registration_pending', [
            'name' => $name,
        ]);
    }

    public function sendRegistrationApproved(string $email, string $name, ?string $groupName = null): bool
    {
        return $this->deliver($email, 'Your account is ready', 'registration_approved', [
            'name' => $name,
            'group_name' => $groupName,
            'login_url' => Frontend::url().'/login',
        ]);
    }

    public function sendRegistrationRejected(string $email, string $name, ?string $reason = null): bool
    {
        return $this->deliver($email, 'About your ask for an account', 'registration_rejected', [
            'name' => $name,
            'reason' => $reason,
        ]);
    }

    /** The Settings page's test letter: a letter as the others, in the same look, saying that the post is reached */
    public function sendTestMail(string $email): bool
    {
        return $this->deliver($email, 'A test letter', 'test_mail', []);
    }

    /**
     * The letter built in its two forms and handed to the post; one that cannot be built is said in the log, as one
     * that cannot be sent is. The subject is the letter's title and the server's name (Settings, General): until 31
     * December 2026 every subject said "Gate 1 System" whatever the administrator had named the server.
     */
    protected function deliver(string $to, string $title, string $template, array $data): bool
    {
        try {
            [$page, $words] = $this->letter($template, $data);

            return $this->send($to, $title.' - '.$this->appName(), $page, $words);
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
        $appName = $this->appName();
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
            // The words are the pages' own (since 31 December 2026): what the server knows to be true, in the roles the
            // dashboard names, and nothing of "we regret to inform you"
            'password_reset' => "
                <h1>Choose a new password</h1>
                <p>Hi {$said['name']},</p>
                <p>Someone asked for a new password for your account. If it was you, choose it here:</p>
                {$action('Choose a new password', $said['reset_url'])}
                <p class='highlight'>The link works once, for an hour. If you did not ask for this, ignore this letter: your password stays as it is.</p>
            ",

            'registration_pending' => "
                <h1>We have your ask for an account</h1>
                <p>Hi {$said['name']},</p>
                <p>An administrator, the coordinator or a group leader looks at it next. There is nothing for you to do until then.</p>
                <p class='highlight'>When your account is ready, you get another letter from us. In a hurry? Ask an administrator.</p>
            ",

            'registration_approved' => "
                <h1>Your account is ready</h1>
                <p>Hi {$said['name']},</p>
                <p>You can sign in from now on, as an editor.".($said['group_name'] !== '' ? " You are in <strong>{$said['group_name']}</strong>." : '')."</p>
                {$action('Sign in', $said['login_url'])}
                <p>The Help page on the dashboard answers most questions.</p>
            ",

            'registration_rejected' => "
                <h1>About your ask for an account</h1>
                <p>Hi {$said['name']},</p>
                <p>Your account has not been given.</p>
                ".($said['reason'] !== '' ? "<p class='highlight'>The reason: <strong>{$said['reason']}</strong></p>" : '').'
                <p>Think this is a mistake? Talk to a group leader or an administrator.</p>
            ',

            'test_mail' => '
                <h1>This is a test letter</h1>
                <p>It was sent from the Mail part of Settings. Since it reached you, the server can send mail.</p>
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
