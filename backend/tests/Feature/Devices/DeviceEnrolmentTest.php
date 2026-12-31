<?php

namespace Tests\Feature\Devices;

use App\Models\Agent;
use App\Models\AuditLog;
use App\Models\Event;
use App\Models\Media;
use App\Models\SystemSetting;
use App\Models\User;
use Illuminate\Support\Str;
use Tests\ApiTestCase;

/**
 * How an editor's computer joins the system and keeps in touch.
 * docs/upgrade/03-api.md, section 2.
 */
class DeviceEnrolmentTest extends ApiTestCase
{
    public function test_a_new_device_is_approved_as_it_joins(): void
    {
        $editor = $this->actingAsRole('editor');

        $response = $this->postJson('/api/agent/enrol', $this->info());

        $response->assertCreated()
            ->assertJsonPath('enrollment_state', 'approved');

        $this->assertSame(['agent_id', 'enrollment_state', 'server_time'], array_keys($response->json()), "The answer has the number of the device and nothing else.");
        $this->assertMatchesRegularExpression('/^EDT-\d{3,}$/', $response->json('agent_id'));
        $this->assertMatchesRegularExpression('/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/', $response->json('server_time'));

        $device = Agent::where('agent_id', $response->json('agent_id'))->firstOrFail();

        $this->assertSame($editor->id, $device->user_id);
        $this->assertSame(Agent::TYPE_EDITOR, $device->device_type);
        $this->assertSame('full_upload', $device->sync_mode, 'Devices of the new agent upload their clips.');
        $this->assertSame('DESKTOP-A17', $device->device_name);
        $this->assertSame('D:/Gate1', $device->working_root);
        $this->assertSame('ssd', $device->disk_type);
        $this->assertTrue($device->encryption_enabled);
        $this->assertNotNull($device->approved_at);
        $this->assertSame('3.0.0', $device->agent_version, 'The screens that show devices today read this field.');

        $this->assertSame(1, AuditLog::where('action', 'agent.enrol')->where('target_id', $device->id)->count());
    }

    public function test_a_device_that_comes_back_is_recognised(): void
    {
        $editor = $this->actingAsRole('editor');
        $agentId = $this->postJson('/api/agent/enrol', $this->info())->json('agent_id');

        $again = $this->postJson('/api/agent/enrol', ['device_name' => 'LAPTOP-B2', 'app_version' => '3.1.0'] + $this->info());

        $again->assertOk()
            ->assertJsonPath('agent_id', $agentId)
            ->assertJsonPath('enrollment_state', 'approved');

        $this->assertSame(1, Agent::count());
        $this->assertSame('LAPTOP-B2', Agent::first()->device_name);
        $this->assertSame('3.1.0', Agent::first()->app_version);
        $this->assertSame($editor->id, (int) Agent::first()->user_id);
        $this->assertSame(1, AuditLog::where('action', 'agent.enrol')->count(), 'Joining is recorded once.');
    }

    public function test_a_device_of_another_account_is_refused(): void
    {
        $this->actingAsRole('editor');
        $agentId = $this->postJson('/api/agent/enrol', $this->info())->json('agent_id');

        $this->actingAsRole('editor');

        $this->postJson('/api/agent/enrol', $this->info())
            ->assertStatus(409)
            ->assertJsonPath('error', 'device_owned_by_other_user');

        $this->assertSame($agentId, Agent::first()->agent_id, 'Nothing changed about the device.');
        $this->assertSame(1, Agent::count());
    }

