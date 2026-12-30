<?php

namespace Tests\Feature\Backup;

use App\Models\Backup;
use App\Models\BackupDrive;
use App\Models\Event;
use App\Models\Group;
use App\Models\Media;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use Tests\ApiTestCase;
use Tests\Support\MakesClips;

/**
 * The share of the meeting's clips on disks as the Operations page reads it (08, section 11): counted by the one
 * rule of 6.3 (BackupService::coverage), a group leader's numbers over their own editors (05, O-3), and the disks
 * for the backup team and an administrator alone. Until 30 December 2026 the route was the earlier dashboard's: it
 * counted any copy on any disk, so a lost disk's copies still covered and a leader's numbers never fell when a disk
 * was lost. The other answers of that dashboard (its pending lists and its analytics, read by its mobile app alone)
 * and its ways to write a copy or a check by hand, offered nowhere, are gone with it.
 */
class BackupCoverageTest extends ApiTestCase
{
    use MakesClips;

    private Event $meeting;

    private User $jane;

    private User $peter;

    private User $lead;

    protected function setUp(): void
    {
        parent::setUp();

        $this->meeting = $this->meeting(['code' => 'NAIROBI-2027', 'name' => 'Nairobi 2027']);
        $this->jane = $this->actingAsRole('editor');
        $this->peter = $this->userWithRoles('editor');
        $this->lead = $this->actingAsRole('backup-lead');
    }

    private function aClip(User $editor, string $tag, array $over = []): Media
    {
        return $this->clip($this->meeting, $editor, $over + ['media_id' => 'MED-'.$tag, 'clip_tag' => $tag, 'size_bytes' => 1000, 'tag_status' => Media::TAG_TAGGED]);
    }

    /** A disk marked and in service unless said otherwise */
    private function disk(string $label, array $over = []): BackupDrive
    {
        return BackupDrive::create($over + [
            'label' => $label, 'hardware_id' => 'USB-'.$label, 'fs_uuid' => 'UUID-'.$label, 'capacity_bytes' => 4000, 'free_bytes' => 3000, 'used_bytes' => 0,
            'status' => BackupDrive::ACTIVE, 'marker_token' => 'token-'.$label, 'marked_at' => now()->subDay(), 'registered_by' => $this->lead->id, 'purpose' => 'primary',
        ]);
    }

    private function copy(Media $clip, BackupDrive $disk, bool $verified = true, int $bytes = 1000): Backup
    {
        return Backup::create(['media_id' => $clip->id, 'backup_drive_id' => $disk->id, 'backed_up_by' => $this->lead->id, 'backup_path' => "Gate 1/{$disk->label}/{$clip->media_id}.MP4", 'checksum' => Str::random(64), 'is_verified' => $verified, 'bytes' => $bytes]);
    }

    /** A group of the meeting with the editors given in it */
    private function aGroup(string $name, User $leader, array $editors): Group
    {
        $group = Group::create(['group_code' => 'GRP-'.Str::random(4), 'name' => $name, 'event_id' => $this->meeting->id, 'leader_id' => $leader->id]);

        foreach ($editors as $editor) {
            DB::table('group_members')->insert(['group_id' => $group->id, 'user_id' => $editor->id, 'created_at' => now(), 'updated_at' => now()]);
        }

        return $group;
    }

    /** Jane's clips: three named, one kept without a name, one set aside, one taken off the server; Peter: one named */
    private function seedClips(): array
    {
        return [
            'C0001' => $this->aClip($this->jane, 'C0001'),
            'C0002' => $this->aClip($this->jane, 'C0002'),
            'C0003' => $this->aClip($this->jane, 'C0003'),
            'C0004' => $this->aClip($this->jane, 'C0004', ['tag_status' => Media::TAG_UNTAGGED]),
            'set_aside' => $this->aClip($this->jane, 'C0005', ['tag_status' => Media::TAG_DISCARDED]),
            'removed' => $this->aClip($this->jane, 'C0006', ['removed_from_storage_at' => now()->subHour()]),
            'P0001' => $this->aClip($this->peter, 'P0001'),
            'elsewhere' => $this->clip($this->meeting(['code' => 'KISUMU-2027', 'name' => 'Kisumu 2027', 'status' => 'completed']), $this->jane, ['media_id' => 'MED-K0001', 'tag_status' => Media::TAG_TAGGED]),
        ];
    }

    /** The share as a role reads it: the meeting named unless the address says otherwise */
    private function share(string $role, ?string $query = null): TestResponse
    {
        $this->actingAsRole($role);

        return $this->getJson('/api/backup/coverage'.($query ?? '?event_id='.$this->meeting->id));
    }

