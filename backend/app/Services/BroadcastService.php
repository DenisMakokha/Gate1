<?php

namespace App\Services;

use App\Models\AuditLog;
use App\Models\DownloadEvent;
use App\Models\Event;
use App\Models\Media;
use App\Models\SystemSetting;
use App\Models\User;
use Carbon\Carbon;

/**
 * The Broadcast library (docs/upgrade/03-api.md, section 7; 06, S-17): the clips that are named
 * and on the server, and nobody who said no to being filmed. A person of Broadcast sees of a clip
 * only `broadcast.visible_fields`, and the query itself never looks at the other fields.
 */
class BroadcastService
{
    /** Every field Broadcast may ever see; the setting chooses among these, and `clip_tag` is always there (it is how a clip is asked for) */
    public const FIELDS = ['full_name', 'age', 'condition', 'region', 'event', 'date', 'clip_tag'];

    public function __construct(private readonly ClipFileService $files)
    {
    }

    /** The fields shown, in the order shown. */
    public function visibleFields(): array
    {
        $set = SystemSetting::get('broadcast.visible_fields', self::FIELDS) ?? self::FIELDS;
        $fields = is_array($set) ? array_values(array_intersect(self::FIELDS, $set)) : self::FIELDS;

        return in_array('clip_tag', $fields, true) ? $fields : [...$fields, 'clip_tag'];
    }

    /**
     * Search (03, section 7). Only named, stored clips whose person did not say no; every filter is
     * a field Broadcast may see. Flagged clips come first, then the newest.
     *
     * @return array{status: int, body: array}
     */
    public function search(User $viewer, array $q): array
    {
        if (! $meeting = $this->meeting($q)) {
            return $this->refuse(404, 'no_active_event', 'No meeting is in progress.');
        }

        $fields = $this->visibleFields();
        $query = $this->library($meeting);
        $text = trim((string) ($q['q'] ?? ''));

        // A whole clip's code goes straight to its clip, as the Search page's does (App\Services\ClipSearch); the
        // person's name is found by the trigram index as it is typed
        if ($text !== '' && in_array('clip_tag', $fields, true) && ($code = ClipSearch::codeOf($text)) !== null) {
            $query->where('clip_tag', substr($code, 4));
        } elseif ($text !== '') {
            $query->where(function ($part) use ($text, $fields) {
                foreach (['full_name', 'clip_tag', 'condition', 'region'] as $field) {
                    if (in_array($field, $fields, true)) {
                        $part->orWhere($field, 'ILIKE', '%'.$text.'%');
                    }
                }
            });
        }

        if (in_array('condition', $fields, true) && ! empty($q['condition'])) {
            $query->where('condition', (string) $q['condition']);
        }

        if (in_array('region', $fields, true) && ! empty($q['region'])) {
            $query->where('region', (string) $q['region']);
        }

        if (in_array('age', $fields, true)) {
            if (isset($q['age_min']) && $q['age_min'] !== '') {
                $query->where('age', '>=', (int) $q['age_min']);
            }

            if (isset($q['age_max']) && $q['age_max'] !== '') {
                $query->where('age', '<=', (int) $q['age_max']);
            }
        }

        $shot = 'COALESCE(TO_TIMESTAMP(source_mtime / 1000.0), created_at)';

        if (isset($q['date_from']) && $q['date_from'] !== '') {
            $query->whereRaw("{$shot} >= ?", [Carbon::parse($q['date_from'])->setTimezone(config('app.timezone'))->startOfDay()]);
        }

        if (isset($q['date_to']) && $q['date_to'] !== '') {
            $query->whereRaw("{$shot} < ?", [Carbon::parse($q['date_to'])->setTimezone(config('app.timezone'))->addDay()->startOfDay()]);
        }

        if (isset($q['flagged']) && $q['flagged'] !== '') {
            $query->where('broadcast_flagged', filter_var($q['flagged'], FILTER_VALIDATE_BOOLEAN));
        }

        $total = (clone $query)->count();
        $perPage = min(100, max(1, (int) ($q['per_page'] ?? 50)));
        $page = max(1, (int) ($q['page'] ?? 1));
        // Flagged first, latest flagged first as the queue has them (a created time is kept to the second and so ties),
        // then the newest; the id settles whatever is still equal, so a page never repeats or loses a clip
        $clips = $query->with('event')
            ->orderByDesc('broadcast_flagged')
            ->orderByRaw('flagged_at DESC NULLS LAST')
            ->orderByDesc('created_at')
            ->orderByDesc('id')
            ->forPage($page, $perPage)
            ->get();

        return [
            'status' => 200,
            'body' => [
                'event' => ['id' => $meeting->id, 'code' => $meeting->code, 'name' => $meeting->name],
                'fields' => $fields,
                'total' => $total,
                'page' => $page,
                'pages' => (int) ceil($total / $perPage),
                'clips' => $clips->map(fn (Media $clip) => $this->describe($clip, $viewer, $fields))->values()->all(),
            ],
        ];
    }

