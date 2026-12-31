<?php

namespace Tests\Feature\Auth;

use App\Models\Event;
use App\Models\Group;
use App\Models\SystemSetting;
use App\Models\User;
use App\Services\EmailService;
use App\Support\Design;
use App\Support\Frontend;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use Tests\ApiTestCase;

/**
 * The letters the server sends, built by the service itself. Until 31 December 2026 every test stood in for
 * EmailService, and its letters were built together on every ask, so the first key another letter wanted threw:
 * on a real server no letter went out, and asking for an account, an approval, a refusal and a forgotten
 * password each ended in an error after the write it follows (found with the rebuilt pages on a real server
 * built from the branch). Here the post alone is stood in for: no test sends mail, and the letters are the
 * server's own.
 */
class EmailLettersTest extends ApiTestCase
{
    /** @var object{letters: array<int, array{to: string, subject: string, html: string, text: string}>} */
    private object $mail;

    protected function setUp(): void
    {
        parent::setUp();

        $this->ensureRolesExist();
        $this->mail = new class extends EmailService
        {
            public array $letters = [];

            public function send(string $to, string $subject, string $htmlBody, string $textBody = ''): bool
            {
                $this->letters[] = ['to' => $to, 'subject' => $subject, 'html' => $htmlBody, 'text' => $textBody];

                return true;
            }
        };

        $this->app->instance(EmailService::class, $this->mail);
    }

    protected function tearDown(): void
    {
        Design::lookIn(null);

        parent::tearDown();
    }

    public function test_each_letter_is_built_from_what_its_own_caller_passes(): void
    {
        $home = Frontend::url();

        $this->mail->sendPasswordReset('jane@example.com', 'Jane Wanjiru', $home.'/reset-password?token=abc');
        $this->mail->sendRegistrationPending('jane@example.com', 'Jane Wanjiru');
        $this->mail->sendRegistrationApproved('peter@example.com', 'Peter Kamau', 'Nairobi East');
        $this->mail->sendRegistrationApproved('mary@example.com', 'Mary Naliaka');
        $this->mail->sendRegistrationRejected('sam@example.com', 'Sam Otieno', 'The meeting is full');
        $this->mail->sendRegistrationRejected('ann@example.com', 'Ann Achieng');

        [$reset, $pending, $intoGroup, $noGroup, $withReason, $noReason] = $this->mail->letters;

        // Each is a page of its own, signed with the server's name and where the dashboard lives
        foreach ($this->mail->letters as $letter) {
            $this->assertStringContainsString('<!DOCTYPE html>', $letter['html']);
            $this->assertStringContainsString('Gate 1 System. All rights reserved.', $letter['html']);
            $this->assertStringContainsString("<a href='{$home}'", $letter['html']);
        }

        // And each carries its words alone, for a reader that shows no page: no style, each link spelled out
        $words = <<<'WORDS'
        Choose a new password

        Hi Jane Wanjiru,

        Someone asked for a new password for your account. If it was you, choose it here:

        Choose a new password: HOME/reset-password?token=abc

        The link works once, for an hour. If you did not ask for this, ignore this letter: your password stays as it is.

        Gate 1 System
        HOME
        WORDS;

        $this->assertSame(str_replace('HOME', $home, $words)."\n", $reset['text']);
        $this->assertStringNotContainsString('{', $pending['text']);
        $this->assertStringContainsString("Sign in: {$home}/login", $intoGroup['text']);
        $this->assertStringContainsString('You are in Nairobi East.', $intoGroup['text']);

        // The subjects say what the letter is about, and the server's name as the administrator set it (Settings, General)
        $this->assertSame('Choose a new password - Gate 1 System', $reset['subject']);
        $this->assertStringContainsString('<p>Hi Jane Wanjiru,</p>', $reset['html']);
        $this->assertMatchesRegularExpression("~<a href='".preg_quote($home.'/reset-password?token=abc', '~')."' style='[^']*'>Choose a new password</a>~", $reset['html']);
        $this->assertStringContainsString('The link works once, for an hour.', $reset['html']);

        $this->assertSame('We have your ask for an account - Gate 1 System', $pending['subject']);
        $this->assertStringContainsString('<p>Hi Jane Wanjiru,</p>', $pending['html']);
        $this->assertStringContainsString('looks at it next', $pending['html']);
        $this->assertStringNotContainsString('You are in', $pending['html']);

        $this->assertSame('Your account is ready - Gate 1 System', $intoGroup['subject']);
        $this->assertStringContainsString('<p>Hi Peter Kamau,</p>', $intoGroup['html']);
        $this->assertStringContainsString('You are in <strong>Nairobi East</strong>.', $intoGroup['html']);
        $this->assertMatchesRegularExpression("~<a href='".preg_quote($home.'/login', '~')."' style='[^']*'>Sign in</a>~", $intoGroup['html']);

        $this->assertSame('peter@example.com', $intoGroup['to']);
        $this->assertStringContainsString('<p>Hi Mary Naliaka,</p>', $noGroup['html']);
        $this->assertStringNotContainsString('You are in', $noGroup['html'], 'a person approved into no group is told nothing about a group');

        $this->assertSame('About your ask for an account - Gate 1 System', $withReason['subject']);
        $this->assertStringContainsString('<p>Hi Sam Otieno,</p>', $withReason['html']);
        $this->assertStringContainsString('The reason: <strong>The meeting is full</strong>', $withReason['html']);

        $this->assertStringContainsString('<p>Hi Ann Achieng,</p>', $noReason['html']);
        $this->assertStringNotContainsString('The reason:', $noReason['html'], 'a refusal without a reason says nothing about one');

        // What the administrator named the server is what its subjects say
        SystemSetting::set('app_name', 'Gate Nine');
        $this->mail->sendTestMail('jane@example.com');

        $this->assertSame('A test letter - Gate Nine', $this->mail->letters[6]['subject']);
    }

