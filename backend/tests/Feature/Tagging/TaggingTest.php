<?php

namespace Tests\Feature\Tagging;

use App\Models\Agent;
use App\Models\AuditLog;
use App\Models\DeviceMediaCopy;
use App\Models\Event;
use App\Models\Media;
use App\Models\MediaMetadataRevision;
use App\Models\Notification;
use App\Models\SystemSetting;
use App\Models\User;
use App\Support\ClipName;
use App\Support\TagForm;
use Illuminate\Log\Events\MessageLogged;
use Illuminate\Support\Facades\Log;
use Tests\ApiTestCase;
use Tests\Support\MakesClips;

/**
 * Tagging a clip from an editor's computer: the list of what the computer
 * holds, a save with its revision, a clip set aside and taken back, and the
 * report that a file was renamed. docs/upgrade/03-api.md, section 5.
 */
class TaggingTest extends ApiTestCase
{
    use MakesClips;

    private const VALUES = ['full_name' => 'Mary Wanjiku', 'age' => 34, 'condition' => 'asthma', 'region' => 'nairobi', 'consent_status' => 'yes'];

    private User $editor;

    private Agent $device;

    private Event $event;

    protected function setUp(): void
    {
        parent::setUp();

        $this->editor = $this->actingAsRole('editor');
        $this->device = $this->device($this->editor);
        $this->withHeader('X-Agent-Id', $this->device->agent_id);
        $this->event = $this->meeting();
    }

    public function test_the_list_tells_a_device_of_the_clips_it_holds(): void
    {
        $mine = $this->clip($this->event, $this->editor, ['clip_tag' => '7F3A91C2']);
        $this->copy($mine, $this->device, $this->editor, $this->event);
        $this->clip($this->event, $this->editor); // Registered, but not copied to this computer
        $gone = $this->clip($this->event, $this->editor);
        $this->copy($gone, $this->device, $this->editor, $this->event)->update(['state' => DeviceMediaCopy::TRASHED]);

        $other = User::factory()->create();
        $theirs = $this->clip($this->event, $other);
        $this->copy($theirs, $this->device($other), $other, $this->event);

        $response = $this->getJson('/api/agent/clips')->assertOk();

        $this->assertSame([$mine->media_id], $response->json('clips.*.media_id'));
        $this->assertSame(
            ['media_id', 'clip_tag', 'event', 'card', 'status', 'revision', 'values', 'proposed', 'display_filename', 'discard', 'ingest_state', 'storage_state', 'local_path', 'size_bytes', 'sha256', 'original_filename', 'copied_at'],
            array_keys($response->json('clips.0')),
        );
        $this->assertSame('undecided', $response->json('clips.0.status'));
        $this->assertSame(1, $response->json('clips.0.revision'));
        $this->assertNull($response->json('clips.0.values'), 'Nothing was saved yet.');
        $this->assertSame('/Volumes/Work/Gate1/C0001.MP4', $response->json('clips.0.local_path'));
        $this->assertSame(['id' => $this->event->id, 'code' => $this->event->code, 'name' => $this->event->name], $response->json('clips.0.event'));

        $this->getJson('/api/agent/clips?status=tagged')->assertOk()->assertJson(['clips' => []]);
        $this->getJson('/api/agent/clips?event_id='.$this->otherMeeting()->id)->assertOk()->assertJson(['clips' => []]);
        $this->getJson('/api/agent/clips?status=finished')->assertStatus(422);
    }

    public function test_a_clip_whose_copy_failed_is_listed_as_failed(): void
    {
        $clip = $this->clip($this->event, $this->editor, ['ingest_state' => Media::INGEST_COPY_FAILED]);
        $this->copy($clip, $this->device, $this->editor, $this->event);

        $this->getJson('/api/agent/clips?status=failed')->assertOk()->assertJsonPath('clips.0.media_id', $clip->media_id);
        $this->getJson('/api/agent/clips?status=undecided')->assertOk()->assertJson(['clips' => []]);
    }

