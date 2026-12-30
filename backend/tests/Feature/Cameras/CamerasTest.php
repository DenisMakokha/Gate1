<?php

namespace Tests\Feature\Cameras;

use App\Models\Camera;
use App\Models\Event;
use App\Models\Group;
use App\Models\SdCard;
use App\Models\User;
use Illuminate\Support\Str;
use Tests\ApiTestCase;

/**
 * The cameras of a meeting (03, the cameras routes): their code and their number
 * are the meeting's own, each carries the cards seen in it, and a filter sent
 * empty is no filter. Until 30 December 2026 the code and the number were unique
 * over every meeting, so the second meeting could not have a camera 1, and the
 * page sent its filters empty, which matched nothing.
 */
class CamerasTest extends ApiTestCase
{
    private function meeting(string $name): Event
    {
        return Event::create(['name' => $name, 'code' => 'TEST-' . Str::random(6), 'start_date' => today(), 'created_by' => User::factory()->create()->id, 'status' => 'active']);
    }

    private function groupOf(Event $meeting, string $name): Group
    {
        return Group::create(['group_code' => 'GRP-' . Str::random(6), 'name' => $name, 'event_id' => $meeting->id, 'is_active' => true]);
    }

    private function card(int $cameraNumber, Event $meeting, string $label, string $status = 'received'): SdCard
    {
        return SdCard::create(['hardware_id' => 'HW-' . Str::random(8), 'sd_label' => $label, 'camera_number' => $cameraNumber, 'card_status' => $status, 'current_event_id' => $meeting->id, 'volume_id' => 'V-' . Str::random(6), 'last_seen_at' => now()]);
    }

    public function test_the_second_meeting_may_have_its_camera_one_and_one_meeting_one_camera_to_a_number(): void
    {
        $this->actingAsRole('admin');
        $first = $this->meeting('Nairobi 2026');
        $second = $this->meeting('Nairobi 2027');
        $east = $this->groupOf($first, 'East');
        $north = $this->groupOf($second, 'North');

        $made = $this->postJson('/api/cameras', ['camera_id' => 'CAM-001', 'group_id' => $east->id, 'model' => 'Sony FX3', 'serial_number' => 'SN-001'])->assertCreated()->json('camera');

        $this->assertSame(1, $made['camera_number']);
        $this->assertSame($first->id, $made['event_id'], 'the meeting of its group');

        // The same camera in the next meeting: until 30 December 2026 this was refused as taken
        $this->postJson('/api/cameras', ['camera_id' => 'CAM-001', 'group_id' => $north->id])->assertCreated()->assertJsonPath('camera.event_id', $second->id);

        // Within one meeting a code and a number are taken once, whatever the code says
        $this->postJson('/api/cameras', ['camera_id' => 'CAM-001', 'group_id' => $east->id])->assertStatus(422)->assertJsonValidationErrors('camera_id');
        $this->postJson('/api/cameras', ['camera_id' => 'CAM-01', 'group_id' => $east->id])->assertStatus(422)->assertJsonValidationErrors('camera_id');
        $this->postJson('/api/cameras', ['camera_id' => 'CAM-002', 'group_id' => $east->id])->assertCreated()->assertJsonPath('camera.camera_number', 2);

        // A change is checked where the camera is, and where it goes
        $two = Camera::where('event_id', $first->id)->where('camera_number', 2)->firstOrFail();

        $this->putJson("/api/cameras/{$two->id}", ['camera_id' => 'CAM-001'])->assertStatus(422)->assertJsonValidationErrors('camera_id');
        $this->putJson("/api/cameras/{$two->id}", ['camera_id' => 'CAM-002', 'group_id' => $north->id])->assertOk();

        $this->assertSame($second->id, $two->fresh()->event_id, 'moved to the meeting of its new group');
        $this->putJson("/api/cameras/{$two->id}", ['group_id' => $east->id, 'camera_id' => 'CAM-001'])->assertStatus(422)->assertJsonValidationErrors('camera_id');
        // A camera is of a group
        $this->putJson("/api/cameras/{$two->id}", ['group_id' => null])->assertStatus(422)->assertJsonValidationErrors('group_id');
    }