    public function test_what_a_letter_says_is_as_it_was_typed_whatever_characters_it_holds(): void
    {
        $this->mail->sendRegistrationApproved('jane@example.com', "O'Brien & <b>Sons</b>", 'Nairobi <East>');
        $this->mail->sendRegistrationRejected('jane@example.com', 'Jane', 'Not <this> & that');

        [$approved, $refused] = $this->mail->letters;

        $this->assertStringContainsString('<p>Hi O&#039;Brien &amp; &lt;b&gt;Sons&lt;/b&gt;,</p>', $approved['html']);
        $this->assertStringContainsString('<strong>Nairobi &lt;East&gt;</strong>', $approved['html']);
        $this->assertStringNotContainsString('<b>Sons</b>', $approved['html']);
        $this->assertStringContainsString('<strong>Not &lt;this&gt; &amp; that</strong>', $refused['html']);
        $this->assertStringNotContainsString('<this>', $refused['html']);
    }

    public function test_a_letter_wears_the_design_s_own_look_as_the_dashboard_and_the_agent_window_do(): void
    {
        $this->mail->sendPasswordReset('jane@example.com', 'Jane Wanjiru', 'https://dashboard.test/reset-password?token=abc');

        $page = $this->mail->letters[0]['html'];

        // One file is the look of all three (design/tokens.json): the letter holds no colour of its own
        $this->assertNotNull(Design::read(), 'the design\'s tokens are beside the server or one level above it');

        foreach (['ink', 'inkMuted', 'canvas', 'surface', 'border', 'primary', 'primarySoft'] as $token) {
            $this->assertStringContainsString(Design::color($token), $page, $token);
        }

        $this->assertStringContainsString('font-family: '.Design::font(), $page);
        $this->assertStringContainsString('border-radius: '.Design::radius('card').'px', $page);
        $this->assertStringContainsString('box-shadow: '.Design::shadow().';', $page);

        // The product's header as every screen shows it: the mark and the name
        $this->assertMatchesRegularExpression("~<td class='mark'>G1</td>\s*<td class='name'>Gate 1 System</td>~", $page);

        // The one action, as a cell that keeps its colour where no style sheet is read
        $this->assertStringContainsString("<td bgcolor='".Design::color('primary')."'>", $page);
        $this->assertStringContainsString('color: '.Design::color('surface').'; font-family: '.Design::font(), $page);

        // Not the earlier dashboard's look
        $this->assertStringNotContainsString('linear-gradient', $page);
        $this->assertStringNotContainsString('#6366f1', strtolower($page));
        $this->assertStringNotContainsString('#8b5cf6', strtolower($page));
    }

    public function test_where_the_design_cannot_be_read_a_letter_goes_out_uncoloured_and_the_log_says_so(): void
    {
        Design::lookIn(['/nowhere/design/tokens.json']);
        Log::spy();

        $this->assertTrue($this->mail->sendPasswordReset('jane@example.com', 'Jane Wanjiru', 'https://dashboard.test/reset-password?token=abc'));

        [$letter] = $this->mail->letters;

        $this->assertStringNotContainsString('background-color: #', $letter['html']);
        $this->assertStringNotContainsString('bgcolor=', $letter['html']);
        $this->assertStringContainsString("<a href='https://dashboard.test/reset-password?token=abc'", $letter['html'], 'the link is there all the same');
        $this->assertStringContainsString('Choose a new password: https://dashboard.test/reset-password?token=abc', $letter['text']);
        Log::shouldHaveReceived('error', ['design/tokens.json was not found beside the server nor one level above it: a letter goes out uncoloured.'])->once();
    }

