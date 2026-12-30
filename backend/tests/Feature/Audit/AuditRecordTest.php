<?php

namespace Tests\Feature\Audit;

use App\Models\AuditLog;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Tests\ApiTestCase;

/**
 * The record (06, section 5; 03, the audit routes): what an administrator reads of it, and
 * whether it is whole. Until 29 December 2026 the list of what an entry can be about selected
 * a column that does not exist, and the page's filter by it had never worked.
 */
class AuditRecordTest extends ApiTestCase
{
    public function test_the_record_is_listed_with_its_filters_and_the_details_of_one_entry(): void
    {
        $administrator = $this->actingAsRole('admin');
        $editor = $this->userWithRoles('editor');

        AuditLog::log('user.create', $administrator, 'User', 11, null, ['created_user' => 'rose@example.com']);
        AuditLog::log('event.activate', $administrator, 'Event', 7);
        AuditLog::log('media.tagged', $editor, 'Media', 31, null, ['tag' => 'before']);
        AuditLog::log('media.playback', $editor, 'Media', 31);

        $page = $this->getJson('/api/audit-logs?per_page=2')->assertOk();

        $this->assertSame(4, $page->json('total'));
        $this->assertSame(2, $page->json('last_page'));
        $this->assertSame(['media.playback', 'media.tagged'], $page->json('data.*.action'), 'the newest first');

        // What an entry can be about: the target's type, every one there is
        $this->assertSame(['Event', 'Media', 'User'], $this->getJson('/api/audit-logs/entity-types')->assertOk()->json());
        $this->getJson('/api/audit-logs?entity_type=Event')->assertOk()->assertJsonCount(1, 'data')->assertJsonPath('data.0.action', 'event.activate');
        $this->assertSame(['event.activate', 'media.playback', 'media.tagged', 'user.create'], $this->getJson('/api/audit-logs/actions')->assertOk()->json());

        // By action, by a word (a person's name), by the day
        $this->getJson('/api/audit-logs?action=media')->assertOk()->assertJsonCount(2, 'data');
        $this->getJson('/api/audit-logs?search=' . urlencode($editor->name))->assertOk()->assertJsonCount(2, 'data');
        $this->getJson('/api/audit-logs?date_from=' . today()->addDay()->toDateString())->assertOk()->assertJsonCount(0, 'data');
        $this->getJson('/api/audit-logs?date_to=' . today()->toDateString())->assertOk()->assertJsonCount(4, 'data');

        $entry = $this->getJson('/api/audit-logs/' . $page->json('data.0.id'))->assertOk();

        $this->assertSame($editor->id, $entry->json('user_id'));
        $this->assertSame('editor', $entry->json('user_role'));
        $this->assertSame('Media', $entry->json('entity_type'));
        $this->assertSame(31, $entry->json('entity_id'));
        $this->assertSame($editor->name, $entry->json('user.name'));
        $this->assertArrayHasKey('entry_hash', $entry->json());

        // Nobody but an administrator reads the record
        $this->actingAsRole('team-lead');
        $this->getJson('/api/audit-logs')->assertForbidden();
        $this->postJson('/api/audit-logs/verify')->assertForbidden();
    }

    public function test_the_record_is_whole_until_an_entry_is_changed_or_removed_and_then_says_which(): void
    {
        $this->actingAsRole('admin');

        AuditLog::log('user.create', null, 'User', 1);
        AuditLog::log('user.update', null, 'User', 1);
        AuditLog::log('user.delete', null, 'User', 1);

        $whole = $this->postJson('/api/audit-logs/verify')->assertOk();

        $this->assertTrue($whole->json('verified'));
        $this->assertSame(3, $whole->json('checked'));
        $this->assertNull($whole->json('problem'));

        // The check itself is in the record, after what it checked
        $this->assertSame(1, AuditLog::where('action', 'audit.verified')->count());

        // An entry's contents changed behind the record's back: the database refuses ordinary changes, so someone switched its guard off, as here
        $second = AuditLog::where('action', 'user.update')->value('id');

        $this->bypassProtection(fn () => DB::table('audit_logs')->where('id', $second)->update(['action' => 'user.nothing']));

        $changed = $this->postJson('/api/audit-logs/verify')->assertOk();

        $this->assertFalse($changed->json('verified'));
        $this->assertSame($second, $changed->json('problem_entry'));
        $this->assertSame("Audit entry {$second} does not match its own hash: its contents were changed.", $changed->json('problem'), 'the words of the command too, so that the page and the command agree');

        // An entry removed
        $this->bypassProtection(fn () => DB::table('audit_logs')->where('id', $second)->delete());

        $removed = $this->postJson('/api/audit-logs/verify')->assertOk();

        $this->assertFalse($removed->json('verified'));
        $this->assertStringContainsString('does not follow the entry before it', $removed->json('problem'));
    }

    /** The trigger stops ordinary changes. Someone with access to the database could switch it off, as here. */
    private function bypassProtection(callable $callback): void
    {
        DB::statement('ALTER TABLE audit_logs DISABLE TRIGGER audit_logs_reject_row_change');

        try {
            $callback();
        } finally {
            DB::statement('ALTER TABLE audit_logs ENABLE TRIGGER audit_logs_reject_row_change');
        }
    }
}
