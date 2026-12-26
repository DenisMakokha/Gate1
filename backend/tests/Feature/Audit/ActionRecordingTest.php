<?php

namespace Tests\Feature\Audit;

use App\Models\AuditLog;
use App\Models\SdCard;
use Illuminate\Support\Str;
use Tests\ApiTestCase;

/**
 * Actions that used to fail with a server error because their audit entry
 * was written wrongly, and screens that read audit entries by the wrong names.
 */
class ActionRecordingTest extends ApiTestCase
{
    public function test_camera_actions_succeed_and_are_recorded_against_the_administrator(): void
    {
        $admin = $this->actingAsRole('admin');
        $group = $this->createGroup();
        $card = SdCard::create(['hardware_id' => 'HW-' . Str::random(8), 'sd_label' => 'SD-001', 'camera_number' => 1]);

        $created = $this->postJson('/api/cameras', [
            'camera_id' => 'CAM-001',
            'group_id' => $group->id,
            'model' => 'Sony FX3',
        ]);
        $created->assertStatus(201);

        $cameraId = $created->json('camera.id');

        $this->putJson("/api/cameras/{$cameraId}", ['model' => 'Sony FX6'])->assertOk();
        $this->postJson("/api/cameras/{$cameraId}/bind-sd", ['sd_card_id' => $card->id])->assertOk();
        $this->postJson("/api/cameras/{$cameraId}/unbind-sd")->assertOk();
        $this->deleteJson("/api/cameras/{$cameraId}")->assertOk();

        foreach (['camera_created', 'camera_updated', 'sd_card_bound', 'sd_card_unbound', 'camera_deleted'] as $action) {
            $entry = AuditLog::where('action', $action)->first();

            $this->assertNotNull($entry, "{$action} is recorded.");
            $this->assertSame($admin->id, $entry->user_id, "{$action} says who did it.");
            $this->assertSame('Camera', $entry->target_type, "{$action} says what it was done to.");
            $this->assertSame('admin', $entry->user_role);
        }
    }

    public function test_exports_succeed_and_are_recorded(): void
    {
        $admin = $this->actingAsRole('admin');

        foreach (['/api/export/media', '/api/export/audit-logs', '/api/export/editor-performance'] as $uri) {
            $this->get($uri)->assertStatus(200);
        }

        $this->assertDatabaseHas('audit_logs', ['action' => 'media_exported', 'user_id' => $admin->id, 'target_type' => 'Media']);
        $this->assertDatabaseHas('audit_logs', ['action' => 'editor_performance_exported', 'target_type' => 'Report']);

        $this->actingAsRole('qa');

        $this->get('/api/export/issues')->assertStatus(200);

        $this->assertDatabaseHas('audit_logs', ['action' => 'issues_exported', 'target_type' => 'Issue']);
    }

    public function test_a_backup_team_member_can_download_the_backup_report(): void
    {
        $this->actingAsRole('backup');

        $this->get('/api/export/backup-report')->assertStatus(200);
    }

    public function test_the_audit_screen_can_filter_by_target_and_shows_it(): void
    {
        $admin = $this->actingAsRole('admin');

        AuditLog::log('user.update', $admin, 'User', 42, null, ['name' => 'Ada']);
        AuditLog::log('camera_updated', $admin, 'Camera', 7, null, []);

        $response = $this->getJson('/api/audit-logs?entity_type=User')->assertOk();

        $this->assertCount(1, $response->json('data'));
        $this->assertSame('User', $response->json('data.0.entity_type'));
        $this->assertSame(42, $response->json('data.0.entity_id'));
    }

    public function test_a_search_on_the_audit_screen_finds_the_target(): void
    {
        $admin = $this->actingAsRole('admin');
        AuditLog::log('camera_updated', $admin, 'Camera', 7, null, []);

        $this->getJson('/api/audit-logs?search=Camera')->assertOk()->assertJsonCount(1, 'data');
        $this->getJson('/api/audit-logs?search=nothing-matches')->assertOk()->assertJsonCount(0, 'data');
    }

    private function createGroup(): \App\Models\Group
    {
        return \App\Models\Group::create([
            'group_code' => 'GRP-' . Str::random(4),
            'name' => 'Test group',
            'event_id' => \App\Models\Event::create([
                'name' => 'Test meeting',
                'code' => 'TEST-' . Str::random(6),
                'start_date' => today(),
                'created_by' => \App\Models\User::factory()->create()->id,
            ])->id,
        ]);
    }
}
