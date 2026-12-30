<?php

namespace Tests\Feature\Shifts;

use App\Models\AuditLog;
use App\Models\Event;
use App\Models\Group;
use App\Models\Shift;
use App\Models\User;
use Illuminate\Support\Str;
use Tests\ApiTestCase;

/**
 * Who is on when (03, the shifts routes): a day listed with who, their group, their hours and
 * how each stands; a shift made within one day and never putting a person in two places at
 * once; changed and removed while it is still to come; and a group leader within their own
 * people. Until 30 December 2026 a shift could be made but never changed or removed, two
 * could overlap, and a leader could give one to anyone by the id.
 */
class ShiftsTest extends ApiTestCase
{
    private Event $meeting;

    private Group $east;

    private Group $west;

    private User $peter;

    private User $mary;

    private User $rose;

    private const DAY = '2027-01-10';

    protected function setUp(): void
    {
        parent::setUp();

        $this->meeting = Event::create(['name' => 'Nairobi 2027', 'code' => 'TEST-'.Str::random(6), 'start_date' => '2027-01-10', 'created_by' => User::factory()->create()->id, 'status' => 'active']);
        $rose = $this->userWithRoles('group-leader');
        $this->east = Group::create(['group_code' => 'GRP-'.Str::random(6), 'name' => 'East', 'event_id' => $this->meeting->id, 'is_active' => true, 'leader_id' => $rose->id]);
        $this->west = Group::create(['group_code' => 'GRP-'.Str::random(6), 'name' => 'West', 'event_id' => $this->meeting->id, 'is_active' => true]);
        $this->peter = $this->userWithRoles('editor');
        $this->peter->update(['name' => 'Peter Ouma']);
        $this->peter->groups()->attach($this->east->id);
        $this->mary = $this->userWithRoles('editor');
        $this->mary->update(['name' => 'Mary Wanjiku']);
        $this->mary->groups()->attach($this->west->id);
        $this->rose = $rose;
    }

    private function shift(array $over = []): array
    {
        return array_merge(['event_id' => $this->meeting->id, 'user_id' => $this->peter->id, 'group_id' => $this->east->id, 'shift_date' => self::DAY, 'start_time' => '08:00', 'end_time' => '16:00', 'notes' => null], $over);
    }

    public function test_the_day_is_listed_by_its_start_with_who_their_group_their_hours_and_how_each_stands_and_a_leader_sees_their_own(): void
    {
        $this->actingAsRole('admin');
        $this->postJson('/api/shifts', $this->shift());
        $this->postJson('/api/shifts', $this->shift(['start_time' => '06:00', 'end_time' => '14:00', 'user_id' => $this->mary->id, 'group_id' => $this->west->id, 'notes' => 'Opens the hall.']));
        $this->postJson('/api/shifts', $this->shift(['start_time' => '16:00', 'end_time' => '20:00']));
        $this->postJson('/api/shifts', $this->shift(['shift_date' => '2027-01-11']));

        $this->peter->update(['is_online' => true, 'last_seen_at' => now()]);
        $this->mary->update(['is_online' => true, 'last_seen_at' => now()->subHour()]);

        $day = $this->getJson('/api/shifts?event_id='.$this->meeting->id.'&date='.self::DAY)->assertOk();

        $this->assertSame(['06:00', '08:00', '16:00'], $day->json('shifts.*.start_time'), 'by the time each begins');
        $this->assertSame(3, $day->json('summary.total'));
        $this->assertSame(3, $day->json('summary.scheduled'));
        $this->assertSame(['id', 'event_id', 'event_name', 'user_id', 'user_name', 'group_id', 'group_code', 'group_name', 'shift_date', 'start_time', 'end_time', 'status', 'checked_in_at', 'checked_out_at', 'notes', 'is_currently_active', 'is_starting_soon', 'is_online'], array_keys($day->json('shifts.1')));
        $this->assertSame('Peter Ouma', $day->json('shifts.1.user_name'));
        $this->assertSame('Opens the hall.', $day->json('shifts.0.notes'));
        $this->assertTrue($day->json('shifts.1.is_online'), 'at their computer: seen within five minutes');
        $this->assertFalse($day->json('shifts.0.is_online'), 'seen an hour ago is away, whatever the flag says');

        $this->actingAs($this->rose, 'api');

        $mine = $this->getJson('/api/shifts?event_id='.$this->meeting->id.'&date='.self::DAY)->assertOk();

        $this->assertSame(['08:00', '16:00'], $mine->json('shifts.*.start_time'), 'the shifts of the groups they lead');

        $this->actingAsRole('editor');

        $this->getJson('/api/shifts')->assertForbidden();
    }

