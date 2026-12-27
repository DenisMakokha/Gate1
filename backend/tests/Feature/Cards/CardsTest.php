<?php

namespace Tests\Feature\Cards;

use App\Models\Agent;
use App\Models\AuditLog;
use App\Models\CameraSession;
use App\Models\CustodyEvent;
use App\Models\Event;
use App\Models\SdCard;
use App\Models\User;
use Illuminate\Support\Str;
use Tests\ApiTestCase;

/**
 * How an editor's computer recognises a card, names it, and says where it went.
 * docs/upgrade/03-api.md, section 3.
 */
class CardsTest extends ApiTestCase
{
    private User $editor;

    private Agent $device;

    protected function setUp(): void
    {
        parent::setUp();

        $this->editor = $this->actingAsRole('editor');
        $this->device = $this->enrolledDevice($this->editor);
        $this->withHeader('X-Agent-Id', $this->device->agent_id);

        Event::create(['name' => 'Meeting', 'code' => '2027-01-NAIROBI', 'start_date' => today(), 'created_by' => $this->editor->id, 'status' => 'active']);
    }

    public function test_a_card_nobody_has_named_is_unknown_and_nothing_is_written(): void
    {
        $this->postJson('/api/agent/cards/seen', $this->seen('4E3A-1B2C:63986471936', 'SD-014'))
            ->assertOk()
            ->assertJsonPath('status', 'unknown')
            ->assertJsonPath('card', null)
            ->assertJsonPath('relink_candidate', null)
            ->assertJsonPath('open_session', null);

        $this->assertSame(0, SdCard::count());
        $this->assertSame(0, CustodyEvent::count());
    }

    public function test_a_card_is_named_once_and_known_from_then_on_by_its_volume(): void
    {
        $this->postJson('/api/agent/cards', ['label' => 'SD-014', 'volume_id' => '4E3A-1B2C:63986471936', 'capacity_bytes' => 63986471936])
            ->assertCreated()
            ->assertJsonPath('card.label', 'SD-014')
            ->assertJsonPath('card.card_status', SdCard::REGISTERED)
            ->assertJsonPath('card.camera_number', 14, 'The camera is read from the label.');

        $card = SdCard::firstOrFail();

        $this->assertSame('4E3A-1B2C:63986471936', $card->volume_id);
        $this->assertSame($this->editor->id, (int) $card->last_editor_id);
        $this->assertSame(['registered'], $card->custodyEvents()->pluck('type')->all());
        $this->assertSame(1, AuditLog::where('action', 'card.register')->where('target_id', $card->id)->count());

        // Seen on another computer, by another letter: the same card
        $this->postJson('/api/agent/cards/seen', $this->seen('4E3A-1B2C:63986471936', 'sd-014', 'F:'))
            ->assertOk()
            ->assertJsonPath('status', 'known')
            ->assertJsonPath('card.id', $card->id)
            ->assertJsonPath('card.card_status', SdCard::RECEIVED, 'A card that comes to a computer is received.');

        $card->refresh();

        $this->assertSame($this->device->id, $card->last_agent_id);
        $this->assertNotNull($card->last_seen_at);
        $this->assertSame(Event::first()->id, $card->current_event_id, 'The card is where the meeting is.');
        $this->assertSame(['registered', 'received'], $card->custodyEvents()->pluck('type')->all());

        // Asked again while it sits there: said once
        $this->postJson('/api/agent/cards/seen', $this->seen('4E3A-1B2C:63986471936'));
        $this->assertSame(['registered', 'received'], $card->custodyEvents()->pluck('type')->all());
    }

    public function test_a_label_is_unique_whatever_its_case(): void
    {
        $this->postJson('/api/agent/cards', ['label' => 'SD-014'])->assertCreated();

        $this->postJson('/api/agent/cards', ['label' => ' sd-014 '])
            ->assertStatus(409)
            ->assertJsonPath('error', 'label_taken');

        $this->assertSame(1, SdCard::count());
    }

    public function test_a_volume_that_is_already_a_card_cannot_be_named_again(): void
    {
        $this->postJson('/api/agent/cards', ['label' => 'SD-014', 'volume_id' => 'V-1'])->assertCreated();

        $this->postJson('/api/agent/cards', ['label' => 'SD-099', 'volume_id' => 'V-1'])
            ->assertStatus(409)
            ->assertJsonPath('error', 'volume_taken');
    }

