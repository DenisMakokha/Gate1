<?php

namespace Tests\Feature\Auth;

use App\Models\User;
use Illuminate\Support\Facades\Hash;
use Tests\ApiTestCase;

class LoginTest extends ApiTestCase
{
    public function test_a_user_with_the_right_credentials_receives_a_token(): void
    {
        $user = User::factory()->create([
            'email' => 'jane@example.com',
            'password' => Hash::make('correct-password'),
        ]);

        $response = $this->postJson('/api/auth/login', [
            'email' => 'jane@example.com',
            'password' => 'correct-password',
        ]);

        $response->assertOk()
            ->assertJsonPath('status', 'success')
            ->assertJsonPath('user.id', $user->id)
            ->assertJsonStructure(['authorization' => ['token', 'type', 'expires_in']]);
    }

    public function test_an_unknown_email_is_refused(): void
    {
        $this->postJson('/api/auth/login', [
            'email' => 'nobody@example.com',
            'password' => 'correct-password',
        ])->assertStatus(422);
    }

    public function test_a_wrong_password_is_refused(): void
    {
        User::factory()->create([
            'email' => 'jane@example.com',
            'password' => Hash::make('correct-password'),
        ]);

        $response = $this->postJson('/api/auth/login', [
            'email' => 'jane@example.com',
            'password' => 'wrong-password',
        ]);

        $response->assertStatus(422);
        $this->assertArrayNotHasKey('authorization', $response->json());
    }

    public function test_a_deactivated_account_cannot_sign_in(): void
    {
        User::factory()->inactive()->create([
            'email' => 'jane@example.com',
            'password' => Hash::make('correct-password'),
        ]);

        $this->postJson('/api/auth/login', [
            'email' => 'jane@example.com',
            'password' => 'correct-password',
        ])->assertStatus(422);
    }

    public function test_the_email_is_matched_without_regard_to_capital_letters(): void
    {
        User::factory()->create([
            'email' => 'jane@example.com',
            'password' => Hash::make('correct-password'),
        ]);

        $this->postJson('/api/auth/login', [
            'email' => 'Jane@Example.com',
            'password' => 'correct-password',
        ])->assertOk();
    }

    public function test_an_account_waiting_for_approval_cannot_sign_in_and_is_told_so(): void
    {
        User::factory()->unapproved()->create([
            'email' => 'jane@example.com',
            'password' => Hash::make('correct-password'),
        ]);

        $response = $this->postJson('/api/auth/login', [
            'email' => 'jane@example.com',
            'password' => 'correct-password',
        ]);

        $response->assertStatus(422);
        $this->assertStringContainsString('waiting for approval', $response->json('errors.email.0'));
    }

    public function test_a_rejected_registration_cannot_sign_in(): void
    {
        User::factory()->create([
            'email' => 'jane@example.com',
            'password' => Hash::make('correct-password'),
            'approval_status' => 'rejected',
        ]);

        $response = $this->postJson('/api/auth/login', [
            'email' => 'jane@example.com',
            'password' => 'correct-password',
        ]);

        $response->assertStatus(422);
        $this->assertStringContainsString('was not approved', $response->json('errors.email.0'));
    }

    public function test_a_suspended_account_cannot_sign_in(): void
    {
        User::factory()->create([
            'email' => 'jane@example.com',
            'password' => Hash::make('correct-password'),
            'approval_status' => 'suspended',
        ]);

        $response = $this->postJson('/api/auth/login', [
            'email' => 'jane@example.com',
            'password' => 'correct-password',
        ]);

        $response->assertStatus(422);
        $this->assertStringContainsString('deactivated', $response->json('errors.email.0'));
    }

    public function test_signing_in_is_limited_to_five_attempts_a_minute_per_account(): void
    {
        User::factory()->create([
            'email' => 'jane@example.com',
            'password' => Hash::make('correct-password'),
        ]);

        foreach (range(1, 5) as $attempt) {
            $this->postJson('/api/auth/login', [
                'email' => 'jane@example.com',
                'password' => 'wrong-password',
            ])->assertStatus(422);
        }

        $this->postJson('/api/auth/login', [
            'email' => 'jane@example.com',
            'password' => 'wrong-password',
        ])->assertStatus(429);
    }
}
