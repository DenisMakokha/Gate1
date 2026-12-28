<?php

namespace App\Services;

use App\Models\AuditLog;
use App\Models\DownloadEvent;
use App\Models\Media;
use App\Models\User;
use Carbon\Carbon;
use Illuminate\Support\Facades\URL;
use RuntimeException;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

/**
 * The files of a clip on the server: the preview, the original and the
 * picture for the lists. A browser's video tag cannot send a bearer token,
 * so a link to a file is signed instead: it lasts a few minutes and is tied
 * to one clip and one kind of file.
 *
 * nginx sends the bytes (X-Accel-Redirect) wherever the server hands them
 * over with a prefix; otherwise the server sends them itself.
 * docs/upgrade/03-api.md, section 7.
 */
class ClipFileService
{
    public const KINDS = ['proxy', 'original', 'thumb'];

    /** The folder each kind of file lives in, under the media root. */
    private const FOLDERS = ['proxy' => 'proxies', 'original' => 'masters', 'thumb' => 'thumbs'];

    private const MIME = ['proxy' => 'video/mp4', 'original' => 'video/mp4', 'thumb' => 'image/jpeg'];

    /** Who may watch any clip. An editor watches their own; nobody else does. */
    private const WATCHERS = ['admin', 'team-lead', 'group-leader', 'qa', 'qa-lead', 'broadcast'];

    /** Who may have the original file itself, not only the preview. */
    private const TAKERS = ['admin', 'group-leader', 'qa', 'qa-lead'];

    public function __construct(private readonly MediaStorageService $storage)
    {
    }

    /**
     * Signed links to a clip's files.
     *
     * @return array{status: int, body: array}
     */
    public function streamUrl(Media $clip, User $user): array
    {
        if (! $this->mayWatch($clip, $user)) {
            return $this->refuse(403, 'not_your_clip', 'Only the editor of a clip watches it, or the staff who review footage.');
        }

        $until = $this->until();

        $body = [
            'media_id' => $clip->media_id,
            'proxy_url' => null,
            'original_url' => null,
            'thumb_url' => null,
            'expires_at' => $until->toISOString(),
            'proxy_state' => $clip->proxy_state,
        ];

        if ($clip->storage_state === Media::STORAGE_STORED) {
            if ($clip->proxy_state === Media::PROXY_READY) {
                $body['proxy_url'] = $this->signed($clip, 'proxy', $until);
            }

            if ($clip->thumbnail_path !== null) {
                $body['thumb_url'] = $this->signed($clip, 'thumb', $until);
            }

            // The original is the footage itself; every link to it is recorded
            if ($this->mayTakeOriginal($user) && $this->fileOf($clip, 'original') !== null) {
                $body['original_url'] = $this->signed($clip, 'original', $until);

                AuditLog::log('media.original_url_issued', $user, 'Media', $clip->id, null, ['sha256' => $clip->storage_sha256]);
            }
        }

        return ['status' => 200, 'body' => $body];
    }

    /**
     * A signed link to the original, with what the download is checked against, and a row in
     * `download_events` for it (03, section 7). `source` says whether one clip was asked for or it
     * came in a manifest.
     */
    public function downloadUrl(Media $clip, User $user, string $source = 'single', ?string $ip = null): array
    {
        if ($clip->storage_state !== Media::STORAGE_STORED || $this->fileOf($clip, 'original') === null) {
            return $this->refuse(409, 'not_stored', 'This clip is not on the server.');
        }

        $until = $this->until();

        AuditLog::log('media.download_url', $user, 'Media', $clip->id, null, ['sha256' => $clip->storage_sha256, 'source' => $source]);

        DownloadEvent::create([
            'user_id' => $user->id, 'media_id' => $clip->id, 'event_id' => $clip->event_id, 'source' => $source,
            'requested_at' => now(), 'sha256' => $clip->storage_sha256, 'ip' => $ip,
        ]);

        return [
            'status' => 200,
            'body' => [
                'media_id' => $clip->media_id,
                'url' => $this->signed($clip, 'original', $until),
                'expires_at' => $until->toISOString(),
                'filename' => $clip->display_filename !== null && $clip->display_filename !== '' ? $clip->display_filename : $clip->filename,
                'size_bytes' => (int) $clip->storage_bytes,
                'sha256' => $clip->storage_sha256,
            ],
        ];
    }

    /**
     * One file of a clip. The signature was checked before this was reached.
     *
     * @return Response|\Symfony\Component\HttpFoundation\BinaryFileResponse
     */
    public function file(Media $clip, string $kind)
    {
        $path = $this->fileOf($clip, $kind)
            ?? throw new NotFoundHttpException("This clip has no {$kind} on the server.");

        $headers = ['Content-Type' => self::MIME[$kind], 'Cache-Control' => 'private, max-age=60'];
        $prefix = (string) config('gate1.media.x_accel_prefix');

        // nginx sends the file from the folder behind the prefix, which no request reaches from outside
        if ($prefix !== '') {
            return response('', 200, $headers + ['X-Accel-Redirect' => $prefix . '/' . self::FOLDERS[$kind] . '/' . $this->relative($clip, $kind)]);
        }

        return response()->file($path, $headers);
    }

    /** The path of a clip's file on the server, or null when there is none. */
    public function fileOf(Media $clip, string $kind): ?string
    {
        $relative = $this->relativeOrNull($clip, $kind);

        if ($relative === null) {
            return null;
        }

        $path = match ($kind) {
            'proxy' => $this->storage->proxiesPath(),
            'original' => $this->storage->mastersPath(),
            'thumb' => $this->storage->thumbsPath(),
        } . '/' . $relative;

        return is_file($path) ? $path : null;
    }

    private function signed(Media $clip, string $kind, Carbon $until): ?string
    {
        if ($this->fileOf($clip, $kind) === null) {
            return null;
        }

        return URL::temporarySignedRoute('clips.file', $until, ['media' => $clip->media_id, 'kind' => $kind]);
    }

    private function relative(Media $clip, string $kind): string
    {
        $relative = $this->relativeOrNull($clip, $kind)
            ?? throw new NotFoundHttpException("This clip has no {$kind} on the server.");

        return $relative;
    }

    /** Where the record says the file is, relative to its folder; never a path that climbs out of it. */
    private function relativeOrNull(Media $clip, string $kind): ?string
    {
        $relative = match ($kind) {
            'proxy' => $clip->proxy_path,
            'original' => $clip->storage_path,
            'thumb' => $clip->thumbnail_path,
            default => throw new RuntimeException("Unknown kind of file: {$kind}."),
        };

        if ($relative === null || $relative === '' || str_contains($relative, '..') || str_starts_with($relative, '/')) {
            return null;
        }

        return $relative;
    }

    private function mayWatch(Media $clip, User $user): bool
    {
        return $user->hasAnyRole(self::WATCHERS) || (int) $clip->editor_id === (int) $user->id;
    }

    private function mayTakeOriginal(User $user): bool
    {
        return $user->hasAnyRole(self::TAKERS);
    }

    private function until(): Carbon
    {
        return now()->addMinutes((int) config('gate1.media.url_minutes'));
    }

    /** @return array{status: int, body: array} */
    private function refuse(int $status, string $error, string $message): array
    {
        return ['status' => $status, 'body' => ['error' => $error, 'message' => $message]];
    }
}