    public function test_the_form_is_asked_for_on_its_own(): void
    {
        $this->getJson('/api/agent/tag-form')->assertOk()
            ->assertJsonPath('tag_form.filename_template', '{FULLNAME}_{AGE}_{CONDITION}_{REGION}__{CLIPTAG}')
            ->assertJsonPath('tag_form.required.full_name', true);
    }

    public function test_a_first_save_is_revision_two_and_queues_the_clip(): void
    {
        $clip = $this->heldClip();

        $response = $this->postJson("/api/agent/clips/{$clip->media_id}/tag", ['revision' => 1, 'values' => self::VALUES + ['consent_note' => 'Verbal', 'notes' => '']])->assertOk();

        $this->assertSame('tagged', $response->json('tag_status'));
        $this->assertSame(2, $response->json('revision'));
        $this->assertSame('MARY_WANJIKU_34_ASTHMA_NAIROBI__7F3A91C2.mp4', $response->json('display_filename'));
        $this->assertSame('queued', $response->json('storage_state'));

        $clip->refresh();
        $this->assertSame('Mary Wanjiku', $clip->full_name);
        $this->assertSame(34, $clip->age);
        $this->assertSame('asthma', $clip->condition);
        $this->assertSame('nairobi', $clip->region);
        $this->assertSame('yes', $clip->consent_status);
        $this->assertSame('Verbal', $clip->consent_note);
        $this->assertNull($clip->extra_metadata, 'An empty note is kept as nothing.');
        $this->assertSame(Media::TAG_TAGGED, $clip->tag_status);
        $this->assertSame(Media::STORAGE_QUEUED, $clip->storage_state);
        $this->assertNotNull($clip->tagged_at);
        $this->assertNotNull($clip->upload_queued_at);
        $this->assertSame('MARY_WANJIKU_34_ASTHMA_NAIROBI__7F3A91C2.mp4', $clip->display_filename);
        $this->assertSame(crc32(json_encode(TagForm::current()->config())), $clip->form_version);

        $revision = MediaMetadataRevision::sole();
        $this->assertSame(2, $revision->revision);
        $this->assertSame(self::VALUES + ['consent_note' => 'Verbal'], $revision->values_json);
        $this->assertSame($this->editor->id, $revision->edited_by);
        $this->assertSame($this->device->id, $revision->edited_by_agent_id);
        $this->assertSame('agent', $revision->source);

        $this->assertSame($this->editor->id, $clip->latestRevision->edited_by);
        $this->assertSame([2], $clip->revisions()->pluck('revision')->all());

        $entry = AuditLog::where('action', 'media.tagged')->sole();
        $this->assertSame((int) $clip->id, (int) $entry->target_id);
        $this->assertSame(1, $entry->old_values['revision']);
        $this->assertSame(2, $entry->new_values['revision']);
        $this->assertSame('Mary Wanjiku', $entry->new_values['full_name']);

        // The list now says so, with the values and their revision
        $this->getJson('/api/agent/clips?status=tagged')->assertOk()
            ->assertJsonPath('clips.0.values.full_name', 'Mary Wanjiku')
            ->assertJsonPath('clips.0.revision', 2);
    }

