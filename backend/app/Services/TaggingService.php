<?php

namespace App\Services;

use App\Jobs\RenameStoredClip;
use App\Models\Agent;
use App\Models\AuditLog;
use App\Models\DeviceMediaCopy;
use App\Models\Event;
use App\Models\Issue;
use App\Models\Media;
use App\Models\MediaMetadataRevision;
use App\Models\User;
use App\Support\TagForm;
use Illuminate\Support\Arr;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/**
 * Tagging a clip from an editor's computer (03, section 5; 02, section 4.3): what this device
 * holds, the form it fills, a save with its revision, a clip set aside and taken back, and the
 * report that a file was renamed. Every save is a revision of the clip; a save that carries a
 * revision the clip no longer has is refused with what the clip holds now.
 */
class TaggingService
{
    public const STATUSES = ['undecided', 'tagged', 'discarded', 'failed'];

    /** What the clips of a device are told about, newest copy first: the copies still on the computer. */
    public function clips(Agent $device, ?int $eventId, string $status): array
    {
        $copies = DeviceMediaCopy::query()
            ->where('agent_id', $device->id)
            ->whereIn('state', [DeviceMediaCopy::PRESENT, DeviceMediaCopy::RENAMED])
            ->when($eventId !== null, fn ($query) => $query->where('event_id', $eventId))
            ->with(['media.sdCard', 'media.latestRevision', 'media.event'])
            ->orderByDesc('id')
            ->get()
            ->map(fn (DeviceMediaCopy $copy) => $this->describe($copy))
            ->filter(fn (array $clip) => $status === '' || $clip['status'] === $status)
            ->values();

        return ['status' => 200, 'body' => ['clips' => $copies->all()]];
    }

    /** The form as it is set, for a device that asks for it on its own. */
    public function tagForm(): array
    {
        return ['status' => 200, 'body' => ['tag_form' => TagForm::current()->config()]];
    }

    /** @param array{revision?: mixed, values?: mixed, reason?: mixed} $asked */
    /** A clip removed from the server by a request (6.5) is decided for good: it is not named, set aside or taken back any more. */
    private function removedAnswer(Media $clip): ?array
    {
        if ($clip->storage_state !== Media::STORAGE_REMOVED && $clip->removed_from_storage_at === null) {
            return null;
        }

        return $this->refuse(409, 'clip_removed', 'This clip was removed from the server by a removal request. Its copy on this computer is erased.');
    }

