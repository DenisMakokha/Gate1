<?php

namespace Tests\Feature\Retention;

use App\Models\Agent;
use App\Models\AuditLog;
use App\Models\Backup;
use App\Models\BackupDrive;
use App\Models\Event;
use App\Models\Media;
use App\Models\Notification;
use App\Models\Role;
use App\Models\SystemSetting;
use App\Models\User;
use App\Services\BackupService;
use Carbon\Carbon;
use Tests\ApiTestCase;
use Tests\Support\MakesClips;

/**
 * The retention report (07, 6.6; 06, section 5): what each closed meeting holds on the server,
 * where its second copies are, and whether it may be archived. A meeting may be archived when
 * it is closed, every kept clip is on a backup disk in service, no copy is left on a computer,
 * and the days the policy sets have passed. Archiving is a record an administrator takes,
 * refused while a reason stands; the clock says once when a meeting may be archived.
 */
class RetentionReportTest extends ApiTestCase
{
    use MakesClips;

    private const HASH = 'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc';

    private User $admin;

    private User $jane;

    private Agent $janesDevice;

    private BackupDrive $disk;

    protected function setUp(): void
    {
        parent::setUp();

        Carbon::setTestNow('2026-12-29 10:00:00');
        $this->admin = $this->actingAsRole('admin');
        $this->jane = User::factory()->create(['name' => 'Jane Wanjiru']);
        $this->jane->roles()->attach(Role::firstOrCreate(['slug' => 'editor'], ['name' => 'Editor']));
        $this->janesDevice = $this->device($this->jane);
        $this->disk = BackupDrive::create([
            'label' => 'G1-0001', 'hardware_id' => 'USB-G1-0001', 'fs_uuid' => 'UUID-G1-0001', 'capacity_bytes' => 4000, 'free_bytes' => 3000, 'used_bytes' => 0,
            'status' => BackupDrive::ACTIVE, 'marker_token' => 'token-G1-0001', 'marked_at' => now()->subDay(), 'registered_by' => $this->admin->id, 'purpose' => 'primary',
        ]);
    }

    protected function tearDown(): void
    {
        Carbon::setTestNow();

        parent::tearDown();
    }

    // ---------------------------------------------------------------- helpers

    private function closed(string $code, int $daysAgo): Event
    {
        $meeting = $this->meeting(['code' => $code, 'name' => ucfirst(strtolower($code)).' 2026', 'status' => 'active']);
        $meeting->forceFill(['closeout_state' => Event::CLOSEOUT_CLOSED, 'closed_at' => now()->subDays($daysAgo), 'closed_by' => $this->admin->id])->save();

        return $meeting;
    }

    /** A stored clip of the meeting; on the disk and on the computer when asked. */
    private function aClip(Event $meeting, string $tag, bool $onDisk = true, bool $onComputer = false): Media
    {
        $clip = $this->clip($meeting, $this->jane, [
            'media_id' => 'MED-'.$tag, 'clip_tag' => $tag, 'size_bytes' => 1000, 'tag_status' => Media::TAG_TAGGED, 'display_filename' => "NAME_{$tag}.mp4", 'checksum' => self::HASH,
            'storage_state' => Media::STORAGE_STORED, 'storage_sha256' => self::HASH, 'storage_path' => "{$tag}.mp4",
        ]);

        if ($onDisk) {
            Backup::create(['media_id' => $clip->id, 'backup_drive_id' => $this->disk->id, 'backed_up_by' => $this->jane->id, 'backup_path' => 'Gate 1/'.$tag.'.mp4', 'checksum' => self::HASH, 'is_verified' => true, 'verified_at' => now(), 'bytes' => 1000]);
        }

        if ($onComputer) {
            $this->copy($clip, $this->janesDevice, $this->jane, $meeting);
        }

        return $clip;
    }

    private function board(?Event $event = null): array
    {
        $this->app->make(BackupService::class)->forgetCoverage($event?->id);

        return $this->actingAs($this->admin, 'api')->getJson('/api/retention/board'.($event ? '?event_id='.$event->id : ''))->assertOk()->json();
    }

    private function card(array $board, Event $meeting): array
    {
        return collect($board['meetings'])->firstWhere('id', $meeting->id);
    }

    // ---------------------------------------------------------------- the report

