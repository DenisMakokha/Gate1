<?php

namespace Tests\Feature\Backup;

use App\Models\Agent;
use App\Models\AuditLog;
use App\Models\Backup;
use App\Models\BackupDrive;
use App\Models\BackupRound;
use App\Models\BackupRun;
use App\Models\Event;
use App\Models\Media;
use App\Models\Notification;
use App\Models\SystemSetting;
use App\Models\User;
use App\Services\BackupService;
use Carbon\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use Tests\ApiTestCase;
use Tests\Support\MakesClips;

/**
 * The backup disks (07, 6.3): the second copy of every renamed clip, made at each editor's
 * computer on registered disks, only for what is new. The server is the one record, and a copy
 * counts only when its hash is the server's own. The team's dashboard says which disk is whose,
 * what was copied and what is not yet, per editor and for the team; the rounds of the day are a
 * worksheet settled by the runs themselves.
 */
class BackupDisksTest extends ApiTestCase
{
    use MakesClips;

    private const A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

    private const B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

    private const C = 'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc';

    private Event $meeting;

    private User $jane;

    private User $peter;

    private Agent $janesDevice;

    private Agent $petersDevice;

    private User $lead;

    protected function setUp(): void
    {
        parent::setUp();

        Carbon::setTestNow('2026-12-28 10:00:00');
        $this->meeting = $this->meeting(['code' => 'NAIROBI-2027', 'name' => 'Nairobi 2027']);
        $this->jane = $this->actingAsRole('editor');
        $this->jane->update(['name' => 'Jane Wanjiru']);
        $this->peter = User::factory()->create(['name' => 'Peter Kamau']);
        $this->peter->roles()->attach(\App\Models\Role::firstOrCreate(['slug' => 'editor'], ['name' => 'Editor']));
        $this->janesDevice = $this->device($this->jane);
        $this->petersDevice = $this->device($this->peter);
        $this->lead = $this->actingAsRole('backup-lead');
    }

    protected function tearDown(): void
    {
        Carbon::setTestNow();

        parent::tearDown();
    }

    private function aClip(User $editor, string $tag, array $over = []): Media
    {
        $clip = $this->clip($this->meeting, $editor, $over + [
            'media_id' => 'MED-'.$tag, 'clip_tag' => $tag, 'size_bytes' => 1000,
            'tag_status' => Media::TAG_TAGGED, 'display_filename' => "NAME_{$tag}.mp4", 'checksum' => self::A,
        ]);

        // When the clip was renamed, which the model does not take at creation
        if (isset($over['created_at'])) {
            $clip->forceFill(['created_at' => $over['created_at']])->saveQuietly();
        }

        return $clip;
    }

    /** Jane's clips: three renamed, one kept without a name, one set aside; Peter: one renamed */
    private function seedClips(): void
    {
        foreach (['C0001', 'C0002', 'C0003'] as $at => $tag) {
            $this->aClip($this->jane, $tag, ['checksum' => [self::A, self::B, self::C][$at], 'created_at' => now()->subHours(14)->addMinutes($at)]);
        }

        $this->aClip($this->jane, 'C0004', ['tag_status' => Media::TAG_UNTAGGED, 'display_filename' => null, 'original_filename' => 'FILE0004.MP4']);
        $this->aClip($this->jane, 'C0005', ['tag_status' => Media::TAG_DISCARDED]);
        $this->aClip($this->peter, 'P0001', ['checksum' => self::B, 'created_at' => now()->subHours(13)]);
    }

    private function registerDisk(string $label = 'ARCHIVE-1', ?User $who = null): TestResponse
    {
        return $this->actingAs($who ?? $this->lead, 'api')->postJson('/api/backup/disks', ['label' => $label, 'capacity_bytes' => 4000, 'location' => 'Server room cupboard', 'custodian' => 'Backup desk']);
    }

    private function ask(Agent $device, string $method, string $url, array $body = []): TestResponse
    {
        return $this->actingAs($device->user, 'api')->withHeader('X-Agent-Id', $device->agent_id)->json($method, $url, $body);
    }

    /** The disk registered first in a test, ARCHIVE-1 */
    private function theDisk(): BackupDrive
    {
        return BackupDrive::where('label', 'ARCHIVE-1')->first();
    }

    /** Registers and marks a disk, as a lead and then the editor's computer would */
    private function markedDisk(string $label = 'ARCHIVE-1', ?Agent $device = null, array $facts = []): array
    {
        $registered = $this->registerDisk($label)->assertStatus(201);
        $facts += ['hardware_id' => 'USB-'.$label, 'fs_uuid' => 'UUID-'.$label, 'label' => $label, 'capacity_bytes' => 4000, 'free_bytes' => 3000, 'filesystem' => 'exfat'];
        $bound = $this->ask($device ?? $this->janesDevice, 'POST', '/api/agent/backup/disk/bind', ['code' => $registered->json('code')] + $facts)->assertStatus(200);

        return $bound->json() + ['facts' => $facts];
    }

    private function runOn(Agent $device, int $driveId, string $triggered = 'plug'): BackupRun
    {
        $started = $this->ask($device, 'POST', '/api/agent/backup/runs', ['drive_id' => $driveId, 'planned' => 3, 'triggered' => $triggered])->assertStatus(201);

        return BackupRun::find($started->json('run.id'));
    }

    public function test_a_disk_is_registered_by_a_lead_and_marked_the_first_time_it_is_plugged_in(): void
    {
        $this->seedClips();

        // Only a lead or an administrator registers a disk, and a label is used once
        $this->registerDisk('ARCHIVE-1', $this->personOf('backup'))->assertStatus(403);
        $this->registerDisk('ARCHIVE-1', $this->personOf('editor'))->assertStatus(403);
        $this->registerDisk()->assertStatus(201)->assertJsonPath('disk.label', 'ARCHIVE-1')->assertJsonPath('disk.state', 'unmarked');
        $code = BackupDrive::where('label', 'ARCHIVE-1')->value('registration_code');
        $this->assertMatchesRegularExpression('/^[A-Z2-9]{6}$/', $code);
        $this->registerDisk('archive-1')->assertStatus(409)->assertJsonPath('error', 'label_taken');
        $this->assertDatabaseHas('audit_logs', ['action' => 'backup_disk.registered', 'user_id' => $this->lead->id]);

        // Plugged in: not known until it is marked with the code
        $facts = ['hardware_id' => 'USB-1', 'fs_uuid' => 'UUID-1', 'capacity_bytes' => 4000, 'free_bytes' => 3000, 'filesystem' => 'exfat'];
        $this->ask($this->janesDevice, 'POST', '/api/agent/backup/disk/seen', $facts)->assertStatus(200)
            ->assertJsonPath('registered', false)->assertJsonPath('state', 'unknown');
        $this->ask($this->janesDevice, 'POST', '/api/agent/backup/disk/bind', ['code' => 'NOPE-99'] + $facts)->assertStatus(404)->assertJsonPath('error', 'code_unknown');

        $bound = $this->ask($this->janesDevice, 'POST', '/api/agent/backup/disk/bind', ['code' => $code] + $facts)->assertStatus(200);

        $bound->assertJsonPath('usable', true)->assertJsonPath('state', 'in_service')->assertJsonPath('disk.label', 'ARCHIVE-1')->assertJsonPath('current_for_me', false)->assertJsonPath('has_current', false);
        $this->assertNotEmpty($bound->json('disk.token'));
        $this->assertNull($this->theDisk()->registration_code, 'the code is used once');
        $this->assertDatabaseHas('audit_logs', ['action' => 'backup_disk.marked', 'user_id' => $this->jane->id]);

        // Marked again: refused, whoever asks
        $this->ask($this->petersDevice, 'POST', '/api/agent/backup/disk/bind', ['code' => $code] + $facts)->assertStatus(404);
        $this->ask($this->janesDevice, 'POST', '/api/agent/backup/disk/bind', ['code' => 'ABCDEF', 'hardware_id' => 'USB-OTHER'] + $facts)->assertStatus(404);

        // The same disk under a second label: refused by what the computer knows of it, marked or not
        $this->registerDisk('ARCHIVE-3')->assertStatus(201);
        $this->ask($this->janesDevice, 'POST', '/api/agent/backup/disk/bind', ['code' => BackupDrive::where('label', 'ARCHIVE-3')->value('registration_code'), 'fs_uuid' => 'UUID-1', 'hardware_id' => 'USB-9'] + $facts)->assertStatus(409)->assertJsonPath('error', 'disk_already_marked');
        $this->registerDisk('ARCHIVE-4')->assertStatus(201);
        BackupDrive::where('label', 'ARCHIVE-3')->update(['hardware_id' => 'USB-9', 'fs_uuid' => 'UUID-9']);
        $this->ask($this->janesDevice, 'POST', '/api/agent/backup/disk/bind', ['code' => BackupDrive::where('label', 'ARCHIVE-4')->value('registration_code'), 'fs_uuid' => 'UUID-9', 'hardware_id' => 'USB-9'] + $facts)->assertStatus(409)->assertJsonPath('error', 'disk_known');
        // The disk under its own label: marked
        $this->ask($this->janesDevice, 'POST', '/api/agent/backup/disk/bind', ['code' => BackupDrive::where('label', 'ARCHIVE-3')->value('registration_code'), 'fs_uuid' => 'UUID-9', 'hardware_id' => 'USB-9'] + $facts)->assertStatus(200)->assertJsonPath('disk.label', 'ARCHIVE-3');

        // Seen again, by its marker: the plan is Jane's clips not on it, oldest first, with the server's hash for each
        $seen = $this->ask($this->janesDevice, 'POST', '/api/agent/backup/disk/seen', ['token' => $bound->json('disk.token'), 'free_bytes' => 2900])->assertStatus(200);

        $seen->assertJsonPath('usable', true)->assertJsonPath('verify_due', false);
        $this->assertSame(['C0001', 'C0002', 'C0003', 'C0004'], array_column($seen->json('plan.clips'), 'clip_tag'), 'renamed and kept without a name; not the one set aside');
        $this->assertSame(['NAME_C0001.mp4', 'NAME_C0002.mp4', 'NAME_C0003.mp4', 'FILE0004.mp4'], array_column($seen->json('plan.clips'), 'filename'), 'the name the master has on the server');
        $this->assertSame([self::A, self::B, self::C, self::A], array_column($seen->json('plan.clips'), 'sha256'));
        $this->assertSame([false, false, false, true], array_column($seen->json('plan.clips'), 'unnamed'));
        $this->assertSame('NAIROBI-2027', $seen->json('plan.meeting_folder'));
        $this->assertSame('Jane Wanjiru', $seen->json('plan.editor_folder'));
        $this->assertSame('Kept without a name', $seen->json('plan.unnamed_folder'));
        $this->assertSame('Gate 1', $seen->json('plan.root'));
        $this->assertSame(4000, $seen->json('plan.bytes'));
        $this->assertSame(2900, (int) $this->theDisk()->free_bytes);

        // Peter's computer sees the same disk: Peter's plan, not Jane's
        $seen = $this->ask($this->petersDevice, 'POST', '/api/agent/backup/disk/seen', ['token' => $bound->json('disk.token')])->assertStatus(200);

        $this->assertSame(['P0001'], array_column($seen->json('plan.clips'), 'clip_tag'));
    }

