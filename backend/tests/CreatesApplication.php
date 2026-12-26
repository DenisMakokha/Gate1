<?php

namespace Tests;

use Illuminate\Contracts\Console\Kernel;
use Illuminate\Foundation\Application;

trait CreatesApplication
{
    /**
     * Creates the application.
     */
    public function createApplication(): Application
    {
        $app = require __DIR__.'/../bootstrap/app.php';

        // Laravel reads its environment from $_SERVER first, so a variable the
        // process already carries (from Docker or from CI) would win over the
        // values in phpunit.xml. The isolated test services are therefore set
        // here, before anything boots. TestCase::setUp checks that they took.
        foreach ([
            'CACHE_DRIVER' => 'array',
            'QUEUE_CONNECTION' => 'sync',
            'SESSION_DRIVER' => 'array',
            'MAIL_MAILER' => 'array',
            'DB_DATABASE' => TestCase::TEST_DATABASE,
        ] as $name => $value) {
            $_SERVER[$name] = $value;
            $_ENV[$name] = $value;
            putenv("{$name}={$value}");
        }

        $app->make(Kernel::class)->bootstrap();

        return $app;
    }
}
