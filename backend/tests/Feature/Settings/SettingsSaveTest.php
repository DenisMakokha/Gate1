<?php

namespace Tests\Feature\Settings;

use App\Models\AuditLog;
use App\Models\SystemSetting;
use Tests\ApiTestCase;

/**
 * A save of settings through the one route every page uses for them (03, the settings routes):
 * `PUT /settings` with keys and values. Until 31 December 2026 a key the server does not have
 * was skipped in silence, and the save still answered 200 and wrote a record naming it, so the
 * record said a change that never happened; only the tag form's own keys were refused.
 */
class SettingsSaveTest extends ApiTestCase
{
    public function test_a_setting_the_server_does_not_have_is_refused_and_nothing_is_saved_or_recorded(): void
    {
        $this->actingAsRole('admin');
        $before = SystemSetting::orderBy('key')->get()->map(fn ($one) => [$one->key, $one->value])->all();

        $this->putJson('/api/settings', ['settings' => [['key' => 'devices.ask_first', 'value' => true]]])
            ->assertStatus(422)
            ->assertJsonPath('error', 'invalid_setting')
            ->assertJsonPath('key', 'devices.ask_first')
            ->assertJsonPath('message', 'There is no setting named devices.ask_first.');

        // A setting the server has, beside one it does not: nothing of the save is taken
        $this->putJson('/api/settings', ['settings' => [
            ['key' => 'devices.auto_approve', 'value' => false],
            ['key' => 'nope', 'value' => 1],
        ]])->assertStatus(422)->assertJsonPath('key', 'nope');

        $this->assertEquals($before, SystemSetting::orderBy('key')->get()->map(fn ($one) => [$one->key, $one->value])->all());
        $this->assertSame(0, SystemSetting::where('key', 'devices.ask_first')->count());
        $this->assertSame(0, AuditLog::where('action', 'settings.update')->count());
    }

    public function test_a_save_of_settings_the_server_has_is_taken_whole_and_recorded_by_their_keys(): void
    {
        $this->actingAsRole('admin');

        $this->putJson('/api/settings', ['settings' => [
            ['key' => 'devices.auto_approve', 'value' => false],
            ['key' => 'clear_card.enabled', 'value' => false],
        ]])->assertOk()->assertExactJson(['message' => 'Settings updated successfully']);

        $this->assertFalse(SystemSetting::get('devices.auto_approve', true));
        $this->assertFalse(SystemSetting::get('clear_card.enabled', true));

        $record = AuditLog::where('action', 'settings.update')->first();

        $this->assertSame(['devices.auto_approve', 'clear_card.enabled'], $record->new_values['keys']);
    }
}
