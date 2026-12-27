<?php

namespace Tests\Feature\Auth;

use Tests\ApiTestCase;

/**
 * A request that comes without a token is refused, whatever it says about
 * itself. A client that leaves out "Accept: application/json" (a video tag, a
 * probe, a mistyped script) must still be told "not signed in", and must not
 * bring the server to an error.
 */
class UnauthenticatedAnswerTest extends ApiTestCase
{
    public function test_a_request_without_a_token_is_refused_in_json_whatever_headers_it_carried(): void
    {
        $this->put('/api/agent/clips/MED-TEST/upload')
            ->assertStatus(401)
            ->assertExactJson(['error' => 'Unauthenticated']);

        $this->get('/api/auth/me')
            ->assertStatus(401)
            ->assertExactJson(['error' => 'Unauthenticated']);
    }

    public function test_a_request_that_asks_for_json_is_refused_the_same_way(): void
    {
        $this->getJson('/api/auth/me')
            ->assertStatus(401)
            ->assertExactJson(['error' => 'Unauthenticated']);
    }
}