    public function test_a_device_waits_for_an_administrator_when_approval_is_not_automatic(): void
    {
        SystemSetting::set('devices.auto_approve', 'false', 'boolean', 'devices');

        $editor = $this->actingAsRole('editor');
        $agentId = $this->postJson('/api/agent/enrol', $this->info())
            ->assertCreated()
            ->assertJsonPath('enrollment_state', 'pending')
            ->json('agent_id');

        $this->assertNull(Agent::first()->approved_at);

        // Until then it is told to wait, in the same words on every route
        $this->getJson('/api/agent/device/config', $this->headers($agentId))->assertStatus(403)->assertJsonPath('error', 'device_pending');
        $this->postJson('/api/agent/device/heartbeat', [], $this->headers($agentId))->assertStatus(403)->assertJsonPath('error', 'device_pending');

        $admin = $this->actingAsRole('admin');

        $list = $this->getJson('/api/agent/devices?state=pending')
            ->assertOk()
            ->assertJsonPath('devices.0.agent_id', $agentId)
            ->assertJsonPath('devices.0.owner.name', $editor->name);

        $this->assertArrayNotHasKey('token', $list->json('devices.0'));

        $this->postJson("/api/agent/devices/{$agentId}/approve")
            ->assertOk()
            ->assertJsonPath('device.agent_id', $agentId)
            ->assertJsonPath('device.enrollment_state', 'approved');

        $device = Agent::first();
        $this->assertSame($admin->id, (int) $device->approved_by);
        $this->assertSame(1, AuditLog::where('action', 'agent.approve')->where('target_id', $device->id)->count());

        $this->actingAs($device->user, 'api');
        $this->getJson('/api/agent/device/config', $this->headers($agentId))->assertOk()->assertJsonPath('device.enrollment_state', 'approved');
    }

    public function test_a_withdrawn_device_is_refused_everywhere_until_an_administrator_lets_it_back(): void
    {
        $editor = $this->actingAsRole('editor');
        $agentId = $this->postJson('/api/agent/enrol', $this->info())->json('agent_id');
        $clip = $this->taggedClip($editor);

        $this->actingAsRole('admin');

        $this->postJson("/api/agent/devices/{$agentId}/revoke", ['reason' => 'Reported stolen'])
            ->assertOk()
            ->assertJsonPath('device.enrollment_state', 'revoked')
            ->assertJsonPath('device.revoke_reason', 'Reported stolen');

        $device = Agent::first();
        $this->assertSame('revoked', $device->status, 'The screens that show devices today see it too.');
        $this->assertNotNull($device->revoked_at);
        $this->assertSame(1, AuditLog::where('action', 'agent.revoke')->where('target_id', $device->id)->count());
        $this->assertSame('Reported stolen', AuditLog::where('action', 'agent.revoke')->first()->reason);

        $this->actingAs($editor, 'api');

        $this->getJson('/api/agent/device/config', $this->headers($agentId))->assertStatus(403)->assertJsonPath('error', 'device_revoked');
        $this->postJson('/api/agent/device/heartbeat', [], $this->headers($agentId))->assertStatus(403)->assertJsonPath('error', 'device_revoked');
        $this->postJson("/api/agent/clips/{$clip->media_id}/upload/init", ['size_bytes' => 8, 'sha256' => hash('sha256', 'the file')], $this->headers($agentId))
            ->assertStatus(403)
            ->assertJsonPath('error', 'device_revoked');

        // Asking to join again does not undo a withdrawal
        $this->postJson('/api/agent/enrol', $this->info())
            ->assertStatus(403)
            ->assertJsonPath('error', 'device_revoked')
            ->assertJsonPath('agent_id', $agentId);

        $this->actingAsRole('admin');
        $this->postJson("/api/agent/devices/{$agentId}/approve")->assertOk();

        $this->actingAs($editor, 'api');
        $this->getJson('/api/agent/device/config', $this->headers($agentId))->assertOk();
    }

    public function test_device_numbers_are_never_given_twice(): void
    {
        $this->actingAsRole('editor');

        $first = $this->enrol([], 'DEVICE-ONE');
        $second = $this->enrol([], 'DEVICE-TWO');
        $this->assertNotSame($first, $second);

        // A device removed from the list and joined again gets its own number back
        Agent::where('agent_id', $first)->first()->delete();
        $this->assertSame($first, $this->enrol([], 'DEVICE-ONE'));
        $this->assertSame(Agent::ENROLLMENT_APPROVED, Agent::withTrashed()->where('agent_id', $first)->first()->enrollment_state);

        // A device whose record is gone altogether leaves its number taken, and the next one gets another
        Agent::where('agent_id', $second)->first()->forceDelete();
        $third = $this->enrol([], 'DEVICE-THREE');

        $this->assertNotSame($second, $third);
        $this->assertSame(Agent::withTrashed()->count(), Agent::withTrashed()->distinct()->count('agent_id'));
    }

