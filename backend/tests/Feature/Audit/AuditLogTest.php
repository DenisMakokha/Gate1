<?php

namespace Tests\Feature\Audit;

use App\Models\AuditLog;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use RuntimeException;
use Tests\ApiTestCase;

class AuditLogTest extends ApiTestCase
{
    public function test_each_entry_carries_the_hash_of_the_entry_before_it(): void
    {
        $first = AuditLog::log('first.action', null, 'User', 1);
        $second = AuditLog::log('second.action', null, 'User', 2, ['status' => 'open'], ['status' => 'done'], 'because');

        $this->assertNull($first->prev_hash);
        $this->assertSame(64, strlen($first->entry_hash));
        $this->assertSame($first->entry_hash, $second->prev_hash);
        $this->assertNotSame($first->entry_hash, $second->entry_hash);
    }

    public function test_the_hash_covers_every_part_of_the_entry(): void
    {
        $base = ['target_type' => 'User', 'target_id' => 1, 'new_values' => ['a' => 1]];

        $original = AuditLog::log('same.action', null, ...$this->argumentsOf($base));

        sleep(1); // so that the timestamp differs too

        $otherAction = AuditLog::log('other.action', null, ...$this->argumentsOf($base));
        $otherValues = AuditLog::log('same.action', null, ...$this->argumentsOf(['new_values' => ['a' => 2]] + $base));
        $otherReason = AuditLog::log('same.action', null, ...$this->argumentsOf($base + ['reason' => 'why']));

        $this->assertNotSame($original->entry_hash, $otherAction->entry_hash);
        $this->assertNotSame($original->entry_hash, $otherValues->entry_hash);
        $this->assertNotSame($original->entry_hash, $otherReason->entry_hash);
    }

    public function test_entries_cannot_be_changed(): void
    {
        $entry = AuditLog::log('original.action');

        $this->expectException(QueryException::class);

        $entry->update(['action' => 'rewritten']);
    }

    public function test_entries_cannot_be_removed(): void
    {
        $entry = AuditLog::log('original.action');

        $this->expectException(QueryException::class);

        $entry->delete();
    }

    public function test_the_table_cannot_be_emptied(): void
    {
        AuditLog::log('original.action');

        $this->expectException(QueryException::class);

        DB::statement('TRUNCATE audit_logs');
    }

    public function test_the_chain_is_unbroken_by_a_transaction_that_was_rolled_back(): void
    {
        $before = AuditLog::log('before.action');

        try {
            DB::transaction(function () {
                AuditLog::log('inside.action');
                throw new RuntimeException('the work failed');
            });
        } catch (RuntimeException) {
            // expected
        }

        $after = AuditLog::log('after.action');

        $this->assertDatabaseMissing('audit_logs', ['action' => 'inside.action']);
        $this->assertSame($before->entry_hash, $after->prev_hash);
    }

    public function test_an_untouched_log_verifies(): void
    {
        AuditLog::log('one.action');
        AuditLog::log('two.action', null, 'User', 7, null, ['name' => 'Ada']);

        $this->artisan('gate1:audit-verify')
            ->expectsOutputToContain('2 entries form an unbroken chain')
            ->assertExitCode(0);
    }

    public function test_an_empty_log_verifies(): void
    {
        $this->artisan('gate1:audit-verify')
            ->expectsOutputToContain('0 entries')
            ->assertExitCode(0);
    }

    public function test_verification_detects_an_entry_whose_contents_were_changed(): void
    {
        $entry = AuditLog::log('original.action', null, 'User', 1);

        $this->bypassProtection(fn () => DB::table('audit_logs')->where('id', $entry->id)->update(['target_id' => 999]));

        $this->artisan('gate1:audit-verify')
            ->expectsOutputToContain("Audit entry {$entry->id} does not match its own hash")
            ->assertExitCode(1);
    }

    public function test_verification_detects_a_removed_entry(): void
    {
        $first = AuditLog::log('one.action');
        $second = AuditLog::log('two.action');
        AuditLog::log('three.action');

        $this->bypassProtection(fn () => DB::table('audit_logs')->where('id', $second->id)->delete());

        $this->artisan('gate1:audit-verify')
            ->expectsOutputToContain('does not follow the entry before it')
            ->assertExitCode(1);

        $this->assertDatabaseHas('audit_logs', ['id' => $first->id]);
    }

    public function test_entries_written_directly_to_the_table_still_get_a_timestamp(): void
    {
        DB::table('audit_logs')->insert(['action' => 'raw.action']);

        $this->assertNotNull(DB::table('audit_logs')->where('action', 'raw.action')->value('created_at'));
    }

    public function test_erasing_a_user_who_has_audit_entries_is_refused(): void
    {
        // Accounts are switched off or archived, never erased, while the trail of what they did exists.
        $user = \App\Models\User::factory()->create();
        AuditLog::log('some.action', $user);

        $this->expectException(QueryException::class);

        $user->forceDelete();
    }

    public function test_signing_in_is_recorded(): void
    {
        $this->postJson('/api/auth/login', ['email' => 'nobody@example.com', 'password' => 'no']);

        $this->assertNull(AuditLog::where('action', 'user.login')->first(), 'A refused sign-in is not recorded as a sign-in.');

        $user = \App\Models\User::factory()->create(['password' => \Illuminate\Support\Facades\Hash::make('correct-password')]);

        $this->postJson('/api/auth/login', ['email' => $user->email, 'password' => 'correct-password'])->assertOk();

        $entry = AuditLog::where('action', 'user.login')->first();

        $this->assertNotNull($entry);
        $this->assertSame($user->id, $entry->user_id);
        $this->assertNotNull($entry->entry_hash);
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

    /** @return array{0: ?string, 1: ?int, 2: ?array, 3: ?array, 4: ?string} */
    private function argumentsOf(array $spec): array
    {
        return [
            $spec['target_type'] ?? null,
            $spec['target_id'] ?? null,
            $spec['old_values'] ?? null,
            $spec['new_values'] ?? null,
            $spec['reason'] ?? null,
        ];
    }
}
