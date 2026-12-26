<?php

namespace App\Console\Commands;

use App\Models\AuditLog;
use App\Models\Role;
use App\Models\User;
use Database\Seeders\RoleSeeder;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;

class CreateAdminUser extends Command
{
    protected $signature = 'gate1:admin:create
        {--name= : Full name of the administrator}
        {--email= : Email address used to sign in}
        {--password= : Password. A random one is generated and printed when omitted}';

    protected $description = 'Create an administrator account. Safe to run on a real server.';

    public function handle(): int
    {
        $name = trim((string) ($this->option('name') ?? $this->ask('Administrator name') ?? ''));
        $email = Str::lower(trim((string) ($this->option('email') ?? $this->ask('Email address') ?? '')));

        if ($name === '') {
            $this->error('A name is required.');

            return self::FAILURE;
        }

        if (filter_var($email, FILTER_VALIDATE_EMAIL) === false) {
            $this->error("'{$email}' is not a valid email address.");

            return self::FAILURE;
        }

        if (User::withTrashed()->where('email', $email)->exists()) {
            $this->error("A user with the email {$email} already exists. Nothing was changed.");
            $this->line('To restore access to an existing account, use the password reset on the sign-in page.');

            return self::FAILURE;
        }

        $generated = ! $this->option('password');
        $password = (string) ($this->option('password') ?? Str::password(length: 16, symbols: false));

        if (strlen($password) < 12) {
            $this->error('The password must have at least 12 characters.');

            return self::FAILURE;
        }

        if (Role::where('slug', 'admin')->doesntExist()) {
            $this->laravel->make(RoleSeeder::class)->run();
        }

        $user = User::create([
            'name' => $name,
            'email' => $email,
            'password' => Hash::make($password),
            'email_verified_at' => now(),
            'is_active' => true,
            'approval_status' => 'approved',
            'approved_at' => now(),
        ]);

        $user->roles()->attach(Role::where('slug', 'admin')->value('id'));

        AuditLog::log('user.admin_created', null, 'User', $user->id, null, [
            'email' => $user->email,
            'by' => 'gate1:admin:create',
        ]);

        $this->newLine();
        $this->info('Administrator created.');

        if ($generated) {
            $this->table(
                ['Email', 'Password'],
                [[$user->email, $password]],
            );
            $this->warn('This password is shown only once. Sign in and change it from your profile.');
        } else {
            $this->line("Email: {$user->email}");
        }

        return self::SUCCESS;
    }
}
