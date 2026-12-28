<?php

namespace Tests\Feature\Security;

use App\Http\Middleware\LimitsInputKeys;
use Illuminate\Http\Exceptions\PostTooLargeException;
use Illuminate\Http\Request;
use Tests\ApiTestCase;

/**
 * The names of what is sent are bounded before anything walks them (06, S-20).
 * The framework's cleaning of a request (Laravel 10) walks every value under a
 * name made of the names above it, so one long name with many values under it
 * cost the server minutes on a request of ordinary size (GHSA-8h64-cpq2-9h2g,
 * fixed in Laravel 12 only). A request over the bound is refused at once.
 */
class InputKeysBoundTest extends ApiTestCase
{
    /** The shape of the advisory: one long name, many values under it */
    private const SHAPE = 'è';

    public function test_a_body_with_one_long_name_and_many_values_under_it_is_refused_at_once(): void
    {
        $body = [str_repeat(self::SHAPE, 197_499) => array_fill(0, 100, 'x')];

        $started = microtime(true);
        $this->postJson('/api/auth/login', $body, ['Content-Type' => 'application/json']);

        $taken = microtime(true) - $started;

        $this->assertLessThan(2.0, $taken, 'Refused before anything walks it.');
    }

    public function test_the_names_are_counted_together_over_the_whole_request_and_the_bound_refuses(): void
    {
        // A small bound, so the shapes stay small: the default is two megabytes
        config(['gate1.input.max_key_bytes' => 64 * 1024]);
        $over = str_repeat('k', 64 * 1024 + 1);

        // Over the bound, flat
        $this->postJson('/api/auth/login', [$over => 'x'])->assertStatus(413);

        // Over the bound, nested: each name is counted again under the names above it
        $name = str_repeat('n', 34 * 1024);
        $this->postJson('/api/auth/login', [$name => [$name => 'x']])->assertStatus(413);

        // Under the bound: reaches the server's own checks, which refuse the empty credentials
        $this->postJson('/api/auth/login', [str_repeat('k', 32 * 1024) => 'x'])->assertStatus(422);

        // In the query as well as in the body
        $this->call('GET', '/api/health?' . http_build_query([$over => 'x']))->assertStatus(413);

        // Together: the query and the body each under the bound, over it as one request
        $under = str_repeat('k', 34 * 1024);
        $request = Request::create('/api/auth/login', 'POST', [], [], [], ['CONTENT_TYPE' => 'application/json'], json_encode([$under => 'x']));
        $request->query->set($under, 'x');

        $this->expectException(PostTooLargeException::class);
        (new LimitsInputKeys)->handle($request, fn () => null);
    }

    public function test_what_gate1_sends_is_far_under_the_bound(): void
    {
        // The largest body Gate 1 makes: the manifest of a broadcast round, a clip per line
        $manifest = ['media_ids' => array_map(fn (int $n) => 'MED-' . str_pad((string) $n, 8, '0', STR_PAD_LEFT), range(1, 500)), 'flagged' => true];
        $names = strlen('media_ids') + strlen('flagged');

        // The names of a list are numbers; the values are not counted
        foreach (array_keys($manifest['media_ids']) as $key) {
            $names += strlen((string) $key);
        }

        $this->assertLessThan(4 * 1024, $names, 'Half a thousand clips name under four kilobytes.');
        $this->assertGreaterThan($names * 1000, config('gate1.input.max_key_bytes'), 'The bound leaves room for a thousand such rounds in one request.');
    }
}
