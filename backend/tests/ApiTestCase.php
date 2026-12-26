<?php

namespace Tests;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\Support\AuthenticatesUsers;

/**
 * Base class for tests that hit the database through the API.
 */
abstract class ApiTestCase extends TestCase
{
    use AuthenticatesUsers, RefreshDatabase;
}
