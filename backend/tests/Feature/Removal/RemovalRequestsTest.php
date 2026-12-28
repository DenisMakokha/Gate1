<?php

namespace Tests\Feature\Removal;

use App\Models\Agent;
use App\Models\AuditLog;
use App\Models\Backup;
use App\Models\BackupDrive;
use App\Models\DeviceMediaCopy;
use App\Models\Event;
use App\Models\Media;
use App\Models\Notification;
use App\Models\RemovalRequest;
use App\Models\RemovalRequestItem;
use App\Models\Role;
use App\Models\SystemSetting;
use App\Models\User;
use App\Services\MediaStorageService;
use Carbon\Carbon;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use RuntimeException;
use Tests\ApiTestCase;
use Tests\Support\MakesClips;

/**
 * Removal requests (07, 6.5; 06, S-18; 02, invariant 8). A clip leaves the server only when
 * an administrator asks for it with a reason and a second administrator approves; the job
 * removes the master, the preview and the picture, and the clip is removed from then on: in
 * no count, in no list, never uploaded again. Its copies on computers go at once by the
 * cleanup plan, whatever the policy says; its copies on disks are erased when each disk is
 * next at a desk.
 */
class RemovalRequestsTest extends ApiTestCase
{
    use MakesClips;

    private const HASH = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

    private string $root;

    private Event $meeting;

    private User $admin;

    private User $other;

    private User $jane;

    private Agent $janesDevice;

    protected function setUp(): void
    {
        parent::setUp();

        Carbon::setTestNow('2026-12-29 09:00:00');
        $this->root = sys_get_temp_dir().'/gate1-removal-'.Str::random(6);
        foreach (['masters', 'proxies', 'thumbs'] as $folder) {
            mkdir($this->root.'/'.$folder, 0775, true);
        }

        config([
            'gate1.media.masters_path' => $this->root.'/masters',
            'gate1.media.proxies_path' => $this->root.'/proxies',
            'gate1.media.thumbs_path' => $this->root.'/thumbs',
        ]);

        $this->meeting = $this->meeting(['code' => 'NAIROBI-2027', 'name' => 'Nairobi 2027']);
        $this->admin = $this->actingAsRole('admin');
        $this->other = User::factory()->create(['name' => 'Other Administrator']);
        $this->other->roles()->attach(Role::where('slug', 'admin')->firstOrFail());
        $this->jane = User::factory()->create(['name' => 'Jane Wanjiru']);
        $this->jane->roles()->attach(Role::firstOrCreate(['slug' => 'editor'], ['name' => 'Editor']));
        $this->janesDevice = $this->device($this->jane);
    }

    protected function tearDown(): void
    {
        foreach (['masters/NAIROBI-2027/Jane Wanjiru', 'masters/NAIROBI-2027', 'proxies/NAIROBI-2027', 'thumbs', 'masters', 'proxies'] as $folder) {
            @rmdir($this->root.'/'.$folder);
        }

        @rmdir($this->root);
        Carbon::setTestNow();

        parent::tearDown();
    }

    // ---------------------------------------------------------------- helpers

    /** A stored clip with its files on the server, as the upload leaves them. */
    private function stored(string $tag, array $over = [], bool $withFiles = true): Media
    {
        $clip = $this->clip($this->meeting, $this->jane, $over + [
            'media_id' => 'MED-'.$tag, 'clip_tag' => $tag, 'size_bytes' => 1000,
            'tag_status' => Media::TAG_TAGGED, 'display_filename' => "NAME_{$tag}.mp4", 'checksum' => self::HASH,
            'storage_state' => Media::STORAGE_STORED, 'storage_sha256' => self::HASH, 'storage_verified_at' => now(),
            'storage_path' => "NAIROBI-2027/Jane Wanjiru/{$tag}.mp4", 'proxy_path' => "NAIROBI-2027/{$tag}.mp4", 'thumbnail_path' => "{$tag}.jpg",
            'proxy_state' => Media::PROXY_READY,
        ]);

        if ($withFiles) {
            @mkdir($this->root.'/masters/NAIROBI-2027/Jane Wanjiru', 0775, true);
            @mkdir($this->root.'/proxies/NAIROBI-2027', 0775, true);
            file_put_contents($this->root.'/masters/'.$clip->storage_path, 'the footage of '.$tag);
            file_put_contents($this->root.'/proxies/'.$clip->proxy_path, 'the preview of '.$tag);
            file_put_contents($this->root.'/thumbs/'.$clip->thumbnail_path, 'the picture of '.$tag);
        }

        return $clip;
    }