    public function test_the_person_filmed_is_in_no_log_line_and_no_notification_only_in_the_record_and_its_revisions(): void
    {
        $clip = $this->heldClip();
        $lines = [];

        $this->app['events']->listen(MessageLogged::class, function ($event) use (&$lines) {
            $lines[] = (string) $event->message.' '.json_encode($event->context);
        });

        $this->postJson("/api/agent/clips/{$clip->media_id}/tag", ['revision' => 1, 'values' => ['full_name' => 'Zawadiuniq Mwangi', 'consent_note' => 'Verbal', 'notes' => ''] + self::VALUES])
            ->assertOk();

        $secrets = ['Zawadiuniq Mwangi', 'Zawadiuniq'];

        // Not in any log line written on the way (06, S-14): the listener is shown to hear, then every line is read
        Log::info('the listener hears');

        $this->assertContains('the listener hears []', $lines, 'the listener hears the server');

        foreach (array_filter($lines, fn (string $line) => ! str_starts_with($line, 'the listener hears')) as $line) {
            foreach ($secrets as $secret) {
                $this->assertStringNotContainsString($secret, $line);
            }
        }

        // Not in any note the server has sent anyone
        foreach (Notification::all() as $note) {
            foreach ($secrets as $secret) {
                $this->assertStringNotContainsString($secret, json_encode($note->toArray()));
            }
        }

        // In the record and its revisions, where they belong
        $this->assertSame('Zawadiuniq Mwangi', $clip->fresh()->full_name);
        $this->assertSame('Zawadiuniq Mwangi', $clip->fresh()->latestRevision->values_json['full_name']);
    }

    public function test_an_empty_optional_field_takes_its_separator_out_of_the_name(): void
    {
        $clip = $this->heldClip();

        $this->postJson("/api/agent/clips/{$clip->media_id}/tag", ['revision' => 1, 'values' => ['full_name' => 'Mary Wanjiku', 'condition' => 'asthma', 'region' => 'nairobi', 'consent_status' => 'no', 'notes' => 'Second take']])
            ->assertOk()->assertJsonPath('display_filename', 'MARY_WANJIKU_ASTHMA_NAIROBI__7F3A91C2.mp4');

        $fresh = $clip->fresh();
        $this->assertNull($fresh->age);
        $this->assertSame(['notes' => 'Second take'], $fresh->extra_metadata);
    }

    public function test_every_save_is_a_revision_and_the_earlier_ones_stay(): void
    {
        $clip = $this->heldClip();
        $this->postJson("/api/agent/clips/{$clip->media_id}/tag", ['revision' => 1, 'values' => self::VALUES])->assertOk();

        $this->postJson("/api/agent/clips/{$clip->media_id}/tag", ['revision' => 2, 'values' => ['full_name' => 'Mary Wanjiru'] + self::VALUES, 'reason' => 'Name was misspelt'])
            ->assertOk()->assertJsonPath('revision', 3);

        $this->assertSame(['Mary Wanjiku', 'Mary Wanjiru'], $clip->revisions()->get()->pluck('values_json.full_name')->all());
        $this->assertSame('Mary Wanjiru', $clip->fresh()->latestRevision->values_json['full_name']);
        $this->assertSame('Name was misspelt', $clip->fresh()->latestRevision->reason);
        $this->assertSame(2, AuditLog::where('action', 'media.tagged')->count());
    }

    public function test_a_save_with_a_revision_the_clip_no_longer_has_is_refused(): void
    {
        $clip = $this->heldClip();
        $this->postJson("/api/agent/clips/{$clip->media_id}/tag", ['revision' => 1, 'values' => self::VALUES])->assertOk();

        $this->postJson("/api/agent/clips/{$clip->media_id}/tag", ['revision' => 1, 'values' => ['full_name' => 'Somebody Else'] + self::VALUES])
            ->assertStatus(409)
            ->assertJsonPath('error', 'revision_conflict')
            ->assertJsonPath('current_revision', 2)
            ->assertJsonPath('current_values.full_name', 'Mary Wanjiku');

        $this->assertSame(1, MediaMetadataRevision::count(), 'Nothing was written.');
        $this->assertSame('Mary Wanjiku', $clip->fresh()->full_name);
    }

