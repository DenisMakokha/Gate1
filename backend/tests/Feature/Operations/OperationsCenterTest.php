<?php

namespace Tests\Feature\Operations;

use App\Models\AuditLog;
use App\Models\Backup;
use App\Models\BackupDrive;
use App\Models\CameraSession;
use App\Models\Event;
use App\Models\Group;
use App\Models\Issue;
use App\Models\Media;
use App\Models\SdCard;
use App\Models\User;
use Illuminate\Support\Str;
use Tests\ApiTestCase;
use Tests\Support\MakesClips;

/**
 * What the Operations center reads (03, the operations center): the attention queue, the cards
 * of the meeting, the share on disks and the productivity of the day. Until 30 December 2026
 * the coordinator, to whom the manuals send this page, was refused the first two and the third
 * by routes kept to administrators and group leaders, and the fourth answered a server error
 * for everyone: its peak hours were asked of the database in MySQL's words.
 */
class OperationsCenterTest extends ApiTestCase
{
    use MakesClips;

    private Event $meeting;

    private User $jane;

    protected function setUp(): void
    {
        parent::setUp();

        $this->meeting = $this->meeting(['name' => 'Nairobi 2026']);
        $this->jane = $this->userWithRoles('editor');
    }

    private function disk(string $label): BackupDrive
    {
        return BackupDrive::create([
            'label' => $label, 'hardware_id' => 'USB-'.$label, 'fs_uuid' => 'UUID-'.$label, 'capacity_bytes' => 4000, 'free_bytes' => 3000, 'used_bytes' => 0,
            'status' => BackupDrive::ACTIVE, 'marker_token' => 'token-'.$label, 'marked_at' => now()->subDay(), 'registered_by' => User::factory()->create()->id, 'purpose' => 'primary',
        ]);
    }

    private function card(int $number, ?Event $meeting, string $label, string $status = 'received'): SdCard
    {
        return SdCard::create(['hardware_id' => 'HW-'.Str::random(8), 'sd_label' => $label, 'camera_number' => $number, 'card_status' => $status, 'current_event_id' => $meeting?->id, 'volume_id' => 'V-'.Str::random(6), 'last_seen_at' => now()->subMinutes(20), 'last_editor_id' => $this->jane->id]);
    }

    public function test_the_coordinator_and_a_group_leader_read_the_attention_queue_the_cards_and_the_productivity_as_an_administrator_does(): void
    {
        $this->actingAsRole('team-lead');

        $this->getJson('/api/dashboard/alerts?event_id='.$this->meeting->id)->assertOk()->assertJsonStructure(['summary' => ['total', 'critical', 'warning', 'info'], 'alerts', 'generated_at']);
        $this->getJson('/api/dashboard/sd-card-lifecycle?event_id='.$this->meeting->id)->assertOk()->assertJsonStructure(['summary', 'cards', 'generated_at']);
        $this->getJson('/api/dashboard/time-analytics?event_id='.$this->meeting->id)->assertOk()->assertJsonStructure(['summary', 'editor_efficiency', 'hourly_breakdown', 'peak_hours', 'bottlenecks']);

        $this->actingAsRole('group-leader');

        $this->getJson('/api/dashboard/alerts')->assertOk();
        $this->getJson('/api/dashboard/sd-card-lifecycle')->assertOk();
        $this->getJson('/api/dashboard/time-analytics')->assertOk();

        $this->actingAsRole('editor');

        $this->getJson('/api/dashboard/alerts')->assertForbidden();
        $this->getJson('/api/dashboard/sd-card-lifecycle')->assertForbidden();
        $this->getJson('/api/dashboard/time-analytics')->assertForbidden();
    }

    public function test_the_queue_is_of_the_meeting_so_a_clip_deleted_in_another_meeting_is_not_in_it(): void
    {
        $this->actingAsRole('team-lead');
        $other = $this->meeting(['name' => 'Kisumu 2026']);
        $here = $this->clip($this->meeting, $this->jane);
        $there = $this->clip($other, $this->jane);
        AuditLog::log('media.deleted_locally', $this->jane, 'Media', $here->id);
        AuditLog::log('media.deleted_locally', $this->jane, 'Media', $there->id);

        $answer = $this->getJson('/api/dashboard/alerts?event_id='.$this->meeting->id)->assertOk();

        $this->assertSame(['deletion'], $answer->json('alerts.*.type'), 'the clip of this meeting only');
        $this->assertSame(1, $answer->json('summary.total'));
    }

    public function test_a_group_leader_reads_the_queue_and_the_cards_of_their_own_editors_and_no_other_groups(): void
    {
        $rose = $this->userWithRoles('group-leader');
        $east = Group::create(['group_code' => 'GRP-'.Str::random(6), 'name' => 'East', 'event_id' => $this->meeting->id, 'is_active' => true, 'leader_id' => $rose->id]);
        $west = Group::create(['group_code' => 'GRP-'.Str::random(6), 'name' => 'West', 'event_id' => $this->meeting->id, 'is_active' => true]);
        $this->jane->groups()->attach($east->id);
        $mary = $this->userWithRoles('editor');
        $mary->groups()->attach($west->id);
        $this->card(1, $this->meeting, 'SD-014');
        $this->card(2, $this->meeting, 'SD-015')->forceFill(['last_editor_id' => $mary->id])->save();
        $myClip = $this->clip($this->meeting, $this->jane);
        $theirClip = $this->clip($this->meeting, $mary);
        Issue::create(['issue_id' => 'ISS-1', 'media_id' => $myClip->id, 'reported_by' => $this->jane->id, 'type' => 'no_audio', 'severity' => 'critical', 'status' => 'open', 'description' => 'No sound']);
        Issue::create(['issue_id' => 'ISS-2', 'media_id' => $theirClip->id, 'reported_by' => $mary->id, 'type' => 'no_audio', 'severity' => 'critical', 'status' => 'open', 'description' => 'No sound']);

        $this->actingAs($rose, 'api');

        $cards = $this->getJson('/api/dashboard/sd-card-lifecycle?event_id='.$this->meeting->id)->assertOk();

        $this->assertSame(['SD-014'], $cards->json('cards.*.sd_label'), 'the cards their own editors had, not the other group\'s');

        $queue = $this->getJson('/api/dashboard/alerts?event_id='.$this->meeting->id)->assertOk();

        $this->assertSame(['critical_issue'], $queue->json('alerts.*.type'), 'the issue on their own editor\'s clip, not the other group\'s');
    }

