<?php

namespace Tests\Feature\Auth;

use App\Models\User;
use Illuminate\Support\Facades\Artisan;
use Tests\ApiTestCase;

class AccountStateTest extends ApiTestCase
{
    public function test_a_token_stops_working_when_the_account_is_not_approved(): void
    {
        $editor = $this->actingAsRole('editor');

        $this->getJson('/api/auth/me')->assertOk();

        $editor->update(['approval_status' => 'pending']);

        $response = $this->getJson('/api/auth/me');

        $response->assertStatus(403);
        $this->assertSame('account_not_active', $response->json('error'));
        $this->assertStringContainsString('waiting for approval', $response->json('message'));
    }

    public function test_a_token_stops_working_when_the_account_is_switched_off(): void
    {
        $editor = $this->actingAsRole('editor');

        $editor->update(['is_active' => false]);

        $this->getJson('/api/events')
            ->assertStatus(403)
            ->assertJsonPath('error', 'account_not_active');
    }

    public function test_an_approved_active_account_is_not_affected(): void
    {
        $this->actingAsRole('editor');

        $this->getJson('/api/auth/me')->assertOk();
    }

    public function test_a_user_cannot_switch_their_own_account_off(): void
    {
        $editor = $this->actingAsRole('editor');

        $this->putJson("/api/users/{$editor->id}", [
            'name' => 'New Name',
            'is_active' => false,
        ])->assertOk();

        $editor->refresh();

        $this->assertSame('New Name', $editor->name);
        $this->assertTrue($editor->is_active);
    }

    public function test_an_administrator_can_switch_an_account_off(): void
    {
        $editor = $this->userWithRoles('editor');
        $this->actingAsRole('admin');

        $this->putJson("/api/users/{$editor->id}", ['is_active' => false])->assertOk();

        $this->assertFalse($editor->fresh()->is_active);
    }

    public function test_a_user_cannot_give_themselves_a_role(): void
    {
        $editor = $this->actingAsRole('editor');

        $this->putJson("/api/users/{$editor->id}", ['roles' => ['admin']])->assertOk();

        $this->assertFalse($editor->fresh()->isAdmin());
    }

    public function test_a_user_cannot_change_another_users_profile(): void
    {
        $other = User::factory()->create();
        $this->actingAsRole('editor');

        $this->putJson("/api/users/{$other->id}", ['name' => 'Changed'])
            ->assertStatus(403);

        $this->getJson("/api/users/{$other->id}")->assertStatus(403);
    }

    public function test_accounts_with_a_known_password_are_never_seeded_outside_a_developer_machine(): void
    {
        $this->app->detectEnvironment(fn () => 'production');

        Artisan::call('db:seed', ['--class' => \Database\Seeders\TestUserSeeder::class, '--force' => true]);

        $this->assertSame(0, User::count(), 'No test account was created.');
        $this->assertStringContainsString('skipped', Artisan::output());
    }

    public function test_seeding_on_a_real_server_creates_roles_but_no_accounts(): void
    {
        $this->app->detectEnvironment(fn () => 'production');

        Artisan::call('db:seed', ['--force' => true]);

        $this->assertDatabaseHas('roles', ['slug' => 'admin']);
        $this->assertSame(0, User::count());
        $this->assertStringContainsString('gate1:admin:create', Artisan::output());
    }
}
