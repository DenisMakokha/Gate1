<?php

namespace Tests\Feature\Storage;

use App\Models\Backup;
use App\Models\BackupDrive;
use App\Models\BackupRun;
use App\Models\Event;
use App\Models\Group;
use App\Models\Media;
use App\Models\User;
use App\Services\BackupService;
use App\Support\ServerHealth;
use Carbon\Carbon;
use Tests\ApiTestCase;
use Tests\Support\MakesClips;

/**
 * The storage forecast (08, section 11): what the meeting has brought in and at what pace, how
 * much room the server has and how long it lasts, how much room each disk has and how long it
 * lasts at its own pace, whether the disks in service can hold what is still to copy, and whose
 * footage it is, by group and by editor, never to rank. Whoever runs the meeting reads it with the
 * storage team, as the menu and the manuals send him there.
 */
class StorageForecastTest extends ApiTestCase
{
    use MakesClips;

    private Event $meeting;

    private User $jane;

    private User $peter;

    private User $mary;

    /** The server's own room, as a test stands it in */
    private object $space;

    protected function setUp(): void
    {
        parent::setUp();

        $this->ensureRolesExist();   // before the editor role is looked for, so that every role is there
        Carbon::setTestNow('2026-12-30 10:00:00');
        $this->meeting = $this->meeting(['code' => 'NAIROBI-2027', 'name' => 'Nairobi 2027']);

        $this->jane = User::factory()->create(['name' => 'Jane Wanjiru']);
        $this->jane->roles()->attach(\App\Models\Role::firstOrCreate(['slug' => 'editor'], ['name' => 'Editor']));
        $this->peter = User::factory()->create(['name' => 'Peter Kamau']);
        $this->peter->roles()->attach(\App\Models\Role::firstOrCreate(['slug' => 'editor'], ['name' => 'Editor']));
        $this->mary = User::factory()->create(['name' => 'Mary Naliaka']);
        $this->mary->roles()->attach(\App\Models\Role::firstOrCreate(['slug' => 'editor'], ['name' => 'Editor']));

        $east = Group::create(['group_code' => 'GRP-EAST', 'name' => 'Nairobi East', 'event_id' => $this->meeting->id, 'is_active' => true]);
        $west = Group::create(['group_code' => 'GRP-WEST', 'name' => 'Coast', 'event_id' => $this->meeting->id, 'is_active' => true]);
        $east->members()->attach($this->jane);
        $west->members()->attach($this->peter);

        // A disk in service with room, one nearly full, one full, one lost and one retired
        $a = $this->backupDisk('ARCHIVE-1');
        $a->update(['capacity_bytes' => 10000, 'used_bytes' => 4000, 'free_bytes' => 6000, 'purpose' => 'primary']);

        $b = BackupDrive::create(['label' => 'ARCHIVE-2', 'hardware_id' => 'USB-ARCHIVE-2', 'fs_uuid' => 'UUID-ARCHIVE-2', 'capacity_bytes' => 20000, 'used_bytes' => 18000, 'free_bytes' => 2000, 'status' => BackupDrive::ACTIVE, 'marker_token' => 'token-ARCHIVE-2', 'marked_at' => now()->subDay(), 'registered_by' => $a->registered_by, 'purpose' => 'secondary']);
        $c = BackupDrive::create(['label' => 'ARCHIVE-3', 'hardware_id' => 'USB-ARCHIVE-3', 'fs_uuid' => 'UUID-ARCHIVE-3', 'capacity_bytes' => 5000, 'used_bytes' => 5000, 'free_bytes' => 0, 'status' => BackupDrive::ACTIVE, 'marker_token' => 'token-ARCHIVE-3', 'marked_at' => now()->subDay(), 'registered_by' => $a->registered_by, 'full_at' => now()->subHours(3)]);
        BackupDrive::create(['label' => 'ARCHIVE-4', 'hardware_id' => 'USB-ARCHIVE-4', 'fs_uuid' => 'UUID-ARCHIVE-4', 'capacity_bytes' => 5000, 'used_bytes' => 1000, 'free_bytes' => 4000, 'status' => BackupDrive::ACTIVE, 'marker_token' => 'token-ARCHIVE-4', 'marked_at' => now()->subDay(), 'registered_by' => $a->registered_by, 'lost_at' => now()->subHours(2)]);
        BackupDrive::create(['label' => 'OLD-1', 'hardware_id' => 'USB-OLD-1', 'fs_uuid' => 'UUID-OLD-1', 'capacity_bytes' => 1000, 'used_bytes' => 0, 'free_bytes' => 1000, 'status' => BackupDrive::RETIRED, 'marker_token' => 'token-OLD-1', 'marked_at' => now()->subDays(40), 'registered_by' => $a->registered_by]);

        // The meeting's footage: four clips that count (three renamed, one kept without a name), one set aside, one removed
        $j1 = $this->broughtIn('J1', $this->jane, 1000, '2026-12-28 12:00:00');
        $this->broughtIn('J2', $this->jane, 1000, '2026-12-29 12:00:00');
        $p1 = $this->broughtIn('P1', $this->peter, 3000, '2026-12-30 08:00:00');
        $this->broughtIn('M1', $this->mary, 500, '2026-12-29 15:00:00', ['tag_status' => Media::TAG_UNTAGGED, 'display_filename' => null]);
        $this->broughtIn('J3', $this->jane, 9000, '2026-12-28 13:00:00', ['tag_status' => Media::TAG_DISCARDED]);
        $removed = $this->broughtIn('J4', $this->jane, 9000, '2026-12-28 14:00:00');
        $removed->forceFill(['removed_from_storage_at' => now()->subHour()])->save();

        // One copy on the first disk, read back; one on the lost disk, which counts for nothing
        Backup::create(['media_id' => $j1->id, 'backup_drive_id' => $a->id, 'backed_up_by' => $this->jane->id, 'backup_path' => 'Gate 1/J1.mp4', 'checksum' => 'j1', 'is_verified' => true, 'verified_at' => now(), 'bytes' => 1000]);

        // P1 is on the server, verified within the last hour: the server's rate for the board's rule
        $p1->forceFill(['storage_state' => Media::STORAGE_STORED, 'storage_verified_at' => now()->subMinutes(30)])->save();

        // The last day's runs: 4000 bytes in 1000 seconds on the first disk, 2000 in 500 on the second
        $this->runOn($a, 4000, 1000, now()->subHour());
        $this->runOn($b, 2000, 500, now()->subHours(2));
        $this->runOn($c, 5000, 2500, now()->subHours(30));   // older than a day: no pace

        $this->space = new class extends ServerHealth
        {
            public array $seen = ['free_bytes' => 36000, 'total_bytes' => 360000, 'free_share' => 0.1];

            public function space(): array
            {
                return $this->seen;
            }
        };

        $this->app->instance(ServerHealth::class, $this->space);
    }

