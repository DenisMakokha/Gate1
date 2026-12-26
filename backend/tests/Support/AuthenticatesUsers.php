<?php

namespace Tests\Support;

use App\Models\Role;
use App\Models\User;
use Database\Seeders\RoleSeeder;

/**
 * Signs in test users by role, so a test reads like the rule it proves.
 */
trait AuthenticatesUsers
{
    /** Creates a user holding the given roles. Roles are seeded on demand. */
    protected function userWithRoles(string ...$roles): User
    {
        $this->ensureRolesExist();

        $user = User::factory()->create();

        foreach ($roles as $role) {
            $roleModel = Role::where('slug', $role)->first();
            $this->assertNotNull($roleModel, "Unknown role '{$role}'.");

            $user->roles()->attach($roleModel);
        }

        return $user;
    }

    /** Same as userWithRoles, and makes the user the one the request is sent as. */
    protected function actingAsRole(string ...$roles): User
    {
        $user = $this->userWithRoles(...$roles);

        $this->actingAs($user, 'api');

        return $user;
    }

    protected function ensureRolesExist(): void
    {
        if (Role::count() === 0) {
            $this->seed(RoleSeeder::class);
        }
    }
}
