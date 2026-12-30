<?php

namespace Tests\Feature\Reports;

use App\Models\Backup;
use App\Models\BackupDrive;
use App\Models\CameraSession;
use App\Models\Event;
use App\Models\Group;
use App\Models\HealingCase;
use App\Models\Issue;
use App\Models\Media;
use App\Models\SdCard;
use App\Models\User;
use Carbon\Carbon;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use Tests\ApiTestCase;
use Tests\Support\MakesClips;

/**
 * The Reports page (03, the reports): what each person may read and take, the day in numbers,
 * the meeting in numbers and the downloads. Until 30 December 2026 the day and the meeting
 * answered a server error on this database, two downloads asked the models for relations they do
 * not have, and the issues download ignored the meeting.
 */
class ReportsTest extends ApiTestCase
{
    use MakesClips;

    private const DAY = '2026-12-30';

    private Event $meeting;

    private User $jane;

    protected function setUp(): void
    {
        parent::setUp();

        Carbon::setTestNow(Carbon::parse(self::DAY.' 12:00:00'));
        $this->meeting = $this->meeting(['name' => 'Nairobi 2026', 'code' => 'EVT-2026-000001']);
        $this->jane = $this->userWithRoles('editor');
        $this->jane->update(['name' => 'Jane Doe']);
    }

    protected function tearDown(): void
    {
        Carbon::setTestNow();

        parent::tearDown();
    }

    private function disk(string $label): BackupDrive
    {
        return BackupDrive::create([
            'label' => $label, 'hardware_id' => 'USB-'.$label, 'fs_uuid' => 'UUID-'.$label, 'capacity_bytes' => 4000, 'free_bytes' => 3000, 'used_bytes' => 0,
            'status' => BackupDrive::ACTIVE, 'marker_token' => 'token-'.$label, 'marked_at' => now()->subDay(), 'registered_by' => User::factory()->create()->id, 'purpose' => 'primary',
        ]);
    }

    private function card(Event $meeting): SdCard
    {
        return SdCard::create(['hardware_id' => 'HW-'.Str::random(8), 'sd_label' => 'SD-'.Str::upper(Str::random(3)), 'camera_number' => 1, 'card_status' => 'received', 'current_event_id' => $meeting->id, 'volume_id' => 'V-'.Str::random(6), 'last_seen_at' => now(), 'last_editor_id' => $this->jane->id]);
    }

    private function copyFrom(User $editor, Event $meeting, string $status, int $detected, int $copied, string $at): CameraSession
    {
        // The moment is the model's to set, so it is set after the making
        $copy = CameraSession::create(['session_id' => 'S-'.Str::random(8), 'event_id' => $meeting->id, 'sd_card_id' => $this->card($meeting)->id, 'camera_number' => 1, 'editor_id' => $editor->id, 'device_id' => 'D-1', 'files_detected' => $detected, 'files_copied' => $copied, 'status' => $status, 'started_at' => Carbon::parse($at), 'ended_at' => Carbon::parse($at)->addMinutes(20)]);
        $copy->forceFill(['created_at' => Carbon::parse($at)])->save();

        return $copy;
    }

    private function issue(Media $clip, User $reporter, array $over = []): Issue
    {
        return Issue::create($over + ['issue_id' => 'ISS-'.Str::random(6), 'media_id' => $clip->id, 'reported_by' => $reporter->id, 'type' => 'no_audio', 'severity' => 'critical', 'status' => 'open', 'description' => 'No sound']);
    }

    private function take(string $url): TestResponse
    {
        return $this->get($url);
    }

    public function test_what_each_person_may_read_and_take_is_said_by_the_rules_of_the_routes(): void
    {
        $this->actingAsRole('admin');

        $this->getJson('/api/reports')->assertOk()->assertJsonStructure(['reports', 'downloads', 'generated_at'])
            ->assertJsonPath('reports', ['day', 'meeting', 'editors'])
            ->assertJsonPath('downloads', ['editors', 'issues', 'cases', 'clips', 'record', 'backups']);

        $this->actingAsRole('team-lead');

        $this->getJson('/api/reports')->assertOk()->assertJsonPath('downloads', ['editors', 'issues', 'cases', 'clips']);

        $this->actingAsRole('group-leader');

        $this->getJson('/api/reports')->assertOk()->assertJsonPath('downloads', ['editors', 'issues', 'cases']);

        $this->actingAsRole('qa');

        $this->getJson('/api/reports')->assertForbidden();

        $this->actingAsRole('editor');

        $this->getJson('/api/reports')->assertForbidden();
        $this->getJson('/api/reports/daily-summary')->assertForbidden();
        $this->getJson('/api/reports/event/'.$this->meeting->id)->assertForbidden();
        $this->getJson('/api/reports/quick-stats')->assertNotFound();
    }