    private function disk(string $label, bool $lost = false): BackupDrive
    {
        return BackupDrive::create([
            'label' => $label, 'hardware_id' => 'USB-'.$label, 'fs_uuid' => 'UUID-'.$label, 'capacity_bytes' => 4000, 'free_bytes' => 3000, 'used_bytes' => 0,
            'status' => BackupDrive::ACTIVE, 'lost_at' => $lost ? now() : null,
            'marker_token' => 'token-'.$label, 'marked_at' => now()->subDay(), 'registered_by' => $this->admin->id, 'purpose' => 'primary',
        ]);
    }

    private function onDisk(Media $clip, BackupDrive $disk): Backup
    {
        return Backup::create(['media_id' => $clip->id, 'backup_drive_id' => $disk->id, 'backed_up_by' => $this->jane->id, 'backup_path' => 'NAIROBI-2027/Jane Wanjiru/'.$clip->display_filename, 'checksum' => self::HASH, 'is_verified' => true, 'verified_at' => now(), 'bytes' => 1000]);
    }

    private function ask(User $who, array $clips, string $reason = 'The person filmed asked for it to go.'): TestResponse
    {
        return $this->actingAs($who, 'api')->postJson('/api/removal-requests', ['reason' => $reason, 'clips' => $clips]);
    }

    private function approve(User $who, RemovalRequest $request, ?string $note = null): TestResponse
    {
        return $this->actingAs($who, 'api')->postJson("/api/removal-requests/{$request->id}/approve", $note === null ? [] : ['note' => $note]);
    }

    private function asDevice(Agent $device, string $method, string $url, array $body = []): TestResponse
    {
        return $this->actingAs($device->user, 'api')->withHeader('X-Agent-Id', $device->agent_id)->json($method, $url, $body);
    }

    private function masterOf(Media $clip): string
    {
        return $this->root.'/masters/'.$clip->storage_path;
    }

    // ---------------------------------------------------------------- asking

    public function test_a_request_needs_a_reason_and_clips_that_are_stored_and_what_cannot_go_is_said(): void
    {
        $good = $this->stored('C0001');
        $queued = $this->stored('C0002', ['storage_state' => Media::STORAGE_QUEUED, 'storage_path' => null], false);

        // Read before anything is asked: by id, by tag, and the ones that cannot go
        // Read before anything is asked: by id, by tag, and the ones that cannot go
        $this->actingAs($this->admin, 'api')->postJson('/api/removal-requests/lookup', ['clips' => ['MED-C0001', 'C0002', 'NOPE-1', ' MED-C0001 ']])
            ->assertOk()->assertJsonPath('clips.0.may_request', true)->assertJsonPath('clips.0.filename', 'NAME_C0001.mp4')
            ->assertJsonPath('clips.1.why', 'not_stored')->assertJsonPath('clips.2.why', 'not_found')->assertJsonCount(3, 'clips');

        $this->ask($this->admin, ['MED-C0001'], 'no')->assertStatus(422)->assertJsonPath('error', 'reason_required');
        $this->actingAs($this->admin, 'api')->postJson('/api/removal-requests', ['reason' => 'Because.', 'clips' => []])->assertStatus(422);
        $this->ask($this->admin, ['NOPE-1', 'MED-C0002'], 'The person filmed asked for it to go.')->assertStatus(422)->assertJsonPath('error', 'nothing_to_remove')
            ->assertJsonPath('refused.0.reason', 'not_found')->assertJsonPath('refused.1.reason', 'not_stored');
        $this->assertSame(0, RemovalRequest::count());
        $this->assertNull($good->fresh()->removal_requested_at, 'nothing was kept on the way to a refusal');

        // The coordinator decides nothing
        $this->actingAsRole('team-lead');
        $this->postJson('/api/removal-requests', ['reason' => 'Because.', 'clips' => ['MED-C0001']])->assertStatus(403);

        $answer = $this->ask($this->admin, ['MED-C0001', 'MED-C0002'], 'The person filmed asked for it to go.')->assertOk()->json();

        $this->assertSame('requested', $answer['request']['state']);
        $this->assertSame(['MED-C0002'], array_column($answer['refused'], 'key'));
        $this->assertSame(1, $answer['request']['clips']);
        $this->assertSame('Nairobi 2027', $answer['request']['event']['name']);
        $this->assertNotNull($good->fresh()->removal_requested_at);
        $this->assertNull($queued->fresh()->removal_requested_at);
        $this->assertFileExists($this->masterOf($good), 'nothing goes before a second administrator approves');
        $this->assertSame(1, AuditLog::where('action', 'removal.requested')->count());

        // The other administrators are told; whoever asked is told too, with what was not taken
        $this->assertSame(['Other Administrator'], Notification::where('type', 'removal')->where('title', 'A removal request waits for a second administrator')->get()->map(fn (Notification $note) => $note->user_id === $this->other->id ? 'Other Administrator' : '?')->all());
        $this->assertSame(1, Notification::where('type', 'removal')->where('user_id', $this->admin->id)->count());

        // The same clip cannot be asked for again while the first is open
        $this->ask($this->other, ['MED-C0001'])->assertStatus(422)->assertJsonPath('refused.0.reason', 'requested');
        $this->assertSame(1, RemovalRequest::count());
    }

