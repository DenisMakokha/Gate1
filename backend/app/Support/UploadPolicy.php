<?php

namespace App\Support;

use App\Models\SystemSetting;

/**
 * How uploads are shared out, from the administrator's settings
 * (upload.* in system_settings). A missing or unusable value falls back to
 * the default, and every value is kept within the range the server can work
 * with, so a typo on the settings screen cannot stop uploads.
 */
final class UploadPolicy
{
    private const DEFAULTS = [
        'upload.slots' => 8,
        'upload.chunk_mb' => 16,
        'upload.per_editor_mb_s' => 60,
        'upload.parallel_per_editor' => 2,
    ];

    private function __construct(
        /** Uploads that may run at once on the whole server. */
        public readonly int $slots,
        /** The largest chunk the server accepts. */
        public readonly int $chunkBytes,
        /** Fastest one device may send; 0 means no limit. */
        public readonly int $perEditorBytesPerSecond,
        /** Uploads one device may run at once. */
        public readonly int $parallelPerEditor,
    ) {}

    public static function current(): self
    {
        $slots = self::within('upload.slots', 1, 64);
        $chunkMb = self::within('upload.chunk_mb', 1, 64);
        $mbPerSecond = self::within('upload.per_editor_mb_s', 0, 10_000);
        // A device can hardly run more uploads at once than the server allows altogether
        $parallel = min($slots, self::within('upload.parallel_per_editor', 1, 16));

        return new self($slots, $chunkMb * 1048576, $mbPerSecond * 1048576, $parallel);
    }

    /** The policy as the agent's configuration describes it. */
    public function toConfig(): array
    {
        return [
            'slots' => $this->slots,
            'chunk_bytes' => $this->chunkBytes,
            'per_editor_mb_s' => intdiv($this->perEditorBytesPerSecond, 1048576),
            'parallel_per_editor' => $this->parallelPerEditor,
        ];
    }

    private static function within(string $key, int $min, int $max): int
    {
        $value = SystemSetting::get($key);

        if ($value === null || $value === '') {
            $value = self::DEFAULTS[$key];
        }

        return max($min, min($max, (int) $value));
    }
}