    public function test_a_save_is_checked_field_by_field(): void
    {
        $clip = $this->heldClip();

        $response = $this->postJson("/api/agent/clips/{$clip->media_id}/tag", ['revision' => 1, 'values' => [
            'full_name' => '', 'age' => 'nine', 'condition' => 'flu', 'region' => 'nairobi', 'consent_status' => 'maybe', 'shoe_size' => '42',
        ]])->assertStatus(422);

        $this->assertSame(['Enter the full name.'], $response->json('errors.full_name'));
        $this->assertSame(['The age is a whole number from 0 to 200.'], $response->json('errors.age'));
        // Since 31 December 2026 Condition is typed into, the list offered as suggestions: a value on no list is taken (until then it was refused)
        $this->assertArrayNotHasKey('condition', $response->json('errors'));
        $this->assertSame(['Consent is yes or no.'], $response->json('errors.consent_status'));
        $this->assertSame(['The form has no field named shoe_size.'], $response->json('errors.values'));
        $this->assertSame(Media::TAG_PENDING, $clip->fresh()->tag_status);
        $this->assertSame(0, MediaMetadataRevision::count());
    }

    public function test_a_clip_whose_file_is_already_named_is_answered_with_the_values_its_name_carries_for_the_editor_to_confirm(): void
    {
        // Renamed by hand in the folder, as the tag form names a clip: the clip is pending, and the name has the values
        $named = $this->heldClip();
        $named->deviceMediaCopies->first()?->update(['path' => 'D:/Gate1/MARY_WANJIKU_34_ASTHMA_NAIROBI__'.$named->clip_tag.'.MP4']);

        $item = collect($this->getJson('/api/agent/clips')->assertOk()->json('clips'))->firstWhere('media_id', $named->media_id);

        $this->assertSame(['full_name' => 'Mary Wanjiku', 'age' => '34', 'condition' => 'asthma', 'region' => 'nairobi'], $item['proposed']['values']);
        $this->assertSame($named->clip_tag, $item['proposed']['clip_tag']);
        $this->assertTrue($item['proposed']['tag_matches']);
        $this->assertNull($item['values'], 'Nothing was saved yet: the values are the name\'s, to be confirmed');

        // A file named for another clip (a tag that is not this clip's): the values are offered, and the tag is said not to match
        $named->deviceMediaCopies->first()->update(['path' => 'D:/Gate1/PETER_OTIE_56_DIABETES_MOMBASA__99999999.MP4']);
        $item = collect($this->getJson('/api/agent/clips')->assertOk()->json('clips'))->firstWhere('media_id', $named->media_id);
        $this->assertSame('Peter Otie', $item['proposed']['values']['full_name']);
        $this->assertFalse($item['proposed']['tag_matches']);

        // A file with a camera's name carries nothing to propose
        $plain = $this->clip($this->event, $this->editor, ['clip_tag' => '5C4B3A21']);
        $this->copy($plain, $this->device, $this->editor, $this->event);
        $this->assertNull(collect($this->getJson('/api/agent/clips')->json('clips'))->firstWhere('media_id', $plain->media_id)['proposed']);

        // Once values are saved the name is the server's to write: nothing is proposed any more
        $this->postJson("/api/agent/clips/{$named->media_id}/tag", ['revision' => 1, 'values' => self::VALUES])->assertStatus(200);
        $this->assertNull(collect($this->getJson('/api/agent/clips')->json('clips'))->firstWhere('media_id', $named->media_id)['proposed']);

        // The details a name is read by elsewhere are the template's now: a name the form wrote is a person of 34, not one called Mary Wanjiku 34
        $details = ClipName::read('MARY_WANJIKU_34_ASTHMA_NAIROBI__7F3A91C2.MP4');

        $this->assertSame(['full_name' => 'Mary Wanjiku', 'age' => 34, 'condition' => 'asthma', 'region' => 'nairobi'], $details);
        $this->assertSame('valid', ClipName::review('MARY_WANJIKU_34_ASTHMA_NAIROBI__7F3A91C2.MP4')['status']);
    }

