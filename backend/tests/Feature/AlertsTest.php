<?php

namespace Tests\Feature;

use App\Models\AuditLog;
use App\Models\CustodyEvent;
use App\Models\DeviceMediaCopy;
use App\Models\Event;
use App\Models\Media;
use App\Models\Notification;
use App\Models\SdCard;
use App\Models\SystemSetting;
use App\Models\User;
use Illuminate\Support\Facades\Cache;
use Tests\ApiTestCase;
use Tests\Support\MakesClips;
use Tests\Support\SeedsOversight;

/**
 * The alerts of live oversight (docs/upgrade/05-oversight.md, section 5): told once to the people
 * who act on them, raised a level when still true, closed when no longer true.
 */
class AlertsTest extends ApiTestCase
{
    use MakesClips, SeedsOversight;

    private Event $event;

    private array $people;

    private User $coordinator;

    private User $admin;

    protected function setUp(): void
    {
        parent::setUp();

        Cache::flush();
        $owner = User::factory()->create();
        $this->event = Event::create(['name' => 'Nairobi 2027', 'code' => 'NAIROBI-2027', 'start_date' => today(), 'end_date' => today()->addWeek(), 'created_by' => $owner->id, 'status' => 'active']);
        $this->people = $this->seedBoard($this->event);
        $this->coordinator = $this->person('team-lead', 'Coordinator');
        $this->admin = $this->person('admin', 'Administrator');
    }

    private function runAlerts(): array
    {
        $this->artisan('gate1:alerts', ['--event' => $this->event->id])->assertSuccessful();
        Cache::flush();

        return Notification::all()->groupBy('type')->map->count()->all();
    }

    private function told(string $type, ?User $to = null)
    {
        return Notification::where('type', $type)->when($to, fn ($q) => $q->where('user_id', $to->id))->orderBy('id');
    }

    public function test_a_card_overdue_is_told_once_to_its_group_leader_and_not_to_the_coordinator(): void
    {
        $this->runAlerts();

        $this->assertSame(1, $this->told('card_overdue', $this->people['leaderEast'])->count());
        $this->assertSame(0, $this->told('card_overdue', $this->people['leaderWest'])->count(), 'not the leader of another group');
        $this->assertSame(0, $this->told('card_overdue', $this->coordinator)->count());

        $note = $this->told('card_overdue')->first();

        $this->assertSame('warning', $note->severity);
        $this->assertSame('Card overdue', $note->title);
        $this->assertStringContainsString('SD-014', $note->body);
        $this->assertSame('card:SD-014', $note->data['key']);
        $this->assertTrue($note->data['alert']);

        // A minute later the same thing is true: nothing is told again
        $this->runAlerts();
        $this->assertSame(1, $this->told('card_overdue')->count());
    }

    public function test_a_warning_still_true_after_the_sla_is_raised_a_level_and_the_coordinator_told_once(): void
    {
        SystemSetting::set('escalation.sla_minutes', 30, 'integer', 'oversight');

        $this->runAlerts();
        // The first telling was half an hour ago
        Notification::where('type', 'card_overdue')->update(['created_at' => now()->subMinutes(31)]);

        $this->runAlerts();

        $raised = $this->told('card_overdue', $this->coordinator);

        $this->assertSame(1, $raised->count());
        $this->assertSame('critical', $raised->first()->severity);
        $this->assertSame('Card overdue — still true after 30 minutes', $raised->first()->title);
        $this->assertTrue($raised->first()->data['escalated']);
        $this->assertDatabaseHas('audit_logs', ['action' => 'oversight.alert_escalated']);

        // Raised once, not every minute
        $this->runAlerts();
        $this->assertSame(1, $this->told('card_overdue', $this->coordinator)->count());
        $this->assertSame(1, AuditLog::where('action', 'oversight.alert_escalated')->count());
    }

    public function test_a_card_very_overdue_is_critical_and_reaches_the_coordinator_at_once(): void
    {
        CustodyEvent::where('sd_card_id', $this->people['sd014']->id)->update(['created_at' => now()->subMinutes(45)]);
        Cache::flush();

        $this->runAlerts();

        $this->assertSame('critical', $this->told('card_very_overdue', $this->people['leaderEast'])->first()?->severity);
        $this->assertSame(1, $this->told('card_very_overdue', $this->coordinator)->count());
        $this->assertSame(0, $this->told('card_overdue')->count());
    }

    public function test_what_stops_being_true_is_closed_and_told_again_when_it_returns(): void
    {
        $this->runAlerts();
        $this->assertSame(1, $this->told('card_overdue')->count());

        // The card goes back to the camera desk
        CustodyEvent::create(['sd_card_id' => $this->people['sd014']->id, 'event_id' => $this->event->id, 'user_id' => $this->people['jane']->id, 'type' => CustodyEvent::REMOVED, 'files_count' => 1]);
        $this->people['sd014']->update(['card_status' => SdCard::REMOVED]);
        Cache::flush();

        $this->runAlerts();

        $note = $this->told('card_overdue')->first();

        $this->assertNotNull($note->data['closed_at'], 'closed once the camera has its card');

        // And is taken again, and kept again
        CustodyEvent::create(['sd_card_id' => $this->people['sd014']->id, 'event_id' => $this->event->id, 'user_id' => $this->people['jane']->id, 'type' => CustodyEvent::RECEIVED, 'files_count' => 1, 'created_at' => now()->subMinutes(30)]);
        CustodyEvent::create(['sd_card_id' => $this->people['sd014']->id, 'event_id' => $this->event->id, 'user_id' => $this->people['jane']->id, 'type' => CustodyEvent::COPY_COMPLETED, 'files_count' => 1, 'created_at' => now()->subMinutes(20)]);
        $this->people['sd014']->update(['card_status' => SdCard::COPIED]);
        Cache::flush();

        $this->runAlerts();

        $this->assertSame(2, $this->told('card_overdue', $this->people['leaderEast'])->count(), 'told again as something new');
    }

