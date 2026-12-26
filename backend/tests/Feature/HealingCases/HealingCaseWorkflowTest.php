<?php

namespace Tests\Feature\HealingCases;

use App\Models\AuditLog;
use App\Models\Event;
use App\Models\Group;
use App\Models\HealingCase;
use App\Models\Media;
use App\Models\User;
use Illuminate\Support\Str;
use Tests\ApiTestCase;

class HealingCaseWorkflowTest extends ApiTestCase
{
    private Event $event;
    private Group $groupA;
    private Group $groupB;

    protected function setUp(): void
    {
        parent::setUp();

        $owner = User::factory()->create();
        $this->event = Event::create(['name' => 'Nairobi meeting', 'code' => 'NAI-' . Str::random(4), 'start_date' => today(), 'created_by' => $owner->id]);

        $leaderA = User::factory()->create();
        $this->groupA = Group::create(['group_code' => 'GRP-A', 'name' => 'Alpha', 'event_id' => $this->event->id, 'leader_id' => $leaderA->id]);
        $this->groupB = Group::create(['group_code' => 'GRP-B', 'name' => 'Beta', 'event_id' => $this->event->id]);
    }

    public function test_a_leader_records_a_case_with_what_the_screen_sends(): void
    {
        $leader = $this->actingAsRole('group-leader');
        $this->groupA->update(['leader_id' => $leader->id]);

        // Exactly the body the healing-case form sends
        $response = $this->postJson('/api/healing-cases', [
            'event_id' => $this->event->id,
            'group_id' => $this->groupA->id,
            'person_name' => 'Mary Wanjiku',
            'description' => 'Healed of asthma',
            'healing_date' => '2027-01-05',
            'status' => 'pending',
        ]);

        $response->assertStatus(201);

        $case = HealingCase::findOrFail($response->json('healing_case.id'));

        $this->assertSame('Mary Wanjiku', $case->person_name);
        $this->assertSame('Healed of asthma', $case->description);
        $this->assertTrue($case->healing_date->isSameDay('2027-01-05'));
        $this->assertSame($this->groupA->id, $case->group_id);
        $this->assertSame('pending', $case->status);
        $this->assertStringStartsWith('HC-', $case->case_id);

        $response->assertJsonPath('healing_case.event.event_code', $this->event->code)
            ->assertJsonPath('healing_case.group.group_code', 'GRP-A')
            ->assertJsonPath('healing_case.status', 'pending');

        $this->assertDatabaseHas('audit_logs', ['action' => 'healing_case_created', 'user_id' => $leader->id, 'target_type' => 'HealingCase']);
    }

    public function test_the_list_and_the_statistics_work_for_leaders(): void
    {
        $this->actingAsRole('admin');
        $mary = $this->createCase('Mary Wanjiku', ['published_at' => now(), 'healing_date' => '2027-01-05']);
        $john = $this->createCase('John Doe', ['verification_status' => 'confirmed', 'healing_date' => '2027-01-03']);
        $ada = $this->createCase('Ada Lovelace');

        $list = $this->getJson("/api/healing-cases?event_id={$this->event->id}")->assertOk();

        $this->assertCount(3, $list->json('data'));
        $this->assertSame(
            [$mary->id, $john->id, $ada->id],
            array_column($list->json('data'), 'id'),
            'The most recently dated case comes first; a case without a date comes last.'
        );

        $this->getJson("/api/healing-cases?event_id={$this->event->id}&status=published")->assertOk()->assertJsonCount(1, 'data');
        $this->getJson("/api/healing-cases?event_id={$this->event->id}&status=verified")->assertOk()->assertJsonCount(1, 'data');
        $this->getJson("/api/healing-cases?event_id={$this->event->id}&search=Ada")->assertOk()->assertJsonCount(1, 'data');

        $this->getJson("/api/healing-cases/stats?event_id={$this->event->id}")
            ->assertOk()
            ->assertJsonPath('total', 3)
            ->assertJsonPath('pending', 1)
            ->assertJsonPath('verified', 1)
            ->assertJsonPath('published', 1)
            ->assertJsonPath('this_month', 3);
    }

    public function test_a_case_must_be_verified_before_it_is_published(): void
    {
        $this->actingAsRole('admin');
        $case = $this->createCase('Mary Wanjiku');

        $this->postJson("/api/healing-cases/{$case->id}/publish")->assertStatus(400);

        $this->actingAsRole('qa-lead');
        $this->postJson("/api/healing-cases/{$case->id}/verify", ['verification_notes' => 'Watched both clips'])->assertOk();

        $case->refresh();
        $this->assertSame('confirmed', $case->verification_status);
        $this->assertSame('verified', $case->status);
        $this->assertNotNull($case->verified_at);
        $this->assertNotNull($case->verified_by);

        $this->actingAsRole('admin');
        $this->postJson("/api/healing-cases/{$case->id}/publish")->assertOk();

        $this->assertSame('published', $case->fresh()->status);
        $this->assertNotNull($case->fresh()->published_at);
        $this->assertDatabaseHas('audit_logs', ['action' => 'healing_case_published']);
    }

    public function test_quality_staff_verify_but_cannot_publish(): void
    {
        $this->actingAsRole('admin');
        $case = $this->createCase('Mary Wanjiku');

        foreach (['qa', 'qa-lead'] as $role) {
            $this->actingAsRole($role);

            $this->postJson("/api/healing-cases/{$case->id}/verify")->assertOk("{$role} verifies.");
            $this->postJson("/api/healing-cases/{$case->id}/publish")->assertStatus(403, "{$role} does not publish.");
        }
    }