    public function test_nothing_goes_until_a_second_administrator_approves_and_whoever_asked_cannot_approve_their_own(): void
    {
        $clip = $this->stored('C0001');
        $this->ask($this->admin, ['MED-C0001'])->assertOk();
        $request = RemovalRequest::firstOrFail();

        $this->approve($this->admin, $request, 'I agree')->assertStatus(409)->assertJsonPath('error', 'own_request');
        $this->actingAsRole('team-lead');
        $this->postJson("/api/removal-requests/{$request->id}/approve")->assertStatus(403);
        $this->assertFileExists($this->masterOf($clip));
        $this->assertSame('stored', $clip->fresh()->storage_state);

        $this->approve($this->other, $request, 'The consent was no; agreed.')->assertOk()->assertJsonPath('request.state', 'done')->assertJsonPath('request.reviewed_by.name', 'Other Administrator');

        $this->assertFileDoesNotExist($this->masterOf($clip));
        $this->assertFileDoesNotExist($this->root.'/proxies/'.$clip->proxy_path);
        $this->assertFileDoesNotExist($this->root.'/thumbs/'.$clip->thumbnail_path);

        // Said again, it changes nothing
        $this->approve($this->other, $request)->assertStatus(409)->assertJsonPath('error', 'not_open');
    }

