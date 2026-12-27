<?php

namespace App\Providers;

use Illuminate\Cache\RateLimiting\Limit;
use Illuminate\Foundation\Support\Providers\RouteServiceProvider as ServiceProvider;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Facades\Route;
use Illuminate\Support\Str;

class RouteServiceProvider extends ServiceProvider
{
    public const HOME = '/dashboard';

    public function boot(): void
    {
        // One person's agent, dashboard and phone share this budget. Two kinds
        // of call are not counted: a chunk of an upload, which is held back by
        // upload slots and by the device's bandwidth share instead, and a
        // clip's file, which a video tag asks for in many ranges.
        RateLimiter::for('api', function (Request $request) {
            if ($request->is('api/agent/clips/*/upload') && $request->isMethod('PUT')) {
                return Limit::none();
            }

            if ($request->is('api/clips/*/file/*')) {
                return Limit::none();
            }

            return Limit::perMinute(240)->by($request->user()?->id ?: $request->ip());
        });

        // Sign-in and password reset are limited per account. Until trusted proxies are
        // configured, every request appears to come from the reverse proxy's address,
        // so a limit per address would apply to the whole system at once.
        RateLimiter::for('auth', function (Request $request) {
            $email = Str::lower(trim((string) $request->input('email')));

            return Limit::perMinute(5)->by($email !== '' ? 'account:' . $email : 'address:' . $request->ip());
        });

        // Renewing a sign-in needs a valid token, so this limit only guards
        // against floods; every agent renews about once every half hour.
        RateLimiter::for('refresh', function (Request $request) {
            return Limit::perMinute(60)->by($request->ip());
        });

        $this->routes(function () {
            Route::middleware('api')
                ->prefix('api')
                ->group(base_path('routes/api.php'));
        });
    }
}