    protected function tearDown(): void
    {
        Carbon::setTestNow();

        parent::tearDown();
    }

    /** A clip of the meeting brought in at a moment in the app's clock */
    private function broughtIn(string $tag, User $editor, int $bytes, string $at, array $over = []): Media
    {
        $clip = $this->clip($this->meeting, $editor, $over + [
            'media_id' => 'MED-'.$tag, 'clip_tag' => $tag, 'size_bytes' => $bytes, 'tag_status' => Media::TAG_TAGGED, 'display_filename' => "NAME_{$tag}.mp4",
        ]);

        // The model does not take the moment of coming in at creation
        $clip->forceFill(['created_at' => Carbon::parse($at, config('app.timezone'))])->saveQuietly();

        return $clip;
    }

    private function runOn(BackupDrive $disk, int $bytes, int $seconds, Carbon $endedAt): BackupRun
    {
        return BackupRun::create([
            'event_id' => $this->meeting->id, 'backup_drive_id' => $disk->id, 'user_id' => $this->jane->id, 'triggered' => 'plug', 'planned' => 3, 'copied' => 3,
            'bytes' => $bytes, 'started_at' => $endedAt->copy()->subSeconds($seconds), 'ended_at' => $endedAt,
        ]);
    }

    /** Signed in as a role, the forecast asked for */
    private function ask(string $role, string $url = '/api/storage'): \Illuminate\Testing\TestResponse
    {
        $this->actingAsRole($role);

        return $this->getJson($url);
    }