    public function test_a_condition_and_a_region_are_typed_into_unless_the_administrator_asks_for_the_list_alone(): void
    {
        $clip = $this->heldClip();

        // Typed into, as the form is by default: a value on no list is kept as typed, and one that is on the list is
        // spelled as the list spells it whatever its case
        $this->postJson("/api/agent/clips/{$clip->media_id}/tag", ['revision' => 1, 'values' => array_replace(self::VALUES, [
            'full_name' => '  Mary Wanjiku  ', 'condition' => 'Flu', 'region' => 'NAIROBI',
        ])])->assertStatus(200);

        $clip->refresh();

        $this->assertSame('Mary Wanjiku', $clip->full_name);
        $this->assertSame('Flu', $clip->condition);
        $this->assertSame('nairobi', $clip->region);
        $this->assertSame('Flu', $clip->latestRevision->values_json['condition']);

        // The administrator asks for the list alone, and names the fields as the meeting does: a value on no list is
        // refused in the administrator's own words, and so is one missing
        SystemSetting::set('tag_form.fields', ['full_name' => ['label' => 'Patient'], 'age' => ['label' => 'Age'], 'condition' => ['kind' => 'chosen', 'label' => 'Diagnosis'], 'region' => ['kind' => 'typed', 'label' => 'County'], 'consent' => ['label' => 'Consent']]);

        $form = $this->getJson('/api/agent/tag-form')->assertOk()->json('tag_form');

        $this->assertSame('chosen', $form['fields']['condition']['kind']);
        $this->assertSame('County', $form['fields']['region']['label']);

        $response = $this->postJson("/api/agent/clips/{$clip->media_id}/tag", ['revision' => $clip->revision, 'values' => array_replace(self::VALUES, ['condition' => 'Flu', 'region' => ''])])
            ->assertStatus(422);

        $this->assertSame(['That Diagnosis is not on the list.'], $response->json('errors.condition'));
        $this->assertSame(['Enter the County.'], $response->json('errors.region'));

        $this->postJson("/api/agent/clips/{$clip->media_id}/tag", ['revision' => $clip->revision, 'values' => array_replace(self::VALUES, ['condition' => '', 'region' => 'Kajiado'])])
            ->assertStatus(422)->assertJsonPath('errors.condition.0', 'Choose a Diagnosis.');

        // What was typed beyond the lists is offered to the administrator: the value, and how many clips carry it
        $this->actingAsRole('admin');

        $inUse = $this->getJson('/api/settings/tag-form/in-use')->assertOk()->json('in_use');

        $this->assertSame([['value' => 'Flu', 'carried' => 1]], $inUse['condition']);
        $this->assertSame([], $inUse['region'], 'Kajiado was refused, and nairobi is on the list.');

        $this->actingAsRole('editor');
        $this->getJson('/api/settings/tag-form/in-use')->assertStatus(403);
    }

    public function test_the_fields_names_and_kinds_are_checked_before_they_are_kept(): void
    {
        $this->actingAsRole('admin');

        $save = fn (array $fields) => $this->putJson('/api/settings', ['settings' => [['key' => 'tag_form.fields', 'value' => $fields]]]);

        $save(['full_name' => ['label' => '']])->assertStatus(422)->assertJsonPath('message', 'Every field needs a name; full_name has none.');
        $save(['full_name' => ['label' => 'Patient'], 'age' => ['label' => 'Age'], 'condition' => ['kind' => 'picked', 'label' => 'Diagnosis'], 'region' => ['label' => 'County'], 'consent' => ['label' => 'Consent']])
            ->assertStatus(422)->assertJsonPath('message', 'The condition field is typed into or chosen from its list.');
        $save(['full_name' => ['label' => str_repeat('a', 41)], 'age' => ['label' => 'Age'], 'condition' => ['label' => 'Diagnosis'], 'region' => ['label' => 'County'], 'consent' => ['label' => 'Consent']])
            ->assertStatus(422)->assertJsonPath('message', 'A name is at most 40 characters.');

        // Kept as the five fields, each with its name, the two with lists with their kind; nothing else
        $save(['full_name' => ['label' => ' Patient '], 'age' => ['label' => 'Age'], 'condition' => ['label' => 'Diagnosis'], 'region' => ['label' => 'County'], 'consent' => ['label' => 'Consent'], 'shoe_size' => ['label' => 'Shoe']])
            ->assertStatus(200);

        $this->assertSame([
            'full_name' => ['label' => 'Patient'], 'age' => ['label' => 'Age'],
            'condition' => ['label' => 'Diagnosis', 'kind' => 'typed'], 'region' => ['label' => 'County', 'kind' => 'typed'], 'consent' => ['label' => 'Consent'],
        ], SystemSetting::get('tag_form.fields'));
    }