    public function test_approved_the_job_removes_the_files_marks_the_clip_removed_audits_and_the_clip_leaves_every_list(): void
    {
        $clip = $this->stored('C0001');
        $kept = $this->stored('C0002');
        $disk = $this->disk('G1-0001');
        $this->onDisk($clip, $disk);

        $this->ask($this->admin, ['MED-C0001'])->assertOk();
        $this->approve($this->other, RemovalRequest::firstOrFail())->assertOk();

        $clip->refresh();
        $request = RemovalRequest::firstOrFail();

        $this->assertSame(Media::STORAGE_REMOVED, $clip->storage_state);
        $this->assertNotNull($clip->removed_from_storage_at);
        $this->assertSame('done', $request->state);
        $this->assertSame('removed', $request->items->first()->state);
        $this->assertNull($request->error);

        // The record of who decided and what became of the clip
        $this->assertSame(1, AuditLog::where('action', 'removal.requested')->count());
        $this->assertSame(1, AuditLog::where('action', 'removal.approved')->count());
        $removed = AuditLog::where('action', 'media.removed_from_storage')->where('target_id', $clip->id)->firstOrFail();
        $this->assertSame($request->code, $removed->new_values['request']);
        $this->assertSame(self::HASH, $removed->new_values['sha256']);
        $this->assertSame(1, AuditLog::where('action', 'removal.carried_out')->count());

        // Not on offer: no link to watch or take it, and the player says removed
        $this->actingAs($this->admin, 'api')->getJson("/api/clips/{$clip->media_id}/stream-url")->assertOk()->assertJsonPath('proxy_url', null)->assertJsonPath('original_url', null)->assertJsonPath('thumb_url', null);
        $this->actingAs($this->admin, 'api')->getJson("/api/clips/{$clip->media_id}/download-url")->assertStatus(409)->assertJsonPath('error', 'not_stored');
        $this->actingAs($this->admin, 'api')->getJson("/api/media/{$clip->media_id}/playback-source")->assertOk()->assertJsonPath('source.type', 'removed')->assertJsonPath('source.available', false);

        // Not in the library
        $broadcast = User::factory()->create();
        $broadcast->roles()->attach(Role::firstOrCreate(['slug' => 'broadcast'], ['name' => 'Broadcast']));
        $found = $this->actingAs($broadcast, 'api')->getJson('/api/broadcast/search?q=C000&event_id='.$this->meeting->id)->assertOk()->json('clips');
        $this->assertSame(['MED-C0002'], array_column($found, 'media_id'), 'the other clip is there and the removed one is not');

        // Never uploaded again, and not named again: its copy on the computer goes by the cleanup plan
        $this->asDevice($this->janesDevice, 'POST', "/api/agent/clips/{$clip->media_id}/upload/init", ['size_bytes' => 8, 'sha256' => self::HASH])->assertStatus(409)->assertJsonPath('error', 'clip_removed');
        $this->asDevice($this->janesDevice, 'POST', "/api/agent/clips/{$clip->media_id}/tag", ['revision' => $clip->revision, 'values' => [], 'reason' => 'Again'])->assertStatus(409)->assertJsonPath('error', 'clip_removed');
        $this->asDevice($this->janesDevice, 'POST', "/api/agent/clips/{$clip->media_id}/discard", ['reason' => 'Later'])->assertStatus(409)->assertJsonPath('error', 'clip_removed');

        // Not on a disk's plan to copy any more, and not counted
        $plan = $this->asDevice($this->janesDevice, 'GET', "/api/agent/backup/disk/{$disk->id}/plan")->assertOk()->json();
        $this->assertSame(['MED-C0002'], array_column($plan['clips'], 'media_id'));
        $this->assertSame(['MED-C0001'], array_column($plan['erase'], 'media_id'));
        $coverage = $this->app->make(\App\Services\BackupService::class)->coverage($this->meeting);
        $this->assertSame(1, $coverage['totals']['clips'], 'a removed clip is nobody\'s to back up');
        $this->assertSame(0, $coverage['totals']['on_disk']);

        // Who decided is told it is carried out
        $this->assertSame(2, Notification::where('type', 'removal')->where('title', "Removal request {$request->code} is carried out")->count());
        $this->assertSame('stored', $kept->fresh()->storage_state, 'and nothing else went');
        $this->assertFileExists($this->masterOf($kept));
    }