    public function tag(Agent $device, User $editor, Media $clip, array $asked): array
    {
        if ((int) $clip->editor_id !== (int) $editor->id) {
            return $this->refuse(403, 'not_your_clip', 'Only the editor of a clip tags it.');
        }

        if ($answer = $this->closedAnswer($clip->event)) {
            return $answer;
        }

        if ($clip->ingest_state !== Media::INGEST_LOCAL_VERIFIED && ! $clip->isLegacy()) {
            return $this->refuse(409, 'clip_not_copied', 'This clip has no verified copy on a computer yet.');
        }

        // Kept without a name by an administrator: it is on its way as it is, and is not named any more
        if ($clip->tag_status === Media::TAG_UNTAGGED) {
            return $this->refuse(409, 'clip_untagged', 'This clip is kept without a name by an administrator\'s decision; it can no longer be named from an editor\'s computer.');
        }

        if ($answer = $this->removedAnswer($clip)) {
            return $answer;
        }

        if (! is_numeric($asked['revision'] ?? null) || (int) $asked['revision'] !== (int) $clip->revision) {
            return $this->conflict($clip);
        }

        $values = is_array($asked['values'] ?? null) ? $asked['values'] : [];

        $form = TagForm::current();
        // Trimmed, and spelled as the list spells a value that is on it; checked and kept the same way
        $values = $form->settled($values);

        if ($errors = $form->validate($values)) {
            throw ValidationException::withMessages($errors);
        }

        $reason = trim((string) ($asked['reason'] ?? '')) ?: null;
        $before = $this->stateOf($clip);

        $saved = DB::transaction(function () use ($clip, $editor, $device, $values, $reason, $form, $before) {
            // Held for the moment, so that two saves at once cannot both go through
            $clip = Media::query()->whereKey($clip->getKey())->lockForUpdate()->firstOrFail();

            if ((int) $clip->revision !== (int) $before['revision']) {
                return null;
            }

            $revision = (int) $clip->revision + 1;
            $copy = DeviceMediaCopy::where('media_id', $clip->id)->where('agent_id', $device->id)->first();
            $filename = $form->filename($values, (string) $clip->clip_tag, $this->extensionOf($clip, $copy));

            MediaMetadataRevision::create([
                'media_id' => $clip->id,
                'revision' => $revision,
                'values_json' => $this->kept($values),
                'filename' => $filename,
                'edited_by' => $editor->id,
                'edited_by_agent_id' => $device->id,
                'source' => MediaMetadataRevision::SOURCE_AGENT,
                'reason' => $reason,
                'created_at' => now(),
            ]);

            // An empty field is kept as nothing, not as an empty string
            $text = fn (mixed $value) => is_scalar($value) && (string) $value !== '' ? (string) $value : null;
            $notes = $text($values['notes'] ?? null);
            $consent = trim((string) ($values['consent_status'] ?? ''));
            $queued = $clip->storage_state === Media::STORAGE_STORED;
            $clip->update([
                'full_name' => $text(trim((string) ($values['full_name'] ?? ''))),
                'age' => $text($values['age'] ?? null) === null ? null : (int) $values['age'],
                'condition' => $text($values['condition'] ?? null),
                'region' => $text($values['region'] ?? null),
                'consent_status' => $consent !== '' ? $consent : Media::CONSENT_UNKNOWN,
                'consent_note' => $text($values['consent_note'] ?? null),
                'extra_metadata' => $notes === null ? null : ['notes' => $notes],
                'form_version' => $this->formVersion($form),
                'revision' => $revision,
                'tag_status' => Media::TAG_TAGGED,
                'tagged_at' => now(),
                'discarded_at' => null,
                'discard_reason' => null,
                'display_filename' => $filename,
                'parse_status' => 'valid',
                'parse_issues' => null,
                // Queued for the sync, unless it is on the server already
                'storage_state' => $queued ? Media::STORAGE_STORED : Media::STORAGE_QUEUED,
                'upload_queued_at' => $queued ? $clip->upload_queued_at : now(),
            ]);

            return ['clip' => $clip->fresh(), 'revision' => $revision, 'filename' => $filename];
        });

        if ($saved === null) {
            return $this->conflict($clip->fresh());
        }

        // A clip that is on the server already: its file takes the new name, as a job, in its own time (3.3)
        if ($saved['clip']->storage_state === Media::STORAGE_STORED
            && $saved['clip']->storage_path !== null
            && ! MediaStorageService::carriesName(basename((string) $saved['clip']->storage_path), $saved['filename'])) {
            RenameStoredClip::dispatch((int) $saved['clip']->id)->onQueue('media');
        }

        AuditLog::log('media.tagged', $editor, 'Media', $clip->id, $before, $this->stateOf($saved['clip']), $reason);

        return ['status' => 200, 'body' => [
            'media_id' => $clip->media_id,
            'tag_status' => Media::TAG_TAGGED,
            'revision' => $saved['revision'],
            'display_filename' => $saved['filename'],
            'storage_state' => $saved['clip']->storage_state,
        ]];
    }

    /** @param array{reason?: mixed, note?: mixed} $asked */
    public function discard(Agent $device, User $editor, Media $clip, array $asked): array
    {
        if ((int) $clip->editor_id !== (int) $editor->id) {
            return $this->refuse(403, 'not_your_clip', 'Only the editor of a clip sets it aside.');
        }

        if ($answer = $this->removedAnswer($clip)) {
            return $answer;
        }

        if ($answer = $this->closedAnswer($clip->event)) {
            return $answer;
        }

        if ($clip->storage_state === Media::STORAGE_STORED) {
            return $this->refuse(409, 'clip_stored', 'This clip is on the server already, so it cannot be set aside from here. Correct its name if that is what is wrong, and tell your group leader.');
        }

        if ($errors = TagForm::current()->validateDiscard($asked)) {
            throw ValidationException::withMessages($errors);
        }

        $before = $this->stateOf($clip);
        $reason = trim((string) $asked['reason']);
        $note = trim((string) ($asked['note'] ?? '')) ?: null;

        DB::transaction(function () use ($clip, $reason, $note) {
            $extra = $this->withoutDiscardNote($clip) ?? [];

            if ($note !== null) {
                $extra['discard_note'] = $note;
            }

            $clip->update([
                'tag_status' => Media::TAG_DISCARDED,
                'discarded_at' => now(),
                'discard_reason' => $reason,
                'extra_metadata' => $extra === [] ? null : $extra,
                // What is set aside never uploads
                'storage_state' => $clip->storage_state === Media::STORAGE_NOT_QUEUED ? Media::STORAGE_NOT_QUEUED : Media::STORAGE_SKIPPED,
            ]);
        });

        $clip->refresh();
        AuditLog::log('media.discarded', $editor, 'Media', $clip->id, $before, $this->stateOf($clip), $note ? "{$reason}: {$note}" : $reason);

        return ['status' => 200, 'body' => ['media_id' => $clip->media_id, 'tag_status' => Media::TAG_DISCARDED, 'storage_state' => $clip->storage_state]];
    }