    /** The priority queue: what has been flagged, latest first. @return array{status: int, body: array} */
    public function flagged(User $viewer, array $q): array
    {
        if (! $meeting = $this->meeting($q)) {
            return $this->refuse(404, 'no_active_event', 'No meeting is in progress.');
        }

        $fields = $this->visibleFields();
        $clips = $this->library($meeting)->with('event')->where('broadcast_flagged', true)->orderByDesc('flagged_at')->orderByDesc('id')->get();

        return [
            'status' => 200,
            'body' => [
                'event' => ['id' => $meeting->id, 'code' => $meeting->code, 'name' => $meeting->name],
                'fields' => $fields,
                'total' => $clips->count(),
                'clips' => $clips->map(fn (Media $clip) => $this->describe($clip, $viewer, $fields))->values()->all(),
            ],
        ];
    }

    /** Flag a clip for Broadcast, or take the flag off. Any of the staff may; Broadcast itself may not. */
    public function flag(User $viewer, Media $clip, bool $on): array
    {
        // Said first, since it is the reason that matters: the person did not agree to be filmed
        if ($on && $clip->consent_status === Media::CONSENT_NO) {
            return $this->refuse(409, 'consent_no', 'The person in this clip did not agree to be filmed.');
        }

        if (! $this->inLibrary($clip)) {
            return $this->refuse(409, 'not_in_library', $on ? 'Only a named clip on the server can be flagged.' : 'This clip is not in the library.');
        }

        $clip->forceFill([
            'broadcast_flagged' => $on,
            'flagged_at' => $on ? now() : null,
            'flagged_by' => $on ? $viewer->id : null,
        ])->save();

        AuditLog::log($on ? 'media.flagged' : 'media.unflagged', $viewer, 'Media', $clip->id, null, ['event_id' => $clip->event_id, 'consent_status' => $clip->consent_status]);

        return ['status' => 200, 'body' => ['ok' => true, 'clip' => $this->describe($clip, $viewer)]];
    }

    /**
     * Signed links to many clips at once, and a row for each in `download_events`. A clip that is
     * not in the library is named in `missing`, with why, and nothing is signed for it.
     *
     * @return array{status: int, body: array}
     */
    public function downloads(User $viewer, array $mediaIds, ?string $ip, ?string $source = 'manifest'): array
    {
        $manifest = [];
        $missing = [];
        $ids = array_values(array_unique(array_filter(array_map('strval', $mediaIds), fn ($id) => $id !== '')));

        foreach ($ids as $mediaId) {
            $clip = Media::where('media_id', $mediaId)->first();

            if (! $clip || ! $this->inLibrary($clip)) {
                $missing[] = ['media_id' => $mediaId, 'reason' => 'not_in_library'];

                continue;
            }

            $link = $this->files->downloadUrl($clip, $viewer, $source, $ip);

            if ($link['status'] !== 200) {
                $missing[] = ['media_id' => $mediaId, 'reason' => $link['body']['error'] ?? 'not_stored'];

                continue;
            }

            $manifest[] = $link['body'];
        }

        if ($ids !== []) {
            AuditLog::log($source === 'manifest' ? 'media.download_manifest' : 'media.download', $viewer, 'Media', null, null, ['asked' => count($ids), 'given' => count($manifest), 'missing' => $missing]);
        }

        return ['status' => 200, 'body' => ['manifest' => $manifest, 'missing' => $missing, 'expires_at' => $manifest[0]['expires_at'] ?? null]];
    }

