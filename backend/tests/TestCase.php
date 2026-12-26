<?php

namespace Tests;

use Illuminate\Foundation\Testing\TestCase as BaseTestCase;

abstract class TestCase extends BaseTestCase
{
    use CreatesApplication;

    /** Tests refuse to run on any other database. */
    public const TEST_DATABASE = 'gate1_test';

    protected function setUp(): void
    {
        parent::setUp();

        $this->assertTestServicesAreIsolated();
        $this->assertDatabaseIsReservedForTests();
    }

    /**
     * A test that reaches a real cache, queue, session store or mail server
     * shares state with other tests and with the developer's machine.
     */
    protected function assertTestServicesAreIsolated(): void
    {
        $this->assertSame('array', config('cache.default'), 'Tests must use the in-memory cache.');
        $this->assertSame('sync', config('queue.default'), 'Tests must run jobs synchronously.');
        $this->assertSame('array', config('session.driver'), 'Tests must use the in-memory session store.');
        // This project sends mail through its own service and has no Laravel mail configuration.
        $this->assertContains(config('mail.default'), [null, 'array', 'log'], true, 'Tests must not send mail.');
    }

    /**
     * The suite wipes databases. Refuse to start unless the default
     * connection points at the database reserved for tests.
     */
    protected function assertDatabaseIsReservedForTests(): void
    {
        $connection = (string) config('database.default');
        $database = (string) config("database.connections.{$connection}.database");

        $this->assertNotEmpty(
            $database,
            "The '{$connection}' connection has no database name. Tests will not run."
        );
        $this->assertSame(
            self::TEST_DATABASE,
            $database,
            "Tests only run against the '" . self::TEST_DATABASE . "' database, not '{$database}'."
        );
    }
}
