<?php

namespace Tests\Feature\Sessions;

use App\Models\CameraSession;
use App\Models\Event;
use App\Models\SdCard;
use App\Models\User;
use Illuminate\Support\Str;
use Tests\ApiTestCase;

class SessionAccessTest extends ApiTestCase
{
    public function test_an_editor_cannot_see_or_change_another_editors_session(): void
    {
        $event = $this->createEvent();
        $otherEditor = User::factory()->create();
        $foreignSession = $this->createSession($event, $this->createCard(), $otherEditor);

        $this->actingAsRole('editor');

        $this->getJson("/api/session/{$foreignSession->session_id}")->assertNotFound();
        $this->putJson("/api/session/{$foreignSession->session_id}/progress", [
            'files_copied' => 5,
            'files_pending' => 0,
        ])->assertNotFound();
        $this->postJson("/api/session/{$foreignSession->session_id}/end", [
            'removal_decision' => 'safe',
            'files_copied' => 5,
            'files_pending' => 0,
        ])->assertNotFound();

        $this->assertSame('active', $foreignSession->fresh()->status);
        $this->assertSame(0, $foreignSession->fresh()->files_copied);
    }

    public function test_an_editor_works_with_their_own_session(): void
    {
        $event = $this->createEvent();
        $editor = $this->actingAsRole('editor');
        $session = $this->createSession($event, $this->createCard(), $editor);

        $this->getJson("/api/session/{$session->session_id}")->assertOk()->assertJsonPath('session.session_id', $session->session_id);

        $this->putJson("/api/session/{$session->session_id}/progress", [
            'files_copied' => 3,
            'files_pending' => 7,
        ])->assertOk();

        $this->postJson("/api/session/{$session->session_id}/end", [
            'removal_decision' => 'safe',
            'files_copied' => 10,
            'files_pending' => 0,
        ])->assertOk()->assertJsonPath('status', 'completed');

        $this->assertSame('completed', $session->fresh()->status);
    }

    public function test_staff_who_run_the_meeting_may_look_at_any_session(): void
    {
        $event = $this->createEvent();
        $foreignSession = $this->createSession($event, $this->createCard(), User::factory()->create());

        $this->actingAsRole('team-lead');

        $this->getJson("/api/session/{$foreignSession->session_id}")->assertOk();

        $this->actingAsRole('admin');

        $this->getJson("/api/session/{$foreignSession->session_id}")->assertOk();
    }

    public function test_roles_other_than_editors_cannot_report_session_progress(): void
    {
        $event = $this->createEvent();
        $session = $this->createSession($event, $this->createCard(), User::factory()->create());

        $this->actingAsRole('qa');

        $this->putJson("/api/session/{$session->session_id}/progress", [
            'files_copied' => 3,
            'files_pending' => 7,
        ])->assertStatus(403);
    }

    public function test_a_card_being_copied_by_another_editor_is_refused_without_details(): void
    {
        $event = $this->createEvent();
        $card = $this->createCard();
        $foreignSession = $this->createSession($event, $card, User::factory()->create());

        $this->actingAsRole('editor');

        $response = $this->postJson('/api/session/start', [
            'event_id' => $event->id,
            'sd_card_id' => $card->id,
            'camera_number' => 1,
            'device_id' => 'OTHER-DEVICE',
            'files_detected' => 2,
            'total_size_bytes' => 1000,
        ]);

        $response->assertStatus(409)->assertJsonPath('error', 'sd_card_in_use');
        $this->assertArrayNotHasKey('session', $response->json());
        $this->assertSame(1, CameraSession::count());
    }

    public function test_the_editor_who_owns_the_active_session_gets_it_back(): void
    {
        $event = $this->createEvent();
        $card = $this->createCard();
        $editor = $this->actingAsRole('editor');
        $session = $this->createSession($event, $card, $editor, ['files_detected' => 4, 'files_copied' => 1]);

        $this->postJson('/api/session/start', [
            'event_id' => $event->id,
            'sd_card_id' => $card->id,
            'camera_number' => 1,
            'device_id' => 'MY-DEVICE',
            'files_detected' => 4,
            'total_size_bytes' => 1000,
        ])
            ->assertOk()
            ->assertJsonPath('status', 'existing')
            ->assertJsonPath('session.session_id', $session->session_id);
    }

    private function createEvent(): Event
    {
        return Event::create([
            'name' => 'Test meeting',
            'code' => 'TEST-' . Str::random(6),
            'start_date' => today(),
            'status' => 'active',
            'created_by' => User::factory()->create()->id,
        ]);
    }

    private function createCard(): SdCard
    {
        return SdCard::create([
            'hardware_id' => 'HW-' . Str::random(10),
            'sd_label' => 'SD-TEST',
            'camera_number' => 1,
        ]);
    }

    private function createSession(Event $event, SdCard $card, User $editor, array $attributes = []): CameraSession
    {
        return CameraSession::create(array_merge([
            'session_id' => 'SESS-' . Str::random(10),
            'event_id' => $event->id,
            'sd_card_id' => $card->id,
            'camera_number' => 1,
            'editor_id' => $editor->id,
            'device_id' => 'DEVICE-' . Str::random(6),
            'files_detected' => 10,
            'total_size_bytes' => 10000,
            'files_copied' => 0,
            'files_pending' => 10,
            'status' => 'active',
            'started_at' => now(),
        ], $attributes));
    }
}
