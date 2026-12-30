<?php

namespace App\Support;

use Illuminate\Support\Facades\Log;

/**
 * The design's tokens, as the server reads them for the letters it sends. One file is the look of
 * the dashboard, the agent window and the letters (design/tokens.json; 08, section 4: nothing else
 * holds a colour or a size), so that none of the three can drift from the others. The dashboard's
 * theme and the agent's variables read it when they are built; a letter reads it when it is written.
 * Where the file cannot be found — a server's image made before 31 December 2026 — a letter goes
 * out uncoloured rather than not at all, and the log says why.
 */
final class Design
{
    private const FILE = 'design/tokens.json';

    /** @var array<string, mixed>|false|null null until looked for, false when not found */
    private static array|false|null $tokens = null;

    /** @var array<int, string>|null where to look: null for beside the server (its image) and one level above it (a checkout) */
    private static ?array $lookIn = null;

    /** @return array<string, mixed>|null */
    public static function read(): ?array
    {
        if (self::$tokens === null) {
            self::$tokens = false;

            $above = base_path('..'.DIRECTORY_SEPARATOR.str_replace('/', DIRECTORY_SEPARATOR, self::FILE));

            foreach (self::$lookIn ?? [base_path(self::FILE), $above] as $file) {
                if (is_readable($file) && is_array($tokens = json_decode((string) file_get_contents($file), true))) {
                    self::$tokens = $tokens;

                    break;
                }
            }

            if (self::$tokens === false) {
                Log::error(self::FILE.' was not found beside the server nor one level above it: a letter goes out uncoloured.');
            }
        }

        return self::$tokens === false ? null : self::$tokens;
    }

    /** A colour as the file writes it (`#2456D6`); null when the file or the colour is not there */
    public static function color(string $token): ?string
    {
        return self::value(self::read()['color'][$token] ?? null);
    }

    /** The design's type, as a style sheet names a family; null when the file is not there */
    public static function font(): ?string
    {
        $family = self::read()['font']['family'] ?? null;

        if (! is_array($family) || $family === []) {
            return null;
        }

        return implode(', ', array_map(fn ($one) => preg_match('/^[\w-]+$/', (string) $one) ? (string) $one : '"'.addslashes((string) $one).'"', $family));
    }

    /** A radius of the design in pixels, as style sheets take it (`8`); null when the file is not there */
    public static function radius(string $of): ?string
    {
        $radius = self::read()['radius'][$of] ?? null;

        return is_numeric($radius) ? (string) (int) $radius : null;
    }

    /** The design's one shadow, as a style sheet takes it; null when the file is not there */
    public static function shadow(): ?string
    {
        return self::value(self::read()['shadow'] ?? null);
    }

    /** For the tests: where to look, and to forget what was read */
    public static function lookIn(?array $paths): void
    {
        self::$lookIn = $paths;
        self::$tokens = null;
    }

    /** A value that can go into a style as it is: letters, digits and the marks a colour or a shadow is written with, and nothing else */
    private static function value(mixed $value): ?string
    {
        return is_string($value) && preg_match('/^[#\w (),.%\/-]+$/u', $value) ? $value : null;
    }
}
