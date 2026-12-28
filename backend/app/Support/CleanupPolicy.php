<?php

namespace App\Support;

use App\Models\SystemSetting;

/**
 * What an administrator decides about cleaning editors' computers after a meeting
 * closes (07, 6.4): whether it happens at all, how many days after the closing a
 * copy goes to the computer's trash, how many days it stays there before it is
 * purged, and whether the clips nobody kept go too. A missing or unusable value
 * falls back to the default, and every value is kept within its range, so a typo
 * on the settings screen cannot remove anything sooner than meant.
 *
 * What is not a setting: a clip that somebody kept leaves a computer only when
 * it is on the server and on a backup disk with the server's hash. That is the
 * rule of Gate 6, and CleanupService keeps it whatever this says.
 */
final class CleanupPolicy
{
    public const ENABLED = 'cleanup.enabled';
    public const TRASH_AFTER_DAYS = 'cleanup.trash_after_days';
    public const PURGE_AFTER_DAYS = 'cleanup.purge_after_days';
    public const UNKEPT = 'cleanup.unkept';

    private const DEFAULTS = [
        self::TRASH_AFTER_DAYS => 3,
        self::PURGE_AFTER_DAYS => 7,
    ];

    private const RANGES = [
        self::TRASH_AFTER_DAYS => [0, 365],
        self::PURGE_AFTER_DAYS => [1, 90],
    ];

    private function __construct(
        /** Whether copies are cleaned at all. */
        public readonly bool $enabled,
        /** Days after the meeting closed before a copy goes to the trash. */
        public readonly int $trashAfterDays,
        /** Days a copy stays in the trash before it is purged. */
        public readonly int $purgeAfterDays,
        /** Whether clips nobody kept (set aside, or still unnamed when the meeting closed) are cleaned too. */
        public readonly bool $unkept,
    ) {}

    public static function current(): self
    {
        return new self(
            enabled: (bool) (SystemSetting::get(self::ENABLED) ?? false),
            trashAfterDays: self::within(self::TRASH_AFTER_DAYS),
            purgeAfterDays: self::within(self::PURGE_AFTER_DAYS),
            unkept: (bool) (SystemSetting::get(self::UNKEPT) ?? true),
        );
    }

    /** The policy as the screens and the record describe it. */
    public function toArray(): array
    {
        return [
            'enabled' => $this->enabled,
            'trash_after_days' => $this->trashAfterDays,
            'purge_after_days' => $this->purgeAfterDays,
            'unkept' => $this->unkept,
        ];
    }

    /** What is wrong with a value as sent, or null when it can be kept. */
    public static function error(string $key, mixed $value): ?string
    {
        return match ($key) {
            'enabled', 'unkept' => is_bool($value) ? null : "{$key} is on or off.",
            'trash_after_days' => self::numberError($key, $value),
            'purge_after_days' => self::numberError($key, $value),
            default => "There is no setting named cleanup.{$key}.",
        };
    }

    /** The value as it is kept: a boolean as the settings table keeps it, a number as a string. */
    public static function valueToKeep(string $key, mixed $value): string
    {
        return is_bool($value) ? ($value ? '1' : '0') : (string) (int) $value;
    }

    public static function typeOf(string $key): string
    {
        return in_array($key, ['enabled', 'unkept'], true) ? 'boolean' : 'integer';
    }

    private static function numberError(string $key, mixed $value): ?string
    {
        [$least, $most] = self::RANGES['cleanup.'.$key];

        $asNumber = is_numeric($value) ? (float) $value : null;

        if ($asNumber === null || floor($asNumber) !== $asNumber) {
            return "{$key} is a whole number between {$least} and {$most}.";
        }

        $number = (int) $asNumber;

        return $number < $least || $number > $most ? "{$key} is between {$least} and {$most}." : null;
    }

    private static function within(string $key): int
    {
        $value = SystemSetting::get($key);

        if ($value === null || $value === '' || ! is_numeric($value)) {
            $value = self::DEFAULTS[$key];
        }

        [$least, $most] = self::RANGES[$key];

        return max($least, min($most, (int) $value));
    }
}