    public function test_an_editors_folders_are_their_name_told_apart_when_two_editors_share_one(): void
    {
        $twin = User::factory()->create(['name' => 'Jane Wanjiru']);
        $this->aClip($twin, 'T0001');
        $service = app(BackupService::class);

        $this->assertSame("Jane Wanjiru ({$this->jane->id})", $service->editorFolder($this->meeting, $this->jane));
        $this->assertSame('Peter Kamau', $service->editorFolder($this->meeting, $this->peter), 'no clips yet, no twin');

        $odd = User::factory()->create(['name' => '  Amina  Hassan-Otieno ']);
        $this->aClip($odd, 'X0001');

        $this->assertSame('Amina Hassan Otieno', $service->editorFolder($this->meeting, $odd));
    }

    public function test_a_copy_counts_only_when_its_hash_is_the_servers_and_the_desk_makes_the_disk_the_editors_current_one(): void
    {
        $this->seedClips();
        $disk = $this->markedDisk();
        $drive = $this->theDisk();
        $run = $this->runOn($this->janesDevice, $drive->id);

        $this->ask($this->janesDevice, 'POST', '/api/agent/backup/replicas', ['drive_id' => $drive->id, 'run_id' => $run->id, 'items' => [
            ['media_id' => 'MED-C0001', 'sha256' => self::A, 'bytes' => 1000, 'path' => 'Gate 1/NAIROBI-2027/Jane Wanjiru/NAME_C0001.mp4'],
            ['media_id' => 'MED-C0002', 'sha256' => self::B, 'bytes' => 1000, 'path' => 'Gate 1/NAIROBI-2027/Jane Wanjiru/NAME_C0002.mp4'],
            ['media_id' => 'MED-C0003', 'sha256' => self::A, 'bytes' => 1000, 'path' => 'Gate 1/NAIROBI-2027/Jane Wanjiru/NAME_C0003.mp4'],
            ['media_id' => 'MED-P0001', 'sha256' => self::B, 'bytes' => 1000],
            ['media_id' => 'MED-C0004', 'sha256' => 'not-a-hash'],
        ]])->assertStatus(200)
            ->assertJsonPath('copied', ['MED-C0001', 'MED-C0002'])
            ->assertJsonPath('refused.0', ['media_id' => 'MED-C0003', 'reason' => 'hash_mismatch'])
            ->assertJsonPath('refused.1', ['media_id' => 'MED-P0001', 'reason' => 'not_yours'])
            ->assertJsonPath('refused.2', ['media_id' => 'MED-C0004', 'reason' => 'bad_hash']);

        $this->assertSame(2, Backup::where('is_verified', true)->count());
        $this->assertSame(1, Backup::where('problem', 'hash_mismatch')->count(), 'the wrong file is on record, and never counted');
        $this->assertSame(2, AuditLog::where('action', 'backup.copy')->count(), 'one row per copy');
        $this->assertSame(1, AuditLog::where('action', 'backup.copy_refused')->count());
        $this->assertSame(2000, (int) $drive->fresh()->used_bytes);

        // Said again, a copy changes nothing and is not counted twice
        $this->ask($this->janesDevice, 'POST', '/api/agent/backup/replicas', ['drive_id' => $drive->id, 'items' => [['media_id' => 'MED-C0001', 'sha256' => self::A, 'bytes' => 1000]]])->assertStatus(200)->assertJsonPath('copied', ['MED-C0001']);
        $this->assertSame(2, Backup::where('is_verified', true)->count());
        $this->assertSame(3, Backup::count(), 'no row twice for one copy');
        $this->assertSame(2000, (int) $drive->fresh()->used_bytes);

        // Another computer cannot speak of this run
        $this->ask($this->petersDevice, 'POST', '/api/agent/backup/replicas', ['drive_id' => $drive->id, 'run_id' => $run->id, 'items' => []])->assertStatus(403);

        // The numbers of the run, and its end
        $this->ask($this->janesDevice, 'POST', "/api/agent/backup/runs/{$run->id}/progress", ['copied' => 2, 'failed' => 1, 'bytes' => 2000])->assertStatus(200);
        $this->ask($this->janesDevice, 'POST', "/api/agent/backup/runs/{$run->id}/end", ['reason' => 'finished', 'copied' => 2, 'failed' => 1, 'skipped' => 0, 'bytes' => 2000])->assertStatus(200);
        $this->actingAs($this->peter, 'api')->withHeader('X-Agent-Id', $this->petersDevice->agent_id)->postJson("/api/agent/backup/runs/{$run->id}/end", ['reason' => 'finished'])->assertStatus(403, "not Peter's computer's run");
        $this->assertSame('finished', $run->fresh()->end_reason);

        // The report: the team, the editors, the disk, the run
        $report = $this->actingAs($this->lead, 'api')->getJson('/api/backup')->assertStatus(200);

        $this->assertSame(40, $report->json('team.percent'), 'five clips, two on a disk');
        $this->assertSame(['editors' => 2, 'clips' => 5, 'on_disk' => 2, 'not_yet' => 3, 'disks_in_use' => 1, 'runs_today' => 1, 'failed_today' => 1], array_intersect_key($report->json('team'), ['editors' => 1, 'clips' => 1, 'on_disk' => 1, 'not_yet' => 1, 'disks_in_use' => 1, 'runs_today' => 1, 'failed_today' => 1]));
        $jane = collect($report->json('editors'))->firstWhere('user_id', $this->jane->id);

        $this->assertSame(['clips' => 4, 'on_disk' => 2, 'percent' => 50, 'new_clips' => 2, 'new_bytes' => 2000, 'overdue' => false], array_intersect_key($jane, array_flip(['clips', 'on_disk', 'percent', 'new_clips', 'new_bytes', 'overdue'])));
        $this->assertSame('ARCHIVE-1', $jane['current_disk']['label']);
        $this->assertSame([['id' => $drive->id, 'label' => 'ARCHIVE-1', 'clips' => 2, 'bytes' => 2000, 'current' => true]], $jane['disks']);
        $this->assertSame('ARCHIVE-1', $jane['last_run']['disk']);
        $this->assertNull($jane['running'], 'the run ended');

        $peter = collect($report->json('editors'))->firstWhere('user_id', $this->peter->id);

        $this->assertSame(['clips' => 1, 'on_disk' => 0, 'percent' => 0, 'current_disk' => null, 'new_clips' => 1, 'overdue' => true], array_intersect_key($peter, array_flip(['clips', 'on_disk', 'percent', 'new_clips', 'current_disk', 'overdue'])));

        $diskRow = $report->json('disks.0');

        $this->assertSame(['label' => 'ARCHIVE-1', 'state' => 'in_service', 'free_bytes' => 3000, 'location' => 'Server room cupboard', 'custodian' => 'Backup desk', 'clips' => 2], array_intersect_key($diskRow, array_flip(['label', 'state', 'clips', 'location', 'custodian', 'free_bytes'])));
        $this->assertSame('Jane Wanjiru', $diskRow['editors'][0]['name']);
        $this->assertSame(['disk' => 'ARCHIVE-1', 'copied' => 2, 'failed' => 1, 'end_reason' => 'finished', 'editor' => 'Jane Wanjiru'], array_intersect_key($report->json('runs.0'), array_flip(['editor', 'disk', 'copied', 'failed', 'end_reason'])));
        $this->assertSame(['no_disk', 'overdue', 'run_failed'], array_column($report->json('problems'), 'kind'), 'the copy that did not go is a problem of the day');

        // What is not yet, for an editor
        $notYet = $this->actingAs($this->lead, 'api')->getJson("/api/backup/editors/{$this->jane->id}/clips?status=not_yet")->assertStatus(200);

        $this->assertSame(['C0003', 'C0004'], array_column($notYet->json('clips'), 'clip_tag'));
        $this->actingAs($this->lead, 'api')->getJson("/api/backup/editors/{$this->jane->id}/clips?status=on_disk")->assertJsonCount(2, 'clips');
    }

