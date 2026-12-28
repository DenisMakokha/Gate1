<?php

namespace Tests\Feature\Auth;

use App\Models\AuditLog;
use App\Models\Role;
use App\Models\User;
use Tests\ApiTestCase;

/**
 * Signing out (06, S-6): the token is refused from then on, until it would have run out by
 * itself, and the signing-out is recorded.
 */
class LogoutTest extends ApiTestCase
{
    public function test_a_token_is_refused_once_its_owner_has_signed_out(): void
    {
        $this->actingAsRole('admin');
        $password = 'a-password-for-the-test';
        $user = User::factory()->create(['password' => bcrypt($password), 'is_active' => true]);
        $user->roles()->attach(Role::where('slug', 'admin')->firstOrFail());

        $token = $this->postJson('/api/auth/login', ['email' => $user->email, 'password' => $password])->assertOk()->json('token');

        $this->withHeader('Authorization', 'Bearer '.$token)->getJson('/api/auth/me')->assertOk();

        $this->withHeader('Authorization', 'Bearer '.$token)->postJson('/api/auth/logout')->assertOk();

        // The same token, a moment later: refused
        $this->withHeader('Authorization', 'Bearer '.$token)->getJson('/api/auth/me')->assertStatus(401);
        $this->withHeader('Authorization', 'Bearer '.$token)->getJson('/api/notifications')->assertStatus(401);
        $this->assertSame(1, AuditLog::where('action', 'user.logout')->count());
    }
}
