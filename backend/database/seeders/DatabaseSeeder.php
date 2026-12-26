<?php

namespace Database\Seeders;

use App\Models\Role;
use App\Models\User;
use Illuminate\Database\Seeder;

class DatabaseSeeder extends Seeder
{
    public function run(): void
    {
        $this->call([RoleSeeder::class]);

        // Accounts with a known password belong on a developer's machine only.
        if (app()->environment(['local', 'testing'])) {
            $this->call([TestUserSeeder::class]);

            return;
        }

        $adminRole = Role::where('slug', 'admin')->first();

        if (! $adminRole || User::whereHas('roles', fn ($q) => $q->where('slug', 'admin'))->doesntExist()) {
            $this->command?->warn('No administrator exists yet. Create one with: php artisan gate1:admin:create');
        }
    }
}