    public function test_a_card_whose_label_is_on_another_volume_is_asked_about(): void
    {
        $card = $this->card(['sd_label' => 'SD-014', 'volume_id' => 'V-OLD']);

        $this->postJson('/api/agent/cards/seen', $this->seen('V-NEW', 'SD-014'))
            ->assertOk()
            ->assertJsonPath('status', 'relink_suggested')
            ->assertJsonPath('card', null)
            ->assertJsonPath('relink_candidate.id', $card->id)
            ->assertJsonPath('relink_candidate.label', 'SD-014');

        $this->assertSame('V-OLD', $card->fresh()->volume_id, 'Nothing is joined before the person says so.');
        $this->assertSame(0, CustodyEvent::count());
    }

    public function test_relinking_joins_the_label_to_the_new_volume_and_remembers_the_old_one(): void
    {
        $card = $this->card(['sd_label' => 'SD-014', 'volume_id' => 'V-OLD', 'card_status' => SdCard::CLEARED]);
        $other = $this->card(['sd_label' => 'SD-007', 'volume_id' => 'V-007']);

        $this->postJson("/api/agent/cards/{$card->id}/relink", ['volume_id' => 'V-NEW', 'capacity_bytes' => 1000])
            ->assertOk()
            ->assertJsonPath('card.volume_id', 'V-NEW')
            ->assertJsonPath('card.card_status', SdCard::RELINKED)
            ->assertJsonPath('changed', true);

        $this->assertSame('V-NEW', $card->fresh()->volume_id);
        $this->assertSame(['relinked'], $card->custodyEvents()->pluck('type')->all());
        $this->assertSame(['from' => 'V-OLD', 'to' => 'V-NEW'], $card->custodyEvents()->first()->metadata);
        $this->assertSame(1, AuditLog::where('action', 'card.relink')->where('target_id', $card->id)->count());

        // The old volume is nobody's now: a card formatted again leaves its old self behind
        $this->postJson('/api/agent/cards/seen', $this->seen('V-OLD', 'SD-014'))
            ->assertJsonPath('status', 'relink_suggested');

        // A volume that is another card is not taken
        $this->postJson("/api/agent/cards/{$card->id}/relink", ['volume_id' => 'V-007'])
            ->assertStatus(409)
            ->assertJsonPath('error', 'volume_taken');
        $this->assertSame('V-007', $other->fresh()->volume_id);
    }

    public function test_a_card_a_copy_is_under_way_on_is_not_relinked(): void
    {
        $card = $this->card(['sd_label' => 'SD-014', 'volume_id' => 'V-OLD']);
        $this->sessionOn($card);

        $this->postJson("/api/agent/cards/{$card->id}/relink", ['volume_id' => 'V-NEW'])
            ->assertStatus(409)
            ->assertJsonPath('error', 'card_in_use');
    }

    public function test_a_card_with_a_copy_under_way_is_not_said_to_arrive_again(): void
    {
        $card = $this->card(['sd_label' => 'SD-014', 'volume_id' => 'V-1', 'card_status' => SdCard::COPYING]);
        $session = $this->sessionOn($card);

        $this->postJson('/api/agent/cards/seen', $this->seen('V-1'))
            ->assertOk()
            ->assertJsonPath('status', 'known')
            ->assertJsonPath('open_session.session_id', $session->session_id)
            ->assertJsonPath('open_session.state', CameraSession::STATE_ACTIVE);

        $this->assertSame(0, CustodyEvent::count());
        $this->assertSame(SdCard::COPYING, $card->fresh()->card_status);
    }

    public function test_a_card_whose_copies_are_made_stays_copied_when_it_is_seen_again(): void
    {
        $card = $this->card(['sd_label' => 'SD-014', 'volume_id' => 'V-1', 'card_status' => SdCard::COPIED]);

        $this->postJson('/api/agent/cards/seen', $this->seen('V-1'))->assertJsonPath('card.card_status', SdCard::COPIED);

        // Its arrival is still a move of the card, and is written down
        $this->assertSame(['received'], $card->custodyEvents()->pluck('type')->all());
        $this->assertSame(SdCard::COPIED, $card->fresh()->card_status, 'What is on it has not changed.');
    }