    public function test_the_forecast_says_what_was_brought_in_at_what_pace_and_whose_it_is(): void
    {
        $this->ask('admin', '/api/storage?event_id='.$this->meeting->id)
            ->assertStatus(200)
            ->assertJsonPath('event.code', 'NAIROBI-2027')
            ->assertJsonPath('brought_in.clips', 4)
            ->assertJsonPath('brought_in.bytes', 5500)
            ->assertJsonPath('brought_in.by_day', [
                ['date' => '2026-12-28', 'clips' => 1, 'bytes' => 1000],
                ['date' => '2026-12-29', 'clips' => 2, 'bytes' => 1500],
                ['date' => '2026-12-30', 'clips' => 1, 'bytes' => 3000],
            ])
            ->assertJsonPath('pace.bytes_per_hour', 14400)
            ->assertJsonPath('pace.over_hours', 0.42)
            ->assertJsonPath('to_copy', ['clips' => 3, 'bytes' => 4500])
            ->assertJsonPath('room.free_bytes', 8000)
            ->assertJsonPath('room.enough', true)
            ->assertJsonPath('room.disks_needed', 0);
    }

    public function test_the_server_says_its_room_and_how_long_it_lasts_as_the_board_counts_it(): void
    {
        $server = $this->ask('admin')->assertStatus(200)
            ->assertJsonPath('event.id', $this->meeting->id)
            ->assertJsonPath('server.free_bytes', 36000)
            ->assertJsonPath('server.total_bytes', 360000)
            ->assertJsonPath('server.free_share', 0.1)
            ->json('server');

        // 3000 bytes stored in the last hour is 3000 / 3600 bytes a second: 36000 of room lasts 12 hours
        $this->assertEquals(12.0, $server['hours_left']);

        // Nothing stored in the last hour: no rate, and the page says so
        Media::where('clip_tag', 'P1')->update(['storage_verified_at' => now()->subHours(3)]);
        $this->ask('admin', '/api/storage')->assertJsonPath('server.hours_left', null);

        // A server whose room cannot be read says nulls, never a number made up
        $this->space->seen = ['free_bytes' => null, 'total_bytes' => null, 'free_share' => null];
        $this->ask('admin', '/api/storage')
            ->assertJsonPath('server.free_bytes', null)
            ->assertJsonPath('server.hours_left', null);
    }

    public function test_each_disk_says_its_room_and_how_long_it_lasts_at_its_own_pace(): void
    {
        $disks = $this->ask('backup-lead', '/api/storage')->assertStatus(200)->json('disks');

        $this->assertSame(['ARCHIVE-1', 'ARCHIVE-2', 'ARCHIVE-3', 'ARCHIVE-4', 'OLD-1'], array_column($disks, 'label'));
        $this->assertSame([
            'id' => $disks[0]['id'], 'label' => 'ARCHIVE-1', 'state' => 'in_service', 'purpose' => 'primary', 'capacity_bytes' => 10000, 'used_bytes' => 4000, 'free_bytes' => 6000, 'clips' => 1, 'bytes' => 1000, 'hours_left' => 0.4,
        ], $disks[0]);
        $this->assertSame(2000, $disks[1]['free_bytes']);
        $this->assertSame(0.1, $disks[1]['hours_left']);
        $this->assertSame(0, $disks[2]['free_bytes']);
        $this->assertSame(null, $disks[2]['hours_left'], 'a full disk with no run in the last day has no pace');
        $this->assertSame('lost', $disks[3]['state']);
        $this->assertSame(null, $disks[3]['hours_left'], 'a lost disk is written to no more');
        $this->assertSame('retired', $disks[4]['state']);
    }

