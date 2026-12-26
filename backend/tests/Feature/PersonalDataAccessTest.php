<?php

namespace Tests\Feature;

use App\Models\Event;
use App\Models\Group;
use App\Models\User;
use Illuminate\Support\Str;
use Tests\ApiTestCase;

/**
 * Personal data: contact details of members, and who may change groups.
 */
class PersonalDataAccessTest extends ApiTestCase
{
    public function test_member_contact_details_are_read_only_by_leaders(): void
    {
        $group = $this->createGroupWithMembers();

        foreach (['admin', 'team-lead', 'group-leader'] as $role) {
            $this->actingAsRole($role);

            $this->getJson("/api/groups/{$group->id}")->assertOk();
            $this->getJson("/api/groups/{$group->id}/members")->assertOk();
        }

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