    public function test_a_clip_deleted_locally_is_critical_and_reaches_the_leader_and_the_coordinator(): void
    {
        $lost = $this->aClip($this->event, $this->people['peter'], ['tag_status' => Media::TAG_TAGGED, 'storage_state' => Media::STORAGE_FAILED]);
        $device = $this->deviceWith($this->people['peter']);
        DeviceMediaCopy::create(['media_id' => $lost->id, 'agent_id' => $device->id, 'event_id' => $this->event->id, 'editor_id' => $this->people['peter']->id, 'path' => '/x.mp4', 'size_bytes' => 1000, 'state' => DeviceMediaCopy::DELETED_BY_USER]);
        Cache::flush();

        $this->runAlerts();

        $this->assertSame(1, $this->told('deleted_locally', $this->people['leaderEast'])->count());
        $this->assertSame(1, $this->told('deleted_locally', $this->coordinator)->count());
        $this->assertSame('critical', $this->told('deleted_locally')->first()->severity);
        $this->assertSame(0, $this->told('deleted_locally', $this->admin)->count(), 'an administrator sees it on the board; the alert is for those who act');
    }

    public function test_device_risks_go_to_the_right_people(): void
    {
        $this->runAlerts();

        // No lock: the administrators. A hard disk: the editor and their leader. Low space: the editor and their leader, as a warning.
        $this->assertSame([$this->admin->id], $this->told('no_encryption')->pluck('user_id')->all());
        $this->assertEqualsCanonicalizing([$this->people['peter']->id, $this->people['leaderEast']->id], $this->told('hard_disk')->pluck('user_id')->all());
        $this->assertEqualsCanonicalizing([$this->people['peter']->id, $this->people['leaderEast']->id], $this->told('low_disk')->pluck('user_id')->all());
        $this->assertSame('info', $this->told('hard_disk')->first()->severity);
        $this->assertSame('warning', $this->told('low_disk')->first()->severity);
    }

    public function test_the_leader_is_told_of_stuck_syncs_failed_copies_and_an_editor_away_with_clips_to_name(): void
    {
        $this->runAlerts();

        $leader = $this->people['leaderEast'];

        $this->assertSame(1, $this->told('sync_stuck', $leader)->count());
        $this->assertSame(1, $this->told('copy_problem', $leader)->count());
        $this->assertSame(1, $this->told('offline_with_undecided', $leader)->count());
        $this->assertSame('info', $this->told('offline_with_undecided')->first()->severity);
        $this->assertSame(0, $this->told('sync_stuck', $this->coordinator)->count(), 'a failure of five minutes is not stuck, and a stuck one is the leader\'s first');
    }

    public function test_on_the_last_day_from_the_set_hour_an_editor_with_clips_to_name_is_told_with_their_leader(): void
    {
        $this->event->update(['end_date' => today()]);
        SystemSetting::set('oversight.close_warning_time', '00:00', 'string', 'oversight');
        Cache::flush();

        $this->runAlerts();

        $jane = $this->told('undecided_near_close', $this->people['jane']);

        $this->assertSame(1, $jane->count());
        $this->assertStringContainsString('2 clip(s) of Jane W. still have no name', $jane->first()->body);
        $this->assertSame(2, $this->told('undecided_near_close', $this->people['leaderEast'])->count(), 'one for each of the leader’s editors with clips to name');
        $this->assertSame(0, $this->told('undecided_near_close', $this->people['mary'])->count(), 'Mary has nothing to name');
    }

    public function test_a_preview_backlog_is_told_to_the_administrators(): void
    {
        for ($at = 0; $at < 201; $at++) {
            $this->aClip($this->event, $this->people['mary'], ['tag_status' => Media::TAG_TAGGED, 'storage_state' => Media::STORAGE_STORED, 'proxy_state' => Media::PROXY_PENDING]);
        }

        Cache::flush();
        $this->runAlerts();

        $this->assertSame(1, $this->told('preview_backlog', $this->admin)->count());
        $this->assertSame(0, $this->told('preview_backlog', $this->coordinator)->count());
    }

    public function test_a_person_sees_their_alerts_through_the_notifications_endpoint(): void
    {
        $this->runAlerts();

        $this->actingAs($this->people['leaderEast'], 'api');
        $answer = $this->getJson('/api/notifications');

        $answer->assertStatus(200);
        $this->assertSame(6, $answer->json('unread'), 'the card, the stuck sync, the failed copy, the editor away, and the two risks of Peter’s computer');
        // Unread first, then the most severe, then the newest: the four warnings before the two notes, and among equals the one made last first
        $this->assertSame(['low_disk', 'copy_problem', 'sync_stuck', 'card_overdue', 'hard_disk', 'offline_with_undecided'], array_column($answer->json('notifications'), 'type'));
        $this->assertSame(['warning', 'warning', 'warning', 'warning', 'info', 'info'], array_column($answer->json('notifications'), 'severity'));
        $this->assertSame('card:SD-014', collect($answer->json('notifications'))->firstWhere('type', 'card_overdue')['data']['key']);
    }
}