    public function test_a_lost_disk_stops_counting_at_once_and_counts_again_only_after_it_is_read_back(): void
    {
        $this->seedClips();
        $disk = $this->markedDisk();
        $drive = $this->theDisk();
        $run = $this->runOn($this->janesDevice, $drive->id);
        $this->ask($this->janesDevice, 'POST', '/api/agent/backup/replicas', ['drive_id' => $drive->id, 'run_id' => $run->id, 'items' => [
            ['media_id' => 'MED-C0001', 'sha256' => self::A], ['media_id' => 'MED-C0002', 'sha256' => self::B],
        ]])->assertStatus(200);

        // Lost: by a lead, with a note
        $this->actingAs($this->personOf('backup'), 'api')->postJson("/api/backup/disks/{$drive->id}/lost", ['note' => 'Left in the matatu'])->assertStatus(403);
        $this->actingAs($this->lead, 'api')->postJson("/api/backup/disks/{$drive->id}/lost", ['note' => 'Left in the matatu'])->assertStatus(200)->assertJsonPath('disk.state', 'lost');
        $this->assertDatabaseHas('audit_logs', ['action' => 'backup_disk.lost', 'user_id' => $this->lead->id]);

        $jane = fn () => collect($this->actingAs($this->lead, 'api')->getJson('/api/backup')->assertStatus(200)->json('editors'))->firstWhere('user_id', $this->jane->id);

        $this->assertSame(0, $jane()['on_disk'], 'the copies on a lost disk are not copies');
        $this->assertNull($jane()['current_disk'], 'and it is not the disk to bring');
        $this->assertSame(5000, $this->actingAs($this->lead, 'api')->getJson('/api/backup')->json('team.not_yet_bytes'), 'and they are the team’s to copy again: every clip that counts is still to copy');
        $this->assertContains('no_disk', array_column($this->actingAs($this->lead, 'api')->getJson('/api/backup')->json('problems'), 'kind'));

        // Plugged in while lost: said so, and nothing written
        $this->ask($this->janesDevice, 'POST', '/api/agent/backup/disk/seen', ['token' => $disk['disk']['token']])->assertStatus(200)
            ->assertJsonPath('usable', false)->assertJsonPath('state', 'lost');

        // Another disk at her desk meanwhile: what goes on it counts at once
        $other = $this->markedDisk('ARCHIVE-2');
        $second = BackupDrive::where('label', 'ARCHIVE-2')->first();
        $secondRun = $this->ask($this->janesDevice, 'POST', '/api/agent/backup/runs', ['drive_id' => $second->id, 'planned' => 4, 'triggered' => 'manual'])->assertStatus(201)->json('run.id');
        $this->ask($this->janesDevice, 'POST', '/api/agent/backup/replicas', ['drive_id' => $second->id, 'run_id' => $secondRun, 'items' => [['media_id' => 'MED-C0003', 'sha256' => self::C]]])->assertStatus(200);
        $this->ask($this->janesDevice, 'POST', "/api/agent/backup/runs/{$secondRun}/end", ['reason' => 'finished', 'copied' => 1])->assertStatus(200);
        $this->assertSame(1, $jane()['on_disk'], 'the copies on a lost disk are not copies; the one on the other disk is');
        $this->assertSame(4000, $this->actingAs($this->lead, 'api')->getJson('/api/backup')->json('team.not_yet_bytes'), 'the one on the other disk is copied');
        $this->assertSame('ARCHIVE-2', $jane()['current_disk']['label'], 'the disk to bring is the one in service');

        // Found: it counts again only after it has been read back
        $this->actingAs($this->lead, 'api')->postJson("/api/backup/disks/{$drive->id}/found")->assertStatus(200)->assertJsonPath('disk.state', 'needs_check');
        $this->assertSame(1, $jane()['on_disk']);

        $checklist = $this->ask($this->janesDevice, 'GET', "/api/agent/backup/disk/{$drive->id}/checklist")->assertStatus(200);

        $this->assertSame(['MED-C0001', 'MED-C0002'], array_column($checklist->json('copies'), 'media_id'));
        $this->ask($this->janesDevice, 'POST', "/api/agent/backup/disk/{$drive->id}/checked", ['results' => [
            ['media_id' => 'MED-C0001', 'state' => 'ok'], ['media_id' => 'MED-C0002', 'state' => 'missing'],
        ]])->assertStatus(200)->assertJsonPath('problems', 1)->assertJsonPath('disk.state', 'in_service');

        $this->assertSame(2, $jane()['on_disk'], 'what was read back and matched counts; what is gone does not');
        $this->assertSame('missing', Backup::where('media_id', Media::where('media_id', 'MED-C0002')->value('id'))->value('problem'));
        $this->assertNotNull($drive->fresh()->last_verified_at);
        $this->assertTrue($drive->fresh()->next_verification_at->isSameDay(now()->addDays(7)), 'the next read-back is a week on');

        // The clip that is gone is on the plan again, and copying it again counts again
        $plan = $this->ask($this->janesDevice, 'GET', "/api/agent/backup/disk/{$drive->id}/plan")->assertStatus(200);

        $this->assertContains('MED-C0002', array_column($plan->json('clips'), 'media_id'));
        $this->ask($this->janesDevice, 'POST', '/api/agent/backup/replicas', ['drive_id' => $drive->id, 'items' => [['media_id' => 'MED-C0002', 'sha256' => self::B]]])->assertStatus(200);
        $this->assertSame(3, $jane()['on_disk']);
        $this->assertNull(Backup::where('media_id', Media::where('media_id', 'MED-C0002')->value('id'))->value('problem'));

        // The current disk followed the last desk: ARCHIVE-2 was used at Jane's since
        $this->assertSame('ARCHIVE-2', $jane()['current_disk']['label']);
        $this->assertSame(['ARCHIVE-2', 'ARCHIVE-1'], array_column($jane()['disks'], 'label'), 'both, the current one first');

        // A lead names the disk to bring instead
        $this->actingAs($this->personOf('team-lead'), 'api')->postJson("/api/backup/disks/{$drive->id}/assign", ['user_id' => $this->jane->id])->assertStatus(403);
        $this->actingAs($this->lead, 'api')->postJson("/api/backup/disks/{$drive->id}/assign", ['user_id' => $this->jane->id])->assertStatus(200);
        $this->assertSame('ARCHIVE-1', $jane()['current_disk']['label']);
        $this->assertDatabaseHas('audit_logs', ['action' => 'backup_disk.assigned', 'user_id' => $this->lead->id]);

        // Found, for a disk that is not lost: refused
        $this->actingAs($this->lead, 'api')->postJson("/api/backup/disks/{$second->id}/found")->assertStatus(409)->assertJsonPath('error', 'disk_not_now');

        // Retired: no one's disk any more, and nothing on it counts
        $this->actingAs($this->lead, 'api')->postJson("/api/backup/disks/{$drive->id}/retire")->assertStatus(200)->assertJsonPath('disk.state', 'retired');
        $this->assertSame('ARCHIVE-2', $jane()['current_disk']['label']);
        $this->assertSame(1, $jane()['on_disk'], 'what is on the other disk, still');
        $this->actingAs($this->lead, 'api')->postJson("/api/backup/disks/{$drive->id}/assign", ['user_id' => $this->jane->id])->assertStatus(409)->assertJsonPath('error', 'disk_not_assignable');
        $this->actingAs($this->lead, 'api')->postJson("/api/backup/disks/{$drive->id}/lost", ['note' => 'Gone'])->assertStatus(409)->assertJsonPath('error', 'disk_not_now');

        // Unknown disks are left alone by the agent's routes
        $this->ask($this->janesDevice, 'GET', '/api/agent/backup/disk/999999/plan')->assertStatus(404);
    }