    public function test_a_computer_says_when_a_card_is_taken_out_and_when_it_is_lost(): void
    {
        $card = $this->card(['sd_label' => 'SD-014', 'volume_id' => 'V-1', 'card_status' => SdCard::COPIED]);

        $this->postJson("/api/agent/cards/{$card->id}/custody", ['type' => 'removed', 'mount' => 'E:'])
            ->assertOk()
            ->assertJsonPath('card.card_status', SdCard::REMOVED);

        $this->postJson("/api/agent/cards/{$card->id}/custody", ['type' => 'lost', 'note' => 'Left in camera 4 overnight'])
            ->assertOk()
            ->assertJsonPath('card.card_status', SdCard::LOST);

        $this->assertSame(['removed', 'lost'], $card->custodyEvents()->pluck('type')->all());
        $this->assertSame(['mount' => 'E:'], $card->custodyEvents()->first()->metadata);
        $this->assertSame(1, AuditLog::where('action', 'card.lost')->count());

        // What the server writes itself, a computer cannot say
        $this->postJson("/api/agent/cards/{$card->id}/custody", ['type' => 'cleared'])->assertStatus(422);
    }

    public function test_a_card_that_cannot_be_read_is_kept_apart_with_what_was_seen(): void
    {
        $card = $this->card(['sd_label' => 'SD-014', 'volume_id' => 'V-1']);

        $this->postJson("/api/agent/cards/{$card->id}/quarantine", ['symptoms' => 'Reads 4 KB then EIO', 'error_code' => 'EIO', 'mount' => 'E:'])
            ->assertOk()
            ->assertJsonPath('card.card_status', SdCard::QUARANTINED);

        $this->assertSame(SdCard::QUARANTINED, $card->fresh()->card_status);
        $this->assertSame(['quarantined'], $card->custodyEvents()->pluck('type')->all());
        $this->assertSame('EIO', $card->custodyEvents()->first()->metadata['error_code']);
        $this->assertSame(1, AuditLog::where('action', 'card.quarantine')->count());

        // And received like any other card once it can be read again
        $this->postJson('/api/agent/cards/seen', $this->seen('V-1'))->assertJsonPath('card.card_status', SdCard::RECEIVED);
    }

    public function test_a_quarantine_says_what_was_seen(): void
    {
        $card = $this->card(['sd_label' => 'SD-014']);

        $this->postJson("/api/agent/cards/{$card->id}/quarantine", [])->assertStatus(422);
    }

    public function test_an_unknown_card_is_not_found(): void
    {
        $this->postJson('/api/agent/cards/9999/custody', ['type' => 'removed'])->assertNotFound();
    }

    public function test_cards_are_met_by_a_device_that_may_in(): void
    {
        $this->withHeader('X-Agent-Id', 'EDT-NOPE')->postJson('/api/agent/cards/seen', $this->seen('V-1'))
            ->assertStatus(403)
            ->assertJsonPath('error', 'device_not_recognised');

        $this->device->update(['enrollment_state' => Agent::ENROLLMENT_PENDING]);

        $this->withHeader('X-Agent-Id', $this->device->agent_id)->postJson('/api/agent/cards', ['label' => 'SD-014'])
            ->assertStatus(403)
            ->assertJsonPath('error', 'device_pending');

        $this->assertSame(0, SdCard::count());
    }

    private function seen(string $volumeId, ?string $label = null, string $mount = 'E:'): array
    {
        return array_filter([
            'volume_id' => $volumeId,
            'label' => $label,
            'capacity_bytes' => 63986471936,
            'free_bytes' => 12000000000,
            'mount' => $mount,
            'filesystem' => 'exfat',
        ], fn ($value) => $value !== null);
    }

    private function card(array $attributes): SdCard
    {
        return SdCard::create($attributes + [
            'hardware_id' => 'HW-'.Str::random(10),
            'sd_label' => 'SD-000',
            'camera_number' => 0,
            'card_status' => SdCard::REGISTERED,
        ]);
    }

    /** A copy under way on a card, as the ingest of 03 section 4 leaves it */
    private function sessionOn(SdCard $card): CameraSession
    {
        return CameraSession::create([
            'session_id' => 'SES-'.Str::random(6),
            'sd_card_id' => $card->id,
            'camera_number' => $card->camera_number,
            'editor_id' => $this->editor->id,
            'device_id' => $this->device->id,
            'event_id' => Event::first()->id,
            'started_at' => now(),
            'state' => CameraSession::STATE_ACTIVE,
        ]);
    }

    private function enrolledDevice(User $owner): Agent
    {
        return Agent::create([
            'agent_id' => 'EDT-'.Str::random(6),
            'user_id' => $owner->id,
            'device_id' => 'DEVICE-'.Str::random(6),
            'token' => Str::random(64),
            'enrollment_state' => Agent::ENROLLMENT_APPROVED,
        ]);
    }
}