    public function test_the_report_says_per_meeting_what_it_holds_where_its_copies_are_and_why_it_may_not_be_archived(): void
    {
        // Ready: closed forty days ago, every clip on the disk, nothing on a computer
        $ready = $this->closed('KISUMU', 40);
        $this->aClip($ready, 'K0001');
        $this->aClip($ready, 'K0002');

        // Not ready: one clip on no disk, and a copy still on a computer
        $later = $this->closed('NAIROBI', 40);
        $this->aClip($later, 'N0001');
        $this->aClip($later, 'N0002', false, true);

        // Waiting: ready in every other way, but five days after closing
        $soon = $this->closed('MOMBASA', 5);
        $this->aClip($soon, 'M0001');

        // A removed clip is nobody's to keep or archive
        $laterStill = $this->closed('NAKURU', 40);
        $this->aClip($laterStill, 'R0001', true, true)->forceFill(['storage_state' => Media::STORAGE_REMOVED, 'removed_from_storage_at' => now()])->save();

        // The meeting in progress is not in the report
        $open = $this->meeting(['code' => 'OPEN', 'name' => 'Open 2026']);
        $this->aClip($open, 'O0001');

        $board = $this->board();

        $this->assertSame(['archive_after_days' => 30], $board['policy']);
        $this->assertSame(['MOMBASA', 'NAKURU', 'NAIROBI', 'KISUMU'], array_column($board['meetings'], 'code'), 'closed meetings only, the newest closing first');

        $card = $this->card($board, $ready);
        $this->assertSame(2, $card['clips']);
        $this->assertSame(2000, $card['bytes']);
        $this->assertSame(2, $card['on_disks']);
        $this->assertSame(0, $card['on_computers']);
        $this->assertSame([['id' => $this->disk->id, 'label' => 'G1-0001', 'state' => 'in_service', 'clips' => 2]], $card['disks']);
        $this->assertSame(40, $card['days_since_closed']);
        $this->assertTrue($card['may_archive']);
        $this->assertSame([], $card['reasons']);
        $this->assertSame('may_archive', $card['state']);

        $card = $this->card($board, $later);
        $this->assertFalse($card['may_archive']);
        $this->assertSame('not_ready', $card['state']);
        $this->assertSame([['code' => 'not_on_disks', 'n' => 1], ['code' => 'on_computers', 'n' => 1]], $this->card($board, $later)['reasons']);

        $card = $this->card($board, $soon);
        $this->assertSame('waiting', $card['state']);
        $this->assertSame(25, $card['days_left']);
        $this->assertSame([['code' => 'too_recent', 'day' => $soon->closed_at->copy()->addDays(30)->startOfDay()->toIso8601String()]], $card['reasons']);

        $card = $this->card($board, $laterStill);
        $this->assertSame(1, $card['removed']);
        $this->assertSame(0, $card['clips'], 'a removed clip is not kept');
        $this->assertSame(0, $card['on_computers'], 'and its copy on a computer is not waited for: it goes by the cleanup plan');

        // Nakuru keeps nothing more: it may be archived too, with nothing to take off
        $this->assertSame(['meetings' => 4, 'archived' => 0, 'may_archive' => 2, 'may_archive_bytes' => 2000, 'bytes' => 5000, 'on_computers' => 1, 'not_on_disks' => 1], $board['totals']);

        // One meeting on its own
        $this->actingAs($this->admin, 'api')->getJson('/api/retention/board?event_id='.$soon->id)->assertOk()->assertJsonCount(1, 'meetings')->assertJsonPath('meetings.0.state', 'waiting');
    }

    public function test_a_meeting_on_no_disk_at_all_is_not_ready_and_a_lost_disk_is_not_a_copy(): void
    {
        $none = $this->closed('NONE', 40);
        $this->aClip($none, 'X0001', false);
        $this->disk->forceFill(['lost_at' => now()])->save();

        $card = $this->card($this->board(), $none);

        $this->assertSame([['code' => 'no_disk', 'n' => 1]], $card['reasons']);
        $this->assertSame('not_ready', $card['state']);
        $this->assertSame([], $card['disks'], 'a copy on a lost disk is not one the meeting is held by');
    }