    public function test_the_config_tells_a_device_everything_in_one_answer(): void
    {
        $editor = $this->actingAsRole('editor');
        $agentId = $this->enrol();
        Event::create(['name' => 'Meeting', 'code' => '2027-01-NAIROBI', 'start_date' => today(), 'created_by' => $editor->id, 'status' => 'active']);

        $config = $this->getJson('/api/agent/device/config', $this->headers($agentId))->assertOk();

        $config->assertJsonPath('device.agent_id', $agentId)
            ->assertJsonPath('event.code', '2027-01-NAIROBI')
            ->assertJsonPath('event.status', 'active')
            ->assertJsonPath('event.closeout_state', 'not_started')
            ->assertJsonPath('event.timezone', 'Africa/Nairobi')
            ->assertJsonPath('policies.upload.slots', 8)
            ->assertJsonPath('policies.upload.chunk_bytes', 16 * 1048576)
            ->assertJsonPath('policies.upload.per_editor_mb_s', 60)
            ->assertJsonPath('policies.upload.parallel_per_editor', 2)
            ->assertJsonPath('policies.clear_card_enabled', true)
            ->assertJsonPath('policies.stale_after_seconds', 90)
            ->assertJsonPath('policies.ingest.extensions.0', 'mp4')
            ->assertJsonPath('policies.ingest.sidecars', ['jpg', 'thm', 'xmp', 'wav', 'nrt']);

        $this->assertIsInt($config->json('config_version'));
        // The form's shape, never what anyone filled in it
        $this->assertSame(['server_time', 'config_version', 'device', 'event', 'policies', 'tag_form'], array_keys($config->json()), "Nothing that could carry a person's details.");
        $this->assertSame(['required', 'conditions', 'regions', 'discard_reasons', 'filename_template', 'fields'], array_keys($config->json('tag_form')));

        // The device is named in the header, and must be this account's
        $this->getJson('/api/agent/device/config')->assertStatus(403)->assertJsonPath('error', 'device_required');
        $this->getJson('/api/agent/device/config', $this->headers('EDT-0000'))->assertStatus(403)->assertJsonPath('error', 'device_not_recognised');
    }

    public function test_without_a_meeting_in_progress_there_is_no_meeting_in_the_config(): void
    {
        $editor = $this->actingAsRole('editor');
        $agentId = $this->enrol();

        Event::create(['name' => 'Over', 'code' => '2026-12-KISUMU', 'start_date' => today()->subDay(), 'created_by' => $editor->id, 'status' => 'completed']);

        $this->getJson('/api/agent/device/config', $this->headers($agentId))->assertOk()->assertJsonPath('event', null);
    }

    public function test_the_version_changes_exactly_when_what_the_device_is_told_changes(): void
    {
        $editor = $this->actingAsRole('editor');
        $agentId = $this->enrol();

        $first = $this->getJson('/api/agent/device/config', $this->headers($agentId))->json('config_version');
        $this->assertSame($first, $this->getJson('/api/agent/device/config', $this->headers($agentId))->json('config_version'), 'Stable while nothing changes.');

        SystemSetting::set('upload.chunk_mb', '8', 'integer', 'upload');
        $second = $this->getJson('/api/agent/device/config', $this->headers($agentId))->json('config_version');
        $this->assertNotSame($first, $second, 'A setting changed.');
        $this->assertSame($second, $this->postJson('/api/agent/device/heartbeat', [], $this->headers($agentId))->json('config_version'), 'The heartbeat carries the same version.');

        Event::create(['name' => 'Meeting', 'code' => '2027-01-NAIROBI', 'start_date' => today(), 'created_by' => $editor->id, 'status' => 'active']);
        $third = $this->getJson('/api/agent/device/config', $this->headers($agentId))->json('config_version');
        $this->assertNotSame($second, $third, 'A meeting started.');

        // What a device reports about itself is not part of what it is told
        $this->postJson('/api/agent/device/heartbeat', ['disk' => ['type' => 'hdd']], $this->headers($agentId))->assertOk()->assertJsonPath('config_version', $third);
    }