    public function test_the_room_is_set_against_what_is_still_to_copy(): void
    {
        // The first disk's room falls to 500: 2500 in service against 4500 to copy, and the largest disk registered holds 20000
        BackupDrive::where('label', 'ARCHIVE-1')->update(['free_bytes' => 500, 'used_bytes' => 9500]);
        app(BackupService::class)->forgetCoverage($this->meeting->id);

        $this->ask('admin', '/api/storage')
            ->assertJsonPath('room.free_bytes', 2500)
            ->assertJsonPath('room.enough', false)
            ->assertJsonPath('room.disks_needed', 1);

        // Nothing left to copy: the room is enough, however small
        Backup::create(['media_id' => Media::where('clip_tag', 'J2')->value('id'), 'backup_drive_id' => BackupDrive::where('label', 'ARCHIVE-1')->value('id'), 'backed_up_by' => $this->jane->id, 'backup_path' => 'Gate 1/J2.mp4', 'checksum' => 'j2', 'is_verified' => true, 'verified_at' => now(), 'bytes' => 1000]);
        app(BackupService::class)->forgetCoverage($this->meeting->id);

        $this->ask('admin', '/api/storage')
            ->assertJsonPath('to_copy', ['clips' => 2, 'bytes' => 3500])
            ->assertJsonPath('room.enough', false);
    }

    public function test_the_footage_is_said_by_group_and_by_editor_never_ranked(): void
    {
        $answer = $this->ask('team-lead', '/api/storage')->assertStatus(200);

        $answer->assertJsonPath('by_group', [
            ['group_id' => Group::where('group_code', 'GRP-EAST')->value('id'), 'group_code' => 'GRP-EAST', 'name' => 'Nairobi East', 'clips' => 2, 'bytes' => 2000, 'on_disk' => 1, 'on_disk_bytes' => 1000, 'editors' => 1],
            ['group_id' => Group::where('group_code', 'GRP-WEST')->value('id'), 'group_code' => 'GRP-WEST', 'name' => 'Coast', 'clips' => 1, 'bytes' => 3000, 'on_disk' => 0, 'on_disk_bytes' => 0, 'editors' => 1],
            ['group_id' => null, 'group_code' => null, 'name' => null, 'clips' => 1, 'bytes' => 500, 'on_disk' => 0, 'on_disk_bytes' => 0, 'editors' => 1],
        ])
            ->assertJsonCount(3, 'by_editor');

        $editors = collect($answer->json('by_editor'));

        $this->assertSame(['Jane Wanjiru', 'Mary Naliaka', 'Peter Kamau'], $editors->pluck('name')->all());
        $this->assertSame(['GRP-EAST', null, 'GRP-WEST'], $editors->pluck('group_code')->all());
        $this->assertSame([2, 1, 1], $editors->pluck('clips')->all());
        $this->assertSame([1000, 0, 0], $editors->pluck('on_disk_bytes')->all());
        $this->assertArrayNotHasKey('email', $editors->first());
    }

    public function test_whoever_runs_the_meeting_reads_it_with_the_storage_team_and_nobody_else(): void
    {
        foreach (['admin', 'team-lead', 'backup-lead', 'backup'] as $role) {
            $this->ask($role)->assertStatus(200);
        }

        foreach (['group-leader', 'qa', 'qa-lead', 'editor'] as $role) {
            $this->ask($role)->assertStatus(403);
        }
    }

    public function test_a_meeting_may_be_named_and_without_one_in_progress_nothing_is_said(): void
    {
        $older = $this->meeting(['code' => 'NAIROBI-2026', 'name' => 'Nairobi 2026', 'status' => 'completed', 'start_date' => '2026-12-01']);
        $this->clip($older, $this->jane, ['size_bytes' => 700, 'tag_status' => Media::TAG_TAGGED]);

        $this->ask('admin', '/api/storage?event_id='.$older->id)
            ->assertStatus(200)
            ->assertJsonPath('event.code', 'NAIROBI-2026')
            ->assertJsonPath('brought_in.clips', 1)
            ->assertJsonPath('brought_in.bytes', 700)
            ->assertJsonPath('to_copy', ['clips' => 1, 'bytes' => 700]);

        $this->ask('admin', '/api/storage?event_id=999999')->assertStatus(422);

        $this->meeting->update(['status' => 'completed']);
        $this->ask('admin', '/api/storage')
            ->assertStatus(200)
            ->assertJsonPath('event', null)
            ->assertJsonPath('brought_in', null)
            ->assertJsonPath('disks', []);
    }

    public function test_the_old_addresses_are_gone(): void
    {
        $this->actingAsRole('admin');

        $this->getJson('/api/storage/disk/1')->assertStatus(404);
        $this->postJson('/api/storage/check-alerts')->assertStatus(404);
    }
}