    public function test_the_rounds_of_the_day_open_settle_and_are_told_once(): void
    {
        $this->seedClips();
        SystemSetting::set('backup.round_times', '11:00,14:00', 'string', 'backup');
        $this->markedDisk();
        $this->personOf('team-lead');
        $this->personOf('admin');

        // Before the first round: the day's rounds are on the worksheet, none open, no line yet
        $rounds = $this->actingAs($this->lead, 'api')->getJson('/api/backup')->assertStatus(200)->json('rounds');

        $this->assertSame(['11:00', '14:00'], $rounds['times']);
        $this->assertSame(['upcoming', 'upcoming'], array_column($rounds['rounds'], 'state'));
        $this->assertNull($rounds['current']);
        $this->assertSame('11:00', $rounds['next']);
        $this->assertSame(0, BackupRound::count());

        // 11:00 came: the round opens with a line for every editor with clips not on a disk
        Carbon::setTestNow('2026-12-28 11:00:01');
        $this->artisan('gate1:backup')->assertSuccessful();

        $lines = BackupRound::orderBy('user_id')->get();

        $this->assertCount(2, $lines);
        $this->assertSame(['11:00', 'pending', 4], [$lines[0]->at->format('H:i'), $lines[0]->state, $lines[0]->new_clips]);
        $this->assertNull($lines[0]->backup_drive_id, 'no disk was ever used at Jane\'s desk');
        $this->assertSame('Jane Wanjiru', $lines[0]->editor->name);

        // Jane's desk runs now: her line is live, and settles by itself when the run ends
        $drive = $this->theDisk();
        $run = $this->runOn($this->janesDevice, $drive->id, 'round');
        $this->ask($this->janesDevice, 'POST', '/api/agent/backup/replicas', ['drive_id' => $drive->id, 'run_id' => $run->id, 'items' => [['media_id' => 'MED-C0001', 'sha256' => self::A]]])->assertStatus(200);
        $this->ask($this->janesDevice, 'POST', "/api/agent/backup/runs/{$run->id}/progress", ['copied' => 1, 'bytes' => 1000])->assertStatus(200);

        $rounds = $this->actingAs($this->lead, 'api')->getJson('/api/backup')->assertStatus(200)->json('rounds');

        $this->assertSame('11:00', $rounds['current']);
        $this->assertSame('14:00', $rounds['next']);
        $janeLine = collect($rounds['rounds'][0]['lines'])->firstWhere('user_id', $this->jane->id);

        $this->assertSame('backing_up', $janeLine['state'], 'live, while the disk is at the desk');
        $this->assertSame(1, $janeLine['run']['copied']);

        $this->ask($this->janesDevice, 'POST', "/api/agent/backup/runs/{$run->id}/end", ['reason' => 'finished', 'copied' => 1]);
        $this->artisan('gate1:backup')->assertSuccessful();
        $this->assertSame('partial', BackupRound::where('user_id', $this->jane->id)->value('state'), 'she still has clips not on the disk');

        // The team skips Peter this round, with why
        $this->actingAs($this->personOf('editor'), 'api')->postJson('/api/backup/rounds/skip', ['at' => '2026-12-28 11:00:00', 'user_id' => $this->peter->id, 'reason' => 'Machine off'])->assertStatus(403);
        $this->actingAs($this->personOf('backup'), 'api')->postJson('/api/backup/rounds/skip', ['at' => '2026-12-28 11:00:00', 'user_id' => $this->peter->id, 'reason' => 'Machine off'])->assertStatus(200)->assertJsonPath('round.state', 'skipped');
        $this->assertSame(0, Notification::where('type', 'backup_round')->count(), 'not yet: the round is still open');

        // The window of the 11:00 round closes at 14:00, when the next opens with what is new since
        Carbon::setTestNow('2026-12-28 14:00:01');
        $this->artisan('gate1:backup')->assertSuccessful();

        $told = Notification::where('type', 'backup_round')->orderBy('id')->get();

        $this->assertGreaterThan(0, $told->count());
        $this->assertSame('Backup round 11:00: 2 of 2 not done', $told->first()->title);
        $this->assertSame('Jane Wanjiru (partly backed up), Peter Kamau (skipped).', $told->first()->body);
        // A backup lead, the coordinator and an administrator, once each: who is told matters, not in which order the notes were written
        $this->assertSame(['admin', 'backup-lead', 'team-lead'], $told->map(fn (Notification $note) => User::find($note->user_id)->roles->pluck('slug')->first())->unique()->sort()->values()->all());
        $this->assertSame(3, $told->pluck('user_id')->unique()->count());
        $this->assertSame(2, BackupRound::whereNotNull('notified_at')->count());

        // Told once, not every minute
        $this->artisan('gate1:backup')->assertSuccessful();
        $this->assertSame($told->count(), Notification::where('type', 'backup_round')->count());

        $this->assertSame(2, BackupRound::where('at', '2026-12-28 14:00:00')->count());
        $this->assertSame(3, BackupRound::where('at', '2026-12-28 14:00:00')->where('user_id', $this->jane->id)->value('new_clips'));

        // The disk comes back to her desk within the round: her line follows the new run
        $again = $this->runOn($this->janesDevice, $drive->id, 'round');
        $this->ask($this->janesDevice, 'POST', '/api/agent/backup/replicas', ['drive_id' => $drive->id, 'run_id' => $again->id, 'items' => [
            ['media_id' => 'MED-C0002', 'sha256' => self::B], ['media_id' => 'MED-C0003', 'sha256' => self::C], ['media_id' => 'MED-C0004', 'sha256' => self::A],
        ]])->assertStatus(200);
        $this->ask($this->janesDevice, 'POST', "/api/agent/backup/runs/{$again->id}/end", ['reason' => 'finished', 'copied' => 3]);
        $this->artisan('gate1:backup')->assertSuccessful();
        $this->assertSame('done', BackupRound::where('at', '2026-12-28 14:00:00')->where('user_id', $this->jane->id)->value('state'));
        $this->assertSame($told->count(), Notification::where('type', 'backup_round')->count(), "Peter's line is still open: not told yet");

        // A line nobody finishes is missed when its window closes (the last round of the day keeps two hours)
        Carbon::setTestNow('2026-12-28 16:00:01');
        $this->artisan('gate1:backup')->assertSuccessful();
        $this->assertSame('missed', BackupRound::where('at', '2026-12-28 14:00:00')->where('user_id', $this->peter->id)->value('state'));
        $this->assertSame('Backup round 14:00: 1 of 2 not done', Notification::where('type', 'backup_round')->orderByDesc('id')->first()->title);

        // The report shows the day's rounds as they stand
        $rounds = $this->actingAs($this->lead, 'api')->getJson('/api/backup')->json('rounds');

        $this->assertSame(['11:00', '14:00'], array_column($rounds['rounds'], 'hour'));
        $this->assertSame(['closed', 'closed'], array_column($rounds['rounds'], 'state'));
        $this->assertSame(['partial', 'skipped'], array_column($rounds['rounds'][0]['lines'], 'state'));
        $this->assertSame(['done', 'missed'], array_column($rounds['rounds'][1]['lines'], 'state'));
        $this->assertSame('Machine off', collect($rounds['rounds'][0]['lines'])->firstWhere('user_id', $this->peter->id)['reason']);
    }

    public function test_a_copy_made_before_the_server_knew_the_hash_is_checked_against_the_master_once_it_is_stored(): void
    {
        // A clip whose hash the server does not have yet
        $clip = $this->aClip($this->jane, 'C0009', ['checksum' => null]);
        $disk = $this->markedDisk();
        $drive = $this->theDisk();

        $this->ask($this->janesDevice, 'POST', '/api/agent/backup/replicas', ['drive_id' => $drive->id, 'items' => [['media_id' => 'MED-C0009', 'sha256' => self::B]]])->assertStatus(200)->assertJsonPath('copied', ['MED-C0009']);

        // The master arrives and hashes otherwise: the copy is not a copy
        $clip->update(['checksum' => self::A]);
        app(BackupService::class)->reconcile($clip->fresh());

        $this->assertFalse((bool) Backup::first()->is_verified);
        $this->assertSame('hash_mismatch', Backup::first()->problem);

        // And one that matches stays
        $this->ask($this->janesDevice, 'POST', '/api/agent/backup/replicas', ['drive_id' => $drive->id, 'items' => [['media_id' => 'MED-C0009', 'sha256' => self::A]]])->assertStatus(200);
        app(BackupService::class)->reconcile($clip->fresh());
        $this->assertTrue((bool) Backup::first()->is_verified);
    }

