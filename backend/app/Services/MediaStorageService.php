<?php

namespace App\Services;

use App\Models\Event;
use App\Models\MediaUpload;
use RuntimeException;

/**
 * Where clips live on the server.
 *
 * An upload arrives as a part file in the landing folder. Once the server has
 * checked it, the file is moved into the masters folder under its final name.
 * A file in the masters folder is never changed and never overwritten.
 */
class MediaStorageService
{
    /** The longest file name that is safe on every file system in use, in bytes. */
    private const MAX_FILE_NAME_BYTES = 200;

    public function landingPath(): string
    {
        return rtrim((string) config('gate1.media.landing_path'), '/');
    }

    public function mastersPath(): string
    {
        return rtrim((string) config('gate1.media.masters_path'), '/');
    }

    /** Where the previews are: proxies/<meeting code>/<clip id>.mp4 */
    public function proxiesPath(): string
    {
        return rtrim((string) config('gate1.media.proxies_path'), '/');
    }

    /** Where the pictures for the lists are: thumbs/<clip id>.jpg */
    public function thumbsPath(): string
    {
        return rtrim((string) config('gate1.media.thumbs_path'), '/');
    }

    /** Where an upload's bytes land while they arrive: landing/<upload id>.part */
    public function partPath(MediaUpload $upload): string
    {
        return $this->landingPath() . '/' . $upload->id . '.part';
    }

    /**
     * Whether the landing folder can take a file of this size: the folder
     * exists or can be made, the server may write in it, and room is left over.
     */
    public function landingAccepts(int $bytes): bool
    {
        $folder = $this->landingPath();

        if (! is_dir($folder) && ! @mkdir($folder, 0775, true) && ! is_dir($folder)) {
            return false;
        }

        if (! is_writable($folder)) {
            return false;
        }

        $free = @disk_free_space($folder);

        return $free !== false && $free >= $bytes + (int) config('gate1.upload.reserve_mb') * 1048576;
    }

    /**
     * The path a clip has once it is stored:
     * masters/<meeting code>/<editor id>/<file name>. Each part is reduced to
     * what is safe in a path, so nothing that was typed anywhere can lead
     * out of the masters folder.
     *
     * @param string $fallbackStem Used when nothing is left of the name
     * @param string $originalName The file the clip came from; its ending is used when the name has none
     */
    public function masterPath(Event $event, int $editorId, string $filename, string $fallbackStem, string $originalName = ''): string
    {
        return $this->mastersPath()
            . '/' . $this->folderName($event->code, 'event-' . $event->id)
            . '/' . $editorId
            . '/' . $this->fileName($filename, $fallbackStem, $originalName);
    }

    /** Every part file in the landing folder, by upload id. */
    public function partFiles(): array
    {
        $files = [];

        foreach (glob($this->landingPath() . '/*.part') ?: [] as $file) {
            $id = basename($file, '.part');

            if (ctype_digit($id)) {
                $files[(int) $id] = $file;
            }
        }

        return $files;
    }

    /**
     * Moves a finished upload into the masters folder. The target must not
     * exist. While both folders are on one volume the move is a single step,
     * so a master is either absent or whole. Across two volumes the file is
     * copied, written to disk, and only then given its final name.
     */
    public function store(string $part, string $target): void
    {
        $this->makeFolder(dirname($target));

        if (file_exists($target)) {
            throw new RuntimeException("A file already exists at {$target}.");
        }

        if ($this->sameVolume(dirname($part), dirname($target))) {
            if (! @rename($part, $target)) {
                throw new RuntimeException("Could not move the clip to {$target}.");
            }

            return;
        }

        $incoming = $target . '.incoming';

        if (! @copy($part, $incoming)) {
            throw new RuntimeException("Could not copy the clip to {$target}.");
        }

        $this->sync($incoming);

        if (! @rename($incoming, $target)) {
            @unlink($incoming);
            throw new RuntimeException("Could not place the clip at {$target}.");
        }

        @unlink($part);
    }

    /** Writes a file's contents to the disk, so that it survives a power cut. */
    public function sync(string $path): void
    {
        $handle = @fopen($path, 'rb');

        if ($handle === false) {
            return;
        }

        if (function_exists('fsync')) {
            @fsync($handle);
        }

        fclose($handle);
    }

    /** The SHA-256 of a file, read in pieces so that any size fits. */
    public static function hash(string $path): string
    {
        $hash = hash_file('sha256', $path);

        if ($hash === false) {
            throw new RuntimeException("Could not read {$path}.");
        }

        return $hash;
    }

    public function remove(string $path): void
    {
        if (is_file($path)) {
            @unlink($path);
        }
    }

    protected function sameVolume(string $folderA, string $folderB): bool
    {
        $a = @stat($folderA);
        $b = @stat($folderB);

        return $a !== false && $b !== false && $a['dev'] === $b['dev'];
    }

    private function makeFolder(string $folder): void
    {
        if (! is_dir($folder) && ! @mkdir($folder, 0775, true) && ! is_dir($folder)) {
            throw new RuntimeException("Could not create the folder {$folder}.");
        }
    }

    /**
     * One folder name, inside the masters folder or the proxies folder:
     * letters, digits, dot, dash and underscore, and never "." or "..".
     */
    public function folderName(string $value, string $fallback): string
    {
        $part = (string) preg_replace('/[^A-Za-z0-9._-]+/', '-', trim($value), -1);

        // Without a dot at the start it cannot be "." or ".."
        $part = trim($part, '-.');

        return $part === '' ? $fallback : $part;
    }

    private function fileName(string $filename, string $fallbackStem, string $originalName): string
    {
        // Only the last part of whatever was given, whichever separator it used
        $filename = basename(str_replace('\\', '/', $filename));
        $dot = strrpos($filename, '.');

        $extension = (string) preg_replace('/[^a-z0-9]/', '', strtolower($dot === false ? '' : substr($filename, $dot + 1)));
        $stem = $dot === false ? $filename : substr($filename, 0, $dot);

        // A name without an ending gets the ending of the file it came from
        if ($extension === '') {
            $original = basename(str_replace('\\', '/', $originalName));
            $originalDot = strrpos($original, '.');

            $extension = (string) preg_replace('/[^a-z0-9]/', '', strtolower($originalDot === false ? '' : substr($original, $originalDot + 1)));
        }

        $stem = trim((string) preg_replace('/[\x00-\x1F\x7F]/', '', $stem));

        if ($stem === '') {
            $stem = $fallbackStem;
        }

        $stem = mb_strcut($stem, 0, self::MAX_FILE_NAME_BYTES - strlen($extension) - 1);

        return $stem . ($extension === '' ? '' : '.' . $extension);
    }
}
