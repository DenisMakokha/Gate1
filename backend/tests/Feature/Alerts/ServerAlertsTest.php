<?php

namespace Tests\Feature\Alerts;

use App\Models\Notification;
use App\Models\User;
use App\Support\ServerHealth;
use Tests\ApiTestCase;

/**
 * The rules for the server itself (06, sections 5 and 8.6): room on the volume
 * that holds the masters, and whether Redis takes a write under `noeviction`.
 * Told to the administrators and the coordinator, whether or not a meeting is
 * in progress; once while true, again after a while, closed when it stops.
 * A server of the test's own stands in, since no test can fill a volume or
 * Redis's memory.
 */
class ServerAlertsTest extends ApiTestCase
{
    private ServerHealth|false $server;

    protected function setUp(): void
    {
        parent::setUp();

        $this->server = false;
    }

    protected function tearDown(): void
    {
        $this->server = false;

        parent::tearDown();
    }

    /** A server whose space and Redis are what the test says. */
    private function aServer(?float $freeShare, bool $redisAcceptsWrites = true): void
    {
        $this->server = new class($freeShare, $redisAcceptsWrites) extends ServerHealth
        {
            public function __construct(private readonly ?float $share, private readonly bool $redis)
            {
            }

            public function space(): array
            {
                return ['free_bytes' => $this->share === null ? null : 1, 'total_bytes' => 1, 'free_share' => $this->share];
            }

            public function redisAcceptsWrites(): bool
            {
                return $this->redis;
            }
        };

        $this->app->instance(ServerHealth::class, $this->server);
    }

    private function told(string $type): \Illuminate\Database\Eloquent\Collection
    {
        return Notification::where('type', $type)->orderBy('id')->get();
    }

    public function test_a_server_with_little_space_is_told_to_the_administrators_and_the_coordinator_critical_when_nearly_full_and_closed_when_room_returns(): void
    {
        $admin = $this->actingAsRole('admin');
        $other = User::factory()->create(['name' => 'Second Administrator']);
        $other->roles()->attach(\App\Models\Role::where('slug', 'admin')->firstOrFail());
        $coordinator = User::factory()->create(['name' => 'The Coordinator']);
        $coordinator->roles()->attach(\App\Models\Role::where('slug', 'team-lead')->firstOrFail());
        $editor = $this->userWithRoles('editor');
        $switchedOff = User::factory()->create(['name' => 'Gone', 'is_active' => false]);
        $switchedOff->roles()->attach(\App\Models\Role::where('slug', 'admin')->firstOrFail());

        // Plenty of room: nothing is said, with no meeting in progress either
        $this->aServer(0.62);
        $this->assertSame(['told' => 0, 'closed' => 0], $this->app->make(\App\Services\AlertService::class)->evaluateServer());

        // Little room: a warning, once, to those who act on it
        $this->aServer(0.08);
        $count = $this->app->make(\App\Services\AlertService::class)->evaluateServer();

        $this->assertSame(3, $count['told']);
        $told = $this->told('nas_space');
        $this->assertSame([$admin->id, $other->id, $coordinator->id], $told->pluck('user_id')->sort()->values()->all(), 'the two administrators and the coordinator');
        $this->assertSame('warning', $told->first()->severity);
        $this->assertSame('Server space', $told->first()->title);
        $this->assertSame('The server has 8 % of the space on its footage volume left.', $told->first()->body);
        $this->assertSame(['server', 'free_share', 'key', 'alert'], array_keys($told->first()->data));
        $this->assertSame(0, Notification::where('user_id', $editor->id)->count() + Notification::where('user_id', $switchedOff->id)->count());

        // Still true a minute later: not told again
        $this->assertSame(0, $this->app->make(\App\Services\AlertService::class)->evaluateServer()['told']);

        // Nearly full: critical, told now as the level changed
        $this->aServer(0.04);
        $this->assertSame(3, $this->app->make(\App\Services\AlertService::class)->evaluateServer()['told']);
        $this->assertSame('critical', $this->told('nas_space')->last()->severity);
        $this->assertSame('The server has 4 % of the space on its footage volume left. Uploads pause when none is; nothing is refused until then.', $this->told('nas_space')->last()->body);

        // Room again: what was told is closed, so that it can be told again if it returns
        $this->aServer(0.5);
        $closed = $this->app->make(\App\Services\AlertService::class)->evaluateServer();

        $this->assertSame(0, $closed['told']);
        $this->assertSame(6, $closed['closed']);
        $this->assertSame(6, Notification::where('type', 'nas_space')->whereNotNull('data->closed_at')->count(), 'every row told is closed');
        $this->assertSame(0, Notification::where('type', 'nas_space')->whereNull('data->closed_at')->count());

        $this->aServer(0.08);
        $this->assertSame(3, $this->app->make(\App\Services\AlertService::class)->evaluateServer()['told'], 'told again when it returns');
    }

    public function test_redis_refusing_a_write_is_told_as_critical_to_the_administrators_and_the_coordinator_and_closed_when_it_takes_writes_again(): void
    {
        $this->actingAsRole('admin');
        $coordinator = User::factory()->create(['name' => 'The Coordinator']);
        $coordinator->roles()->attach(\App\Models\Role::where('slug', 'team-lead')->firstOrFail());

        $this->aServer(0.7, redisAcceptsWrites: false);
        $this->assertSame(2, $this->app->make(\App\Services\AlertService::class)->evaluateServer()['told']);

        $told = $this->told('redis_writes');

        $this->assertSame('critical', $told->first()->severity);
        $this->assertSame('Redis refuses writes', $told->first()->title);
        $this->assertStringStartsWith('Redis refuses a write. Nothing already queued is lost', $told->first()->body);
        $this->assertSame(0, $this->told('nas_space')->count(), 'space is fine and not spoken of');

        $this->aServer(0.7);
        $closed = $this->app->make(\App\Services\AlertService::class)->evaluateServer();

        $this->assertSame(0, $closed['told']);
        $this->assertSame(2, $closed['closed']);
    }

    public function test_the_clock_runs_the_servers_rules_too_and_the_board_reads_the_same_space(): void
    {
        $this->actingAsRole('admin');
        $this->aServer(0.03);

        $this->artisan('gate1:alerts')->expectsOutputToContain('Alerts told: 1.')->assertSuccessful();
        $this->assertSame(1, $this->told('nas_space')->count());

        // And where Redis is not in use, nothing is probed: there is nothing it could refuse
        $this->assertFalse($this->app->make(ServerHealth::class)->redisInUse());
        $this->assertTrue((new ServerHealth)->redisAcceptsWrites());
    }
}
