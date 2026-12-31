<?php

namespace Tests\Feature;

use App\Models\SystemSetting;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Schema;
use Tests\TestCase;

class HealthTest extends TestCase
{
    use RefreshDatabase;
    public function test_health_endpoint_is_public_and_reports_its_services(): void
    {
        $response = $this->getJson('/api/health');

        $response->assertOk()
            ->assertJsonPath('status', 'healthy')
            ->assertJsonPath('services.database', 'connected')
            ->assertJsonPath('services.cache', 'connected');
    }

    /** The welcome page shows the name the administrator gave this server; the app's own until one is set. */
    public function test_health_answers_the_servers_name(): void
    {
        $this->getJson('/api/health')->assertOk()->assertJsonPath('name', config('app.name'));

        SystemSetting::set('app_name', ' Nairobi Meeting 2027 ', 'string', 'general');

        $this->getJson('/api/health')->assertOk()->assertJsonPath('name', 'Nairobi Meeting 2027');
    }

    /** A new server is waited on by this answer before its migrations have run: it must stand without the settings table */
    public function test_health_answers_before_the_settings_table_exists(): void
    {
        // Rolled back with the test, like every change of it
        Schema::dropIfExists('system_settings');
        Cache::forget('system_settings');

        $this->getJson('/api/health')->assertOk()
            ->assertJsonPath('status', 'healthy')
            ->assertJsonPath('name', config('app.name'));
    }
}
