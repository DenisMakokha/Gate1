<?php

namespace Tests\Feature;

use App\Models\Event;
use App\Models\Group;
use App\Models\HealingCase;
use App\Models\User;
use Illuminate\Support\Str;
use Tests\ApiTestCase;

/**
 * Personal data: testimony in healing cases and contact details of members.
 */
class PersonalDataAccessTest extends ApiTestCase
{
    public function test_healing_cases_are_read_only_by_leaders(): void
    {
        $case = HealingCase::create([
            'case_id' => 'HC-' . Str::upper(Str::random(8)),
            'event_id' => Event::create([
                'name' => 'Test meeting',
                'code' => 'TEST-' . Str::random(6),
                'start_date' => today(),
                'created_by' => User::factory()->create()->id,
            ])->id,
            'person_name' => 'Mary Wanjiku',
        ]);

        foreach (['admin', 'team-lead', 'group-leader'] as $role) {
            $this->actingAsRole($role);

            $this->getJson('/api/healing-cases')->assertOk("{$role} works with healing cases.");
            $this->getJson('/api/healing-cases/stats')->assertOk();
            $this->getJson("/api/healing-cases/{$case->id}")->assertOk()->assertJsonPath('person_name', 'Mary Wanjiku');
        }

        foreach (['editor', 'qa', 'qa-lead', 'backup', 'backup-lead'] as $role) {
            $this->actingAsRole($role);

            $this->getJson('/api/healing-cases')->assertStatus(403, "{$role} has no business reading testimony.");
            $this->getJson('/api/healing-cases/stats')->assertStatus(403);
            $this->getJson("/api/healing-cases/{$case->id}")->assertStatus(403);
        }
    }

    public function test_healing_cases_cannot_be_created_or_edited_outside_leadership(): void
    {
        $payload = [
            'event_id' => 1,
            'person_name' => 'Someone',
            'condition' => 'asthma',
            'region' => 'nairobi',
        ];

        foreach (['editor', 'qa', 'qa-lead', 'backup', 'backup-lead'] as $role) {
            $this->actingAsRole($role);

            $this->postJson('/api/healing-cases', $payload)->assertStatus(403);
            $this->putJson('/api/healing-cases/1', ['person_name' => 'Changed'])->assertStatus(403);
            $this->deleteJson('/api/healing-cases/1')->assertStatus(403);
        }

        $this->actingAsRole('team-lead');

        $this->deleteJson('/api/healing-cases/1')->assertStatus(403);

        $this->actingAsRole('group-leader');

        // A group leader reaches the handler but may not publish
        $this->postJson('/api/healing-cases/1/publish')->assertStatus(403);
        $this->postJson('/api/healing-cases/1/verify')->assertStatus(403);
    }

    public function test_member_contact_details_are_read_only_by_leaders(): void
    {
        $group = $this->createGroupWithMembers();

        foreach (['admin', 'team-lead'] as $role) {
            $this->actingAsRole($role);

            $this->getJson("/api/groups/{$group->id}")->assertOk();
            $this->getJson("/api/groups/{$group->id}/members")->assertOk();
        }

        // A group leader reads their own group, and no other: another group's id is refused to them, as the manual promises.
        // Until 29 December 2026 any leader read any group's members and their contact details.
        $leader = $this->userWithRoles('group-leader');

        $group->update(['leader_id' => $leader->id]);
        $this->actingAs($leader, 'api');

        $this->getJson("/api/groups/{$group->id}")->assertOk();
        $this->getJson("/api/groups/{$group->id}/members")->assertOk();

        $this->actingAsRole('group-leader');

        $this->getJson("/api/groups/{$group->id}")->assertStatus(403)->assertJsonPath('error', 'not_your_group');
        $this->getJson("/api/groups/{$group->id}/members")->assertStatus(403, 'a leader must not see the contact details of another group\'s members.');

        foreach (['editor', 'qa', 'backup'] as $role) {
            $this->actingAsRole($role);

            $this->getJson("/api/groups/{$group->id}")->assertStatus(403, "{$role} must not see other members' contact details.");
            $this->getJson("/api/groups/{$group->id}/members")->assertStatus(403);
        }
    }

    public function test_only_an_administrator_changes_groups(): void
    {
        $this->actingAsRole('group-leader');

        $this->postJson('/api/groups', ['name' => 'New', 'group_code' => 'GRP-X', 'event_id' => 1])->assertStatus(403);
        $this->putJson('/api/groups/1', ['name' => 'Changed'])->assertStatus(403);
        $this->postJson('/api/groups/1/members', ['user_id' => 1])->assertStatus(403);
        $this->deleteJson('/api/groups/1/members', ['user_id' => 1])->assertStatus(403);
    }

    public function test_the_group_list_needs_a_signed_in_account(): void
    {
        $this->createGroupWithMembers();

        $this->getJson('/api/groups/list')->assertStatus(401);

        $this->actingAsRole('editor');

        $response = $this->getJson('/api/groups/list')->assertOk();

        // Only what the agent needs to let an editor pick a group
        $this->assertSame(['id', 'group_code', 'name'], array_keys($response->json('groups.0')));
    }

    private function createGroupWithMembers(): Group
    {
        $group = Group::create([
            'group_code' => 'GRP-' . Str::random(4),
            'name' => 'Test group',
            'event_id' => Event::create([
                'name' => 'Test meeting',
                'code' => 'TEST-' . Str::random(6),
                'start_date' => today(),
                'created_by' => User::factory()->create()->id,
            ])->id,
        ]);

        $group->members()->attach(User::factory()->count(2)->create());

        return $group;
    }
}