    public function test_a_forgotten_password_is_answered_and_the_link_in_the_letter_resets_it(): void
    {
        $jane = User::factory()->create(['name' => 'Jane Wanjiru', 'email' => 'jane@example.com', 'password' => Hash::make('old-password')]);

        // Until 31 December 2026 this answered 500
        $this->postJson('/api/auth/forgot-password', ['email' => 'jane@example.com'])
            ->assertOk()
            ->assertExactJson(['message' => 'If an account exists for that email, password reset instructions have been sent to it.', 'mail_set' => false]);

        [$letter] = $this->mail->letters;

        $this->assertSame('jane@example.com', $letter['to']);
        $this->assertStringContainsString('<p>Hi Jane Wanjiru,</p>', $letter['html']);

        // The link in the letter is one the server takes
        preg_match("/href='([^']*\/reset-password\?token=[A-Za-z0-9]{64})'/", $letter['html'], $link);

        $this->assertCount(2, $link, 'the letter carries the link');
        parse_str((string) parse_url($link[1], PHP_URL_QUERY), $query);

        $this->postJson('/api/auth/reset-password', ['token' => $query['token'], 'password' => 'new-password', 'password_confirmation' => 'new-password'])->assertOk();

        $this->assertTrue(Hash::check('new-password', $jane->fresh()->password));
    }

    public function test_asking_for_an_account_is_answered_and_the_person_is_told_that_it_waits(): void
    {
        // Until 31 December 2026 the account was made, and this then answered 500
        $this->postJson('/api/auth/register', [
            'name' => 'Mary Wanjiku', 'email' => 'mary@example.com', 'password' => 'a-long-password', 'password_confirmation' => 'a-long-password',
        ])->assertStatus(201)->assertJsonPath('requires_approval', true);

        [$letter] = $this->mail->letters;

        $this->assertSame('mary@example.com', $letter['to']);
        $this->assertSame('We have your ask for an account - Gate 1 System', $letter['subject']);
        $this->assertStringContainsString('<p>Hi Mary Wanjiku,</p>', $letter['html']);
        $this->assertStringContainsString('looks at it next', $letter['html']);
    }

    public function test_approving_and_refusing_are_answered_and_the_person_is_told(): void
    {
        $admin = $this->actingAsRole('admin');
        $meeting = Event::create(['name' => 'Nairobi 2027', 'code' => 'TEST-'.Str::random(6), 'start_date' => today(), 'created_by' => $admin->id, 'status' => 'active']);
        $east = Group::create(['group_code' => 'GRP-'.Str::random(6), 'name' => 'Nairobi East', 'event_id' => $meeting->id, 'is_active' => true]);
        $peter = User::factory()->unapproved()->create(['name' => 'Peter Kamau', 'email' => 'peter@example.com', 'is_active' => false]);
        $mary = User::factory()->unapproved()->create(['name' => 'Mary Naliaka', 'email' => 'mary@example.com', 'is_active' => false]);

        // Until 31 December 2026 each decision was recorded, and the answer was then 500
        $this->postJson("/api/registrations/{$peter->id}/approve", ['group_id' => $east->id])->assertOk();
        $this->postJson("/api/registrations/{$mary->id}/reject", ['reason' => 'The meeting is full.'])->assertOk();

        [$approved, $refused] = $this->mail->letters;

        $this->assertSame('peter@example.com', $approved['to']);
        $this->assertStringContainsString('<p>Hi Peter Kamau,</p>', $approved['html']);
        $this->assertStringContainsString('You are in <strong>Nairobi East</strong>.', $approved['html']);
        $this->assertSame('mary@example.com', $refused['to']);
        $this->assertStringContainsString('The reason: <strong>The meeting is full.</strong>', $refused['html']);
    }

    public function test_where_no_mail_is_configured_the_letters_are_built_and_the_person_is_answered_all_the_same(): void
    {
        User::factory()->create(['name' => 'Jane Wanjiru', 'email' => 'jane@example.com']);
        $this->app->instance(EmailService::class, new EmailService);

        // The service as it is, with nothing stood in for: it says in its log that no mail can leave, and the answer is the same
        Log::spy();

        $this->postJson('/api/auth/forgot-password', ['email' => 'jane@example.com'])
            ->assertOk()
            ->assertExactJson(['message' => 'If an account exists for that email, password reset instructions have been sent to it.', 'mail_set' => false]);

        // The arguments go with the ask: a spy counts the calls made before it against the first expectation it is given.
        // Said at the level every install keeps (LOG_LEVEL=error): until 31 December 2026 it was a warning, which no real server wrote
        Log::shouldHaveReceived('error', ['A letter was not sent: the server has no mail server set (Settings, Mail). To jane@example.com: Choose a new password - Gate 1 System'])->once();
        Log::shouldNotHaveReceived('warning');
    }
}