    public function undiscard(Agent $device, User $editor, Media $clip): array
    {
        if ((int) $clip->editor_id !== (int) $editor->id) {
            return $this->refuse(403, 'not_your_clip', 'Only the editor of a clip takes it back.');
        }

        if ($answer = $this->removedAnswer($clip)) {
            return $answer;
        }

        if ($answer = $this->closedAnswer($clip->event)) {
            return $answer;
        }

        if ($clip->tag_status !== Media::TAG_DISCARDED) {
            return $this->refuse(409, 'not_discarded', 'This clip was not set aside.');
        }

        $before = $this->stateOf($clip);

        DB::transaction(function () use ($clip) {
            $clip->update([
                'tag_status' => Media::TAG_PENDING,
                'discarded_at' => null,
                'discard_reason' => null,
                // Why it was set aside is kept by the audit log, not by the clip
                'extra_metadata' => $this->withoutDiscardNote($clip),
                'storage_state' => $clip->storage_state === Media::STORAGE_SKIPPED ? Media::STORAGE_NOT_QUEUED : $clip->storage_state,
            ]);
        });

        $clip->refresh();
        AuditLog::log('media.undiscarded', $editor, 'Media', $clip->id, $before, $this->stateOf($clip), 'undo');

        return ['status' => 200, 'body' => ['media_id' => $clip->media_id, 'tag_status' => Media::TAG_PENDING, 'revision' => (int) $clip->revision, 'storage_state' => $clip->storage_state]];
    }

    /** The device says the file on the computer has the clip's name now (the rename itself is the agent's, 3.3). */
    public function renamed(Agent $device, User $editor, Media $clip, string $filename, string $localPath, bool $fromFileManager = false): array
    {
        if ((int) $clip->editor_id !== (int) $editor->id) {
            return $this->refuse(403, 'not_your_clip', 'Only the editor of a clip renames it.');
        }

        // The agent renames a copy to the name the clip was given; a name of another kind is refused, and the copy takes the clip's name again.
        // A person renaming the file in the folder is heard as it is (04, section 9): the path is kept, and whether the name is the clip's is said.
        $namedSo = $filename === (string) $clip->display_filename;

        if (! $namedSo && ! $fromFileManager) {
            return $this->refuse(409, 'filename_mismatch', 'That is not the name this clip was given. Ask for the clip again.', ['expected' => $clip->display_filename]);
        }

        $copy = DeviceMediaCopy::where('media_id', $clip->id)->where('agent_id', $device->id)->first();

        if (! $copy) {
            return $this->refuse(404, 'clip_not_here', 'This computer holds no copy of this clip.');
        }

        $before = $this->stateOf($clip);
        $wasStored = $clip->storage_state === Media::STORAGE_STORED;

        DB::transaction(function () use ($clip, $copy, $localPath) {
            $copy->update(['path' => $localPath, 'state' => DeviceMediaCopy::RENAMED, 'rename_count' => (int) $copy->rename_count + 1, 'last_seen_at' => now()]);
            $clip->update(['file_path' => $localPath, 'renamed_at' => now()]);
        });

        AuditLog::log($fromFileManager ? 'media.renamed_in_folder' : 'media.renamed', $editor, 'Media', $clip->id, $before, $this->stateOf($clip));

        return ['status' => 200, 'body' => ['media_id' => $clip->media_id, 'filename' => $filename, 'local_path' => $localPath, 'stored' => $wasStored, 'named_so' => $namedSo]];
    }

