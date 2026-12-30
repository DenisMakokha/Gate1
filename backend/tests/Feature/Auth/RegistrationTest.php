<?php

namespace Tests\Feature\Auth;

use App\Models\Group;
use App\Models\SystemSetting;
use App\Models\User;
use App\Services\EmailService;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\ApiTestCase;

/**
 * Asking for an account, and coming in by an invitation link: the Register page's two ways. Until 30
 * December 2026 nothing held the server's rules here. Asking may be closed on the server, and then
 * the page needs to know before it shows a form; an account asked for waits for approval when the
 * setting says so; an invitation link makes an account ready at once, with the link's role and group,
 * and works until it expires or is used up.
 */
class RegistrationTest extends ApiTestCase
{
    /** @var object{sent: array<int, array{string, string}>} */
    private object $mail;

    protected function setUp(): void
    {
        parent::setUp();

        $this->ensureRolesExist();
        $this->mail = new class extends EmailService {
            public array $sent = [];

            public function sendRegistrationPending(string $email, string $name): bool
            {
                $this->sent[] = ['pending', $email];

                return true;
            }
        };

        $this->app->instance(EmailService::class, $this->mail);
    }

    public function test_the_page_can_ask_whether_an_account_may_be_asked_for_and_whether_it_waits(): void
    {
        $this->getJson('/api/auth/register')->assertStatus(200)->assertExactJson(['open' => true, 'waits_for_approval' => true]);

        SystemSetting::set('allow_self_registration', false, 'boolean', 'general');
        SystemSetting::set('require_approval', false, 'boolean', 'general');

        $this->getJson('/api/auth/register')->assertStatus(200)->assertExactJson(['open' => false, 'waits_for_approval' => false]);
    }

    public function test_an_account_asked_for_waits_for_approval_when_the_setting_says_so(): void
    {
        $this->postJson('/api/auth/register', [
            'name' => 'Mary Wanjiku', 'email' => 'Mary@Example.com', 'password' => 'a-long-password', 'password_confirmation' => 'a-long-password', 'phone' => '0712 000 000', 'registration_notes' => 'Editor with Nairobi East',
        ])->assertStatus(201)
            ->assertJsonPath('requires_approval', true)
            ->assertJsonPath('status', 'success');

        $mary = User::where('email', 'mary@example.com')->first();

        $this->assertSame('pending', $mary->approval_status);
        $this->assertFalse($mary->is_active);
        $this->assertCount(0, $mary->roles, 'nobody who waits has a role yet');
        $this->assertSame('Editor with Nairobi East', $mary->registration_notes);
        $this->assertSame([['pending', 'mary@example.com']], $this->mail->sent, 'the person is told their ask was received');
        $this->assertDatabaseHas('audit_logs', ['action' => 'user.self_register', 'target_id' => $mary->id]);
    }

    public function test_an_account_asked_for_is_ready_at_once_when_nobody_waits_and_the_page_is_told_so(): void
    {
        SystemSetting::set('require_approval', false, 'boolean', 'general');

        $this->getJson('/api/auth/register')->assertJsonPath('waits_for_approval', false);

        $this->postJson('/api/auth/register', [
            'name' => 'Peter Kamau', 'email' => 'peter@example.com', 'password' => 'a-long-password', 'password_confirmation' => 'a-long-password',
        ])->assertStatus(201)->assertJsonPath('requires_approval', false);

        $peter = User::where('email', 'peter@example.com')->first();

        $this->assertSame('approved', $peter->approval_status);
        $this->assertTrue($peter->is_active);
        $this->assertSame(['editor'], $peter->roles()->pluck('slug')->all());
        $this->assertSame([], $this->mail->sent);

        $this->actingAs($peter, 'api')->getJson('/api/auth/me')->assertOk();
    }

    public function test_asking_is_refused_in_the_servers_own_words_while_it_is_closed(): void
    {
        SystemSetting::set('allow_self_registration', false, 'boolean', 'general');

        $this->getJson('/api/auth/register')->assertJsonPath('open', false);

        $this->postJson('/api/auth/register', [
            'name' => 'Someone', 'email' => 'someone@example.com', 'password' => 'a-long-password', 'password_confirmation' => 'a-long-password',
        ])->assertStatus(403)->assertJsonPath('error', 'Self-registration is currently disabled. Please contact an administrator.');

        $this->assertSame(0, User::count());
    }

