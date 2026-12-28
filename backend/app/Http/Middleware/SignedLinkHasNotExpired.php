<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Illuminate\Routing\Exceptions\InvalidSignatureException;

/**
 * Stands before the framework's check of a clip's signed link (S-16). The
 * framework in use (Laravel 10) verifies the signature against the query as it
 * was sent but reads the expiry from the query as PHP parsed it
 * (GHSA-v5ch-g375-82r6, fixed in Laravel 12 only): a link padded with more
 * pairs than PHP keeps holds its signature and loses its expiry. Here a link is
 * refused unless its expiry was parsed as a whole number that still lies ahead.
 * Every link the server signs is temporary, so a link without one is nobody's.
 */
class SignedLinkHasNotExpired
{
    public function handle(Request $request, Closure $next)
    {
        $expires = $request->query('expires');

        if (! is_string($expires) || ! ctype_digit($expires) || (int) $expires < time()) {
            throw new InvalidSignatureException;
        }

        return $next($request);
    }
}