    /**
     * The computer saw the copy of a clip disappear (04, section 7.5): the copy is `deleted_by_user`
     * from then, and one issue is raised for the group leader, critical when the clip had not
     * reached the server (the footage is lost), and saying so when it had. Said twice, the same
     * issue is answered and nothing is raised again.
     *
     * @return array{status: int, body: array}
     */
    public function deleted(Agent $device, User $editor, Media $clip, array $report): array
    {
        if ((int) $clip->editor_id !== (int) $editor->id) {
            return $this->refuse(403, 'not_your_clip', 'Only the editor of a clip says what became of its copy.');
        }

        $copy = DeviceMediaCopy::where('media_id', $clip->id)->where('agent_id', $device->id)->first();

        if (! $copy) {
            return $this->refuse(404, 'clip_not_here', 'This computer holds no copy of this clip.');
        }

        $stored = $clip->storage_state === Media::STORAGE_STORED;
        // The instant the computer names, kept in the server's own time zone as every time here is
        $detectedAt = Carbon::parse($report['detected_at'])->setTimezone(config('app.timezone'));
        $group = $editor->groups()->first();

        $issue = Issue::firstOrCreate(
            ['issue_id' => 'ISS-DEL-'.$clip->media_id],
            [
                'media_id' => $clip->id,
                'reported_by' => $editor->id,
                'group_id' => $group?->id,
                'type' => 'other',
                'severity' => $stored ? 'medium' : 'critical',
                'description' => $stored
                    ? "The copy of {$clip->original_filename} was deleted from {$device->device_name} at {$detectedAt->toIso8601String()} ({$report['path']}). The clip is on the server already, so nothing is lost."
                    : "The copy of {$clip->original_filename} was deleted from {$device->device_name} at {$detectedAt->toIso8601String()} ({$report['path']}) before it reached the server. The footage is lost unless another copy exists.",
                'status' => 'open',
            ],
        );

        DB::transaction(function () use ($clip, $copy, $detectedAt) {
            $copy->update(['state' => DeviceMediaCopy::DELETED_BY_USER, 'last_seen_at' => now()]);
            $clip->update(['deleted_locally_at' => $detectedAt]);
        });

        AuditLog::log('media.deleted_locally', $editor, 'Media', $clip->id, null, ['path' => $report['path'], 'detected_at' => $detectedAt->toIso8601String(), 'stored' => $stored, 'issue_id' => $issue->issue_id]);

        app(PushNotificationService::class)->notifyNewIssue($issue);

        return ['status' => 200, 'body' => ['media_id' => $clip->media_id, 'state' => DeviceMediaCopy::DELETED_BY_USER, 'stored' => $stored, 'issue_id' => $issue->issue_id, 'severity' => $issue->severity]];
    }

    /** One clip as the tagging list shows it. */
    private function describe(DeviceMediaCopy $copy): array
    {
        $clip = $copy->media;

        return [
            'media_id' => $clip->media_id,
            'clip_tag' => $clip->clip_tag,
            'event' => ['id' => $clip->event_id, 'code' => $clip->event?->code, 'name' => $clip->event?->name],
            'card' => $clip->sdCard ? ['id' => $clip->sdCard->id, 'label' => $clip->sdCard->sd_label] : null,
            'status' => $this->statusOf($clip),
            'revision' => (int) $clip->revision,
            'values' => $clip->latestRevision?->values_json,
            // Since 31 December 2026: a clip nobody has saved values for yet, whose file already carries a name the tag form
            // wrote (renamed by hand in the folder, or brought in named), is answered with the values read from that
            // name, for the editor to confirm; and whether the name's tag is the clip's own
            'proposed' => $this->proposedOf($clip, $copy),
            'display_filename' => $clip->display_filename,
            'discard' => $clip->tag_status === Media::TAG_DISCARDED ? ['reason' => $clip->discard_reason, 'note' => $clip->extra_metadata['discard_note'] ?? null] : null,
            'ingest_state' => $clip->ingest_state,
            'storage_state' => $clip->storage_state,
            'local_path' => $copy->path,
            'size_bytes' => (int) $copy->size_bytes,
            'sha256' => $copy->sha256,
            'original_filename' => $clip->original_filename,
            'copied_at' => $copy->created_at?->toISOString(),
        ];
    }

