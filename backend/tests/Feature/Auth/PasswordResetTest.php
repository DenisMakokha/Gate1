<?php

namespace Tests\Feature\Auth;

use App\Models\User;
use App\Services\EmailService;
use Illuminate\Support\Facades\Hash;
use Tests\ApiTestCase;

class PasswordResetTest extends ApiTestCase
{
    public function test_the_reset_token_is_never_part_of_the_response(): void
    {
        User::factory()->create(['email' => 'jane@example.com']);
        $sentUrl = null;

        $this->partialMock(EmailService::class)
            ->shouldReceive('sendPasswordReset')
            ->once()
            ->andReturnUsing(function (string $email, string $name, string $url) use (&$sentUrl) {
                $sentUrl = $url;

                return true;
            });

        $response = $this->postJson('/api/auth/forgot-password', ['email' => 'jane@example.com']);

        $response->assertOk();
        $this->assertArrayNotHasKey('token', $response->json());

        parse_str((string) parse_url((string) $sentUrl, PHP_URL_QUERY), $query);
        $this->assertSame(64, strlen($query['token'] ?? ''), 'A 64-character token travels in the email link.');
    }

    public function test_an_unknown_email_gets_the_same_answer_as_a_known_one(): void
    {
        User::factory()->create(['email' => 'jane@example.com']);

        $this->partialMock(EmailService::class)->shouldReceive('sendPasswordReset')->once()->andReturnTrue();

        $known = $this->postJson('/api/auth/forgot-password', ['email' => 'jane@example.com']);

        // Only the registered address received an email; both answers are identical
        $unknown = $this->postJson('/api/auth/forgot-password', ['email' => 'nobody@example.com']);

        $known->assertOk()->assertExactJson([
            'message' => 'If an account exists for that email, password reset instructions have been sent to it.',
            // A fact about the server alone, the same for a known address and an unknown one
            'mail_set' => false,
        ]);
        $this->assertSame($known->json(), $unknown->json());
    }

    public function test_the_email_is_found_without_regard_to_capital_letters(): void
    {
        User::factory()->create(['email' => 'jane@example.com']);

        $this->partialMock(EmailService::class)
            ->shouldReceive('sendPasswordReset')
            ->once()
            ->with('jane@example.com', \Mockery::any(), \Mockery::any())
            ->andReturnTrue();

        $this->postJson('/api/auth/forgot-password', ['email' => 'Jane@Example.com'])->assertOk();
    }

    public function test_a_token_from_the_email_resets_the_password_once(): void
    {
        $user = User::factory()->create([
            'email' => 'jane@example.com',
            'password' => Hash::make('old-password'),
        ]);
        $sentUrl = null;

        $this->partialMock(EmailService::class)
            ->shouldReceive('sendPasswordReset')
            ->once()
            ->andReturnUsing(function (string $email, string $name, string $url) use (&$sentUrl) {
                $sentUrl = $url;

                return true;
            });

        $this->postJson('/api/auth/forgot-password', ['email' => 'jane@example.com'])->assertOk();

        parse_str((string) parse_url((string) $sentUrl, PHP_URL_QUERY), $query);
        $token = $query['token'];

        $this->postJson('/api/auth/reset-password', [
            'token' => $token,
            'password' => 'new-password',
            'password_confirmation' => 'new-password',
        ])->assertOk();

        $this->assertTrue(Hash::check('new-password', $user->fresh()->password));

        // The same token does not work a second time
        $this->postJson('/api/auth/reset-password', [
            'token' => $token,
            'password' => 'another-password',
            'password_confirmation' => 'another-password',
        ])->assertStatus(422);

        $this->assertTrue(Hash::check('new-password', $user->fresh()->password));
    }

    public function test_a_made_up_token_is_refused(): void
    {
        $user = User::factory()->create(['password' => Hash::make('old-password')]);

        $this->postJson('/api/auth/reset-password', [
            'token' => str_repeat('a', 64),
            'password' => 'new-password',
            'password_confirmation' => 'new-password',
        ])->assertStatus(422);

        $this->assertTrue(Hash::check('old-password', $user->fresh()->password));
    }

    public function test_the_account_is_not_revealed_by_the_validation_message(): void
    {
        $response = $this->postJson('/api/auth/forgot-password', ['email' => 'nobody@example.com']);

        $response->assertOk();
        $this->assertArrayNotHasKey('errors', $response->json());
    }
}