    public function test_the_dashboard_and_its_actions_are_the_backup_teams_and_leaders_see_the_summary(): void
    {
        $this->seedClips();

        $this->actingAs($this->personOf('editor'), 'api')->getJson('/api/backup')->assertStatus(403);
        $this->actingAs($this->personOf('group-leader'), 'api')->getJson('/api/backup')->assertStatus(403);
        $this->actingAs($this->personOf('backup'), 'api')->getJson('/api/backup')->assertStatus(200)->assertJsonPath('team.clips', 5);
        $this->actingAs($this->personOf('team-lead'), 'api')->getJson('/api/backup')->assertStatus(200);

        // The leaders' summary: the whole meeting for the coordinator; a group leader who leads no group here, nothing (O-3; their own editors are the test below)
        $summary = $this->actingAs($this->personOf('team-lead'), 'api')->getJson('/api/backup/summary')->assertStatus(200);

        $this->assertSame(['clips' => 5, 'on_disk' => 0, 'percent' => 0, 'not_yet' => 5, 'overdue' => 2], array_intersect_key($summary->json('team'), array_flip(['clips', 'on_disk', 'percent', 'not_yet', 'overdue'])));
        $this->assertSame(['user_id', 'name', 'groups', 'group_ids', 'clips', 'on_disk', 'percent', 'current_disk', 'new_clips', 'last_backup_at', 'overdue', 'running'], array_keys($summary->json('editors.0')));
        $this->assertSame('13:00', $summary->json('team.next_round'));
        $this->actingAs($this->personOf('group-leader'), 'api')->getJson('/api/backup/summary')->assertStatus(200)->assertJsonPath('team.editors', 0)->assertJsonPath('editors', []);
        $this->actingAs($this->personOf('editor'), 'api')->getJson('/api/backup/summary')->assertStatus(403);

        // The team's own numbers: a lead or an administrator sets them
        $this->actingAs($this->personOf('backup'), 'api')->putJson('/api/backup/settings', ['round_times' => '12:00, 17:30', 'every_hours' => 8])->assertStatus(403);
        $this->actingAs($this->lead, 'api')->putJson('/api/backup/settings', ['round_times' => '12:00, 17:30, lunch', 'every_hours' => 8, 'verify_every_days' => 5])->assertStatus(200)
            ->assertJsonPath('settings.round_times', ['12:00', '17:30'])->assertJsonPath('settings.every_hours', 8)->assertJsonPath('settings.verify_every_days', 5);
        $this->actingAs($this->lead, 'api')->putJson('/api/backup/settings', ['every_hours' => 500])->assertStatus(422)->assertJsonPath('error', 'bad_setting');
        $this->assertDatabaseHas('audit_logs', ['action' => 'backup.settings', 'user_id' => $this->lead->id]);

        // A disk's facts: changed by a lead, its label still used once
        $this->registerDisk('ARCHIVE-1')->assertStatus(201);
        $disk = $this->registerDisk('ARCHIVE-2')->assertStatus(201)->json('disk.id');
        $this->actingAs($this->personOf('backup'), 'api')->patchJson("/api/backup/disks/{$disk}", ['location' => 'Safe'])->assertStatus(403);
        $this->actingAs($this->lead, 'api')->patchJson("/api/backup/disks/{$disk}", ['label' => ' archive-1 ', 'location' => 'Safe'])->assertStatus(409)->assertJsonPath('error', 'label_taken');
        $this->actingAs($this->lead, 'api')->patchJson("/api/backup/disks/{$disk}", ['location' => 'Safe', 'custodian' => 'Rose'])->assertStatus(200)->assertJsonPath('disk.location', 'Safe')->assertJsonPath('disk.custodian', 'Rose')->assertJsonPath('disk.label', 'ARCHIVE-2');
        $this->assertDatabaseHas('audit_logs', ['action' => 'backup_disk.updated', 'user_id' => $this->lead->id]);

        // The dashboard as a file
        $csv = $this->actingAs($this->lead, 'api')->get('/api/backup/export')->assertStatus(200)->assertDownload();

        $this->assertStringContainsString('Editors', $csv->streamedContent());
        $this->assertStringContainsString('"Jane Wanjiru",,4,0,0%,,4,,yes', $csv->streamedContent());
        $this->assertStringContainsString('Disks', $csv->streamedContent());
        $this->assertStringContainsString('Runs', $csv->streamedContent());
        // With no meeting in progress, no run starts
        $this->meeting->update(['status' => 'completed']);
        $this->markedDisk('ARCHIVE-3');
        $this->ask($this->janesDevice, 'POST', '/api/agent/backup/runs', ['drive_id' => BackupDrive::where('label', 'ARCHIVE-3')->value('id'), 'planned' => 1])->assertStatus(409)->assertJsonPath('error', 'no_meeting');
    }

    public function test_a_disk_that_runs_out_of_room_and_one_that_is_never_marked_are_problems(): void
    {
        $this->seedClips();
        $registered = $this->registerDisk('ARCHIVE-9')->assertStatus(201);
        $disk = $this->markedDisk('ARCHIVE-1', $this->janesDevice, ['free_bytes' => 60]);
        $drive = BackupDrive::where('label', 'ARCHIVE-1')->first();
        $this->runOn($this->janesDevice, $drive->id);

        $problems = $this->actingAs($this->lead, 'api')->getJson('/api/backup')->assertStatus(200)->json('problems');
        $kinds = array_column($problems, 'kind');

        $this->assertContains('disk_full', $kinds);
        $this->assertContains('unmarked', $kinds);
        $this->assertSame('ARCHIVE-9 is registered and was never plugged in. Bring its code to the first desk.', collect($problems)->firstWhere('kind', 'unmarked')['text']);

        // Room came back: not full any more
        $this->ask($this->janesDevice, 'POST', '/api/agent/backup/disk/seen', ['token' => $disk['disk']['token'], 'free_bytes' => 2500])->assertStatus(200);
        $this->assertNotContains('disk_full', array_column($this->actingAs($this->lead, 'api')->getJson('/api/backup')->json('problems'), 'kind'));
    }

    private function personOf(string $role): User
    {
        return $this->userWithRoles($role);
    }

    /** A group of the meeting with the editors given in it */
    private function aGroup(string $name, User $leader, array $editors): \App\Models\Group
    {
        $group = \App\Models\Group::create(['group_code' => 'GRP-'.\Illuminate\Support\Str::random(4), 'name' => $name, 'event_id' => $this->meeting->id, 'leader_id' => $leader->id]);

        foreach ($editors as $editor) {
            \Illuminate\Support\Facades\DB::table('group_members')->insert(['group_id' => $group->id, 'user_id' => $editor->id, 'created_at' => now(), 'updated_at' => now()]);
        }

        return $group;
    }

    /** What the records say, counted without the backup service: per editor, the clips that count for the second copy and those with a verified copy on a disk in service. */
    private function countedFromRecords(): array
    {
        $inService = BackupDrive::query()->get()->filter(fn (BackupDrive $drive) => $drive->inService())->pluck('id')->all();
        $copied = Backup::query()->where('is_verified', true)->whereIn('backup_drive_id', $inService)->pluck('media_id')->unique()->all();
        $rows = [];

        foreach (Media::where('event_id', $this->meeting->id)->whereIn('tag_status', [Media::TAG_TAGGED, Media::TAG_UNTAGGED])->get(['id', 'editor_id']) as $clip) {
            $row = &$rows[(int) $clip->editor_id];
            $row ??= ['clips' => 0, 'on_disk' => 0];
            $row['clips']++;

            if (in_array($clip->id, $copied, true)) {
                $row['on_disk']++;
            }
            unset($row);
        }

        return $rows;
    }

    /** The team's report, the leaders' summary and the close-out board all say what the records say. */
    private function assertEveryNumberEqualsTheRecords(string $when): array
    {
        $counted = $this->countedFromRecords();
        $report = $this->actingAs($this->lead, 'api')->getJson('/api/backup')->assertStatus(200);

        foreach ($report->json('editors') as $row) {
            $mine = $counted[$row['user_id']] ?? ['clips' => 0, 'on_disk' => 0];

            $this->assertSame($mine, ['clips' => $row['clips'], 'on_disk' => $row['on_disk']], $when);
            $this->assertSame($mine['clips'] > 0 ? (int) round($mine['on_disk'] / $mine['clips'] * 100) : 100, $row['percent'], $when);
        }

        $this->assertSame(array_sum(array_column($counted, 'clips')), $report->json('team.clips'), $when);
        $this->assertSame(array_sum(array_column($counted, 'on_disk')), $report->json('team.on_disk'), $when);

        $summary = $this->actingAs($this->personOf('team-lead'), 'api')->getJson('/api/backup/summary')->assertStatus(200);

        $this->assertSame([$report->json('team.clips'), $report->json('team.on_disk'), $report->json('team.percent')], [$summary->json('team.clips'), $summary->json('team.on_disk'), $summary->json('team.percent')], $when);

        $closeout = $this->actingAs($this->personOf('admin'), 'api')->getJson('/api/closeout')->assertStatus(200);

        foreach ($closeout->json('editors') as $row) {
            $mine = $counted[$row['user_id']] ?? ['clips' => 0, 'on_disk' => 0];

            $this->assertSame($mine, ['clips' => $row['backup']['clips'], 'on_disk' => $row['backup']['on_disk']], $when);
        }

        $this->assertSame($report->json('team.on_disk'), $closeout->json('totals.backup_on_disk'), $when);

        return $report->json();
    }

    /**
     * The lines of a round of the report as they stand, by editor (`[editor id => state]`), compared
     * whichever order the lines come in.
     */
    private function assertLines(array $report, int $round, array $expected, string $when = ""): void
    {
        $actual = [];

        foreach ($report['rounds']['rounds'][$round]['lines'] as $line) {
            $actual[$line['user_id']] = $line['state'];
        }

        ksort($actual);
        ksort($expected);

        $this->assertSame($expected, $actual, $when);
    }

