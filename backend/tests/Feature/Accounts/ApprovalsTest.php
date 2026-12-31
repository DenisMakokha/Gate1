<?php

namespace Tests\Feature\Accounts;

use App\Models\AuditLog;
use App\Models\Event;
use App\Models\Group;
use App\Models\User;
use App\Services\EmailService;
use App\Models\SystemSetting;
use Tests\ApiTestCase;

/**
 * The accounts waiting for approval (03, the accounts waiting): who is listed, what
 * approving does, what refusing does, and who may decide for whom. Until 30 December
 * 2026 a group leader could refuse, by the id, a person of another group whom the
 * list hid from them, and the list answered every column of an account.
 */
class ApprovalsTest extends ApiTestCase
{
    protected function setUp(): void
    {
        parent::setUp();

        $this->app->instance(EmailService::class, new class extends EmailService {
            public array $sent = [];

            public function sendRegistrationApproved(string $email, string $name, string $groupName = null): bool
            {
                $this->sent[] = ['approved', $email, $groupName];

                return true;
            }

            public function sendRegistrationRejected(string $email, string $name, string $reason = null): bool
            {
                $this->sent[] = ['refused', $email, $reason];

                return true;
            }
        });
    }

    private function group(string $name, ?User $leader = null): Group
    {
        $meeting = Event::first() ?? Event::create(['name' => 'Nairobi 2026', 'code' => 'TEST-'.\Illuminate\Support\Str::random(6), 'start_date' => today(), 'created_by' => User::factory()->create()->id, 'status' => 'active']);

        return Group::create(['group_code' => 'GRP-'.\Illuminate\Support\Str::random(6), 'name' => $name, 'event_id' => $meeting->id, 'is_active' => true, 'leader_id' => $leader?->id]);
    }

    private function waiting(array $over = []): User
    {
        return User::factory()->unapproved()->create(array_merge(['is_active' => false], $over));
    }

    /** What the server mailed during the test */
    private function mailed(): array
    {
        return $this->app->make(EmailService::class)->sent;
    }

    public function test_those_waiting_are_listed_newest_first_with_only_what_the_page_shows_and_a_leader_sees_their_own(): void
    {
        $east = $this->group('East');
        $west = $this->group('West');
        $rose = $this->actingAsRole('group-leader');
        $east->update(['leader_id' => $rose->id]);

        $first = $this->waiting(['name' => 'Peter Ouma', 'email' => 'peter@example.com', 'phone' => '+254 700 000 002', 'registration_notes' => 'I name the clips of the East group.', 'created_at' => now()->subDays(3)]);
        $mine = $this->waiting(['name' => 'Mary Wanjiku', 'email' => 'mary@example.com', 'created_at' => now()->subDays(2)]);
        $mine->groups()->attach($east->id);
        $theirs = $this->waiting(['name' => 'Sam Otieno', 'email' => 'sam@example.com', 'created_at' => now()->subDay()]);
        $theirs->groups()->attach($west->id);
        User::factory()->create(['name' => 'Approved already']);

        $page = $this->getJson('/api/registrations/pending')->assertOk();

        $this->assertSame(['Mary Wanjiku', 'Peter Ouma'], $page->json('data.*.name'), 'the newest first: those of the leader\'s groups and of no group, and never those of another group');
        $this->assertSame(2, $page->json('total'));
        $this->assertSame(['id', 'name', 'email', 'phone', 'registration_notes', 'created_at', 'groups'], array_keys($page->json('data.1')), 'of an account, only what the page shows');
        $this->assertSame('East', $page->json('data.0.groups.0.name'));

        $this->actingAsRole('admin');

        $every = $this->getJson('/api/registrations/pending')->assertOk();

        $this->assertSame(['Sam Otieno', 'Mary Wanjiku', 'Peter Ouma'], $every->json('data.*.name'), 'an administrator sees every one, the newest first');
        $this->assertSame(3, $every->json('total'));
    }

    public function test_to_approve_is_to_give_the_group_and_the_editors_role_to_mail_the_person_and_to_record_it(): void
    {
        $east = $this->group('East');
        $this->actingAsRole('admin');
        $person = $this->waiting(['email' => 'peter@example.com']);

        $this->postJson("/api/registrations/{$person->id}/approve", ['notes' => 'Welcome.'])->assertStatus(422)->assertJsonValidationErrors('group_id');
        $this->postJson("/api/registrations/{$person->id}/approve", ['group_id' => $east->id, 'notes' => 'Welcome.'])->assertOk();

        $person->refresh();

        $this->assertTrue($person->is_active);
        $this->assertSame('approved', $person->approval_status);
        $this->assertTrue($person->hasRole('editor'), 'the role every new editor is given');
        $this->assertSame([$east->id], $person->groups()->pluck('groups.id')->all());
        $this->assertSame(1, AuditLog::where('action', 'user.approve_registration')->count());
        $this->assertSame([['approved', 'peter@example.com', 'East']], $this->mailed(), 'the person is mailed, with the group they join');

        // Decided once: there is nothing left to decide
        $this->postJson("/api/registrations/{$person->id}/approve", ['group_id' => $east->id])->assertNotFound();
        $this->postJson("/api/registrations/{$person->id}/reject", ['reason' => 'Too late.'])->assertNotFound();
    }