    public function test_withdrawing_the_verification_takes_a_published_case_down(): void
    {
        $this->actingAsRole('admin');
        $case = $this->createCase('Mary Wanjiku', ['verification_status' => 'confirmed', 'published_at' => now()]);

        $this->actingAsRole('qa');
        $this->postJson("/api/healing-cases/{$case->id}/verify", ['verification_status' => 'not_confirmed'])->assertOk();

        $case->refresh();
        $this->assertSame('not_confirmed', $case->verification_status);
        $this->assertNull($case->published_at);
        $this->assertSame('pending', $case->status);
    }

    public function test_editing_changes_the_details_but_never_the_stage(): void
    {
        $this->actingAsRole('group-leader');
        $case = $this->createCase('Mary Wanjiku', ['group_id' => $this->groupA->id, 'event_id' => $this->event->id]);
        $this->groupA->update(['leader_id' => auth('api')->id()]);

        // The edit form sends status along with the details
        $this->putJson("/api/healing-cases/{$case->id}", [
            'event_id' => $this->event->id,
            'group_id' => $this->groupA->id,
            'person_name' => 'Mary W. Kamau',
            'description' => 'Updated testimony',
            'healing_date' => '2027-01-06',
            'status' => 'published',
        ])->assertOk();

        $case->refresh();

        $this->assertSame('Mary W. Kamau', $case->person_name);
        $this->assertSame('Updated testimony', $case->description);
        $this->assertSame('pending', $case->status);
        $this->assertNull($case->published_at);
    }

    public function test_a_group_leader_sees_only_the_cases_of_their_own_groups(): void
    {
        $leader = $this->userWithRoles('group-leader');
        $this->groupA->update(['leader_id' => $leader->id]);

        $own = $this->createCase('Own case', ['group_id' => $this->groupA->id, 'event_id' => $this->event->id]);
        $foreign = $this->createCase('Foreign case', ['group_id' => $this->groupB->id, 'event_id' => $this->event->id]);
        $loose = $this->createCase('Case without a group', ['event_id' => $this->event->id]);

        $this->actingAs($leader, 'api');

        $list = $this->getJson('/api/healing-cases')->assertOk();

        $this->assertEqualsCanonicalizing([$own->id, $loose->id], array_column($list->json('data'), 'id'));

        $this->getJson("/api/healing-cases/{$foreign->id}")->assertNotFound();
        $this->putJson("/api/healing-cases/{$foreign->id}", ['person_name' => 'Changed'])->assertNotFound();
        $this->deleteJson("/api/healing-cases/{$foreign->id}")->assertNotFound();
        $this->postJson("/api/healing-cases/{$foreign->id}/verify")->assertStatus(403);

        $this->assertSame('Foreign case', $foreign->fresh()->person_name);
    }

    public function test_a_group_leader_cannot_file_a_case_under_another_group(): void
    {
        $leader = $this->userWithRoles('group-leader');
        $this->groupA->update(['leader_id' => $leader->id]);
        $this->actingAs($leader, 'api');

        $this->postJson('/api/healing-cases', [
            'event_id' => $this->event->id,
            'group_id' => $this->groupB->id,
            'person_name' => 'Someone',
        ])->assertStatus(403);

        $this->assertSame(0, HealingCase::count());
    }

    public function test_clips_can_be_attached_as_before_and_after(): void
    {
        $editor = User::factory()->create();
        $before = $this->createMedia($editor, 'BEFORE_34_ASTHMA_NAIROBI.mp4');
        $after = $this->createMedia($editor, 'AFTER_34_ASTHMA_NAIROBI.mp4');

        $this->actingAsRole('team-lead');

        $response = $this->postJson('/api/healing-cases', [
            'event_id' => $this->event->id,
            'person_name' => 'Mary Wanjiku',
            'age' => 34,
            'condition' => 'asthma',
            'region' => 'nairobi',
            'before_media_id' => $before->id,
            'after_media_id' => $after->id,
        ])->assertStatus(201);

        $response->assertJsonPath('healing_case.before_media.media_id', $before->media_id)
            ->assertJsonPath('healing_case.after_media.media_id', $after->media_id);

        $case = HealingCase::findOrFail($response->json('healing_case.id'));
        $this->assertTrue($case->isLinked());
    }

    public function test_the_export_lists_cases_with_their_details(): void
    {
        $this->actingAsRole('admin');
        $this->createCase('Mary Wanjiku', ['group_id' => $this->groupA->id, 'description' => 'Healed of asthma', 'healing_date' => '2027-01-05']);

        $response = $this->get("/api/export/healing-cases?event_id={$this->event->id}");

        $response->assertStatus(200);

        $lines = array_values(array_filter(explode("\n", trim($response->getContent()))));

        $this->assertStringContainsString('Person Name', $lines[0]);
        $this->assertStringContainsString('Mary Wanjiku', $lines[1]);
        $this->assertStringContainsString('Healed of asthma', $lines[1]);
        $this->assertStringContainsString('GRP-A', $lines[1]);
    }

    private function createCase(string $personName, array $attributes = []): HealingCase
    {
        return HealingCase::create($attributes + [
            'case_id' => 'HC-' . Str::upper(Str::random(8)),
            'event_id' => $this->event->id,
            'person_name' => $personName,
        ]);
    }

    private function createMedia(User $editor, string $filename): Media
    {
        return Media::create([
            'media_id' => 'MED-' . Str::random(8),
            'filename' => $filename,
            'original_filename' => 'FILE0001.MP4',
            'file_path' => "D:/Gate1/{$filename}",
            'size_bytes' => 1000,
            'event_id' => $this->event->id,
            'editor_id' => $editor->id,
            'status' => 'synced',
        ]);
    }
}