    public function test_the_day_in_numbers_answers_on_this_database_for_the_day_and_the_meeting(): void
    {
        $this->actingAsRole('team-lead');
        $other = $this->meeting(['name' => 'Kisumu 2026']);
        $mary = $this->userWithRoles('editor');
        $qa = $this->userWithRoles('qa');

        $this->copyFrom($this->jane, $this->meeting, 'completed', 40, 40, self::DAY.' 09:00:00');
        $this->copyFrom($this->jane, $this->meeting, 'active', 12, 5, self::DAY.' 11:00:00');
        $janeClip = $this->clip($this->meeting, $this->jane)->forceFill(['created_at' => Carbon::parse(self::DAY.' 10:00:00')]);
        $janeClip->save();
        $this->clip($this->meeting, $this->jane, ['filename' => 'C0002.MP4', 'original_filename' => 'C0002.MP4', 'parse_status' => 'error'])->forceFill(['created_at' => Carbon::parse(self::DAY.' 10:30:00')])->save();
        // Another meeting, and another day
        $this->copyFrom($mary, $other, 'completed', 30, 30, self::DAY.' 09:30:00');
        $this->copyFrom($this->jane, $this->meeting, 'completed', 20, 20, '2026-12-29 09:00:00');
        $this->clip($other, $mary);
        $this->clip($this->meeting, $this->jane, ['filename' => 'C0003.MP4', 'original_filename' => 'C0003.MP4'])->forceFill(['created_at' => Carbon::parse('2026-12-29 10:00:00')])->save();

        $disk = $this->disk('A1');
        Backup::create(['media_id' => $janeClip->id, 'backup_drive_id' => $disk->id, 'backed_up_by' => $this->jane->id, 'backup_path' => 'Gate 1/C0001.MP4', 'checksum' => hash('sha256', 'a'), 'is_verified' => true, 'verified_at' => now(), 'bytes' => 1000, 'created_at' => Carbon::parse(self::DAY.' 12:30:00')]);
        $this->issue($janeClip, $qa);
        $this->issue($this->clip($this->meeting, $this->jane, ['filename' => 'C0004.MP4', 'original_filename' => 'C0004.MP4']), $qa, ['severity' => 'low', 'status' => 'resolved', 'resolved_at' => Carbon::parse(self::DAY.' 11:00:00')]);
        $this->issue($this->clip($other, $mary), $qa);

        $answer = $this->getJson('/api/reports/daily-summary?event_id='.$this->meeting->id.'&date='.self::DAY)->assertOk();

        $this->assertSame(['sessions' => 2, 'completed_sessions' => 1, 'files_detected' => 52, 'files_copied' => 45], $answer->json('copy_stats'));
        $this->assertSame(3, $answer->json('media_stats.total'), 'the day\'s clips of the meeting, yesterday\'s not among them');
        $this->assertSame(2, $answer->json('media_stats.valid'));
        $this->assertSame(1, $answer->json('media_stats.errors'));
        $this->assertSame(33.33, (float) $answer->json('media_stats.error_rate'));
        $this->assertSame(['total' => 1, 'verified' => 1, 'total_size' => '1000 B'], $answer->json('backup_stats'));
        $this->assertSame(['reported' => 2, 'critical' => 1, 'resolved' => 1], $answer->json('issue_stats'), 'the meeting\'s issues only');
        $this->assertSame('Jane Doe', $answer->json('editor_performance.0.name'));
        $this->assertSame(1, $answer->json('editor_performance.0.sessions_completed'));
        $this->assertSame(self::DAY, $answer->json('date'));

        // Without a day, today; without a meeting, every meeting's
        $this->getJson('/api/reports/daily-summary?event_id='.$this->meeting->id)->assertOk()->assertJsonPath('date', self::DAY);
        $this->getJson('/api/reports/daily-summary?event_id='.$this->meeting->id.'&date=2026-12-29')->assertOk()->assertJsonPath('copy_stats.sessions', 1)->assertJsonPath('media_stats.total', 1);
        $this->getJson('/api/reports/daily-summary?date='.self::DAY)->assertOk()->assertJsonPath('copy_stats.sessions', 3)->assertJsonPath('issue_stats.reported', 3);
    }

