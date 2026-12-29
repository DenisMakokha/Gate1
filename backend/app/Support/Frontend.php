<?php

namespace App\Support;

use App\Models\SystemSetting;

/**
 * Where the dashboard lives, as the server tells it in a mail or a link.
 *
 * The administrator's setting (Settings) when it is a real address; else what the
 * installer gave the server (`FRONTEND_URL`); else the server's own address under
 * `/dashboard`, where the installer serves it. Never a developer's machine: until
 * 29 December 2026 the setting's default was `http://localhost:3000`, and a password
 * reset, an invitation and an approval mailed from a real server all led there.
 */
class Frontend
{
    private const DEVELOPER = '~^https?://(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?/?$~i';

    /** The address, without a slash at its end. */
    public static function url(): string
    {
        return self::setting() ?? self::installed() ?? rtrim((string) config('app.url'), '/') . '/dashboard';
    }

    /** The administrator's setting, when it is a real address; null otherwise. */
    public static function setting(): ?string
    {
        return self::real((string) SystemSetting::get('app_url', ''));
    }

    private static function installed(): ?string
    {
        return self::real((string) config('app.frontend_url', ''));
    }

    /** The address without its last slash, or null when it is empty or a developer's. */
    public static function real(string $url): ?string
    {
        $url = trim($url);

        if ($url === '' || preg_match(self::DEVELOPER, $url)) {
            return null;
        }

        return rtrim($url, '/');
    }
}
