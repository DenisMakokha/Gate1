<?php

namespace Tests\Feature\Auth;

use Tests\ApiTestCase;

/**
 * Every email address is checked with a rule that takes no line break and no
 * address over the length mails carry (06, S-20). The framework's email rule in
 * use (Laravel 10) lets a line break through (GHSA-5vg9-5847-vvmq, fixed in
 * Laravel 12 only), and a break in an address can add to a mail sent to it what
 * nobody wrote. The places an address is taken, each one.
 */
class EmailRuleTest extends ApiTestCase
{
    private const WITH_BREAK = "editor@example.com\r\nBcc: someone@else.example";

    private const TOO_LONG = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa@example.com';

    public function test_an_address_with_a_line_break_or_too_long_is_refused_wherever_one_is_taken(): void
    {
        $admin = $this->actingAsRole('admin');

        foreach ([self::WITH_BREAK, self::TOO_LONG] as $address) {
            // Signing in
            $this->postJson('/api/auth/login', ['email' => $address, 'password' => 'not-the-password'])->assertStatus(422)->assertJsonValidationErrors('email');

            // Asking for a password reset
            $this->postJson('/api/auth/forgot-password', ['email' => $address])->assertStatus(422)->assertJsonValidationErrors('email');

            // An administrator adding an account, or many at once
            $this->postJson('/api/users', ['name' => 'Some One', 'email' => $address, 'password' => 'a-password-1', 'roles' => ['editor']])->assertStatus(422)->assertJsonValidationErrors('email');
            $this->postJson('/api/users/bulk-import', ['users' => [['name' => 'Some One', 'email' => $address]], 'role' => 'editor'])->assertStatus(422)->assertJsonValidationErrors('users.0.email');

            // Anyone changing the address on an account
            $this->actingAs($admin, 'api')->putJson("/api/users/{$admin->id}", ['email' => $address])->assertStatus(422)->assertJsonValidationErrors('email');
        }

        $this->assertSame($admin->email, $admin->fresh()->email, 'Nothing of it was kept.');

        // The message is the one the email rule gives
        $this->assertSame('The email must be a valid email address.', $this->postJson('/api/auth/login', ['email' => self::WITH_BREAK, 'password' => 'x'])->json('errors.email.0'));
    }

    public function test_a_good_address_is_taken_as_before(): void
    {
        $admin = $this->actingAsRole('admin');

        $this->postJson('/api/auth/login', ['email' => $admin->email, 'password' => 'not-the-password'])->assertStatus(422)->assertJsonPath('errors.email.0', 'The provided credentials are incorrect.');
        $this->postJson('/api/auth/forgot-password', ['email' => 'nobody@example.com'])->assertOk();
    }
}