    public function test_a_shift_is_within_one_day_and_nobody_is_in_two_places_at_once(): void
    {
        $this->actingAsRole('admin');

        $this->postJson('/api/shifts', $this->shift(['start_time' => '16:00', 'end_time' => '08:00']))->assertStatus(422)->assertJsonValidationErrors('end_time');
        $this->postJson('/api/shifts', $this->shift())->assertCreated()->assertJsonPath('shift.user_name', 'Peter Ouma');
        $this->assertSame(1, AuditLog::where('action', 'shift.made')->count());

        // Overlapping: refused, saying who and when
        $this->postJson('/api/shifts', $this->shift(['start_time' => '12:00', 'end_time' => '18:00']))->assertStatus(422)->assertJsonPath('errors.end_time.0', 'Peter Ouma is already on that day from 08:00 to 16:00.');
        $this->postJson('/api/shifts', $this->shift(['start_time' => '07:00', 'end_time' => '08:30']))->assertStatus(422)->assertJsonValidationErrors('end_time');

        // Touching is not overlapping, and another day is another day
        $this->postJson('/api/shifts', $this->shift(['start_time' => '16:00', 'end_time' => '20:00']))->assertCreated();
        $this->postJson('/api/shifts', $this->shift(['shift_date' => '2027-01-11']))->assertCreated();

        // Many at once: every one checked before any is made
        $this->postJson('/api/shifts/bulk', ['event_id' => $this->meeting->id, 'shifts' => [
            $this->shift(['shift_date' => '2027-01-12', 'start_time' => '06:00', 'end_time' => '10:00']),
            $this->shift(['shift_date' => '2027-01-12', 'start_time' => '09:00', 'end_time' => '12:00']),
        ]])->assertStatus(422)->assertJsonPath('errors.end_time.0', 'Peter Ouma is already on that day from 06:00 to 10:00.');
        $this->assertSame(0, Shift::where('shift_date', '2027-01-12')->count(), 'none of them was made');

        $this->postJson('/api/shifts/bulk', ['event_id' => $this->meeting->id, 'shifts' => [$this->shift(['shift_date' => '2027-01-12', 'end_time' => '06:00'])]])->assertStatus(422)->assertJsonValidationErrors('end_time');
        $this->postJson('/api/shifts/bulk', ['event_id' => $this->meeting->id, 'shifts' => [$this->shift(['shift_date' => '2027-01-12'])]])->assertCreated()->assertJsonPath('count', 1);
    }

    public function test_a_shift_to_come_is_changed_and_removed_and_one_that_has_begun_is_left_alone(): void
    {
        $this->actingAsRole('admin');
        $id = $this->postJson('/api/shifts', $this->shift())->assertCreated()->json('shift.id');

        $this->putJson("/api/shifts/{$id}", $this->shift(['start_time' => '09:00', 'end_time' => '17:00', 'notes' => 'An hour later.']))->assertOk()->assertJsonPath('shift.start_time', '09:00')->assertJsonPath('shift.notes', 'An hour later.');
        $this->assertSame(1, AuditLog::where('action', 'shift.changed')->count());
        $this->assertSame('08:00', AuditLog::where('action', 'shift.changed')->firstOrFail()->old_values['start_time'], 'what it was is kept');

        // Checked in: it has begun, and is neither changed nor removed
        $this->postJson("/api/shifts/{$id}/check-in")->assertOk()->assertJsonPath('shift.status', 'active');
        $this->assertSame(1, AuditLog::where('action', 'shift.checked_in')->count());
        $this->putJson("/api/shifts/{$id}", $this->shift(['start_time' => '10:00']))->assertStatus(422)->assertJsonPath('error', 'A shift that has begun cannot be changed');
        $this->deleteJson("/api/shifts/{$id}")->assertStatus(422)->assertJsonPath('error', 'A shift that has been worked stays on record');

        // One still to come is removed, and that is recorded
        $other = $this->postJson('/api/shifts', $this->shift(['start_time' => '18:00', 'end_time' => '22:00']))->assertCreated()->json('shift.id');

        $this->deleteJson("/api/shifts/{$other}")->assertOk();
        $this->assertDatabaseMissing('shifts', ['id' => $other]);
        $this->assertSame(1, AuditLog::where('action', 'shift.removed')->count());
    }