    public function test_the_meeting_in_numbers_carries_the_meetings_code_and_a_leader_reads_their_own(): void
    {
        $rose = $this->userWithRoles('group-leader');
        $east = Group::create(['group_code' => 'GRP-'.Str::random(6), 'name' => 'East', 'event_id' => $this->meeting->id, 'is_active' => true, 'leader_id' => $rose->id]);
        $west = Group::create(['group_code' => 'GRP-'.Str::random(6), 'name' => 'West', 'event_id' => $this->meeting->id, 'is_active' => true]);
        $this->jane->groups()->attach($east->id);
        $mary = $this->userWithRoles('editor');
        $mary->update(['name' => 'Mary Wanjiku']);
        $mary->groups()->attach($west->id);
        $qa = $this->userWithRoles('qa');

        $janeClip = $this->clip($this->meeting, $this->jane);
        $maryClip = $this->clip($this->meeting, $mary, ['filename' => 'C0002.MP4', 'original_filename' => 'C0002.MP4']);
        $this->copyFrom($this->jane, $this->meeting, 'completed', 40, 40, self::DAY.' 09:00:00');
        $this->copyFrom($mary, $this->meeting, 'completed', 30, 30, self::DAY.' 09:30:00');
        $this->issue($janeClip, $qa, ['status' => 'resolved', 'resolved_at' => now()]);
        $this->issue($maryClip, $qa);
        $disk = $this->disk('A1');
        Backup::create(['media_id' => $janeClip->id, 'backup_drive_id' => $disk->id, 'backed_up_by' => $this->jane->id, 'backup_path' => 'Gate 1/C0001.MP4', 'checksum' => hash('sha256', 'a'), 'is_verified' => true, 'verified_at' => now(), 'bytes' => 1000]);

        $this->actingAsRole('team-lead');

        $all = $this->getJson('/api/reports/event/'.$this->meeting->id)->assertOk();

        $this->assertSame('EVT-2026-000001', $all->json('event.code'), 'the code, from the column there is');
        $this->assertSame(2, $all->json('summary.total_media'));
        $this->assertSame(50.0, (float) $all->json('summary.backup_coverage'));
        $this->assertSame(1, $all->json('summary.verified_backups'));
        $this->assertSame(['total_sessions' => 2, 'completed_sessions' => 2, 'total_issues' => 2, 'resolved_issues' => 1], array_intersect_key($all->json('summary'), array_flip(['total_sessions', 'completed_sessions', 'total_issues', 'resolved_issues'])));
        $this->assertSame([['group_code' => $east->group_code, 'media_count' => 1], ['group_code' => $west->group_code, 'media_count' => 1]], $all->json('by_group'), 'a group\'s clips are its members\' clips');
        $this->assertEqualsCanonicalizing(['Jane Doe', 'Mary Wanjiku'], $all->json('by_editor.*.name'));

        $this->actingAs($rose, 'api');

        $mine = $this->getJson('/api/reports/event/'.$this->meeting->id)->assertOk();

        $this->assertSame(1, $mine->json('summary.total_media'), 'their own editor\'s clips');
        $this->assertSame(1, $mine->json('summary.total_sessions'));
        $this->assertSame(1, $mine->json('summary.total_issues'));
        $this->assertSame([['group_code' => $east->group_code, 'media_count' => 1]], $mine->json('by_group'));
        $this->assertSame(['Jane Doe'], $mine->json('by_editor.*.name'));
    }