    /** One editor's line of the report */
    private function rowOf(array $report, User $editor): array
    {
        return collect($report['editors'])->firstWhere('user_id', $editor->id);
    }

    /**
     * A day of the backup team, from the morning to the night (the drill of Gate 6 as the server
     * plays it): three editors, two disks, three rounds; a copy with a wrong hash, a disk lost with
     * the only copies of two editors on it, found and read back, a disk chosen instead, one retired.
     * After every turn the report, the leaders' summary and the close-out board equal the records.
     */
    public function test_a_day_of_the_backup_team_from_morning_to_night_and_every_number_equals_the_records(): void
    {
        SystemSetting::set('backup.round_times', '10:00,13:00,16:00', 'string', 'backup');
        $mary = User::factory()->create(['name' => 'Mary Njeri']);
        $mary->roles()->attach(\App\Models\Role::firstOrCreate(['slug' => 'editor'], ['name' => 'Editor']));
        $marysDevice = $this->device($mary);
        $tick = fn (string $time) => Carbon::setTestNow("2026-12-28 {$time}");

        // 08:30. The morning: last evening's clips wait for the first round
        $tick('08:30:00');
        $this->aClip($this->jane, 'C0001', ['checksum' => self::A, 'created_at' => now()->subHours(12)]);
        $this->aClip($this->jane, 'C0002', ['checksum' => self::B, 'created_at' => now()->subHours(12)]);
        $this->aClip($this->jane, 'C0003', ['checksum' => self::C, 'created_at' => now()->subHours(11)]);
        $this->aClip($this->jane, 'C0004', ['tag_status' => Media::TAG_UNTAGGED, 'display_filename' => null, 'original_filename' => 'FILE0004.MP4', 'created_at' => now()->subHours(11)]);
        $this->aClip($this->peter, 'P0001', ['checksum' => self::A, 'created_at' => now()->subHours(12)]);
        $this->aClip($this->peter, 'P0002', ['checksum' => self::B, 'created_at' => now()->subHours(12)]);
        foreach (['M0001' => self::A, 'M0002' => self::B, 'M0003' => self::C] as $tag => $hash) {
            $this->aClip($mary, $tag, ['checksum' => $hash, 'created_at' => now()->subHours(12)]);
        }
        $this->registerDisk('ARCHIVE-1')->assertStatus(201);
        $this->registerDisk('ARCHIVE-2')->assertStatus(201);

        $report = $this->assertEveryNumberEqualsTheRecords('the morning');

        $this->assertSame([9, 0, 0], [$report['team']['clips'], $report['team']['on_disk'], $report['team']['percent']]);
        $this->assertSame(['no_disk', 'no_disk', 'no_disk', 'unmarked', 'unmarked'], array_column($report['problems'], 'kind'), 'nobody has a disk yet, and the two new ones were never plugged in');
        $this->assertSame(['upcoming', 'upcoming', 'upcoming'], array_column($report['rounds']['rounds'], 'state'));

        // 10:00. The first round opens with a line for each of the three
        $tick('10:00:01');
        $this->artisan('gate1:backup')->assertSuccessful();
        $report = $this->assertEveryNumberEqualsTheRecords('the first round opens');
        $this->assertSame(['open', 'upcoming', 'upcoming'], array_column($report['rounds']['rounds'], 'state'));
        $this->assertLines($report, 0, [$this->jane->id => 'pending', $this->peter->id => 'pending', $mary->id => 'pending'], 'a line for each of the three');

        // 10:05. Jane's desk: ARCHIVE-1, registered in the morning, is marked here with its code, and one of her files does not hash as the server says
        $this->ask($this->janesDevice, 'POST', '/api/agent/backup/disk/bind', ['code' => BackupDrive::where('label', 'ARCHIVE-1')->value('registration_code'), 'hardware_id' => 'USB-ARCHIVE-1', 'fs_uuid' => 'UUID-ARCHIVE-1', 'capacity_bytes' => 4000, 'free_bytes' => 3000, 'filesystem' => 'exfat'])->assertStatus(200)->assertJsonPath('disk.state', 'in_service');
        $drive = $this->theDisk();
        $run = $this->runOn($this->janesDevice, $drive->id);
        $this->ask($this->janesDevice, 'POST', '/api/agent/backup/replicas', ['drive_id' => $drive->id, 'run_id' => $run->id, 'items' => [
            ['media_id' => 'MED-C0001', 'sha256' => self::A], ['media_id' => 'MED-C0002', 'sha256' => self::B], ['media_id' => 'MED-C0003', 'sha256' => self::A],
        ]])->assertStatus(200);
        $this->ask($this->janesDevice, 'POST', "/api/agent/backup/runs/{$run->id}/end", ['reason' => 'finished', 'copied' => 2])->assertStatus(200);

        // 10:10. Peter's desk: ARCHIVE-2 is marked here, and everything on it is right
        $this->ask($this->petersDevice, 'POST', '/api/agent/backup/disk/bind', ['code' => BackupDrive::where('label', 'ARCHIVE-2')->value('registration_code'), 'hardware_id' => 'USB-ARCHIVE-2', 'fs_uuid' => 'UUID-ARCHIVE-2', 'capacity_bytes' => 4000, 'free_bytes' => 3000, 'filesystem' => 'exfat'])->assertStatus(200)->assertJsonPath('disk.state', 'in_service');
        $drive2 = BackupDrive::where('label', 'ARCHIVE-2')->first();
        $run = $this->runOn($this->petersDevice, $drive2->id);
        $this->ask($this->petersDevice, 'POST', '/api/agent/backup/replicas', ['drive_id' => $drive2->id, 'run_id' => $run->id, 'items' => [
            ['media_id' => 'MED-P0001', 'sha256' => self::A], ['media_id' => 'MED-P0002', 'sha256' => self::B],
        ]])->assertStatus(200);
        $this->ask($this->petersDevice, 'POST', "/api/agent/backup/runs/{$run->id}/end", ['reason' => 'finished', 'copied' => 2])->assertStatus(200);

        $tick('10:15:00');
        $report = $this->assertEveryNumberEqualsTheRecords('after the first two desks');

        $this->assertSame([2, 4, 50], [(int) $this->rowOf($report, $this->jane)['on_disk'], $this->rowOf($report, $this->jane)['clips'], $this->rowOf($report, $this->jane)['percent']], 'the file that hashed otherwise is on record and does not count');
        $this->assertSame(100, $this->rowOf($report, $this->peter)['percent']);
        $this->assertSame(0, $this->rowOf($report, $mary)['on_disk']);
        $this->assertSame([4, 9, 44], [$report['team']['on_disk'], $report['team']['clips'], $report['team']['percent']]);
        $this->assertLines($report, 0, [$this->jane->id => 'partial', $this->peter->id => 'done', $mary->id => 'pending'], 'a line follows the run at the desk');
        $this->assertSame('ARCHIVE-1', $this->rowOf($report, $this->jane)['current_disk']['label']);

        // 11:30. The morning's work: Jane names one more
        $tick('11:30:00');
        $this->aClip($this->jane, 'C0006', ['checksum' => self::B, 'created_at' => now()]);

        // 13:00. The first round is told as it closed; the second opens for those with something new
        $tick('13:00:01');
        $this->artisan('gate1:backup')->assertSuccessful();
        $report = $this->assertEveryNumberEqualsTheRecords('the second round opens');

        $this->assertLines($report, 0, [$this->jane->id => 'partial', $this->peter->id => 'done', $mary->id => 'missed'], 'Mary’s line, nobody having come to her desk, is missed');
        $this->assertSame(2, count($report['rounds']['rounds'][1]['lines']), 'Peter has nothing new and a disk: no line');
        $this->assertSame(3, $report['rounds']['rounds'][1]['lines'][0]['new_clips']);
        $this->assertSame('Backup round 10:00: 2 of 3 not done', Notification::where('type', 'backup_round')->orderByDesc('id')->first()->title);

        // 13:10. Mary's desk with ARCHIVE-2, brought by the team
        $run = $this->runOn($marysDevice, $drive2->id, 'manual');
        $this->ask($marysDevice, 'POST', '/api/agent/backup/replicas', ['drive_id' => $drive2->id, 'run_id' => $run->id, 'items' => [
            ['media_id' => 'MED-M0001', 'sha256' => self::A], ['media_id' => 'MED-M0002', 'sha256' => self::B], ['media_id' => 'MED-M0003', 'sha256' => self::C],
        ]])->assertStatus(200);
        $this->ask($marysDevice, "POST", "/api/agent/backup/runs/{$run->id}/end", ['reason' => 'finished', 'copied' => 3])->assertStatus(200);

        // 13:20. Jane's desk again: the file that hashed otherwise is made once more, and the new one
        $run = $this->runOn($this->janesDevice, $drive->id);
        $this->ask($this->janesDevice, 'POST', '/api/agent/backup/replicas', ['drive_id' => $drive->id, 'run_id' => $run->id, 'items' => [
            ['media_id' => 'MED-C0003', 'sha256' => self::C], ['media_id' => 'MED-C0006', 'sha256' => self::B],
        ]])->assertStatus(200);
        $this->ask($this->janesDevice, "POST", "/api/agent/backup/runs/{$run->id}/end", ['reason' => 'finished', 'copied' => 2])->assertStatus(200);

        $tick('13:30:00');
        $report = $this->assertEveryNumberEqualsTheRecords('after the second desks');

        $this->assertSame([4, 5, 80], [$this->rowOf($report, $this->jane)['on_disk'], $this->rowOf($report, $this->jane)['clips'], $this->rowOf($report, $this->jane)['percent']]);
        $this->assertSame(100, $this->rowOf($report, $mary)['percent']);
        $this->assertSame('ARCHIVE-2', $this->rowOf($report, $mary)['current_disk']['label'], 'the disk to bring is the last one used at the desk');

        // 14:00. ARCHIVE-2 is lost with the only copies of two editors on it
        $tick('14:00:00');
        $this->actingAs($this->lead, 'api')->postJson("/api/backup/disks/{$drive2->id}/lost", ['note' => 'Left in the matatu'])->assertStatus(200)->assertJsonPath('disk.state', 'lost');
        $report = $this->assertEveryNumberEqualsTheRecords('ARCHIVE-2 lost');

        $this->assertSame(0, $this->rowOf($report, $this->peter)['on_disk']);
        $this->assertSame(0, $this->rowOf($report, $mary)['on_disk']);
        $this->assertNull($this->rowOf($report, $mary)['current_disk']);
        $this->assertSame(['no_disk', 'no_disk'], array_column($report['problems'], 'kind'), 'Peter and Mary have no disk to bring');
        $this->assertSame([4, 10, 40], [$report['team']['on_disk'], $report['team']['clips'], $report['team']['percent']]);

        // The lead brings Mary to ARCHIVE-1 instead, and the disk comes to her desk
        $this->actingAs($this->lead, 'api')->postJson("/api/backup/disks/{$drive->id}/assign", ['user_id' => $mary->id])->assertStatus(200);
        $run = $this->runOn($marysDevice, $drive->id, 'manual');
        $this->ask($marysDevice, 'POST', '/api/agent/backup/replicas', ['drive_id' => $drive->id, 'run_id' => $run->id, 'items' => [
            ['media_id' => 'MED-M0001', 'sha256' => self::A], ['media_id' => 'MED-M0002', 'sha256' => self::B], ['media_id' => 'MED-M0003', 'sha256' => self::C],
        ]])->assertStatus(200);
        $this->ask($marysDevice, "POST", "/api/agent/backup/runs/{$run->id}/end", ['reason' => 'finished', 'copied' => 3])->assertStatus(200);

        // 16:00. The second round closes, told; the last one opens
        $tick('16:00:01');
        $this->artisan('gate1:backup')->assertSuccessful();
        $report = $this->assertEveryNumberEqualsTheRecords('the last round opens');

        $this->assertLines($report, 1, [$this->jane->id => 'partial', $mary->id => 'done']);
        $this->assertSame(2, count($report['rounds']['rounds'][2]['lines']), 'Jane has one kept clip to copy, Peter has no disk');
        $this->assertSame('Backup round 13:00: 1 of 2 not done', Notification::where('type', 'backup_round')->orderByDesc('id')->first()->title);

        // 17:00. ARCHIVE-2 is found: it counts again once it has been read back, and one file on it is gone
        $tick('17:00:00');
        $this->actingAs($this->lead, 'api')->postJson("/api/backup/disks/{$drive2->id}/found")->assertStatus(200)->assertJsonPath('disk.state', 'needs_check');
        $this->assertSame(0, $this->rowOf($this->assertEveryNumberEqualsTheRecords('found, not yet read back'), $this->peter)['on_disk']);
        $this->ask($this->petersDevice, 'GET', "/api/agent/backup/disk/{$drive2->id}/checklist")->assertStatus(200);
        $this->ask($this->petersDevice, 'POST', "/api/agent/backup/disk/{$drive2->id}/checked", ['results' => [
            ['media_id' => 'MED-P0001', 'state' => 'ok'], ['media_id' => 'MED-P0002', 'state' => 'missing'],
        ]])->assertStatus(200)->assertJsonPath('disk.state', 'in_service');
        $report = $this->assertEveryNumberEqualsTheRecords('read back');

        $this->assertSame([1, 2], [$this->rowOf($report, $this->peter)['on_disk'], $this->rowOf($report, $this->peter)['clips']], 'what was read back and matched counts; what is gone does not');
        $gone = collect($report['problems'])->firstWhere('kind', 'copy_missing');

        $this->assertSame('ARCHIVE-2: 1 file was gone or unreadable when it was read back. Peter Kamau has clips to copy again.', $gone['text'], 'a file found gone at a read-back is something to see to, and is said so');
        $this->assertSame('warning', $gone['severity']);
        $this->assertSame('ARCHIVE-2', $this->rowOf($report, $this->peter)['current_disk']['label']);
        // The file that is gone is on the plan again, and copying it again counts again
        $plan = $this->ask($this->petersDevice, 'GET', "/api/agent/backup/disk/{$drive2->id}/plan")->assertStatus(200);

        $this->assertContains('MED-P0002', array_column($plan->json('clips'), 'media_id'));
        $this->ask($this->petersDevice, 'POST', '/api/agent/backup/replicas', ['drive_id' => $drive2->id, 'items' => [['media_id' => 'MED-P0002', 'sha256' => self::B]]])->assertStatus(200);
        $report = $this->assertEveryNumberEqualsTheRecords('the gone file copied again');

        $this->assertSame([2, 2], [$this->rowOf($report, $this->peter)['on_disk'], $this->rowOf($report, $this->peter)['clips']]);
        $this->assertNotContains('copy_missing', array_column($report['problems'], 'kind'), 'copied again, it is no longer something to see to');

        // 18:00. The last round closes two hours after the last hour of the day
        $tick('18:00:01');
        $this->artisan('gate1:backup')->assertSuccessful();
        $report = $this->assertEveryNumberEqualsTheRecords('the day over');

        $this->assertLines($report, 2, [$this->jane->id => 'missed', $this->peter->id => 'missed']);
        $this->assertSame(['closed', 'closed', 'closed'], array_column($report['rounds']['rounds'], 'state'));
        $this->assertSame('Backup round 16:00: 2 of 2 not done', Notification::where('type', 'backup_round')->orderByDesc('id')->first()->title);

        // 19:00. ARCHIVE-1 is retired: what is on it is no longer a copy, and its editors are shown as having no disk.
        // Mary's three count all the same, on ARCHIVE-2 since it was read back; Jane's four were on ARCHIVE-1 alone
        $tick('19:00:00');
        $this->actingAs($this->lead, 'api')->postJson("/api/backup/disks/{$drive->id}/retire")->assertStatus(200)->assertJsonPath('disk.state', 'retired');
        $report = $this->assertEveryNumberEqualsTheRecords('ARCHIVE-1 retired');

        $this->assertSame([0, 5], [$this->rowOf($report, $this->jane)['on_disk'], $this->rowOf($report, $this->jane)['clips']]);
        $this->assertNull($this->rowOf($report, $this->jane)['current_disk']);
        $this->assertSame([3, 3], [$this->rowOf($report, $mary)['on_disk'], $this->rowOf($report, $mary)['clips']]);
        $this->assertSame([5, 10, 50], [$report['team']['on_disk'], $report['team']['clips'], $report['team']['percent']]);
        $this->assertSame('retired', collect($report['disks'])->firstWhere('label', 'ARCHIVE-1')['state']);
        $this->assertSame(3, Notification::where('type', 'backup_round')->where('user_id', $this->lead->id)->count(), 'told once for each of the three rounds, and never again');
    }

