<?php

namespace Database\Factories;

use App\Models\User;
use Illuminate\Database\Eloquent\Factories\Factory;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;

class UserFactory extends Factory
{
    protected $model = User::class;

    /** Hashed once per run so that signing in during tests stays fast. */
    protected static ?string $password;

    public function definition(): array
    {
        return [
            'name' => fake()->name(),
            'email' => fake()->unique()->safeEmail(),
            'email_verified_at' => now(),
            'password' => static::$password ??= Hash::make('password'),
            'remember_token' => Str::random(10),
            'is_active' => true,
            'approval_status' => 'approved',
        ];
    }

    /** Registered, waiting for an administrator's decision. */
    public function unapproved(): static
    {
        return $this->state(fn () => ['approval_status' => 'pending']);
    }

    /** Switched off by an administrator. */
    public function inactive(): static
    {
        return $this->state(fn () => ['is_active' => false]);
    }
}
