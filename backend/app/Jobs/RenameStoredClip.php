<?php

namespace App\Jobs;

use App\Models\AuditLog;
use App\Models\Media;
use App\Services\MediaStorageService;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use RuntimeException;

/**
 * Gives the file of a stored clip the name the clip was given since (03, section
 * 5; 04, section 7.2: a clip that is on the server already changes its name and
 * its record, and its bytes are not uploaded again). Runs on the `media` queue.
 *
 * The file stays in its folder and nothing is overwritten: a taken name gets the
 * next free number added, and a file that another clip is stored by as well (the
 * same bytes, arrived twice) is left as it is, since one file serves both records
 * and a name is not worth a second copy. Safe to run twice: a file that carries
 * the name already, with or without a number, is left alone.
 */
class RenameStoredClip implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    /** The first attempts may fail for a reason that goes away (the file being read); then it counts as failed. */
    public int $tries = 5;

    public array $backoff = [60, 300, 900, 1800];

    public int $timeout = 120;

    public function __construct(public readonly int $mediaId)
    {
    }

    public function handle(MediaStorageService $storage): void
    {
        $clip = Media::find($this->mediaId);

        // Gone, not stored after all, or nothing said of where: nothing to do
        if ($clip === null || $clip->storage_state !== Media::STORAGE_STORED || $clip->storage_path === null || $clip->storage_path === '') {
            return;
        }

        $current = basename($clip->storage_path);
        $wanted = $clip->display_filename !== null && $clip->display_filename !== ''
            ? $storage->fileName((string) $clip->display_filename, (string) $clip->clip_tag, (string) $clip->filename)
            : '';

        // Already named so, or nothing to name it
        if ($wanted === '' || MediaStorageService::carriesName($current, $wanted)) {
            return;
        }

        $from = $storage->mastersPath() . '/' . $clip->storage_path;

        if (! is_file($from)) {
            throw new RuntimeException("The stored file of clip {$clip->media_id} is missing: {$from}");
        }

        // The same bytes under another clip: the file keeps its name, and that is kept with the clip
        $shared = Media::query()
            ->whereKeyNot($clip->id)
            ->where('storage_state', Media::STORAGE_STORED)
            ->where('storage_path', $clip->storage_path)
            ->orderBy('id')
            ->first();

        if ($shared !== null) {
            AuditLog::log('media.file_kept', $clip->editor, 'Media', $clip->id, ['storage_path' => $clip->storage_path], [
                'storage_path' => $clip->storage_path,
                'wanted' => $wanted,
                'shared_with' => $shared->media_id,
            ], 'The file is stored by another clip as well; its name stays.');

            return;
        }

        $target = $storage->freeName(dirname($from), $wanted);
        $storage->renameMaster($from, $target);

        $clip->update(['storage_path' => $storage->relativeToMasters($target)]);

        AuditLog::log('media.renamed_on_server', $clip->editor, 'Media', $clip->id, ['storage_path' => $current], [
            'storage_path' => $clip->storage_path,
            'display_filename' => $clip->display_filename,
        ]);
    }
}