    /** The download said it was done: the row is completed with what came back. */
    public function downloadComplete(User $viewer, Media $clip, ?int $bytes, ?bool $shaOk): array
    {
        $event = DownloadEvent::where('user_id', $viewer->id)->where('media_id', $clip->id)->whereNull('completed_at')->orderByDesc('requested_at')->first();

        if (! $event) {
            return $this->refuse(404, 'no_download', 'No download of this clip is open for you.');
        }

        $event->forceFill(['completed_at' => now(), 'bytes' => $bytes, 'sha_ok' => $shaOk])->save();

        if ($shaOk === false) {
            AuditLog::log('media.download_sha_mismatch', $viewer, 'Media', $clip->id, null, ['bytes' => $bytes, 'expected_sha256' => $event->sha256]);
        }

        return ['status' => 200, 'body' => ['ok' => true, 'download' => ['id' => $event->id, 'completed_at' => $event->completed_at->toISOString(), 'bytes' => $event->bytes, 'sha_ok' => $event->sha_ok]]];
    }

    /** Named, on the server, and nobody who said no. */
    private function inLibrary(Media $clip): bool
    {
        return $clip->tag_status === Media::TAG_TAGGED
            && $clip->storage_state === Media::STORAGE_STORED
            && $clip->consent_status !== Media::CONSENT_NO
            && $clip->removed_from_storage_at === null;
    }

    private function library(Event $meeting)
    {
        return Media::where('event_id', $meeting->id)
            ->where('tag_status', Media::TAG_TAGGED)
            ->where('storage_state', Media::STORAGE_STORED)
            // A clip whose consent was never written is not a no; it is shown as every other one is
            ->where(fn ($q) => $q->whereNull('consent_status')->orWhere('consent_status', '!=', Media::CONSENT_NO))
            ->whereNull('removed_from_storage_at');
    }

    private function meeting(array $q): ?Event
    {
        if (! empty($q['event_id'])) {
            return Event::whereKey((int) $q['event_id'])->first();
        }

        return Event::where('status', 'active')->orderByDesc('start_date')->first();
    }

    /**
     * A clip as Broadcast sees it: the fields shown and nothing else, with a signed link to its
     * picture and its preview. Never the consent, the notes, the editor, the computer or a path.
     */
    private function describe(Media $clip, User $viewer, ?array $fields = null): array
    {
        $fields ??= $this->visibleFields();
        $links = $this->files->streamUrl($clip, $viewer)['body'] ?? [];
        $out = [
            'media_id' => $clip->media_id,
            'filename' => $clip->display_filename !== null && $clip->display_filename !== '' ? $clip->display_filename : $clip->filename,
            'duration_seconds' => $clip->duration_seconds !== null ? (int) $clip->duration_seconds : null,
            'size_bytes' => $clip->storage_bytes !== null ? (int) $clip->storage_bytes : null,
            'flagged' => (bool) $clip->broadcast_flagged,
            'flagged_at' => $clip->flagged_at?->toISOString(),
            'thumb_url' => $links['thumb_url'] ?? null,
            'proxy_url' => $links['proxy_url'] ?? null,
            'proxy_state' => $links['proxy_state'] ?? $clip->proxy_state,
            'expires_at' => $links['expires_at'] ?? null,
        ];
        $meeting = $clip->event_id === null ? null : ($clip->event ?? Event::whereKey($clip->event_id)->first(['id', 'code', 'name']));
        $shot = $clip->source_mtime !== null ? Carbon::createFromTimestampMs((int) $clip->source_mtime) : $clip->created_at;

        foreach ($fields as $field) {
            $out[$field] = match ($field) {
                'full_name' => $clip->full_name,
                'age' => $clip->age !== null ? (int) $clip->age : null,
                'condition' => $clip->condition,
                'region' => $clip->region,
                'event' => $meeting ? ['id' => $meeting->id, 'code' => $meeting->code, 'name' => $meeting->name] : null,
                // The day the camera wrote the file, in the meeting's own time
                'date' => $shot?->setTimezone(config('app.timezone'))->toDateString(),
                'clip_tag' => $clip->clip_tag,
                default => null,
            };
        }

        return $out;
    }

    private function refuse(int $status, string $error, string $message): array
    {
        return ['status' => $status, 'body' => ['ok' => false, 'error' => $error, 'message' => $message]];
    }
}