    public function test_the_productivity_answers_on_this_database_with_the_peak_hours_of_the_week(): void
    {
        $this->actingAsRole('admin');
        // The timestamps are the model's to set, so they are set after the making
        $this->clip($this->meeting, $this->jane)->forceFill(['created_at' => now()->setTime(9, 10)])->save();
        $this->clip($this->meeting, $this->jane)->forceFill(['created_at' => now()->setTime(9, 40)])->save();
        $this->clip($this->meeting, $this->jane)->forceFill(['created_at' => now()->setTime(14, 5)])->save();

        $answer = $this->getJson('/api/dashboard/time-analytics?event_id='.$this->meeting->id)->assertOk();

        $this->assertSame('09:00', $answer->json('peak_hours.0.hour'), 'the hour with the most clips of the week first');
        $this->assertSame(12, count($answer->json('hourly_breakdown')), 'the last twelve hours, one line each');
        $this->assertSame(3, $answer->json('summary.total_files_24h'));
    }

    public function test_the_cards_are_the_meetings_and_say_how_each_stands(): void
    {
        $this->actingAsRole('team-lead');
        $other = $this->meeting(['name' => 'Kisumu 2026']);
        $this->card(1, $this->meeting, 'SD-014', 'copying');
        $this->card(2, $this->meeting, 'SD-015', 'cleared');
        $this->card(1, $other, 'SD-777');
        $this->card(3, null, 'SD-888');
        // A card taken out early once in three copies is one to look at
        $worn = $this->card(4, $this->meeting, 'SD-016', 'received');

        foreach (['early_confirmed', 'safe', 'safe'] as $i => $decision) {
            CameraSession::create(['session_id' => 'S-'.$i, 'event_id' => $this->meeting->id, 'sd_card_id' => $worn->id, 'camera_number' => 4, 'editor_id' => $this->jane->id, 'device_id' => 'D-1', 'status' => 'completed', 'removal_decision' => $decision, 'started_at' => now()->subHour(), 'ended_at' => now()->subMinutes(30)]);
        }

        $answer = $this->getJson('/api/dashboard/sd-card-lifecycle?event_id='.$this->meeting->id)->assertOk();

        $this->assertSame(['SD-014', 'SD-015', 'SD-016'], $answer->json('cards.*.sd_label'), 'only the meeting\'s cards, by their name');
        $this->assertSame('copying', $answer->json('cards.0.card_status'));
        $this->assertSame($this->jane->name, $answer->json('cards.0.last_editor'), 'who had it last');
        $this->assertNotNull($answer->json('cards.0.last_seen_at'));
        $this->assertSame(3, $answer->json('cards.2.total_sessions'));
        $this->assertSame(66.7, $answer->json('cards.2.reliability_score'), 'a card taken out early once in three copies');
        $this->assertSame(1, $answer->json('summary.problematic'));
        $this->assertSame(3, $answer->json('summary.total_cards'));
    }

    public function test_the_share_on_disks_is_counted_as_the_backup_page_counts_it_and_is_read_by_whoever_looks_after_the_meeting(): void
    {
        $clip = $this->clip($this->meeting, $this->jane, ['tag_status' => Media::TAG_TAGGED]);
        $disk = $this->disk('A1');
        Backup::create(['media_id' => $clip->id, 'backup_drive_id' => $disk->id, 'backed_up_by' => $this->jane->id, 'backup_path' => 'Gate 1/C0001.MP4', 'checksum' => hash('sha256', 'a'), 'is_verified' => true, 'verified_at' => now(), 'bytes' => 1000]);

        // Whoever looks after the meeting has the numbers and not the disks; the rule of the count is BackupCoverageTest's
        $this->actingAsRole('team-lead');

        $answer = $this->getJson('/api/backup/coverage?event_id='.$this->meeting->id)->assertOk();

        $this->assertSame(['clips' => 1, 'on_disk' => 1, 'not_yet' => 0, 'percent' => 100], $answer->json('team'));
        $this->assertNull($answer->json('disks'), 'the numbers are the coordinator\'s to read; the disks are not');

        $this->actingAsRole('backup');

        $this->getJson('/api/backup/coverage?event_id='.$this->meeting->id)->assertOk()->assertJsonCount(1, 'disks');

        $this->actingAsRole('admin');

        $this->getJson('/api/backup/coverage?event_id='.$this->meeting->id)->assertOk()->assertJsonPath('disks.0.label', 'A1')->assertJsonPath('disks.0.state', 'in_service')->assertJsonPath('disks.0.clips', 1);

        $this->actingAsRole('editor');

        $this->getJson('/api/backup/coverage')->assertForbidden();
    }
}