    public function test_a_group_leader_gives_shifts_to_their_own_editors_in_their_own_groups_alone(): void
    {
        $this->actingAs($this->rose, 'api');

        $this->postJson('/api/shifts', $this->shift())->assertCreated();

        $this->postJson('/api/shifts', $this->shift(['group_id' => null]))->assertStatus(422)->assertJsonValidationErrors('group_id');
        $this->postJson('/api/shifts', $this->shift(['group_id' => $this->west->id]))->assertForbidden();
        $this->postJson('/api/shifts', $this->shift(['user_id' => $this->mary->id]))->assertForbidden();
        $this->postJson('/api/shifts', $this->shift(['user_id' => $this->mary->id, 'group_id' => $this->west->id]))->assertForbidden();

        $mine = Shift::where('user_id', $this->peter->id)->firstOrFail();
        $theirs = Shift::create($this->shift(['user_id' => $this->mary->id, 'group_id' => $this->west->id, 'created_by' => null]));

        $this->putJson("/api/shifts/{$theirs->id}", $this->shift(['user_id' => $this->mary->id, 'group_id' => $this->west->id]))->assertForbidden();
        $this->deleteJson("/api/shifts/{$theirs->id}")->assertForbidden();
        $this->putJson("/api/shifts/{$mine->id}", $this->shift(['start_time' => '09:00', 'end_time' => '17:00']))->assertOk();
        $this->deleteJson("/api/shifts/{$mine->id}")->assertOk();
    }

    public function test_an_editor_sees_their_own_shifts_and_checks_in_and_out_of_them_alone(): void
    {
        $this->actingAsRole('admin');
        $today = $this->postJson('/api/shifts', $this->shift(['shift_date' => today()->toDateString()]))->assertCreated()->json('shift.id');
        $tomorrow = $this->postJson('/api/shifts', $this->shift(['shift_date' => today()->addDay()->toDateString()]))->assertCreated()->json('shift.id');
        $marys = $this->postJson('/api/shifts', $this->shift(['shift_date' => today()->toDateString(), 'user_id' => $this->mary->id, 'group_id' => $this->west->id]))->assertCreated()->json('shift.id');

        $this->actingAs($this->peter, 'api');

        $mine = $this->getJson('/api/shifts/my-shifts')->assertOk();

        $this->assertSame([$today, $tomorrow], $mine->json('shifts.*.id'));
        $this->assertSame($today, $mine->json('next_shift.id'));
        $this->postJson("/api/shifts/{$marys}/check-in")->assertForbidden();

        $this->postJson("/api/shifts/{$today}/check-in")->assertOk()->assertJsonPath('shift.status', 'active');
        $this->postJson("/api/shifts/{$today}/check-in")->assertStatus(400);
        $this->postJson("/api/shifts/{$today}/check-out")->assertOk()->assertJsonPath('shift.status', 'completed');
        $this->assertSame(1, AuditLog::where('action', 'shift.checked_out')->count());

        // Once today's is left, the next one is tomorrow's: a shift already left is not next
        $this->assertSame($tomorrow, $this->getJson('/api/shifts/my-shifts')->json('next_shift.id'));

        // The coordinator may mark a person arrived or left
        $this->actingAsRole('team-lead');
        $this->postJson("/api/shifts/{$marys}/check-in")->assertOk()->assertJsonPath('shift.status', 'active');
    }
}