    public function test_the_share_is_counted_as_the_backup_page_counts_it_and_the_disks_are_the_backup_teams_and_an_administrators(): void
    {
        $clips = $this->seedClips();
        $one = $this->disk('ARCHIVE-1');
        $two = $this->disk('ARCHIVE-2', ['purpose' => 'offsite', 'capacity_bytes' => 8000, 'free_bytes' => null, 'used_bytes' => 2500, 'location' => 'Server room cupboard', 'custodian' => 'Backup desk']);
        $old = $this->disk('OLD-9', ['status' => BackupDrive::RETIRED, 'purpose' => 'secondary']);
        $lost = $this->disk('LOST-3', ['lost_at' => now()->subHours(2)]);
        $never = $this->disk('NEW-5', ['marker_token' => null, 'marked_at' => null]);

        $this->copy($clips['C0001'], $one, true, 1000);
        $this->copy($clips['C0001'], $two, true, 1000);
        // A copy on a retired disk, one on a lost disk and one on a disk never plugged in cover nothing (6.3)
        $this->copy($clips['C0002'], $old);
        $this->copy($clips['C0003'], $lost);
        $this->copy($clips['C0003'], $never);
        // A copy whose hash did not match is kept on record and never counted
        $this->copy($clips['C0004'], $one, false);
        $this->copy($clips['P0001'], $two, true, 2000);
        // A clip set aside and one taken off the server are not among the clips, whatever is on the disks
        $this->copy($clips['set_aside'], $one);
        $this->copy($clips['removed'], $one);
        $this->copy($clips['elsewhere'], $one);

        // Whoever looks after the meeting has the numbers and not the disks
        $answer = $this->share('team-lead')->assertOk();

        $this->assertSame(['id' => $this->meeting->id, 'code' => 'NAIROBI-2027', 'name' => 'Nairobi 2027'], $answer->json('event'));
        $this->assertSame(['clips' => 5, 'on_disk' => 2, 'not_yet' => 3, 'percent' => 40], $answer->json('team'), 'five clips count (three named, one kept without a name, Peter\'s one); two are on a disk in service');
        $this->assertNull($answer->json('disks'), 'the numbers are the coordinator\'s to read; the disks are not');

        // The backup team and an administrator have the disks too, as the Backup page says them, in service first
        $this->actingAs($this->lead, 'api');

        $disks = $this->getJson('/api/backup/coverage?event_id='.$this->meeting->id)->assertOk()->json('disks');

        $this->assertSame(['ARCHIVE-1', 'ARCHIVE-2', 'LOST-3', 'NEW-5', 'OLD-9'], array_column($disks, 'label'), 'in service first, then by label');
        $this->assertSame(['in_service', 'in_service', 'lost', 'unmarked', 'retired'], array_column($disks, 'state'));
        $this->assertSame([1, 2, 0, 0, 0], array_column($disks, 'clips'), 'what each disk holds of the meeting that counts');
        $this->assertSame([1000, 3000, 0, 0, 0], array_column($disks, 'bytes'));
        $this->assertSame(['primary', 'offsite', 'primary', 'primary', 'secondary'], array_column($disks, 'purpose'));
        $this->assertSame(['Backup desk', 'Server room cupboard'], [$disks[1]['custodian'], $disks[1]['location']]);
        $this->assertSame(['capacity_bytes' => 4000, 'used_bytes' => 0, 'free_bytes' => 3000], array_intersect_key($disks[0], ['capacity_bytes' => 1, 'used_bytes' => 1, 'free_bytes' => 1]));
        $this->assertNull($disks[1]['free_bytes'], 'the disk itself has not said how much room it has');

        $this->share('admin')->assertOk()->assertJsonCount(5, 'disks')->assertJsonPath('team.percent', 40);

        // The share is whoever looks after the meeting's
        foreach (['editor', 'qa', 'broadcast'] as $refused) {
            $this->share($refused)->assertForbidden();
        }
    }

    public function test_a_disk_marked_lost_takes_its_clips_off_the_share_on_the_same_read(): void
    {
        $clips = $this->seedClips();
        $one = $this->disk('ARCHIVE-1');
        $this->copy($clips['C0001'], $one);
        $this->copy($clips['C0002'], $one);

        $this->assertSame(2, $this->share('team-lead')->assertOk()->json('team.on_disk'));

        $this->actingAs($this->lead, 'api');
        $this->postJson("/api/backup/disks/{$one->id}/lost", ['note' => 'Left in the matatu'])->assertOk();

        // The count is kept five seconds, and a write that changes what counts forgets it at once: a leader sees the numbers fall on the same read
        $this->assertSame(['clips' => 5, 'on_disk' => 0, 'not_yet' => 5, 'percent' => 0], $this->share('team-lead')->assertOk()->json('team'), 'nothing on a lost disk is a copy, until it is found and read back');

        $this->actingAs($this->lead, 'api');
        $this->postJson("/api/backup/disks/{$one->id}/found")->assertOk();
        $found = $this->getJson('/api/backup/coverage?event_id='.$this->meeting->id)->assertOk();

        $this->assertSame('needs_check', $found->json('disks.0.state'), 'found, and to be read back before anything on it counts again');
        $this->assertSame(0, $found->json('team.on_disk'));
    }