    /**
     * A hundred editors and thirty thousand clips, half of them on one of three disks: the report, the
     * leaders' summary, the close-out board and the minute of the clock, timed. The rows are written as
     * they are made, an editor at a time, so that the test itself asks for little memory.
     */
    public function test_the_report_the_leaders_summary_and_the_close_out_answer_quickly_for_a_hundred_editors_and_thirty_thousand_clips(): void
    {
        foreach (['ARCHIVE-1', 'ARCHIVE-2', 'ARCHIVE-3'] as $label) {
            $this->markedDisk($label);
        }
        $disks = BackupDrive::query()->where('label', 'like', 'ARCHIVE-%')->orderBy('id')->get();
        $now = now();
        $pairs = [];

        for ($at = 0; $at < 100; $at++) {
            $editor = $this->personOf('editor');
            $disk = $disks[$at % 3]->id;
            $rows = [];
            $copies = [];

            for ($clip = 0; $clip < 300; $clip++) {
                $mediaId = 'MED-'.Str::random(8);
                $rows[] = [
                    'media_id' => $mediaId, 'clip_tag' => Str::random(8), 'filename' => 'C.MP4', 'original_filename' => 'C.MP4', 'file_path' => '/c.mp4', 'size_bytes' => 1000,
                    'event_id' => $this->meeting->id, 'editor_id' => $editor->id, 'status' => 'indexed', 'ingest_state' => Media::INGEST_LOCAL_VERIFIED, 'tag_status' => Media::TAG_TAGGED,
                    'storage_state' => Media::STORAGE_STORED, 'checksum' => self::A, 'created_at' => $now, 'updated_at' => $now,
                ];
            }

            DB::table('media')->insert($rows);
            unset($rows);

            // Half of the editor's clips have a verified copy on their disk
            $ids = DB::table('media')->where('editor_id', $editor->id)->orderBy('id')->pluck('id')->all();

            foreach ($ids as $at2 => $id) {
                if ($at2 % 2 === 0) {
                    $copies[] = ['media_id' => $id, 'backup_drive_id' => $disk, 'backed_up_by' => $editor->id, 'backup_path' => 'x.mp4', 'checksum' => self::A, 'is_verified' => true, 'verified_by' => $editor->id, 'verified_at' => $now, 'bytes' => 1000, 'created_at' => $now, 'updated_at' => $now];
                }
            }

            DB::table('backups')->insert($copies);
            $pairs[] = ['backup_drive_id' => $disk, 'user_id' => $editor->id, 'current' => true, 'first_at' => $now, 'last_at' => $now, 'created_at' => $now, 'updated_at' => $now];
        }

        DB::table('backup_drive_editors')->insert($pairs);
        unset($pairs);

        $time = function (callable $call): float {
            $started = microtime(true);
            $call();

            return round((microtime(true) - $started) * 1000);
        };
        $lead = $this->personOf('team-lead');
        $admin = $this->personOf('admin');
        $seeded = memory_get_peak_usage(true);

        $ms = [
            'the report' => $time(fn () => $this->actingAs($this->lead, 'api')->getJson('/api/backup')->assertStatus(200)->assertJsonPath('team.clips', 30_000)),
            'the leaders\' summary' => $time(fn () => $this->actingAs($lead, 'api')->getJson('/api/backup/summary')->assertStatus(200)->assertJsonPath('team.on_disk', 15_000)),
            'the close-out board' => $time(fn () => $this->actingAs($admin, 'api')->getJson('/api/closeout')->assertStatus(200)),
            'the minute of the clock' => $time(fn () => $this->artisan('gate1:backup')->assertSuccessful()),
            'the report again, a round open' => $time(fn () => $this->actingAs($this->lead, 'api')->getJson('/api/backup')->assertStatus(200)),
        ];

        fwrite(STDERR, "\n".collect($ms)->map(fn (float $took, string $name) => "{$name} {$took} ms")->implode(', ').', for a hundred editors and thirty thousand clips on the test runner; '.round((memory_get_peak_usage(true) - $seeded) / 1048576).' MB more at the most while answering'."\n");

        foreach ($ms as $name => $took) {
            $this->assertLessThan(5000, $took, $name.' must not be one query per editor');
        }
    }

