<?php

namespace Tests\Feature\Issues;

use App\Models\AuditLog;
use App\Models\Notification;
use App\Models\User;
use Tests\ApiTestCase;
use Tests\Support\MakesClips;

/**
 * An issue that is escalated is told to the next role up: the coordinator and
 * the administrators, once while the issue stays escalated (05, section 5).
 * Until the walk of 29 December 2026 it changed a status and told nobody.
 */
class IssueEscalationTest extends ApiTestCase
{
    use MakesClips;

    public function test_an_escalation_is_told_to_the_coordinator_and_the_administrators_once_with_the_reason_and_the_clip(): void
    {
        $editor = $this->userWithRoles('editor');
        $qa = $this->actingAsRole('qa');
        $coordinator = User::factory()->create(['name' => 'The Coordinator']);
        $coordinator->roles()->attach(\App\Models\Role::where('slug', 'team-lead')->firstOrFail());
        $administrator = User::factory()->create(['name' => 'The Administrator']);
        $administrator->roles()->attach(\App\Models\Role::where('slug', 'admin')->firstOrFail());

        $clip = $this->clip($this->meeting(), $editor);
        $issueId = $this->postJson('/api/issues/report', ['media_id' => $clip->media_id, 'type' => 'no_audio', 'severity' => 'high', 'description' => 'Nothing on the track.'])->assertCreated()->json('issue_id');

        $this->postJson("/api/issues/{$issueId}/escalate", ['reason' => 'The only take of the interview.'])->assertOk()->assertJsonPath('status', 'escalated');

        $told = Notification::where('type', 'issue_escalated')->get();

        $this->assertSame([$coordinator->id, $administrator->id], $told->pluck('user_id')->sort()->values()->all(), 'the next role up, and nobody else');
        $this->assertSame('critical', $told->first()->severity, 'an issue rated high is told as critical');
        $this->assertSame('An issue was escalated', $told->first()->title);
        $this->assertSame("{$qa->name} escalated no audio on {$clip->media_id}. Their reason: The only take of the interview.", $told->first()->body);
        $this->assertSame(['issue', 'issue_id', 'media_id'], array_keys($told->first()->data), 'the clip by its code and the issue by its id, and no person filmed');
        $this->assertSame(0, Notification::where('user_id', $qa->id)->count(), 'the one who escalated needs no telling');
        $this->assertSame(0, Notification::where('type', 'issue_escalated')->where('user_id', $editor->id)->count(), 'nor the editor of the escalation (they were told of the report itself since 30 December 2026)');

        // Said again while it stays escalated, nobody is told again
        $this->postJson("/api/issues/{$issueId}/escalate", ['reason' => 'Once more.'])->assertOk();
        $this->assertSame(2, Notification::where('type', 'issue_escalated')->count());

        // The record keeps who, when and the reason
        $this->assertSame(2, AuditLog::where('action', 'issue.escalate')->where('user_id', $qa->id)->count());
    }

    public function test_an_issue_rated_low_is_escalated_as_a_warning_and_an_editor_may_not_escalate(): void
    {
        $editor = $this->userWithRoles('editor');
        $this->actingAsRole('admin');
        $clip = $this->clip($this->meeting(), $editor);

        $issueId = $this->postJson('/api/issues/report', ['media_id' => $clip->media_id, 'type' => 'shaky', 'description' => ''])->assertCreated()->json('issue_id');

        // The one who escalates is not told of their own escalation; a second administrator is
        $other = User::factory()->create(['name' => 'Another Administrator']);
        $other->roles()->attach(\App\Models\Role::where('slug', 'admin')->firstOrFail());

        $this->postJson("/api/issues/{$issueId}/escalate")->assertOk();

        $told = Notification::where('type', 'issue_escalated')->get();

        $this->assertSame([$other->id], $told->pluck('user_id')->all());
        $this->assertSame('warning', $told->first()->severity);
        $this->assertStringEndsWith("escalated shaky on {$clip->media_id}.", $told->first()->body, 'no reason given, none invented');

        // Who may not escalate is refused, and nobody is told
        $this->actingAs($editor, 'api');
        $this->postJson("/api/issues/{$issueId}/escalate")->assertStatus(403);
        $this->assertSame(1, Notification::where('type', 'issue_escalated')->count());
    }
}
