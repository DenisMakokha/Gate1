<?php

namespace Tests\Feature\Groups;

use App\Models\Event;
use App\Models\Group;
use App\Models\User;
use Illuminate\Support\Str;
use Tests\ApiTestCase;

/**
 * Groups (03, the groups routes): who reads which, and what a leader is given.
 * Until 29 December 2026 a group leader could read any group by its id, which
 * the manual promised the server refuses, and a change of leader did not give
 * the new leader the leading role, so they could not see the group.
 */
class GroupsTest extends ApiTestCase
{
    private function meeting(array $over = []): Event
    {
        return Event::create($over + [
            'name' => 'Nairobi 2027', 'code' => 'TEST-'.Str::random(6), 'start_date' => today(),
            'created_by' => User::factory()->create()->id, 'status' => 'draft',
        ]);
    }

    public function test_a_group_leader_reads_their_groups_and_their_members_only_and_changes_none_of_it(): void
    {
        $this->actingAsRole('admin');
        $meeting = $this->meeting();
        $leader = User::factory()->create(['name' => 'Rose Awiti']);
        $otherLeader = User::factory()->create(['name' => 'John Kariuki']);
        $editor = $this->userWithRoles('editor');

        $mine = $this->postJson('/api/groups', ['name' => 'East', 'event_id' => $meeting->id, 'leader_id' => $leader->id, 'leader_phone' => '+254 700 000 001'])->assertCreated()->json('group.id');
        $theirs = $this->postJson('/api/groups', ['name' => 'West', 'event_id' => $meeting->id, 'leader_id' => $otherLeader->id])->assertCreated()->assertJsonPath('group.group_code', 'G-02')->json('group.id');
        $this->postJson("/api/groups/{$mine}/members", ['user_id' => $editor->id])->assertOk();

        // Making a group with a leader gives that person the leading role
        $this->assertTrue($leader->fresh()->hasRole('group-leader'));

        // The leader: their group in the list, its members by the page; another group's id is refused
        $this->actingAs($leader, 'api');

        $this->assertSame([$mine], $this->getJson('/api/groups')->json('data.*.id'));
        $this->assertSame('Rose Awiti', $this->getJson("/api/groups/{$mine}")->assertOk()->json('leader.name'));
        $members = $this->getJson("/api/groups/{$mine}/members")->assertOk()->json('members');

        $this->assertSame([$editor->id], array_column($members, 'id'));
        $this->assertSame(['id', 'name', 'email', 'media_today', 'open_issues', 'is_online'], array_keys($members[0]));
        $this->getJson("/api/groups/{$theirs}")->assertStatus(403)->assertJsonPath('error', 'not_your_group');
        $this->getJson("/api/groups/{$theirs}/members")->assertStatus(403)->assertJsonPath('error', 'not_your_group');

        // Changing a group and its members is an administrator's (D-25)
        $this->postJson('/api/groups', ['name' => 'North', 'event_id' => $meeting->id])->assertForbidden();
        $this->putJson("/api/groups/{$mine}", ['name' => 'East and North'])->assertForbidden();
        $this->postJson("/api/groups/{$mine}/members", ['user_id' => $otherLeader->id])->assertForbidden();
        $this->deleteJson("/api/groups/{$mine}/members", ['user_id' => $editor->id])->assertForbidden();

        // The coordinator reads every group, of the meeting named and of all
        $this->actingAsRole('team-lead');

        $this->assertCount(2, $this->getJson('/api/groups')->json('data'));
        $this->assertCount(2, $this->getJson("/api/groups?event_id={$meeting->id}")->json('data'));
        $this->assertCount(1, $this->getJson("/api/groups/{$mine}")->assertOk()->json('members'));
    }

    public function test_a_change_of_leader_gives_the_leading_role_as_a_new_group_does(): void
    {
        $this->actingAsRole('admin');
        $meeting = $this->meeting();
        $first = User::factory()->create(['name' => 'Rose Awiti']);
        $second = User::factory()->create(['name' => 'Mary Wanjiku']);

        $id = $this->postJson('/api/groups', ['name' => 'East', 'event_id' => $meeting->id, 'leader_id' => $first->id])->assertCreated()->json('group.id');

        $this->assertTrue($first->fresh()->hasRole('group-leader'));

        $this->putJson("/api/groups/{$id}", ['name' => 'East', 'leader_id' => $second->id])->assertOk()->assertJsonPath('group.leader_id', $second->id);

        $this->assertTrue($second->fresh()->hasRole('group-leader'), 'the new leader leads');
        $this->assertTrue($first->fresh()->hasRole('group-leader'), 'the one before keeps the role: they may lead another group');
        $this->assertSame(1, Group::where('leader_id', $second->id)->count(), 'the new leader sees the group from now on');

        // Without a leader the group has none, and nobody is given anything
        $this->putJson("/api/groups/{$id}", ['name' => 'East', 'leader_id' => null, 'leader_phone' => null])->assertOk()->assertJsonPath('group.leader_id', null);
        $this->assertSame(2, User::whereHas('roles', fn ($q) => $q->where('slug', 'group-leader'))->count());
    }

