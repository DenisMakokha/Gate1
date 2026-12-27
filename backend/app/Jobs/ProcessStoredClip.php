<?php

namespace App\Jobs;

use App\Models\Media;
use App\Models\SystemSetting;
use App\Services\FfmpegService;
use App\Services\MediaStorageService;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use RuntimeException;
use Throwable;

/**
 * Reads a clip that was just stored, takes a picture out of it for the
 * lists, and makes the preview everyone watches. Runs on the `media` queue,
 * apart from the other work, because making a preview takes long.
 *
 * Safe to run twice: a clip whose preview exists is left alone.
 */
class ProcessStoredClip implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    /** The first two attempts may fail for a reason that goes away; then it counts as failed. */
    public int $tries = 3;

    public array $backoff = [60, 300];

    public int $timeout = 7200;

    public function __construct(public readonly int $mediaId)
    {
    }

    public function handle(MediaStorageService $storage, FfmpegService $ffmpeg): void
    {
        $clip = Media::find($this->mediaId);

        // Gone, or not stored after all: nothing to do
        if ($clip === null || $clip->storage_state !== Media::STORAGE_STORED || $clip->proxy_state === Media::PROXY_READY) {
            return;
        }

        $source = $storage->mastersPath() . '/' . $clip->storage_path;

        if (! is_file($source)) {
            throw new RuntimeException("The stored file of clip {$clip->media_id} is missing: {$source}");
        }

        if (! $ffmpeg->available()) {
            throw new RuntimeException('ffmpeg is not installed on this server, so no preview can be made.');
        }

        $clip->fill(['proxy_state' => Media::PROXY_PROCESSING])->save();

        try {
            $clip->fill($ffmpeg->probe($source))->save();
        } catch (RuntimeException $e) {
            // A file ffmpeg cannot read will not become readable by trying again
            report($e);
            $clip->fill(['proxy_state' => Media::PROXY_FAILED])->save();

            return;
        }

        $thumbnail = $storage->thumbsPath() . '/' . $clip->media_id . '.jpg';
        $moment = min(1, intdiv((int) $clip->duration_seconds, 2));

        if ($ffmpeg->thumbnail($source, $thumbnail, $moment)) {
            $clip->thumbnail_path = $clip->media_id . '.jpg';
        }

        if ((bool) (SystemSetting::get('proxy.enabled') ?? true)) {
            $folder = $storage->folderName((string) ($clip->event?->code ?? ''), 'event-' . ($clip->event_id ?? 0));
            $target = $storage->proxiesPath() . '/' . $folder . '/' . $clip->media_id . '.mp4';

            $ffmpeg->proxy(
                $source,
                $target,
                (int) (SystemSetting::get('proxy.height') ?? 480),
                (string) (SystemSetting::get('proxy.preset') ?? 'veryfast'),
            );

            $clip->fill(['proxy_path' => $folder . '/' . $clip->media_id . '.mp4', 'proxy_state' => Media::PROXY_READY]);
        } else {
            $clip->proxy_state = Media::PROXY_NOT_NEEDED;
        }

        $clip->save();
    }

    /** Called when the last attempt failed: the clip stays stored, only its preview is missing. */
    public function failed(Throwable $e): void
    {
        Media::whereKey($this->mediaId)
            ->whereIn('proxy_state', [Media::PROXY_PENDING, Media::PROXY_PROCESSING])
            ->update(['proxy_state' => Media::PROXY_FAILED]);
    }
}
