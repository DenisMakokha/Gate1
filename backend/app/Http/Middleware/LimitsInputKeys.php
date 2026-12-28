<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Exceptions\PostTooLargeException;
use Illuminate\Http\Request;

/**
 * Stands before the framework's cleaning of a request (ConvertEmptyStringsToNull),
 * which walks every value sent under a name made of its parents' names
 * (GHSA-8h64-cpq2-9h2g, fixed in Laravel 12 only): a body of ordinary size with
 * one long name and many values under it made the server spend minutes on one
 * request, and a few such requests took every worker. The names of the input,
 * counted as that walking counts them, may not come to more than a bound
 * together. The count is made without building the names, so it is linear;
 * nothing Gate 1 sends comes near the bound.
 */
class LimitsInputKeys
{
    /** The bound when the settings name none: two megabytes */
    public const DEFAULT_MAX_KEY_BYTES = 2 * 1024 * 1024;

    /** Together, over a request: the names of everything sent, each under the names above it */
    private int $maxKeyBytes;

    public function handle(Request $request, Closure $next)
    {
        $this->maxKeyBytes = (int) config('gate1.input.max_key_bytes', self::DEFAULT_MAX_KEY_BYTES);
        $bytes = 0;

        if ($request->isJson()) {
            // The body as it was sent, once: the request library keeps it in two places
            $body = json_decode($request->getContent(), true);

            if (is_array($body)) {
                $this->count($body, 0, $bytes);
            }
        } else {
            $this->count($request->request->all(), 0, $bytes);
        }

        $this->count($request->query->all(), 0, $bytes);

        if ($bytes > $this->maxKeyBytes) {
            throw new PostTooLargeException('The names of what was sent come to too much together.');
        }

        return $next($request);
    }

    /** `parents` is the length of the names above, not the names: building them is what was costly */
    private function count(mixed $value, int $parents, int &$bytes): void
    {
        if (! is_array($value)) {
            return;
        }

        foreach ($value as $key => $child) {
            $bytes += $parents + strlen((string) $key);

            if ($bytes > $this->maxKeyBytes) {
                throw new PostTooLargeException('The names of what was sent come to too much together.');
            }

            $this->count($child, $parents + strlen((string) $key), $bytes);
        }

    }
}