    public function test_to_refuse_is_to_say_why_to_mail_the_person_and_to_record_it(): void
    {
        $this->actingAsRole('team-lead');
        $person = $this->waiting(['email' => 'mary@example.com']);

        $this->postJson("/api/registrations/{$person->id}/reject", ['reason' => 'Ask the coordinator for an invitation instead.'])->assertOk();

        $person->refresh();

        $this->assertFalse($person->is_active);
        $this->assertSame('rejected', $person->approval_status);
        $this->assertFalse($person->hasRole('editor'));
        $this->assertSame(1, AuditLog::where('action', 'user.reject_registration')->count());
        $this->assertSame([['refused', 'mary@example.com', 'Ask the coordinator for an invitation instead.']], $this->mailed(), 'the person is mailed, with the reason');
    }

    public function test_the_answers_say_whether_the_server_has_mail_and_whether_the_person_was_mailed(): void
    {
        $east = $this->group('East');
        $this->actingAsRole('admin');

        // Until 31 December 2026 the answers said nothing of it, and the page said "they are mailed" of a letter that never left
        $this->getJson('/api/registrations/pending')->assertOk()->assertJsonPath('mail_set', false);
        $this->postJson('/api/registrations/'.$this->waiting(['email' => 'peter@example.com'])->id.'/approve', ['group_id' => $east->id])->assertOk()->assertJsonPath('mailed', true);
        $this->postJson('/api/registrations/'.$this->waiting(['email' => 'mary@example.com'])->id.'/reject', ['reason' => 'Not this time.'])->assertOk()->assertJsonPath('mailed', true);
    }

    public function test_a_letter_that_did_not_leave_is_said_so_and_the_decision_stands(): void
    {
        // A route's controller is built on its first request of a test and holds the service it was given then
        $this->app->instance(EmailService::class, new class extends EmailService
        {
            public function sendRegistrationApproved(string $email, string $name, ?string $groupName = null): bool
            {
                return false;
            }

            public function sendRegistrationRejected(string $email, string $name, ?string $reason = null): bool
            {
                return false;
            }
        });

        $east = $this->group('East');
        $this->actingAsRole('admin');
        $peter = $this->waiting(['email' => 'peter@example.com']);
        $mary = $this->waiting(['email' => 'mary@example.com']);

        $this->postJson("/api/registrations/{$peter->id}/approve", ['group_id' => $east->id])->assertOk()->assertJsonPath('mailed', false);
        $this->postJson("/api/registrations/{$mary->id}/reject", ['reason' => 'Not this time.'])->assertOk()->assertJsonPath('mailed', false);

        $this->assertSame('approved', $peter->fresh()->approval_status);
        $this->assertSame('rejected', $mary->fresh()->approval_status);
    }

    public function test_with_a_mail_server_named_the_list_says_a_decision_can_be_told(): void
    {
        SystemSetting::set('smtp_host', 'smtp.example.com');
        $this->app->instance(EmailService::class, new EmailService);
        $this->actingAsRole('admin');

        $this->getJson('/api/registrations/pending')->assertOk()->assertJsonPath('mail_set', true);
    }

    public function test_an_invitation_cannot_be_sent_by_mail_and_nothing_is_written(): void
    {
        $this->actingAsRole('admin');

        // Until 31 December 2026 the route was there and every call ended in an error: the account would have had no password, which the table refuses
        $this->postJson('/api/registrations/invite', ['email' => 'new@example.com', 'group_id' => 1])->assertNotFound();

        $this->assertDatabaseMissing('users', ['email' => 'new@example.com']);
        $this->assertSame(0, AuditLog::where('action', 'user.send_invitation')->count());
        $this->assertSame([], $this->mailed());
    }

    public function test_a_group_leader_decides_only_for_the_people_they_can_see_and_approves_only_into_their_own_groups(): void
    {
        $rose = $this->actingAsRole('group-leader');
        $east = $this->group('East', $rose);
        $west = $this->group('West');

        $theirs = $this->waiting(['email' => 'sam@example.com']);
        $theirs->groups()->attach($west->id);
        $anyones = $this->waiting(['email' => 'ann@example.com']);

        // Someone of another group: hidden by the list, and out of reach of both decisions
        $this->postJson("/api/registrations/{$theirs->id}/reject", ['reason' => 'No.'])->assertForbidden()->assertJsonPath('error', 'You can only decide for people in your own groups');
        $this->postJson("/api/registrations/{$theirs->id}/approve", ['group_id' => $east->id])->assertForbidden();
        $this->assertSame('pending', $theirs->fresh()->approval_status);

        // Someone of no group yet: theirs to decide, but only into a group they lead
        $this->postJson("/api/registrations/{$anyones->id}/approve", ['group_id' => $west->id])->assertForbidden()->assertJsonPath('error', 'You can only approve users for your own groups');
        $this->postJson("/api/registrations/{$anyones->id}/approve", ['group_id' => $east->id])->assertOk();
        $this->assertSame('approved', $anyones->fresh()->approval_status);
    }

    public function test_nobody_but_an_administrator_the_coordinator_and_a_group_leader_decides(): void
    {
        $this->actingAsRole('editor');
        $person = $this->waiting();
        $group = $this->group('East');

        $this->getJson('/api/registrations/pending')->assertForbidden();
        $this->postJson("/api/registrations/{$person->id}/approve", ['group_id' => $group->id])->assertForbidden();
        $this->postJson("/api/registrations/{$person->id}/reject", ['reason' => 'No.'])->assertForbidden();
        $this->assertSame('pending', $person->fresh()->approval_status);
    }
}
