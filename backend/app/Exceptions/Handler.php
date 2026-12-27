<?php

namespace App\Exceptions;

use Illuminate\Auth\AuthenticationException;
use Illuminate\Foundation\Exceptions\Handler as ExceptionHandler;
use Throwable;

class Handler extends ExceptionHandler
{
    protected $dontFlash = [
        'current_password',
        'password',
        'password_confirmation',
    ];

    public function register(): void
    {
        $this->reportable(function (Throwable $e) {
            //
        });
    }

    /**
     * Nobody is signed in. This server has no sign-in page to send anybody
     * to, so everything under /api is refused in JSON whatever headers came
     * along; a request that did not ask for JSON would otherwise end in a
     * search for a `login` route, and in a server error.
     */
    protected function unauthenticated($request, AuthenticationException $exception)
    {
        if ($request->is('api/*') || $request->expectsJson()) {
            return response()->json(['error' => 'Unauthenticated'], 401);
        }

        return parent::unauthenticated($request, $exception);
    }
}