    public function test_a_group_leaders_numbers_are_over_their_own_editors(): void
    {
        $clips = $this->seedClips();
        $one = $this->disk('ARCHIVE-1');
        $this->copy($clips['C0001'], $one);
        $this->copy($clips['P0001'], $one);

        $leader = $this->userWithRoles('group-leader');
        $this->aGroup('Nairobi East', $leader, [$this->jane]);

        $this->actingAs($leader, 'api');

        $mine = $this->getJson('/api/backup/coverage?event_id='.$this->meeting->id)->assertOk();

        $this->assertSame(['clips' => 4, 'on_disk' => 1, 'not_yet' => 3, 'percent' => 25], $mine->json('team'), 'Jane\'s clips, as the rest of the Operations page is the leader\'s own editors');
        $this->assertNull($mine->json('disks'));

        // A leader of no group in the meeting has nothing to count (the Backup page's summary says the same)
        $none = $this->userWithRoles('group-leader');
        $this->actingAs($none, 'api');

        $this->assertSame(['clips' => 0, 'on_disk' => 0, 'not_yet' => 0, 'percent' => 100], $this->getJson('/api/backup/coverage?event_id='.$this->meeting->id)->assertOk()->json('team'));

        $this->assertSame(2, $this->share('team-lead')->assertOk()->json('team.on_disk'), 'the coordinator has the whole meeting');
    }

    public function test_the_meeting_in_progress_is_read_when_none_is_named_and_nothing_is_counted_without_one(): void
    {
        $clips = $this->seedClips();
        $this->copy($clips['C0001'], $this->disk('ARCHIVE-1'));

        $this->assertSame(1, $this->share('team-lead', '')->assertOk()->json('team.on_disk'));
        $this->share('team-lead', '?event_id=999999')->assertStatus(422);
        $this->share('team-lead', '?event_id=abc')->assertStatus(422);

        // A closed meeting may be named, and counts as it stands
        $this->meeting->update(['status' => 'completed']);

        $named = $this->share('team-lead')->assertOk();

        $this->assertSame($this->meeting->id, $named->json('event.id'));
        $this->assertSame(1, $named->json('team.on_disk'));

        // With no meeting in progress and none named there is nothing to say
        $none = $this->share('team-lead', '')->assertOk();

        $this->assertNull($none->json('event'));
        $this->assertSame(['clips' => 0, 'on_disk' => 0, 'not_yet' => 0, 'percent' => null], $none->json('team'));
        $this->assertNull($none->json('disks'));

        $this->actingAs($this->lead, 'api');

        $this->assertSame([], $this->getJson('/api/backup/coverage')->assertOk()->json('disks'));
    }

    public function test_the_earlier_dashboards_answers_are_gone_and_nothing_is_written_by_hand(): void
    {
        $clips = $this->seedClips();
        $one = $this->disk('ARCHIVE-1');

        $this->actingAs($this->lead, 'api');

        // Read by nothing on the dashboard since its pages were rebuilt; the frozen mobile app's Backups screen still names them
        foreach (['pending', 'analytics', 'pending-by-editor', 'pending-by-group', 'editor-disk-assignments', 'team-pending-total', "disk/{$one->id}"] as $gone) {
            $this->getJson('/api/backup/'.$gone)->assertStatus(404, $gone);
        }

        // Offered by no page: a disk registered without a code, a copy and its check written by hand. The server's record is what a desk reports, with the hash of the file it wrote (6.3)
        $this->postJson('/api/backup/disk/register', ['hardware_id' => 'USB-ELSE-1', 'name' => 'Elsewhere', 'capacity_bytes' => 1000])->assertStatus(404);
        $this->postJson('/api/backup/create', ['media_id' => $clips['C0001']->media_id, 'backup_drive_id' => $one->id, 'backup_path' => '/Volumes/X/C0001.MP4', 'checksum' => 'abc'])->assertStatus(404);
        $this->postJson('/api/backup/verify', ['media_id' => $clips['C0001']->media_id, 'backup_drive_id' => $one->id, 'checksum' => 'abc'])->assertStatus(404);

        $this->assertSame(0, Backup::count());
        $this->assertSame(1, BackupDrive::count());
        $this->assertSame(['label' => 'ARCHIVE-1', 'capacity_bytes' => 4000, 'purpose' => 'primary'], array_intersect_key($one->fresh()->toArray(), ['label' => 1, 'capacity_bytes' => 1, 'purpose' => 1]), 'a registered disk is not written over');
        $this->assertSame('indexed', $clips['C0001']->fresh()->status, 'a clip\'s standing is the server\'s to set, not a check\'s');
    }
}