    /**
     * The values a clip's file name carries, for a clip with no values saved yet and a name the tag
     * form wrote; null otherwise. The tag the name carries is said too, and whether it is the clip's.
     *
     * @return array{values: array, clip_tag: ?string, tag_matches: bool}|null
     */
    private function proposedOf(Media $clip, DeviceMediaCopy $copy): ?array
    {
        if ($clip->latestRevision !== null || $clip->tag_status !== Media::TAG_PENDING) {
            return null;
        }

        $read = TagForm::current()->readName(basename(str_replace('\\', '/', (string) $copy->path)) ?: (string) $clip->original_filename);

        if ($read === null) {
            return null;
        }

        $values = array_filter([
            'full_name' => $read['full_name'] !== '' ? $read['full_name'] : null,
            'age' => $read['age'],
            'condition' => $read['condition'] !== '' ? $read['condition'] : null,
            'region' => $read['region'] !== '' ? $read['region'] : null,
        ], fn ($value) => $value !== null);

        return ['values' => $values, 'clip_tag' => $read['clip_tag'], 'tag_matches' => $read['clip_tag'] === null || strcasecmp($read['clip_tag'], (string) $clip->clip_tag) === 0];
    }

    private function statusOf(Media $clip): string
    {
        if (in_array($clip->ingest_state, [Media::INGEST_COPY_FAILED, Media::INGEST_UNREADABLE], true)) {
            return 'failed';
        }

        return [Media::TAG_PENDING => 'undecided', Media::TAG_TAGGED => 'tagged', Media::TAG_DISCARDED => 'discarded', Media::TAG_UNTAGGED => 'untagged'][$clip->tag_status] ?? 'undecided';
    }

    /** What the clip holds now, for a save that came with a revision it no longer has. */
    private function conflict(Media $clip): array
    {
        return $this->refuse(409, 'revision_conflict', 'This clip was updated by someone else.', [
            'current_revision' => (int) $clip->revision,
            'current_values' => $clip->latestRevision?->values_json,
        ]);
    }

    /** A meeting whose close-out is closed, or that is put away, takes no more changes from the editors. */
    private function closedAnswer(?Event $event): array
    {
        if (! $event || ($event->closeout_state !== Event::CLOSEOUT_CLOSED && $event->status !== 'archived')) {
            return [];
        }

        return $this->refuse(423, 'meeting_closed', 'This meeting is closed. Its clips can no longer be changed from an editor\'s computer.');
    }

    /** The values as they are kept in a revision: only the form's own fields, and only those with something in them. */
    private function kept(array $values): array
    {
        $kept = [];

        foreach ([...TagForm::FIELDS, 'consent_note', 'notes'] as $field) {
            if (isset($values[$field]) && $values[$field] !== '' && $values[$field] !== null) {
                $kept[$field] = $values[$field];
            }
        }

        return $kept;
    }

    /** The clip's other metadata, without the note of a discard; null when nothing else is kept. */
    private function withoutDiscardNote(Media $clip): ?array
    {
        $extra = Arr::except(is_array($clip->extra_metadata) ? $clip->extra_metadata : [], 'discard_note');

        return $extra === [] ? null : $extra;
    }

    private function extensionOf(Media $clip, ?DeviceMediaCopy $copy): string
    {
        $path = (string) ($copy?->path ?: $clip->original_filename ?: $clip->filename);
        $extension = strtolower(pathinfo($path, PATHINFO_EXTENSION));

        return $extension !== '' ? $extension : 'mp4';
    }

    /** The form's shape as one number, so that a revision says which form it was filled on. */
    private function formVersion(TagForm $form): int
    {
        return crc32(json_encode($form->config()));
    }

    /** What the audit log keeps of a clip at one moment. */
    private function stateOf(Media $clip): array
    {
        return [
            'revision' => (int) $clip->revision,
            'tag_status' => $clip->tag_status,
            'storage_state' => $clip->storage_state,
            'display_filename' => $clip->display_filename,
            'full_name' => $clip->full_name,
            'age' => $clip->age,
            'condition' => $clip->condition,
            'region' => $clip->region,
            'consent_status' => $clip->consent_status,
        ];
    }

    private function refuse(int $status, string $error, string $message, array $extra = []): array
    {
        return ['status' => $status, 'body' => ['error' => $error, 'message' => $message] + $extra];
    }
}