    public function test_each_download_is_a_file_with_its_columns_and_the_meetings_rows_for_whoever_reads_its_page(): void
    {
        $this->actingAsRole('admin');
        $other = $this->meeting(['name' => 'Kisumu 2026']);
        $mary = $this->userWithRoles('editor');
        $qa = $this->userWithRoles('qa');
        $janeClip = $this->clip($this->meeting, $this->jane, ['media_id' => 'MED-JANE0001']);
        $maryClip = $this->clip($other, $mary, ['media_id' => 'MED-MARY0001', 'filename' => 'K0001.MP4', 'original_filename' => 'K0001.MP4']);
        $this->copyFrom($this->jane, $this->meeting, 'completed', 40, 40, self::DAY.' 09:00:00');
        $janeIssue = $this->issue($janeClip, $qa, ['issue_id' => 'ISS-JANE1']);
        $this->issue($maryClip, $qa, ['issue_id' => 'ISS-MARY1']);
        $disk = $this->disk('A1');
        $backup = Backup::create(['media_id' => $janeClip->id, 'backup_drive_id' => $disk->id, 'backed_up_by' => $this->jane->id, 'backup_path' => 'Gate 1/C0001.MP4', 'checksum' => hash('sha256', 'a'), 'is_verified' => true, 'verified_at' => now(), 'bytes' => 1000]);
        HealingCase::create(['case_id' => 'HC-0001', 'event_id' => $this->meeting->id, 'group_id' => null, 'person_name' => 'Grace Atieno', 'age' => 44, 'condition' => 'Back pain', 'region' => 'Nairobi', 'description' => 'Before and after', 'healing_date' => self::DAY, 'verification_status' => 'confirmed']);

        $clips = $this->take('/api/export/media?event_id='.$this->meeting->id)->assertOk();

        $this->assertStringStartsWith('text/csv', $clips->headers->get('Content-Type'));
        $this->assertStringContainsString('attachment; filename="media_export_', $clips->headers->get('Content-Disposition'));
        $this->assertSame(['Clip ID', 'File', 'Original file', 'Type', 'Duration (s)', 'Size (bytes)', 'Naming', 'Editor', 'Meeting', 'Brought in at'], str_getcsv(explode("\n", $clips->getContent())[0]));
        $this->assertStringContainsString('MED-JANE0001,C0001.MP4', $clips->getContent());
        $this->assertStringContainsString('"Jane Doe",EVT-2026-000001', $clips->getContent());
        $this->assertStringNotContainsString('MED-MARY0001', $clips->getContent());

        $issues = $this->take('/api/export/issues?event_id='.$this->meeting->id)->assertOk();

        $this->assertStringContainsString('ISS-JANE1', $issues->getContent());
        $this->assertStringNotContainsString('ISS-MARY1', $issues->getContent(), 'the meeting\'s issues only');
        $this->assertStringContainsString('No sound', $issues->getContent());

        $cases = $this->take('/api/export/healing-cases')->assertOk();

        $this->assertStringContainsString('HC-0001,"Grace Atieno",44', $cases->getContent());
        $this->assertStringContainsString('EVT-2026-000001', $cases->getContent());

        $this->take('/api/export/audit-logs')->assertOk();
        $this->assertSame(['ID', 'Action', 'Entity Type', 'Entity ID', 'User', 'IP Address', 'Timestamp'], str_getcsv(explode("\n", $this->take('/api/export/audit-logs')->getContent())[0]));

        $editors = $this->take('/api/export/editor-performance?event_id='.$this->meeting->id)->assertOk();

        $this->assertStringContainsString('Jane Doe', $editors->getContent());

        $backups = $this->take('/api/export/backup-report?event_id='.$this->meeting->id)->assertOk();

        $this->assertSame([(string) $backup->id, 'C0001.MP4', 'Jane Doe', 'Nairobi 2026', 'A1', '1000', '1'], array_slice(str_getcsv(explode("\n", $backups->getContent())[1]), 0, 7));

        // The coordinator reads the library, the issues and the cases, so takes their lists; the record and the disks are not theirs
        $this->actingAsRole('team-lead');

        $this->take('/api/export/media')->assertOk();
        $this->take('/api/export/issues')->assertOk();
        $this->take('/api/export/healing-cases')->assertOk();
        $this->take('/api/export/editor-performance')->assertOk();
        $this->take('/api/export/audit-logs')->assertForbidden();
        $this->take('/api/export/backup-report')->assertForbidden();

        // A group leader: their own groups' issues and cases, their editors' performance; the library is not theirs
        $rose = $this->userWithRoles('group-leader');
        $east = Group::create(['group_code' => 'GRP-'.Str::random(6), 'name' => 'East', 'event_id' => $this->meeting->id, 'is_active' => true, 'leader_id' => $rose->id]);
        $this->jane->groups()->attach($east->id);
        $maryIssue = Issue::where('issue_id', 'ISS-MARY1')->first();
        $west = Group::create(['group_code' => 'GRP-'.Str::random(6), 'name' => 'West', 'event_id' => $other->id, 'is_active' => true]);
        $maryIssue->update(['group_id' => $west->id]);
        $westCase = HealingCase::create(['case_id' => 'HC-0002', 'event_id' => $other->id, 'group_id' => $west->id, 'person_name' => 'Peter Otieno', 'condition' => 'Knee', 'region' => 'Kisumu', 'healing_date' => self::DAY, 'verification_status' => 'pending']);

        $this->actingAs($rose, 'api');

        $mine = $this->take('/api/export/issues')->assertOk()->getContent();

        $this->assertStringContainsString('ISS-JANE1', $mine);
        $this->assertStringNotContainsString('ISS-MARY1', $mine);

        $myCases = $this->take('/api/export/healing-cases')->assertOk()->getContent();

        $this->assertStringContainsString('HC-0001', $myCases, 'a case of no group is theirs to read, as the page shows it');
        $this->assertStringNotContainsString('HC-0002', $myCases);

        $this->assertStringContainsString('Jane Doe', $this->take('/api/export/editor-performance')->assertOk()->getContent());
        $this->take('/api/export/media')->assertForbidden();
        $this->take('/api/export/backup-report')->assertForbidden();

        // QA takes the issues, and nobody else takes anything
        $this->actingAs($qa, 'api');

        $this->assertStringContainsString('ISS-MARY1', $this->take('/api/export/issues')->assertOk()->getContent());
        $this->take('/api/export/media')->assertForbidden();
        $this->take('/api/export/editor-performance')->assertForbidden();

        $this->actingAsRole('editor');

        foreach (['media', 'issues', 'audit-logs', 'healing-cases', 'editor-performance', 'backup-report'] as $one) {
            $this->take('/api/export/'.$one)->assertForbidden();
        }
    }
}
