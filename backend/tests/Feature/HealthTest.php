<?php

namespace Tests\Feature;

use App\Models\SystemSetting;
use Tests\TestCase;

class HealthTest extends TestCase
{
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
}