    public function test_a_file_another_clip_is_stored_by_stays_one_already_gone_is_said_so_and_one_that_will_not_go_leaves_its_clip_to_be_asked_again(): void
    {
        $one = $this->stored('C0001');
        $two = $this->stored('C0002', ['storage_path' => $one->storage_path]);
        unlink($this->root.'/masters/'.$one->storage_path);
        file_put_contents($this->root.'/masters/'.$one->storage_path, 'the footage both are stored by');
        $three = $this->stored('C0003', [], false);

        $this->ask($this->admin, ['MED-C0001', 'MED-C0002', 'MED-C0003'])->assertOk();
        $this->approve($this->other, RemovalRequest::firstOrFail())->assertOk();

        $request = RemovalRequest::firstOrFail();
        $this->assertSame(['C0001', 'C0002', 'C0003'], $request->items->filter(fn (RemovalRequestItem $item) => in_array($item->state, ['removed', 'already_gone'], true))->map(fn (RemovalRequestItem $item) => $item->media->clip_tag)->all());
        $this->assertSame(['C0001', 'C0002'], $request->items->where('state', 'removed')->map(fn (RemovalRequestItem $item) => $item->media->clip_tag)->values()->all(), 'one file for two clips goes once, and both say removed');
        $this->assertFileDoesNotExist($this->masterOf($one));
        $this->assertSame('already_gone', $request->items->firstWhere('media_id', $three->id)->state, 'a file that was not there is said so');
        $this->assertSame(Media::STORAGE_REMOVED, $three->fresh()->storage_state, 'a file that was not there is removed all the same');
        $this->assertSame('done', $request->state);

        // A file that will not go
        RemovalRequest::query()->delete();
        $stubborn = $this->stored('C0004');
        $this->partialMock(MediaStorageService::class, fn ($mock) => $mock->shouldReceive('remove')->andThrow(new RuntimeException('The disk says no.')));
        $this->ask($this->other, ['MED-C0004'])->assertOk();
        $this->approve($this->admin, RemovalRequest::firstOrFail())->assertOk();

        $request = RemovalRequest::firstOrFail();
        $this->assertSame('failed', $request->items->first()->state);
        $this->assertSame('The disk says no.', $request->items->first()->error);
        $this->assertSame(Media::STORAGE_STORED, $stubborn->fresh()->storage_state, 'the clip stays as it was');
        $this->assertFileExists($this->masterOf($stubborn));
        $this->assertSame('done', $request->state);
        $this->assertSame('1 of 1 clips could not be removed.', $request->error);
        $this->assertTrue($this->actingAs($this->admin, 'api')->getJson('/api/removal-requests')->json('requests.0.may_retry'));
    }

    public function test_refused_or_taken_back_the_clips_stay_and_are_no_longer_asked_for(): void
    {
        $clip = $this->stored('C0001');
        $this->ask($this->admin, ['MED-C0001'])->assertOk();

        $request = RemovalRequest::firstOrFail();

        $this->actingAs($this->admin, 'api')->postJson("/api/removal-requests/{$request->id}/refuse", ['note' => 'No'])->assertStatus(409)->assertJsonPath('error', 'own_request');
        $this->actingAs($this->other, 'api')->postJson("/api/removal-requests/{$request->id}/refuse", ['note' => ''])->assertStatus(422)->assertJsonPath('error', 'note_required');
        $this->actingAs($this->other, 'api')->postJson("/api/removal-requests/{$request->id}/cancel")->assertStatus(409)->assertJsonPath('error', 'not_yours');

        $this->actingAs($this->other, 'api')->postJson("/api/removal-requests/{$request->id}/refuse", ['note' => 'The story still needs it.'])->assertOk()->assertJsonPath('request.state', 'refused')->assertJsonPath('request.review_note', 'The story still needs it.');
        $this->assertNull($clip->fresh()->removal_requested_at);
        $this->assertFileExists($this->masterOf($clip));
        $this->assertSame(1, Notification::where('type', 'removal')->where('title', "Removal request {$request->code} is refused")->count());
        $this->assertSame(1, AuditLog::where('action', 'removal.refused')->count());

        // Asked for again, then taken back by whoever asked
        $second = $this->ask($this->other, ['MED-C0001'])->assertOk()->json('request');
        $this->actingAs($this->other, 'api')->postJson("/api/removal-requests/{$second['id']}/cancel")->assertOk()->assertJsonPath('request.state', 'cancelled');
        $this->assertNull($clip->fresh()->removal_requested_at);
        $this->assertSame('stored', $clip->fresh()->storage_state);
        $this->assertSame(1, AuditLog::where('action', 'removal.cancelled')->count());
    }

    // ---------------------------------------------------------------- the copies elsewhere