    public function test_a_group_is_made_for_the_meeting_in_progress_unless_another_is_named_and_for_none_without_one(): void
    {
        $this->actingAsRole('admin');

        $this->postJson('/api/groups', ['name' => 'East'])->assertStatus(409)->assertJsonPath('code', 'NO_ACTIVE_EVENT');

        $draft = $this->meeting(['name' => 'Kisumu 2027']);

        $east = $this->postJson('/api/groups', ['name' => 'East', 'event_id' => $draft->id])->assertCreated()->assertJsonPath('group.event_id', $draft->id)->json('group.id');

        $active = $this->meeting(['name' => 'Nairobi 2026', 'status' => 'active']);
        $made = $this->postJson('/api/groups', ['name' => 'North'])->assertCreated()->json('group');

        $this->assertSame($active->id, $made['event_id'], 'the meeting in progress when none is named');

        // The code is unique over every group, so a second meeting's first group is not G-01 again: until 29 December 2026 it was, and the server failed
        $this->assertSame('G-02', $made['group_code']);
        $this->postJson('/api/groups', ['name' => 'South', 'event_id' => $active->id])->assertCreated()->assertJsonPath('group.group_code', 'G-03');

        // A person is added once; a second time is refused
        $editor = $this->userWithRoles('editor');

        $this->postJson("/api/groups/{$east}/members", ['user_id' => $editor->id])->assertOk();
        $this->postJson("/api/groups/{$east}/members", ['user_id' => $editor->id])->assertStatus(409);
        $this->assertSame(1, Group::findOrFail($east)->members()->count());

        $this->deleteJson("/api/groups/{$east}/members", ['user_id' => $editor->id])->assertOk();
        $this->assertSame(0, Group::findOrFail($east)->members()->count());
    }

    public function test_only_someone_let_in_may_lead_a_group(): void
    {
        // Until 31 December 2026 a person still waiting for an account could be made a leader, and was given the leading role
        $this->actingAsRole('admin');
        $meeting = $this->meeting(['status' => 'active']);
        $waiting = User::factory()->unapproved()->create(['name' => 'Joe Wafula']);
        $refused = User::factory()->create(['name' => 'Refused Person', 'approval_status' => 'rejected']);
        $off = User::factory()->inactive()->create(['name' => 'Off Person']);
        $approved = User::factory()->create(['name' => 'Rose Awiti']);

        // A group cannot be made with a waiting person as its leader, and nothing is made
        $this->postJson('/api/groups', ['name' => 'Test Group', 'event_id' => $meeting->id, 'leader_id' => $waiting->id])
            ->assertStatus(422)
            ->assertJsonPath('code', 'LEADER_NOT_APPROVED')
            ->assertJsonPath('errors.leader_id.0', 'Joe Wafula is still waiting for approval, so they cannot lead a group. Approve them first, on Approvals.');
        $this->assertSame(0, Group::where('event_id', $meeting->id)->count());
        $this->assertFalse($waiting->fresh()->hasRole('group-leader'));

        $this->postJson('/api/groups', ['name' => 'Test Group', 'event_id' => $meeting->id, 'leader_id' => $refused->id])->assertStatus(422)->assertJsonPath('code', 'LEADER_NOT_APPROVED');
        $this->postJson('/api/groups', ['name' => 'Test Group', 'event_id' => $meeting->id, 'leader_id' => $off->id])->assertStatus(422)->assertJsonPath('code', 'LEADER_NOT_APPROVED');

        // Nor can a waiting person become the leader of a group that exists
        $group = $this->postJson('/api/groups', ['name' => 'Test Group', 'event_id' => $meeting->id])->assertCreated()->json('group.id');

        $this->putJson("/api/groups/{$group}", ['leader_id' => $waiting->id])->assertStatus(422)->assertJsonPath('code', 'LEADER_NOT_APPROVED');
        $this->assertNull(Group::findOrFail($group)->leader_id);
        $this->assertFalse($waiting->fresh()->hasRole('group-leader'));

        // Someone let in can, and leads
        $this->putJson("/api/groups/{$group}", ['leader_id' => $approved->id])->assertOk();
        $this->assertSame($approved->id, Group::findOrFail($group)->leader_id);
        $this->assertTrue($approved->fresh()->hasRole('group-leader'));

        // Once the waiting person is approved, they may lead as well
        $waiting->update(['approval_status' => 'approved', 'is_active' => true]);

        $this->putJson("/api/groups/{$group}", ['leader_id' => $waiting->id])->assertOk();
        $this->assertSame($waiting->id, Group::findOrFail($group)->leader_id);
    }
}
