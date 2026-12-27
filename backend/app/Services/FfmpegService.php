<?php

namespace App\Services;

use RuntimeException;
use Symfony\Component\Process\Process;

/**
 * What ffmpeg and ffprobe do for the server: read a clip's shape, take one
 * picture out of it, and make the small copy everyone watches.
 */
class FfmpegService
{
    /** The presets worth offering; anything else from the settings is not passed to ffmpeg. */
    private const PRESETS = ['ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium', 'slow'];

    private const PROBE_TIMEOUT = 120;

    private const THUMBNAIL_TIMEOUT = 300;

    /** The longest a preview may take to make before the attempt counts as failed. */
    private const PROXY_TIMEOUT = 7200;

    public function available(): bool
    {
        return $this->binary('ffmpeg') !== null && $this->binary('ffprobe') !== null;
    }

    /**
     * What a clip is: how long, how large a picture, and in what encoding.
     *
     * @return array{duration_seconds: int, width: int, height: int, codec: string, container: string}
     */
    public function probe(string $path): array
    {
        $data = json_decode($this->run([
            $this->binary('ffprobe') ?? 'ffprobe', '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', $path,
        ], self::PROBE_TIMEOUT), true);

        $picture = collect($data['streams'] ?? [])->firstWhere('codec_type', 'video');

        if (! is_array($data) || ! is_array($picture)) {
            throw new RuntimeException("Could not read {$path} as a clip.");
        }

        // "mov,mp4,m4a,3gp,3g2,mj2" is how ffprobe names an MP4; people say "mp4"
        $formats = explode(',', (string) ($data['format']['format_name'] ?? ''));
        $container = in_array('mp4', $formats, true) ? 'mp4' : ($formats[0] ?? '');

        return [
            'duration_seconds' => (int) round((float) ($data['format']['duration'] ?? $picture['duration'] ?? 0)),
            'width' => (int) ($picture['width'] ?? 0),
            'height' => (int) ($picture['height'] ?? 0),
            'codec' => substr((string) ($picture['codec_name'] ?? ''), 0, 64),
            'container' => substr($container, 0, 32),
        ];
    }

    /**
     * Takes one picture out of a clip, for the lists. Returns whether there
     * is a picture: a clip too short or damaged has none, and that is no
     * reason to give up on its preview.
     */
    public function thumbnail(string $source, string $target, int $seconds): bool
    {
        $this->makeFolder(dirname($target));

        $moment = $seconds > 0 ? ['-ss', (string) $seconds] : [];

        $this->run([
            $this->binary('ffmpeg') ?? 'ffmpeg', '-hide_banner', '-loglevel', 'error', ...$moment,
            '-i', $source, '-frames:v', '1', '-vf', 'scale=480:-2', '-q:v', '4', '-y', $target,
        ], self::THUMBNAIL_TIMEOUT);

        return is_file($target) && filesize($target) > 0;
    }

    /**
     * Makes the preview: H.264 in an MP4 that starts playing at once, with
     * the picture no higher than asked for. A clip that is lower stays as
     * it is. Throws when nothing came out.
     */
    public function proxy(string $source, string $target, int $height, string $preset): void
    {
        $this->makeFolder(dirname($target));

        $height = max(144, min(2160, $height));
        $preset = in_array($preset, self::PRESETS, true) ? $preset : 'veryfast';

        // -2 keeps the width in proportion; the height is cut to an even number, which H.264 needs
        $this->run([
            $this->binary('ffmpeg') ?? 'ffmpeg', '-hide_banner', '-loglevel', 'error', '-y',
            '-i', $source,
            '-vf', "scale=-2:'trunc(min({$height},ih)/2)*2'",
            '-c:v', 'libx264', '-preset', $preset, '-crf', '23', '-pix_fmt', 'yuv420p',
            '-c:a', 'aac', '-b:a', '128k',
            '-movflags', '+faststart',
            $target,
        ], self::PROXY_TIMEOUT);

        if (! is_file($target) || filesize($target) === 0) {
            throw new RuntimeException("No preview came out of {$source}.");
        }
    }

    private function run(array $command, int $timeout): string
    {
        $process = new Process($command, null, null, null, $timeout);
        $process->run();

        if (! $process->isSuccessful()) {
            throw new RuntimeException(trim($process->getErrorOutput()) ?: "{$command[0]} failed without a word.");
        }

        return $process->getOutput();
    }

    /** Where a program is, or null when it is not on this server. */
    private function binary(string $name): ?string
    {
        $folder = (string) config('gate1.media.ffmpeg_dir');

        if ($folder !== '') {
            return is_executable(rtrim($folder, '/') . '/' . $name) ? rtrim($folder, '/') . '/' . $name : null;
        }

        foreach (explode(PATH_SEPARATOR, (string) getenv('PATH')) as $folder) {
            $candidate = rtrim($folder, '/') . '/' . $name;

            if (is_executable($candidate)) {
                return $candidate;
            }
        }

        return null;
    }

    private function makeFolder(string $folder): void
    {
        if (! is_dir($folder) && ! @mkdir($folder, 0775, true) && ! is_dir($folder)) {
            throw new RuntimeException("Could not create the folder {$folder}.");
        }
    }
}
