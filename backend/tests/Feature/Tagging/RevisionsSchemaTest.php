<?php

namespace Tests\Feature\Tagging;

use App\Models\MediaMetadataRevision;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Tests\ApiTestCase;
use Tests\Support\MakesClips;

class RevisionsSchemaTest extends ApiTestCase
{
    use MakesClips;

    public function test_a_clip_keeps_one_revision_of_each_number(): void
    {
        $editor = \App\Models\User::factory()->create();
        $clip = $this->clip($this->meeting(), $editor);
        $row = ['media_id' => $clip->id, 'revision' => 1, 'values_json' => ['full_name' => 'Mary Wanjiku'], 'filename' => 'MARY_WANJIKU__A1B2C3D4.mp4', 'edited_by' => $editor->id, 'source' => 'agent', 'created_at' => now()];

        MediaMetadataRevision::create($row);

        $this->expectException(QueryException::class);
        MediaMetadataRevision::create(['filename' => 'OTHER__A1B2C3D4.mp4'] + $row);
    }

    public function test_a_revision_is_written_once_and_read_as_it_was(): void
    {
        $editor = \App\Models\User::factory()->create();
        $clip = $this->clip($this->meeting(), $editor);

        $revision = MediaMetadataRevision::create(['media_id' => $clip->id, 'revision' => 2, 'values_json' => ['full_name' => 'Mary Wanjiku', 'age' => 34], 'filename' => 'MARY_WANJIKU_34__A1B2C3D4.mp4', 'edited_by' => $editor->id, 'source' => 'web', 'reason' => 'Name corrected', 'created_at' => '2026-12-28 09:00:00']);

        $this->assertSame(['full_name' => 'Mary Wanjiku', 'age' => 34], $revision->fresh()->values_json);
        $this->assertSame('web', $revision->source);
        $this->assertSame('Name corrected', $revision->fresh()->reason);
        $this->assertFalse(Schema::hasColumn('media_metadata_revisions', 'updated_at'), 'A revision is not edited.');
        $this->assertSame(1, DB::table('media_metadata_revisions')->count());
    }

    public function test_a_clip_takes_its_revisions_with_it_but_a_person_or_a_device_does_not(): void
    {
        $editor = \App\Models\User::factory()->create();
        $event = $this->meeting();
        $clip = $this->clip($event, $editor);
        $device = $this->device($editor);
        MediaMetadataRevision::create(['media_id' => $clip->id, 'revision' => 1, 'values_json' => [], 'filename' => 'A__A1B2C3D4.mp4', 'edited_by' => $editor->id, 'edited_by_agent_id' => $device->id, 'source' => 'agent', 'created_at' => now()]);

        // A device that is taken out for good
        $device->forceDelete();
        $this->assertNull(MediaMetadataRevision::first()->fresh()->edited_by_agent_id, 'The history outlives the device.');

        $clip->forceDelete();
        $this->assertSame(0, DB::table('media_metadata_revisions')->where('media_id', $clip->id)->count(), 'The history goes with the clip.');
    }
}