    public function test_only_the_editor_of_a_clip_changes_it(): void
    {
        $clip = $this->clip($this->event, User::factory()->create(), ['clip_tag' => '7F3A91C2']);
        $this->copy($clip, $this->device, $this->editor, $this->event);

        $this->postJson("/api/agent/clips/{$clip->media_id}/tag", ['revision' => 1, 'values' => self::VALUES])->assertStatus(403)->assertJsonPath('error', 'not_your_clip');
        $this->postJson("/api/agent/clips/{$clip->media_id}/discard", ['reason' => 'duplicate'])->assertStatus(403)->assertJsonPath('error', 'not_your_clip');
        $this->postJson("/api/agent/clips/{$clip->media_id}/undiscard")->assertStatus(403)->assertJsonPath('error', 'not_your_clip');
        $this->postJson("/api/agent/clips/{$clip->media_id}/renamed", ['filename' => 'X__7F3A91C2.mp4', 'local_path' => '/Volumes/Work/X.mp4'])->assertStatus(403)->assertJsonPath('error', 'not_your_clip');
    }

    public function test_a_clip_with_no_verified_copy_on_a_computer_is_not_tagged(): void
    {
        $clip = $this->heldClip(['ingest_state' => Media::INGEST_COPYING]);

        $this->postJson("/api/agent/clips/{$clip->media_id}/tag", ['revision' => 1, 'values' => self::VALUES])
            ->assertStatus(409)->assertJsonPath('error', 'clip_not_copied');
    }

    public function test_a_closed_meeting_takes_no_more_changes(): void
    {
        $clip = $this->heldClip();
        $this->event->update(['closeout_state' => Event::CLOSEOUT_CLOSED]);

        $this->postJson("/api/agent/clips/{$clip->media_id}/tag", ['revision' => 1, 'values' => self::VALUES])->assertStatus(423)->assertJsonPath('error', 'meeting_closed');
        $this->postJson("/api/agent/clips/{$clip->media_id}/discard", ['reason' => 'duplicate'])->assertStatus(423)->assertJsonPath('error', 'meeting_closed');
        $this->postJson("/api/agent/clips/{$clip->media_id}/undiscard")->assertStatus(423)->assertJsonPath('error', 'meeting_closed');

        // A meeting put away is closed too
        $this->event->update(['closeout_state' => Event::CLOSEOUT_OPEN, 'status' => 'archived']);
        $this->postJson("/api/agent/clips/{$clip->media_id}/tag", ['revision' => 1, 'values' => self::VALUES])->assertStatus(423)->assertJsonPath('error', 'meeting_closed');

        $this->assertSame(Media::TAG_PENDING, $clip->fresh()->tag_status);
    }

