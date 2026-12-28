<?php

namespace Tests\Feature\Authorization;

use App\Models\Camera;
use App\Models\HealingCase;
use Illuminate\Routing\Middleware\ThrottleRequests;
use Illuminate\Support\Facades\Route;
use Tests\ApiTestCase;

/**
 * The rule for the whole API: every route is either public, open to every
 * signed-in account, or names the roles that may call it.
 *
 * Adding a route without a role rule fails here until the route is given roles
 * or deliberately added to OPEN_TO_ALL_SIGNED_IN.
 */
class RouteAuthorizationTest extends ApiTestCase
{
    private const ROLES = ['admin', 'team-lead', 'group-leader', 'qa-lead', 'qa', 'backup-lead', 'backup', 'editor', 'broadcast'];

    /** Reachable without signing in. */
    private const PUBLIC_URIS = [
        'api/health',
        'api/auth/login',
        'api/auth/register',
        'api/auth/register/invitation',
        'api/auth/invitation/{token}',
        'api/auth/forgot-password',
        'api/auth/reset-password',
        'api/auth/refresh',
        'api/clips/{media}/file/{kind}',
    ];

    /** Reachable by every signed-in account. Any other route must name roles. */
    private const OPEN_TO_ALL_SIGNED_IN = [
        'api/auth/logout',
        'api/auth/me',
        'api/auth/change-password',
        'api/auth/fcm-token',
        'api/groups/list',
        'api/groups/validate',
        'api/events',
        'api/events/active',
        'api/events/{id}',
        'api/events/{id}/stats',
        'api/dashboard/editor',
        'api/notifications',
        'api/notifications/{id}/read',
        'api/notifications/read-all',
        'api/media/{mediaId}/status',
        'api/users/heartbeat',
        'api/users/offline',
        'api/users/{id}',
        'api/shifts/my-shifts',
        'api/shifts/{shiftId}/check-in',
        'api/shifts/{shiftId}/check-out',
    ];

    public function test_the_public_routes_are_exactly_the_declared_ones(): void
    {
        $this->assertEqualsCanonicalizing(self::PUBLIC_URIS, $this->urisWithoutSignIn());
    }

    public function test_public_routes_answer_without_a_token(): void
    {
        foreach (self::PUBLIC_URIS as $uri) {
            $response = $this->callFor($this->routeFor($uri));

            // Renewing is for tokens that have run out, so it answers 401 in its own words
            if ($uri === 'api/auth/refresh') {
                $response->assertJsonPath('error', 'token_unusable');
                continue;
            }

            $this->assertNotSame(401, $response->getStatusCode(), "{$uri} must be reachable without signing in.");
        }
    }

    public function test_signing_in_and_resetting_a_password_are_limited_per_account(): void
    {
        foreach (['api/auth/login', 'api/auth/register', 'api/auth/register/invitation', 'api/auth/forgot-password', 'api/auth/reset-password'] as $uri) {
            $this->assertContains(
                'throttle:auth',
                $this->routeFor($uri)->middleware(),
                "{$uri} must carry throttle:auth."
            );
        }

        // Renewal needs a valid token, so it has a wider limit of its own
        $this->assertContains('throttle:refresh', $this->routeFor('api/auth/refresh')->middleware());
    }

    public function test_every_other_route_requires_an_active_approved_account(): void
    {
        $weak = [];

        foreach ($this->apiRoutes() as $route) {
            if (in_array($route->uri(), self::PUBLIC_URIS, true)) {
                continue;
            }

            $middleware = $route->middleware();

            if (! in_array('auth:api', $middleware, true) || ! in_array('account.active', $middleware, true)) {
                $weak[] = $route->uri();
            }
        }

        $this->assertSame([], $weak, 'These routes do not require an active, approved account.');
    }

    public function test_every_route_names_roles_unless_it_is_open_to_all_signed_in_accounts(): void
    {
        $undeclared = [];

        foreach ($this->apiRoutes() as $route) {
            $uri = $route->uri();

            if (in_array($uri, self::PUBLIC_URIS, true) || in_array($uri, self::OPEN_TO_ALL_SIGNED_IN, true)) {
                continue;
            }

            $namesRoles = collect($route->middleware())->contains(fn ($m) => str_starts_with($m, 'role:'));

            if (! $namesRoles) {
                $undeclared[] = $uri;
            }
        }

        $this->assertSame(
            [],
            $undeclared,
            'These routes can be called by any signed-in account. Add a role rule, or add them to OPEN_TO_ALL_SIGNED_IN on purpose.'
        );
    }