    public function test_the_days_are_an_administrators_and_kept_within_range_and_the_report_follows_them(): void
    {
        $ready = $this->closed('KISUMU', 40);
        $this->aClip($ready, 'K0001');

        $this->actingAsRole('team-lead');
        $this->putJson('/api/retention/policy', ['archive_after_days' => 45])->assertStatus(403);
        $this->actingAs($this->admin, 'api');
        $this->putJson('/api/retention/policy', ['archive_after_days' => 6])->assertStatus(422)->assertJsonPath('error', 'bad_setting');
        $this->putJson('/api/retention/policy', ['archive_after_days' => 12.5])->assertStatus(422);
        $this->assertSame(30, SystemSetting::get('retention.archive_after_days') === null ? 30 : (int) SystemSetting::get('retention.archive_after_days'));

        $this->putJson('/api/retention/policy', ['archive_after_days' => 45])->assertOk()->assertJsonPath('policy.archive_after_days', 45);
        $this->assertSame(1, AuditLog::where('action', 'retention.settings')->count());

        $card = $this->card($this->board(), $ready);

        $this->assertFalse($card['may_archive'], 'forty days after closing is not forty-five');
        $this->assertSame('waiting', $card['state']);
        $this->assertSame(5, $card['days_left']);
    }

    public function test_an_administrator_archives_a_meeting_as_a_record_refused_while_a_reason_stands_and_it_is_audited(): void
    {
        $ready = $this->closed('KISUMU', 40);
        $this->aClip($ready, 'K0001');
        $later = $this->closed('NAIROBI', 40);
        $this->aClip($later, 'N0001', false, true);

        $this->actingAsRole('team-lead');
        $this->postJson("/api/retention/meetings/{$ready->id}/archive")->assertStatus(403);
        $this->actingAs($this->admin, 'api');
        $this->postJson("/api/retention/meetings/{$later->id}/archive")->assertStatus(409)->assertJsonPath('error', 'not_ready')->assertJsonPath('reasons.0.code', 'no_disk');
        $this->assertNotSame('archived', $later->fresh()->status);

        $this->postJson("/api/retention/meetings/{$ready->id}/archive", ['note' => 'Taken off by the backup team on 30 December.'])->assertOk()->assertJsonPath('meeting.archived', true)->assertJsonPath('meeting.archived_by.name', $this->admin->name);

        $ready->refresh();
        $this->assertSame('archived', $ready->status);
        $this->assertNotNull($ready->archived_at);
        $this->assertSame('Taken off by the backup team on 30 December.', $ready->archive_note);
        $this->assertSame(1, AuditLog::where('action', 'retention.archived')->where('target_id', $ready->id)->count());

        // Said again, it changes nothing
        $this->postJson("/api/retention/meetings/{$ready->id}/archive")->assertStatus(409)->assertJsonPath('error', 'already_archived');
        $this->assertSame('archived', $this->card($this->board(), $ready)['state']);
        $this->assertSame(1, $this->board()['totals']['archived']);
    }

    public function test_the_backup_team_reads_the_report_and_changes_nothing_of_it(): void
    {
        $ready = $this->closed('KISUMU', 40);

        $this->actingAsRole('backup-lead');
        $this->getJson('/api/retention/board')->assertOk()->assertJsonCount(1, 'meetings');
        $this->putJson('/api/retention/policy', ['archive_after_days' => 45])->assertStatus(403);
        $this->postJson("/api/retention/meetings/{$ready->id}/archive")->assertStatus(403);
    }

    public function test_the_clock_says_once_when_a_meeting_may_be_archived_to_those_who_decide_and_whose_hands_do_it(): void
    {
        $ready = $this->closed('KISUMU', 40);
        $this->aClip($ready, 'K0001');
        $later = $this->closed('NAIROBI', 40);
        $this->aClip($later, 'N0001', false);
        $lead = User::factory()->create(['name' => 'Backup Lead']);
        $lead->roles()->attach(Role::firstOrCreate(['slug' => 'backup-lead'], ['name' => 'Backup lead']));
        $editor = User::factory()->create(['name' => 'An Editor']);
        $editor->roles()->attach(Role::where('slug', 'editor')->firstOrFail());
        $this->actingAsRole('team-lead');

        $this->artisan('gate1:retention')->expectsOutputToContain('Retention: 1 meetings may be archived.')->assertSuccessful();

        $told = Notification::where('type', 'retention')->get();

        $this->assertSame(3, $told->count(), 'the administrator, the coordinator and the backup lead; not an editor');
        $this->assertSame('Kisumu 2026 may be archived', $told->first()->title);
        $this->assertSame(['retention', 'event_id'], array_keys($told->first()->data));
        $this->assertSame(1, AuditLog::where('action', 'retention.announced')->count());
        $this->assertNotNull($ready->fresh()->retention_announced_at);
        $this->assertNull($later->fresh()->retention_announced_at, 'not said of a meeting that may not be');

        // Told once, not every day
        $this->artisan('gate1:retention')->expectsOutputToContain('Retention: 0 meetings may be archived.')->assertSuccessful();
        $this->assertSame(3, Notification::where('type', 'retention')->count());
    }
}