    public function test_a_clip_set_aside_is_not_uploaded_and_can_be_taken_back(): void
    {
        $clip = $this->heldClip();
        $this->postJson("/api/agent/clips/{$clip->media_id}/tag", ['revision' => 1, 'values' => self::VALUES])->assertOk();

        $this->postJson("/api/agent/clips/{$clip->media_id}/discard", ['reason' => 'duplicate', 'note' => 'Same take as C0002'])
            ->assertOk()->assertJsonPath('tag_status', 'discarded')->assertJsonPath('storage_state', 'skipped');

        $clip->refresh();
        $this->assertSame('discarded', $clip->tag_status);
        $this->assertSame('duplicate', $clip->discard_reason);
        $this->assertSame('Same take as C0002', $clip->extra_metadata['discard_note']);
        $this->assertNotNull($clip->discarded_at);
        $this->assertSame(Media::STORAGE_SKIPPED, $clip->storage_state);
        $this->assertSame(2, $clip->revision, 'Setting a clip aside is not a revision of its values.');

        $this->getJson('/api/agent/clips?status=discarded')->assertOk()
            ->assertJsonPath('clips.0.discard.reason', 'duplicate')
            ->assertJsonPath('clips.0.discard.note', 'Same take as C0002');

        $this->postJson("/api/agent/clips/{$clip->media_id}/undiscard")
            ->assertOk()->assertJsonPath('tag_status', 'pending')->assertJsonPath('storage_state', 'not_queued')->assertJsonPath('revision', 2);

        $clip->refresh();
        $this->assertSame(Media::TAG_PENDING, $clip->tag_status);
        $this->assertNull($clip->discard_reason);
        $this->assertNull($clip->discarded_at);
        $this->assertNull($clip->extra_metadata, 'The note of the discard goes with it; the audit log keeps why.');
        $this->assertSame('Mary Wanjiku', $clip->full_name, 'The values are kept for the next save.');

        $this->assertSame(['media.tagged', 'media.discarded', 'media.undiscarded'], AuditLog::orderBy('id')->pluck('action')->all());

        $this->postJson("/api/agent/clips/{$clip->media_id}/undiscard")->assertStatus(409)->assertJsonPath('error', 'not_discarded');
    }

    public function test_a_reason_from_the_list_says_why_a_clip_is_set_aside(): void
    {
        $clip = $this->heldClip();

        $this->postJson("/api/agent/clips/{$clip->media_id}/discard", ['reason' => 'I did not like it'])->assertStatus(422);
        $this->postJson("/api/agent/clips/{$clip->media_id}/discard")->assertStatus(422);
        $this->assertSame(Media::TAG_PENDING, $clip->fresh()->tag_status);

        // A clip never tagged is set aside from "not queued"
        $this->postJson("/api/agent/clips/{$clip->media_id}/discard", ['reason' => 'unusable'])->assertOk()->assertJsonPath('storage_state', 'not_queued');
    }

    public function test_a_clip_on_the_server_already_is_not_set_aside(): void
    {
        $clip = $this->heldClip(['storage_state' => Media::STORAGE_STORED, 'tag_status' => Media::TAG_TAGGED]);

        $this->postJson("/api/agent/clips/{$clip->media_id}/discard", ['reason' => 'duplicate'])
            ->assertStatus(409)->assertJsonPath('error', 'clip_stored');
    }

    public function test_saving_a_clip_that_is_on_the_server_already_leaves_it_there(): void
    {
        $clip = $this->heldClip(['storage_state' => Media::STORAGE_STORED, 'upload_queued_at' => '2026-12-28 09:00:00']);

        $this->postJson("/api/agent/clips/{$clip->media_id}/tag", ['revision' => 1, 'values' => self::VALUES])
            ->assertOk()->assertJsonPath('storage_state', 'stored');

        $this->assertSame('2026-12-28 09:00:00', $clip->fresh()->upload_queued_at->format('Y-m-d H:i:s'));
    }

    public function test_the_report_of_a_rename_keeps_where_the_file_is(): void
    {
        $clip = $this->heldClip();
        $saved = $this->postJson("/api/agent/clips/{$clip->media_id}/tag", ['revision' => 1, 'values' => self::VALUES])->assertOk();
        $path = '/Volumes/Work/Gate1/SD-014/MARY_WANJIKU_34_ASTHMA_NAIROBI__7F3A91C2.mp4';

        $this->postJson("/api/agent/clips/{$clip->media_id}/renamed", ['filename' => $saved->json('display_filename'), 'local_path' => $path])
            ->assertOk()->assertJsonPath('filename', 'MARY_WANJIKU_34_ASTHMA_NAIROBI__7F3A91C2.mp4')->assertJsonPath('stored', false);

        $copy = DeviceMediaCopy::sole();
        $this->assertSame($path, $copy->path);
        $this->assertSame(DeviceMediaCopy::RENAMED, $copy->state);
        $this->assertSame(1, (int) $copy->rename_count);
        $this->assertSame($path, $clip->fresh()->file_path);
        $this->assertNotNull($clip->fresh()->renamed_at);
        $this->assertSame(1, AuditLog::where('action', 'media.renamed')->count());
    }