    public function test_the_list_of_routes_open_to_all_has_no_stale_entries(): void
    {
        $existing = array_map(fn ($route) => $route->uri(), $this->apiRoutes());

        $this->assertSame(
            [],
            array_values(array_diff(self::OPEN_TO_ALL_SIGNED_IN, $existing)),
            'These entries no longer match a route.'
        );
    }

    public function test_the_list_of_public_routes_has_no_stale_entries(): void
    {
        $this->assertSame([], array_values(array_diff(self::PUBLIC_URIS, $this->urisWithoutSignIn())));
    }

    public function test_the_route_report_lists_every_route(): void
    {
        $exitCode = \Illuminate\Support\Facades\Artisan::call('gate1:route-report', ['--format' => 'json']);
        $report = json_decode(trim(\Illuminate\Support\Facades\Artisan::output()), true);

        $this->assertSame(0, $exitCode);
        $this->assertCount(count($this->apiRoutes()), $report);
        $this->assertContains('public', array_column($report, 'callers'));
        $this->assertContains('any signed-in user', array_column($report, 'callers'));
        $this->assertContains('admin', array_column($report, 'callers'));
    }

    public function test_roles_that_are_not_named_are_refused_on_every_route(): void
    {
        $this->withoutMiddleware(ThrottleRequests::class);

        // Routes that bind a model must not answer 404 before the role rule is reached.
        Route::bind('camera', fn () => new Camera);
        Route::bind('healingCase', fn () => new HealingCase);

        $refusals = [];

        foreach ($this->roleRestrictedRoutes() as $route) {
            $uri = $route->uri();
            $named = $this->namedRoles($route);

            foreach (array_diff(self::ROLES, $named) as $role) {
                $this->actingAsRole($role);

                $status = $this->callFor($route)->getStatusCode();

                if ($status !== 403) {
                    $refusals[] = "{$uri} as {$role}: expected 403, got {$status}";
                }
            }
        }

        $this->assertSame([], $refusals);
    }

    public function test_protected_routes_refuse_a_request_without_a_token(): void
    {
        $this->withoutMiddleware(ThrottleRequests::class);

        Route::bind('camera', fn () => new Camera);
        Route::bind('healingCase', fn () => new HealingCase);

        $open = [];

        foreach ($this->apiRoutes() as $route) {
            if (in_array($route->uri(), self::PUBLIC_URIS, true)) {
                continue;
            }

            $status = $this->callFor($route)->getStatusCode();

            if ($status !== 401) {
                $open[] = "{$route->uri()}: expected 401, got {$status}";
            }
        }

        $this->assertSame([], $open);
    }

    /** @return \Illuminate\Routing\Route[] */
    private function apiRoutes(): array
    {
        return array_values(array_filter(
            iterator_to_array(Route::getRoutes()),
            fn ($route) => str_starts_with($route->uri(), 'api/')
        ));
    }

    /** @return string[] */
    private function urisWithoutSignIn(): array
    {
        $uris = [];

        foreach ($this->apiRoutes() as $route) {
            if (! in_array('auth:api', $route->middleware(), true)) {
                $uris[] = $route->uri();
            }
        }

        return array_values(array_unique($uris));
    }

    /** @return \Illuminate\Routing\Route[] */
    private function roleRestrictedRoutes(): array
    {
        return array_values(array_filter(
            $this->apiRoutes(),
            fn ($route) => str_starts_with($route->uri(), 'api/')
                && ! in_array($route->uri(), self::PUBLIC_URIS, true)
                && ! in_array($route->uri(), self::OPEN_TO_ALL_SIGNED_IN, true)
        ));
    }

    /** @return string[] */
    private function namedRoles(\Illuminate\Routing\Route $route): array
    {
        $rule = collect($route->middleware())->first(fn ($m) => str_starts_with($m, 'role:'));

        return $rule === null ? [] : explode(',', substr($rule, strlen('role:')));
    }

    private function routeFor(string $uri): \Illuminate\Routing\Route
    {
        foreach ($this->apiRoutes() as $route) {
            if ($route->uri() === $uri) {
                return $route;
            }
        }

        $this->fail("There is no route for {$uri}.");
    }

    private function callFor(\Illuminate\Routing\Route $route): \Illuminate\Testing\TestResponse
    {
        $uri = preg_replace('/\{[^}]+\}/', '1', $route->uri());

        return $this->json($route->methods()[0], '/' . $uri);
    }
}