    public function test_leaders_see_the_share_of_their_own_editors_and_the_close_out_carries_it(): void
    {
        $this->seedClips();
        $this->markedDisk();
        $run = $this->runOn($this->janesDevice, $this->theDisk()->id);
        $this->ask($this->janesDevice, 'POST', '/api/agent/backup/replicas', ['drive_id' => $this->theDisk()->id, 'run_id' => $run->id, 'items' => [['media_id' => 'MED-C0001', 'sha256' => self::A]]])->assertStatus(200);
        $this->ask($this->janesDevice, 'POST', "/api/agent/backup/runs/{$run->id}/end", ['reason' => 'finished', 'copied' => 1])->assertStatus(200);

        $leader = $this->personOf('group-leader');
        $east = $this->aGroup('Nairobi East', $leader, [$this->jane]);

        // The backup team: the whole meeting. Jane has four clips that count (three named, one kept without a name) and one on the disk
        $team = $this->actingAs($this->lead, 'api')->getJson('/api/backup/summary')->assertStatus(200);

        $team->assertJsonPath('team.editors', 2)->assertJsonPath('team.clips', 5)->assertJsonPath('team.on_disk', 1)->assertJsonPath('team.percent', 20)->assertJsonPath('team.not_yet', 4)->assertJsonPath('team.overdue', 1);
        $this->assertEqualsCanonicalizing([$this->jane->id, $this->peter->id], array_column($team->json('editors'), 'user_id'));
        $this->assertSame([$east->id], collect($team->json('editors'))->firstWhere('user_id', $this->jane->id)['group_ids']);

        // A group leader: their own editors only, and the numbers counted over those, never over the meeting (O-3)
        $mine = $this->actingAs($leader, 'api')->getJson('/api/backup/summary')->assertStatus(200);

        $mine->assertJsonPath('team.editors', 1)->assertJsonPath('team.clips', 4)->assertJsonPath('team.on_disk', 1)->assertJsonPath('team.percent', 25)->assertJsonPath('team.not_yet', 3)->assertJsonPath('team.overdue', 0);
        $this->assertSame([$this->jane->id], array_column($mine->json('editors'), 'user_id'));
        $this->assertSame('Nairobi East', $mine->json('editors.0.groups.0'));
        $this->actingAs($this->personOf('group-leader'), 'api')->getJson('/api/backup/summary')->assertStatus(200)->assertJsonPath('team.editors', 0)->assertJsonPath('team.clips', 0);

        // The close-out board and its record say what is on a disk per editor, counted the same way
        $admin = $this->personOf('admin');
        $board = $this->actingAs($admin, 'api')->getJson('/api/closeout')->assertStatus(200);

        $this->assertSame(['clips' => 4, 'on_disk' => 1, 'percent' => 25], collect($board->json('editors'))->firstWhere('user_id', $this->jane->id)['backup']);
        $this->assertSame(['clips' => 1, 'on_disk' => 0, 'percent' => 0], collect($board->json('editors'))->firstWhere('user_id', $this->peter->id)['backup']);
        $board->assertJsonPath('totals.backup_on_disk', 1)->assertJsonPath('totals.backup_clips', 5)->assertJsonPath('totals.backup_percent', 20);

        $csv = $this->actingAs($admin, 'api')->get('/api/closeout/export?event_id='.$this->meeting->id)->assertStatus(200);
        $lines = array_values(array_filter(explode("\n", trim($csv->getContent()))));

        $this->assertStringStartsWith('editor,group,cards,loaded,renamed,discarded,uploaded_untagged,on_server,on_backup_disk,backup_clips,backup_percent,failed', $lines[1]);
        // A name with a space in it is written quoted, as the record always has
        $jane = collect($lines)->first(fn (string $line) => str_starts_with($line, '"Jane Wanjiru"'));

        $this->assertNotNull($jane);
        $this->assertStringContainsString(',1,4,25,', $jane);
    }

    public function test_a_group_leader_is_told_of_a_round_through_their_own_editors_only(): void
    {
        $this->seedClips();
        SystemSetting::set('backup.round_times', '11:00', 'string', 'backup');

        // East's leader is only a group leader; Coast's leads a group and the team as well
        $east = $this->personOf('group-leader');
        $coast = $this->personOf('group-leader');
        $coast->roles()->attach(\App\Models\Role::firstOrCreate(['slug' => 'team-lead'], ['name' => 'Team lead']));
        $this->aGroup('Nairobi East', $east, [$this->jane]);
        $this->aGroup('Coast', $coast, [$this->peter]);

        // The round opens at 11:00, nobody backs up, and its window closes two hours later
        Carbon::setTestNow('2026-12-28 11:00:01');
        $this->artisan('gate1:backup')->assertSuccessful();
        $this->assertSame(0, Notification::where('type', 'backup_round')->count());
        Carbon::setTestNow('2026-12-28 13:00:01');
        $this->artisan('gate1:backup')->assertSuccessful();

        $told = Notification::where('type', 'backup_round')->orderBy('id')->get();

        // The team's note: the whole round, to the backup leads, the coordinator and the administrators
        $this->assertSame('Backup round 11:00: 2 of 2 not done', $told->firstWhere('user_id', $this->lead->id)->title);
        $this->assertSame('Jane Wanjiru (missed), Peter Kamau (missed).', $told->firstWhere('user_id', $this->lead->id)->body);
        $this->assertSame(['backup', 'event_id'], array_keys($told->firstWhere('user_id', $this->lead->id)->data));

        // East's leader: Jane's line only, in words that say whose they are, leading to the board
        $mine = $told->where('user_id', $east->id);

        $this->assertSame(1, $mine->count());
        $this->assertSame('Backup round 11:00: 1 of your editors not done', $mine->first()->title);
        $this->assertSame('Jane Wanjiru (missed).', $mine->first()->body);
        $this->assertSame('warning', $mine->first()->severity);
        $this->assertSame(['backup', 'leaders', 'event_id'], array_keys($mine->first()->data));

        // One who leads a group and the team hears of it once, as the coordinator
        $this->assertSame(1, $told->where('user_id', $coast->id)->count());
        $this->assertSame('Backup round 11:00: 2 of 2 not done', $told->firstWhere('user_id', $coast->id)->title);

        // Told once
        $this->artisan('gate1:backup')->assertSuccessful();
        $this->assertSame($told->count(), Notification::where('type', 'backup_round')->count());
    }
}
