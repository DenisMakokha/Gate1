<?php

namespace Tests\Feature\Auth;

use App\Models\AuditLog;
use App\Models\User;
use Illuminate\Testing\TestResponse;
use Tests\ApiTestCase;

/**
 * A token runs out after an hour. The agent and the dashboard exchange it for
 * a new one here instead of stopping their work or signing the person out.
 */
class TokenRefreshTest extends ApiTestCase
{
    public function test_a_token_is_replaced_and_the_old_one_stops_working(): void
    {
        $old = $this->tokenFor($this->userWithRoles('editor'));

        $response = $this->signedInAs($old)->postJson('/api/auth/refresh');

        $response->assertOk()
            ->assertJsonPath('status', 'success')
            ->assertJsonPath('authorization.type', 'bearer')
            ->assertJsonPath('authorization.expires_in', config('jwt.ttl') * 60);

        $new = $response->json('authorization.token');
        $this->assertNotSame($old, $new);

        $this->signedInAs($new)->getJson('/api/auth/me')->assertOk();
        $this->signedInAs($old)->getJson('/api/auth/me')->assertStatus(401);
        $this->signedInAs($old)->postJson('/api/auth/refresh')->assertStatus(401);
    }

    public function test_a_token_that_has_run_out_can_still_be_replaced(): void
    {
        $user = $this->userWithRoles('editor');
        $expired = $this->tokenFor($user);

        // One minute past the hour that every token lasts
        $this->travel(61)->minutes();

        // It no longer opens anything by itself
        $this->signedInAs($expired)->getJson('/api/auth/me')->assertStatus(401);

        // But it can still be exchanged for a new one
        $new = $this->signedInAs($expired)->postJson('/api/auth/refresh')
            ->assertOk()
            ->json('authorization.token');

        $this->signedInAs($new)->getJson('/api/auth/me')->assertOk()->assertJsonPath('user.id', $user->id);
    }

    public function test_a_token_past_two_weeks_cannot_be_replaced(): void
    {
        $user = $this->userWithRoles('editor');
        $stale = $this->tokenFor($user);

        // Two weeks and a minute later
        $this->travel(14 * 24 * 60 + 61)->minutes();

        $this->signedInAs($stale)->postJson('/api/auth/refresh')
            ->assertStatus(401)
            ->assertJsonPath('error', 'token_unusable')
            ->assertJsonPath('message', 'Your sign-in has ended. Sign in again.');
    }

    public function test_a_replacement_can_itself_be_replaced(): void
    {
        $token = $this->tokenFor($this->userWithRoles('editor'));

        for ($i = 0; $i < 3; $i++) {
            $token = $this->signedInAs($token)->postJson('/api/auth/refresh')
                ->assertOk()
                ->json('authorization.token');
        }

        $this->signedInAs($token)->getJson('/api/auth/me')->assertOk();
    }

    public function test_a_deactivated_account_cannot_renew_its_sign_in(): void
    {
        $user = User::factory()->inactive()->create();
        $token = $this->tokenFor($user);

        $this->signedInAs($token)->postJson('/api/auth/refresh')
            ->assertStatus(403)
            ->assertJsonPath('error', 'account_not_active')
            ->assertJsonPath('message', 'Your account has been deactivated.');

        $this->assertSame(1, AuditLog::where('action', 'user.token_refresh_refused')->count());
    }

    public function test_renewing_without_a_token_is_refused(): void
    {
        $this->postJson('/api/auth/refresh')
            ->assertStatus(401)
            ->assertJsonPath('error', 'token_unusable');
    }

    private function tokenFor(User $user): string
    {
        return auth('api')->login($user);
    }

    /**
     * Send the next requests with this token. On a real server every request
     * starts with clean sign-in state; in a test the same objects serve all
     * requests, so they are reset here.
     */
    private function signedInAs(string $token): static
    {
        auth('api')->unsetToken();
        $this->app['auth']->forgetGuards();

        return $this->withToken($token);
    }
}