    public function test_a_rename_is_reported_with_the_name_the_clip_was_given(): void
    {
        $clip = $this->heldClip();
        $this->postJson("/api/agent/clips/{$clip->media_id}/tag", ['revision' => 1, 'values' => self::VALUES])->assertOk();

        $this->postJson("/api/agent/clips/{$clip->media_id}/renamed", ['filename' => 'MARY__7F3A91C2.mp4', 'local_path' => '/Volumes/Work/Gate1/MARY.mp4'])
            ->assertStatus(409)->assertJsonPath('error', 'filename_mismatch')->assertJsonPath('expected', 'MARY_WANJIKU_34_ASTHMA_NAIROBI__7F3A91C2.mp4');

        $this->assertSame('/Volumes/Work/Gate1/C0001.MP4', $clip->fresh()->file_path, 'The report was not taken.');
        $this->assertSame(0, (int) DeviceMediaCopy::sole()->rename_count);
    }

    public function test_a_rename_of_a_clip_this_computer_does_not_hold_is_not_known(): void
    {
        $clip = $this->heldClip();
        $this->copy($clip, $this->device($this->editor), $this->editor, $this->event);
        $filename = $this->postJson("/api/agent/clips/{$clip->media_id}/tag", ['revision' => 1, 'values' => self::VALUES])->assertOk()->json('display_filename');
        DeviceMediaCopy::where('agent_id', $this->device->id)->delete();

        $this->postJson("/api/agent/clips/{$clip->media_id}/renamed", ['filename' => $filename, 'local_path' => '/Volumes/Work/Gate1/renamed.mp4'])
            ->assertStatus(404)->assertJsonPath('error', 'clip_not_here');
    }

    public function test_an_unknown_clip_is_not_found(): void
    {
        $this->postJson('/api/agent/clips/MED-NOTHERE1/tag', ['revision' => 1, 'values' => self::VALUES])->assertStatus(404);
    }

    public function test_only_an_account_with_a_device_tags_with_it(): void
    {
        $clip = $this->heldClip();
        $body = ['revision' => 1, 'values' => self::VALUES];

        $this->actingAsRole('qa');
        $this->postJson("/api/agent/clips/{$clip->media_id}/tag", $body)->assertStatus(403);
        $this->getJson('/api/agent/clips')->assertStatus(403);

        // An editor without the header that names the device
        $this->actingAsRole('editor');
        $this->withHeader('X-Agent-Id', '');
        $this->postJson("/api/agent/clips/{$clip->media_id}/tag", $body)->assertStatus(403)->assertJsonPath('error', 'device_required');
    }

    public function test_the_values_are_listed_with_their_latest_save_after_a_restart(): void
    {
        $clip = $this->heldClip();
        $this->postJson("/api/agent/clips/{$clip->media_id}/tag", ['revision' => 1, 'values' => self::VALUES])->assertOk();
        $this->postJson("/api/agent/clips/{$clip->media_id}/tag", ['revision' => 2, 'values' => ['age' => 35] + self::VALUES, 'reason' => 'Age corrected'])->assertOk();

        $this->getJson('/api/agent/clips')->assertOk()
            ->assertJsonPath('clips.0.values.age', 35)
            ->assertJsonPath('clips.0.revision', 3);
    }

    private function heldClip(array $over = []): Media
    {
        $clip = $this->clip($this->event, $this->editor, ['clip_tag' => '7F3A91C2'] + $over);
        $this->copy($clip, $this->device, $this->editor, $this->event);

        return $clip;
    }

    private function otherMeeting(): Event
    {
        return $this->meeting();
    }
}