    public function test_the_copies_on_computers_go_at_once_by_the_cleanup_plan_whatever_the_policy_says_and_in_a_meeting_in_progress(): void
    {
        $clip = $this->stored('C0001');
        $this->copy($clip, $this->janesDevice, $this->jane, $this->meeting)->forceFill(['path' => "/Volumes/Work/Gate1/{$clip->clip_tag}.mp4", 'sha256' => self::HASH])->save();
        $this->disk('G1-0001');

        // The policy is off and the meeting is in progress: the heartbeat says nothing is due
        $this->asDevice($this->janesDevice, 'POST', '/api/agent/device/heartbeat')->assertOk()->assertJsonPath('cleanup_due', false);
        $this->assertSame([], $this->asDevice($this->janesDevice, 'GET', '/api/agent/cleanup/plan')->json('trash'));

        $this->ask($this->admin, ['MED-C0001'])->assertOk();
        $this->approve($this->other, RemovalRequest::firstOrFail())->assertOk();

        $this->asDevice($this->janesDevice, 'POST', '/api/agent/device/heartbeat')->assertOk()->assertJsonPath('cleanup_due', true);
        $plan = $this->asDevice($this->janesDevice, 'GET', '/api/agent/cleanup/plan')->assertOk()->json();

        $this->assertFalse($plan['enabled']);
        $this->assertSame(['MED-C0001'], array_column($plan['trash'], 'media_id'));
        $this->assertSame('removed', $plan['trash'][0]['why']);
        $this->assertTrue($plan['trash'][0]['purge_at_once']);
        $this->assertSame('NAIROBI-2027', $plan['meetings'][0]['code']);

        // Trashed, then purged in the same breath, as the removal asked
        $this->asDevice($this->janesDevice, 'POST', '/api/agent/cleanup/report', ['items' => [['media_id' => 'MED-C0001', 'action' => 'trashed', 'trash_path' => '/Volumes/Work/Gate 1 Trash/NAIROBI-2027/C0001 C0001.mp4']]])
            ->assertOk()->assertJsonPath('answered.0.ok', true);
        $this->asDevice($this->janesDevice, 'POST', '/api/agent/cleanup/report', ['items' => [['media_id' => 'MED-C0001', 'action' => 'purged']]])
            ->assertOk()->assertJsonPath('answered.0.ok', true)->assertJsonPath('answered.0.state', 'purged');
        $this->assertSame('purged', DeviceMediaCopy::where('media_id', $clip->id)->value('state'));
        $this->assertSame('removed', DeviceMediaCopy::where('media_id', $clip->id)->value('cleanup_reason'));

        // A hold on the meeting would not have stopped it
        $held = $this->stored('C0002');
        $this->copy($held, $this->janesDevice, $this->jane, $this->meeting)->forceFill(['path' => "/Volumes/Work/Gate1/C0002.mp4"])->save();
        $this->meeting->forceFill(['cleanup_held_at' => now(), 'cleanup_held_by' => $this->admin->id, 'cleanup_hold_reason' => 'Not yet'])->save();
        SystemSetting::set('cleanup.enabled', '1', 'boolean', 'cleanup');
        $this->ask($this->admin, ['MED-C0002'])->assertOk();
        $this->approve($this->other, RemovalRequest::latest('id')->firstOrFail())->assertOk();
        $this->assertSame(['MED-C0002'], array_column($this->asDevice($this->janesDevice, 'GET', '/api/agent/cleanup/plan')->json('trash'), 'media_id'));
    }