    public function test_an_ask_that_cannot_be_taken_is_refused_by_the_field(): void
    {
        $this->postJson('/api/auth/register', ['name' => 'M', 'email' => 'mary@example.com', 'password' => 'short', 'password_confirmation' => 'short'])
            ->assertStatus(422)->assertJsonValidationErrors(['password']);

        User::factory()->create(['email' => 'mary@example.com']);

        $this->postJson('/api/auth/register', ['name' => 'Mary Again', 'email' => 'MARY@example.com', 'password' => 'a-long-password', 'password_confirmation' => 'a-long-password'])
            ->assertStatus(422)->assertJsonValidationErrors(['email']);
    }

    public function test_an_invitation_link_is_read_and_then_makes_an_account_ready_with_the_links_role_and_group(): void
    {
        $admin = $this->actingAsRole('admin');
        $meeting = \App\Models\Event::create(['name' => 'Nairobi 2027', 'code' => 'TEST-'.Str::random(6), 'start_date' => today(), 'created_by' => $admin->id, 'status' => 'active']);
        $east = Group::create(['group_code' => 'GRP-'.Str::random(6), 'name' => 'Nairobi East', 'event_id' => $meeting->id, 'is_active' => true]);
        $token = Str::random(40);
        $id = DB::table('invitations')->insertGetId(['token' => $token, 'role_slug' => 'editor', 'group_id' => $east->id, 'max_uses' => 2, 'uses_count' => 0, 'created_by' => $admin->id, 'expires_at' => now()->addDays(2), 'created_at' => now(), 'updated_at' => now()]);

        // The page reads the link first: whether it stands, and what it gives
        $this->getJson("/api/auth/invitation/{$token}")->assertStatus(200)
            ->assertJsonPath('valid', true)
            ->assertJsonPath('type', 'invitation')
            ->assertJsonPath('role', 'editor')
            ->assertJsonPath('group.name', 'Nairobi East');

        $this->postJson('/api/auth/register/invitation', [
            'token' => $token, 'name' => 'Jane Wanjiru', 'email' => 'jane@example.com', 'password' => 'a-long-password', 'password_confirmation' => 'a-long-password',
        ])->assertStatus(200)->assertJsonPath('status', 'success');

        $jane = User::where('email', 'jane@example.com')->first();

        $this->assertTrue($jane->is_active);
        $this->assertSame('approved', $jane->approval_status);
        $this->assertSame(['editor'], $jane->roles()->pluck('slug')->all());
        $this->assertSame([$east->id], $jane->groups()->pluck('groups.id')->all());
        $this->assertSame(1, (int) DB::table('invitations')->where('id', $id)->value('uses_count'));
        $this->assertDatabaseHas('audit_logs', ['action' => 'user.register_via_invitation', 'target_id' => $jane->id]);

        // A link asks for the address, since it was made for nobody in particular
        $this->postJson('/api/auth/register/invitation', ['token' => $token, 'name' => 'No address', 'password' => 'a-long-password', 'password_confirmation' => 'a-long-password'])
            ->assertStatus(422)->assertJsonPath('error', 'Email is required for this invitation link.');
    }

    public function test_a_link_that_is_expired_or_used_up_is_refused_before_and_after_the_form(): void
    {
        $admin = $this->actingAsRole('admin');
        $expired = Str::random(40);
        $usedUp = Str::random(40);

        DB::table('invitations')->insert([
            ['token' => $expired, 'role_slug' => 'editor', 'group_id' => null, 'max_uses' => 1, 'uses_count' => 0, 'created_by' => $admin->id, 'expires_at' => now()->subMinute(), 'created_at' => now(), 'updated_at' => now()],
            ['token' => $usedUp, 'role_slug' => 'editor', 'group_id' => null, 'max_uses' => 1, 'uses_count' => 1, 'created_by' => $admin->id, 'expires_at' => now()->addDay(), 'created_at' => now(), 'updated_at' => now()],
        ]);

        foreach ([$expired, $usedUp, Str::random(40)] as $token) {
            $this->getJson("/api/auth/invitation/{$token}")->assertStatus(400)->assertJsonPath('valid', false);
            $this->postJson('/api/auth/register/invitation', ['token' => $token, 'name' => 'Someone', 'email' => 'someone@example.com', 'password' => 'a-long-password', 'password_confirmation' => 'a-long-password'])
                ->assertStatus(400)->assertJsonPath('error', 'Invalid or expired invitation token.');
        }

        $this->assertSame(1, User::count(), 'the administrator alone');
    }
}