    public function test_the_list_carries_each_cameras_cards_of_the_meeting_and_an_empty_filter_is_no_filter(): void
    {
        $this->actingAsRole('team-lead');
        $meeting = $this->meeting('Nairobi 2026');
        $other = $this->meeting('Kisumu 2026');
        $east = $this->groupOf($meeting, 'East');
        $camera = Camera::create(['camera_id' => 'CAM-001', 'camera_number' => 1, 'group_id' => $east->id, 'event_id' => $meeting->id, 'status' => 'active']);
        Camera::create(['camera_id' => 'CAM-002', 'camera_number' => 2, 'group_id' => $east->id, 'event_id' => $meeting->id, 'status' => 'maintenance']);

        $seen = $this->card(1, $meeting, 'SD-014');
        $earlier = $this->card(1, $meeting, 'SD-015', 'copying');
        $this->card(1, $other, 'SD-777', 'received');
        $this->card(3, $meeting, 'SD-020');
        $earlier->update(['last_seen_at' => now()->subHour()]);
        Camera::create(['camera_id' => 'CAM-010', 'camera_number' => 10, 'group_id' => $east->id, 'event_id' => $meeting->id, 'status' => 'active']);

        $page = $this->getJson("/api/cameras?event_id={$meeting->id}&search=&status=&group_id=")->assertOk();

        $this->assertSame(3, $page->json('total'), 'filters sent empty hide nothing; until 30 December 2026 they hid everything');
        $this->assertSame(['CAM-001', 'CAM-002', 'CAM-010'], $page->json('data.*.camera_id'), 'by the number, which a card knows a camera by; the code as text would put CAM-010 second');
        $this->assertSame(2, $page->json('data.0.cards_of_the_meeting_count'), 'the two cards seen in this camera in this meeting, and not the one of another meeting');
        $this->assertSame(['SD-015', 'SD-014'], $page->json('data.0.cards_of_the_meeting.*.sd_label'), 'in the order they were first seen');
        $this->assertSame(['id', 'sd_label', 'card_status', 'camera_number', 'current_event_id', 'last_seen_at'], array_keys($page->json('data.0.cards_of_the_meeting.0')), 'of a card, only what the page shows');
        $this->assertSame(0, $page->json('data.1.cards_of_the_meeting_count'));

        $this->getJson("/api/cameras?event_id={$meeting->id}&status=maintenance")->assertOk()->assertJsonCount(1, 'data')->assertJsonPath('data.0.camera_id', 'CAM-002');
        $this->getJson("/api/cameras?event_id={$meeting->id}&search=sony")->assertOk()->assertJsonCount(0, 'data');

        $stats = $this->getJson("/api/cameras/stats?event_id={$meeting->id}")->assertOk();

        $this->assertSame(3, $stats->json('total'));
        $this->assertSame(2, $stats->json('active'));
        $this->assertSame(1, $stats->json('maintenance'));
        $this->assertSame(1, $stats->json('with_cards'));
        $this->assertSame(2, $stats->json('without_cards'));

        // The meeting in progress when none is named
        $this->getJson('/api/cameras')->assertOk()->assertJsonPath('total', 3);
    }

    public function test_without_a_meeting_there_is_nothing_to_show_and_it_is_said(): void
    {
        $this->actingAsRole('admin');

        $this->getJson('/api/cameras')->assertStatus(409)->assertJsonPath('code', 'NO_ACTIVE_EVENT');
        $this->getJson('/api/cameras/stats')->assertStatus(409)->assertJsonPath('code', 'NO_ACTIVE_EVENT');
    }

    public function test_only_an_administrator_changes_a_camera_and_its_removal_is_recorded(): void
    {
        $meeting = $this->meeting('Nairobi 2026');
        $east = $this->groupOf($meeting, 'East');

        $this->actingAsRole('team-lead');
        $this->postJson('/api/cameras', ['camera_id' => 'CAM-001', 'group_id' => $east->id])->assertForbidden();

        $this->actingAsRole('admin');
        $id = $this->postJson('/api/cameras', ['camera_id' => 'CAM-001', 'group_id' => $east->id])->assertCreated()->json('camera.id');

        $this->putJson("/api/cameras/{$id}", ['status' => 'inactive', 'notes' => 'The mount is loose.'])->assertOk()->assertJsonPath('camera.status', 'inactive');
        $this->deleteJson("/api/cameras/{$id}")->assertOk();
        $this->assertSoftDeleted('cameras', ['id' => $id]);
        $this->assertSame(1, \App\Models\AuditLog::where('action', 'camera_deleted')->count());
    }
}