    public function test_the_copies_on_backup_disks_are_erased_when_the_disk_is_next_at_a_desk(): void
    {
        $clip = $this->stored('C0001');
        $disk = $this->disk('G1-0001');
        $lost = $this->disk('G1-0002', true);
        $copy = $this->onDisk($clip, $disk);
        $onLost = $this->onDisk($this->stored('C0002'), $lost);
        $this->stored('C0003');
        $planUrl = "/api/agent/backup/disk/{$disk->id}/plan";
        $checkUrl = "/api/agent/backup/disk/{$disk->id}/checklist";
        $eraseUrl = "/api/agent/backup/disk/{$disk->id}/erased";

        $this->ask($this->admin, ['MED-C0001', 'MED-C0002', 'MED-C0003'])->assertOk();
        $this->approve($this->other, RemovalRequest::firstOrFail())->assertOk();

        // Asked to be erased, and no longer counted as copies
        $copy->refresh();
        $this->assertNotNull($copy->erase_asked_at);
        $this->assertNull($copy->erased_at);
        $this->assertFalse($copy->is_verified);
        $this->assertSame('removed', $copy->problem);
        $this->assertNotNull($onLost->fresh()->erase_asked_at, 'a copy on a lost disk is asked for too; it is erased when the disk is found');

        // The request says where its copies still are
        $card = $this->actingAs($this->admin, 'api')->getJson('/api/removal-requests')->assertOk()->json('requests.0');
        $this->assertSame(2, $card['left']['disks']);
        $this->assertSame(['in_service', 'lost'], array_column($card['disks'], 'state'));

        // The plan for the disk at a desk carries the erase list; the copy is not on the read-back list
        $plan = $this->asDevice($this->janesDevice, 'GET', $planUrl)->assertOk()->json();
        $this->assertSame([['media_id' => 'MED-C0001', 'path' => 'NAIROBI-2027/Jane Wanjiru/NAME_C0001.mp4', 'bytes' => 1000]], $plan['erase']);
        $this->assertSame([], array_values(array_filter($this->asDevice($this->janesDevice, 'GET', $checkUrl)->json('copies'), fn ($one) => $one['media_id'] === 'MED-C0001')));

        // Only a removed clip's copy, only one asked for, is ever erased
        $stored = $this->stored('C0004');
        $storedCopy = $this->onDisk($stored, $disk);
        $this->asDevice($this->janesDevice, 'POST', $eraseUrl, ['items' => [['media_id' => 'MED-C0004', 'state' => 'erased']]])->assertOk()->assertJsonPath('refused.0.reason', 'not_asked');
        $this->assertNull($storedCopy->fresh()->erased_at);
        $this->asDevice($this->janesDevice, 'POST', $eraseUrl, ['items' => [['media_id' => 'MED-C0001', 'state' => 'erased']]])->assertOk()->assertJsonPath('erased.0', 'MED-C0001');

        $copy->refresh();
        $this->assertNotNull($copy->erased_at);
        $this->assertSame(1, AuditLog::where('action', 'backup.copies_erased')->count());
        $this->assertSame([], $this->asDevice($this->janesDevice, 'GET', $planUrl)->assertOk()->json('erase'));
        $this->assertSame(1, $this->actingAs($this->admin, 'api')->getJson('/api/removal-requests')->json('requests.0.left.disks'));

        // A copy of a removed clip said to be copied again is refused
        $this->asDevice($this->janesDevice, 'POST', '/api/agent/backup/replicas', ['drive_id' => $disk->id, 'items' => [['media_id' => 'MED-C0001', 'sha256' => self::HASH]]])->assertOk()->assertJsonPath('refused.0.reason', 'removed');

        // A copy that failed to be erased stays to be asked again
        // (A lost disk's plan is not served; the report is still heard, as a disk found again is read first)
        $this->asDevice($this->janesDevice, 'POST', "/api/agent/backup/disk/{$lost->id}/erased", ['items' => [['media_id' => 'MED-C0002', 'state' => 'failed']]])->assertOk()->assertJsonPath('failed.0', 'MED-C0002');
        $this->assertNull(Backup::find($onLost->id)->erased_at);
        $this->assertSame('erase_failed', Backup::find($onLost->id)->problem);
    }

    public function test_the_board_says_each_request_as_the_viewer_may_act_on_it(): void
    {
        $clip = $this->stored('C0001');
        $this->copy($clip, $this->janesDevice, $this->jane, $this->meeting);
        $this->ask($this->admin, ['MED-C0001'])->assertOk();

        $mine = $this->actingAs($this->admin, 'api')->getJson('/api/removal-requests')->assertOk()->json();
        $this->assertSame(1, $mine['open']);
        $this->assertSame(0, $mine['waiting']);
        $this->assertTrue($mine['requests'][0]['may_cancel']);
        $this->assertFalse($mine['requests'][0]['may_approve']);
        $this->assertFalse($mine['requests'][0]['may_refuse']);

        $theirs = $this->actingAs($this->other, 'api')->getJson('/api/removal-requests')->assertOk()->json();
        $this->assertSame(1, $theirs['waiting'], 'a second administrator has one to approve');
        $this->assertTrue($theirs['requests'][0]['may_approve']);
        $this->assertTrue($theirs['requests'][0]['may_refuse']);
        $this->assertFalse($theirs['requests'][0]['may_cancel']);

        $this->actingAsRole('team-lead');
        $read = $this->getJson('/api/removal-requests')->assertOk()->json();
        $this->assertFalse($read['requests'][0]['may_approve']);
        $this->assertFalse($read['requests'][0]['may_cancel']);
        $this->assertSame('requested', $read['requests'][0]['state']);
    }
}
