<?php

namespace Tests\Feature\Events;

use App\Models\AuditLog;
use App\Models\Event;
use App\Models\User;
use Illuminate\Support\Str;
use Tests\ApiTestCase;

/**
 * The standing of a meeting: who changes it, and by which ways (03, the events
 * routes). Until 29 December 2026 the route named the coordinator and the
 * controller refused them, a change could set any standing straight past the
 * checks Data protection makes before an archive, and an archived meeting
 * could be started again.
 */
class MeetingStandingTest extends ApiTestCase
{
    private function meeting(array $over = []): Event
    {
        return Event::create($over + [
            'name' => 'Nairobi 2027', 'code' => 'TEST-' . Str::random(6), 'start_date' => today(),
            'created_by' => User::factory()->create()->id, 'status' => 'draft',
        ]);
    }

    public function test_the_coordinator_creates_changes_starts_and_completes_a_meeting_as_an_administrator_does_and_nobody_else_does(): void
    {
        $coordinator = $this->actingAsRole('team-lead');

        $id = $this->postJson('/api/events', ['name' => 'Kisumu 2027', 'start_date' => '2027-02-03', 'end_date' => '2027-02-06', 'location' => 'Kisumu'])->assertCreated()->json('event.id');

        $this->assertSame('draft', Event::findOrFail($id)->status);
        $this->assertStringStartsWith('EVT-' . date('Y') . '-', Event::findOrFail($id)->code);
        $this->assertSame($coordinator->id, Event::findOrFail($id)->created_by);

        $this->putJson("/api/events/{$id}", ['name' => 'Kisumu 2027, the second day', 'location' => 'The hall'])->assertOk()->assertJsonPath('event.name', 'Kisumu 2027, the second day');
        $this->postJson("/api/events/{$id}/activate")->assertOk()->assertJsonPath('event.status', 'active');
        $this->postJson("/api/events/{$id}/complete")->assertOk();

        $this->assertSame('completed', Event::findOrFail($id)->status);
        $this->assertSame(['event.create', 'event.update', 'event.activate', 'event.complete'], AuditLog::where('action', 'like', 'event.%')->orderBy('id')->pluck('action')->all());

        // An editor is refused by the route, before any of it
        $this->actingAsRole('editor');

        $this->postJson('/api/events', ['name' => 'Mine', 'start_date' => today()->toDateString()])->assertForbidden();
        $this->putJson("/api/events/{$id}", ['name' => 'Mine'])->assertForbidden();
        $this->postJson("/api/events/{$id}/activate")->assertForbidden();
        $this->postJson("/api/events/{$id}/complete")->assertForbidden();
    }

    public function test_a_meetings_standing_is_changed_by_its_own_ways_only(): void
    {
        $this->actingAsRole('admin');
        $meeting = $this->meeting();

        // Not by a change: Data protection reads the reasons not to archive, and nothing else does
        $this->putJson("/api/events/{$meeting->id}", ['name' => 'Nairobi 2027', 'status' => 'archived'])->assertStatus(422)->assertJsonValidationErrors('status');
        $this->assertSame('draft', $meeting->fresh()->status);
        $this->assertNull($meeting->fresh()->archived_at);

        // An archived meeting is a record: its masters have left the server, so it is not started again
        $meeting->update(['status' => 'archived', 'archived_at' => now()]);

        $this->postJson("/api/events/{$meeting->id}/activate", ['force' => true])->assertStatus(409)->assertJsonPath('code', 'MEETING_ARCHIVED');
        $this->assertSame('archived', $meeting->fresh()->status);
        $this->assertSame(0, AuditLog::where('action', 'event.activate')->count());
    }

    public function test_starting_a_meeting_while_another_is_in_progress_tells_that_one_and_how_its_closeout_stands_and_switches_only_when_asked_to(): void
    {
        $this->actingAsRole('admin');
        $inProgress = $this->meeting(['name' => 'Nairobi 2026', 'status' => 'active', 'closeout_state' => Event::CLOSEOUT_IN_PROGRESS]);
        $next = $this->meeting(['name' => 'Nairobi 2027']);

        $refused = $this->postJson("/api/events/{$next->id}/activate")->assertStatus(409)->json();

        $this->assertSame('ACTIVE_EVENT_EXISTS', $refused['code']);
        $this->assertSame($inProgress->id, $refused['active_event']['id']);
        $this->assertSame('in_progress', $refused['active_event']['closeout_state'], 'what is still open there is told');
        $this->assertSame('active', $inProgress->fresh()->status);
        $this->assertSame('draft', $next->fresh()->status);

        $this->postJson("/api/events/{$next->id}/activate", ['force' => true])->assertOk()->assertJsonPath('event.status', 'active');

        $this->assertSame('completed', $inProgress->fresh()->status, 'the one in progress is completed');
        $this->assertSame('in_progress', $inProgress->fresh()->closeout_state, 'its close-out stays as it was: a sign-off can still be finished on it');
        $this->assertSame(1, AuditLog::where('action', 'event.auto_complete')->count());
        $this->assertSame($next->id, Event::where('status', 'active')->value('id'), 'one meeting in progress, the new one');
    }

    public function test_the_list_carries_each_meetings_standing_its_closeout_its_counts_and_who_made_it(): void
    {
        $this->actingAsRole('team-lead');
        $meeting = $this->meeting(['status' => 'active', 'closeout_state' => Event::CLOSEOUT_READY, 'location' => 'The hall']);

        $row = $this->getJson('/api/events')->assertOk()->json('data.0');

        $this->assertSame($meeting->id, $row['id']);
        $this->assertSame('active', $row['status']);
        $this->assertSame('ready', $row['closeout_state']);
        $this->assertSame('The hall', $row['location']);
        $this->assertSame(0, $row['media_count']);
        $this->assertSame(0, $row['groups_count']);
        $this->assertSame($meeting->creator->name, $row['creator']['name']);
        $this->assertSame(['id', 'name'], array_keys($row['creator']), 'the name, and nothing more of the person');

        $this->getJson('/api/events?status=draft')->assertOk()->assertJsonCount(0, 'data');
    }
}