    public function test_a_heartbeat_keeps_what_the_device_reports_about_itself(): void
    {
        $this->actingAsRole('editor');
        $agentId = $this->enrol(['disk_type' => null]);

        $this->postJson('/api/agent/device/heartbeat', [
            'disk' => ['type' => 'hdd', 'free_mb' => 412000],
            'counts' => ['copying' => 1, 'uploading' => 2, 'queued_uploads' => 5],
            'encryption_enabled' => false,
            'app_version' => '3.0.1',
            'os_version' => '11 23H2',
            'latency_ms' => 12,
        ], $this->headers($agentId))
            ->assertOk()
            ->assertJsonPath('ok', true)
            ->assertJsonStructure(['server_time', 'config_version']);

        $device = Agent::first();
        $this->assertSame('hdd', $device->disk_type);
        $this->assertSame(412000, (int) $device->free_disk_mb);
        $this->assertFalse($device->encryption_enabled);
        $this->assertSame('3.0.1', $device->app_version);
        $this->assertSame('11 23H2', $device->os_version);
        $this->assertTrue($device->isOnline());
        $this->assertNull($device->watched_folders, 'The server keeps no counts from devices.');

        // A report that says less does not undo what was kept from the one before
        $this->postJson('/api/agent/device/heartbeat', ['counts' => ['copying' => 0]], $this->headers($agentId))->assertOk();
        $this->postJson('/api/agent/device/heartbeat', ['disk' => ['free_mb' => 1000]], $this->headers($agentId))->assertOk();

        $device->refresh();
        $this->assertSame('hdd', $device->disk_type);
        $this->assertSame(1000, (int) $device->free_disk_mb);
        $this->assertFalse($device->encryption_enabled);
        $this->assertSame('3.0.1', $device->app_version);

        $this->postJson('/api/agent/device/heartbeat', ['disk' => ['type' => 'floppy']], $this->headers($agentId))->assertStatus(422);
    }

    public function test_an_administrator_lists_devices_and_their_owners(): void
    {
        $editor = $this->actingAsRole('editor');
        $first = $this->enrol([], 'DESKTOP-A17');
        $second = $this->enrol([], 'LAPTOP-B2');

        $this->getJson('/api/agent/devices')->assertStatus(403);
        $this->postJson("/api/agent/devices/{$first}/approve")->assertStatus(403);
        $this->postJson("/api/agent/devices/{$first}/revoke")->assertStatus(403);

        $this->actingAsRole('admin');

        $list = $this->getJson('/api/agent/devices')->assertOk();
        $this->assertSame([$second, $first], array_column($list->json('devices'), 'agent_id'), 'Newest first.');
        $this->assertSame($editor->name, $list->json('devices.0.owner.name'));
        $this->assertSame('LAPTOP-B2', $list->json('devices.0.device_name'));
        $this->assertTrue($list->json('devices.0.online'));

        $this->getJson('/api/agent/devices?state=revoked')->assertOk()->assertJsonPath('devices', []);
        $this->getJson('/api/agent/devices?state=lost')->assertStatus(422);
    }

    public function test_roles_that_do_not_use_a_device_cannot_join(): void
    {
        $this->actingAsRole('qa');

        $this->postJson('/api/agent/enrol', $this->info())->assertStatus(403);

        $this->assertSame(0, Agent::count());
    }

    private function info(): array
    {
        return [
            'device_id' => '9f2c1a7e-DEVICE-ONE',
            'device_name' => 'DESKTOP-A17',
            'os' => 'windows',
            'os_version' => '11 23H2',
            'app_version' => '3.0.0',
            'working_root' => 'D:/Gate1',
            'disk_type' => 'ssd',
            'encryption_enabled' => true,
        ];
    }

    private function enrol(array $changes = [], string $deviceId = 'DEVICE-ONE'): string
    {
        $info = array_replace($this->info(), ['device_id' => $deviceId, 'device_name' => $deviceId], $changes);

        return $this->postJson('/api/agent/enrol', $info)->json('agent_id');
    }

    private function headers(string $agentId): array
    {
        return ['X-Agent-Id' => $agentId];
    }

    private function taggedClip(User $editor): Media
    {
        $event = Event::create(['name' => 'Meeting', 'code' => '2027-01-NAIROBI', 'start_date' => today(), 'created_by' => $editor->id, 'status' => 'active']);

        return Media::create([
            'media_id' => 'MED-' . Str::random(8),
            'filename' => 'MARY_WANJIKU_34_ASTHMA_NAIROBI.mp4',
            'original_filename' => 'MARY_WANJIKU_34_ASTHMA_NAIROBI.mp4',
            'file_path' => 'D:/Gate1/x.mp4',
            'size_bytes' => 8,
            'event_id' => $event->id,
            'editor_id' => $editor->id,
            'status' => 'indexed',
            'ingest_state' => Media::INGEST_LOCAL_VERIFIED,
            'tag_status' => Media::TAG_TAGGED,
        ]);
    }
}
