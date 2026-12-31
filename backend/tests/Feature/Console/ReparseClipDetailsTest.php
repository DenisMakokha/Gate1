<?php

namespace Tests\Feature\Console;

use App\Models\AuditLog;
use App\Models\Event;
use App\Models\Media;
use App\Models\User;
use Illuminate\Support\Str;
use Tests\ApiTestCase;

/**
 * Clips indexed before the server read names itself carry the person's details
 * shifted by one word; the command reads the names again.
 */
class ReparseClipDetailsTest extends ApiTestCase
{
    public function test_it_reports_what_would_change_and_changes_nothing_by_default(): void
    {
        $shifted = $this->clip($this->createEvent(), 'MARY_WANJIKU_34_ASTHMA_NAIROBI.mp4', [
            'full_name' => 'MARY',
            'age' => null,
            'condition' => '34',
            'region' => 'ASTHMA',
            'parse_status' => 'warning',
            'parse_issues' => [['field' => 'age', 'message' => 'Age is missing']],
        ]);
        $this->clip($this->createEvent(), 'JOHN_61_HYPERTENSION_KISUMU.mp4', [
            'full_name' => 'John',
            'age' => 61,
            'condition' => 'hypertension',
            'region' => 'kisumu',
            'parse_status' => 'valid',
            'parse_issues' => [],
        ]);

        $this->artisan('gate1:media:reparse')
            ->expectsOutputToContain('Clips checked: 2')
            ->expectsOutputToContain('Clips that would change: 1')
            ->expectsOutputToContain('MARY_WANJIKU_34_ASTHMA_NAIROBI.mp4')
            ->expectsOutputToContain('"34"  ->  "asthma"')
            ->expectsOutputToContain('Nothing was changed.')
            ->assertExitCode(0);

        $this->assertSame('MARY', $shifted->fresh()->full_name);
        $this->assertSame(0, AuditLog::where('action', 'media.details_reparsed')->count());
    }

    public function test_it_corrects_the_clips_whose_details_differ_when_asked_to(): void
    {
        $event = $this->createEvent();
        $shifted = $this->clip($event, 'MARY_WANJIKU_34_ASTHMA_NAIROBI.mp4', [
            'full_name' => 'MARY',
            'age' => null,
            'condition' => '34',
            'region' => 'ASTHMA',
            'parse_status' => 'warning',
            'parse_issues' => [['field' => 'age', 'message' => 'Age is missing']],
        ]);
        $neverRenamed = $this->clip($event, 'FILE0001.MP4', ['parse_status' => 'valid', 'parse_issues' => []]);
        $right = $this->clip($event, 'JOHN_61_HYPERTENSION_KISUMU.mp4', [
            'full_name' => 'John',
            'age' => 61,
            'condition' => 'hypertension',
            'region' => 'kisumu',
            'parse_status' => 'valid',
            'parse_issues' => [],
        ]);

        $this->artisan('gate1:media:reparse', ['--apply' => true])
            ->expectsOutputToContain('Clips checked: 3')
            ->expectsOutputToContain('Clips changed: 2')
            ->assertExitCode(0);

        $shifted = $shifted->fresh();
        // Since 31 December 2026 a name is read by the tag form's template: a person's name as a person writes it, and a list's value as the list spells it
        $this->assertSame('Mary Wanjiku', $shifted->full_name);
        $this->assertSame(34, $shifted->age);
        $this->assertSame('asthma', $shifted->condition);
        $this->assertSame('nairobi', $shifted->region);
        $this->assertSame('valid', $shifted->parse_status);
        $this->assertSame([], $shifted->parse_issues);

        // A file that was never renamed is now flagged instead of passing as fine
        $this->assertSame('error', $neverRenamed->fresh()->parse_status);
        $this->assertSame(['full_name', 'age', 'condition', 'region'], array_column($neverRenamed->fresh()->parse_issues, 'field'));

        $this->assertSame('John', $right->fresh()->full_name);
        $this->assertSame('valid', $right->fresh()->parse_status);

        $entry = AuditLog::where('action', 'media.details_reparsed')->firstOrFail();
        $this->assertSame(3, $entry->new_values['clips_checked']);
        $this->assertSame(2, $entry->new_values['clips_changed']);
        $this->assertSame('gate1:media:reparse', $entry->new_values['by']);
    }

    public function test_it_leaves_a_clip_that_needs_nothing_alone_and_writes_no_audit_entry(): void
    {
        $this->clip($this->createEvent(), 'JOHN_61_HYPERTENSION_KISUMU.mp4', [
            'full_name' => 'John',
            'age' => 61,
            'condition' => 'hypertension',
            'region' => 'kisumu',
            'parse_status' => 'valid',
            'parse_issues' => [],
        ]);

        $this->artisan('gate1:media:reparse', ['--apply' => true])
            ->expectsOutputToContain('Clips changed: 0')
            ->assertExitCode(0);

        $this->assertSame(0, AuditLog::count());
    }

    public function test_it_can_be_limited_to_one_meeting(): void
    {
        $meeting = $this->createEvent();
        $other = $this->createEvent();
        $shifted = $this->clip($meeting, 'MARY_WANJIKU_34_ASTHMA_NAIROBI.mp4', ['full_name' => 'MARY', 'condition' => '34', 'region' => 'ASTHMA']);
        $untouched = $this->clip($other, 'PETER_MBUGUA_45_DIABETES_MOMBASA.mp4', ['full_name' => 'PETER', 'condition' => '45', 'region' => 'DIABETES']);

        $this->artisan('gate1:media:reparse', ['--apply' => true, '--event' => $meeting->id])
            ->expectsOutputToContain('Clips checked: 1')
            ->expectsOutputToContain('Clips changed: 1')
            ->assertExitCode(0);

        $this->assertSame('Mary Wanjiku', $shifted->fresh()->full_name);
        $this->assertSame('PETER', $untouched->fresh()->full_name);

        $this->assertSame($meeting->id, AuditLog::where('action', 'media.details_reparsed')->value('new_values')['event_id']);
    }

    private function createEvent(): Event
    {
        return Event::create([
            'name' => 'Test meeting',
            'code' => 'TEST-' . Str::random(6),
            'start_date' => today(),
            'created_by' => User::factory()->create()->id,
        ]);
    }

    /**
     * A clip as an earlier version of the server stored it.
     */
    private function clip(Event $event, string $filename, array $asStored): Media
    {
        return Media::create($asStored + [
            'media_id' => 'MED-' . Str::random(8),
            'filename' => $filename,
            'original_filename' => $filename,
            'file_path' => 'D:/Gate1/' . $filename,
            'size_bytes' => 1000,
            'event_id' => $event->id,
            'editor_id' => User::factory()->create()->id,
            'status' => 'synced',
            'parse_status' => 'error',
            'parse_issues' => [],
        ]);
    }
}
