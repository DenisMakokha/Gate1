<?php

namespace Tests\Feature\Settings;

use App\Models\AuditLog;
use App\Models\SystemSetting;
use App\Support\Settings;
use Tests\ApiTestCase;

/**
 * Every setting the server keeps is in one place (App\Support\Settings) and a save goes through it:
 * a page reads what each setting is (its kind, what it may be, whether a device is told when it
 * changes, its default until an administrator sets it), and a value that cannot be kept is refused
 * in words before anything is saved, naming the rule and its numbers. Until 31 December 2026 four
 * settings the server reads had no row at all, any value was kept for a number or a switch, and the
 * clearing of cards moved from the cards to the devices whenever its own switch was used.
 */
class SettingsRegistryTest extends ApiTestCase
{
    public function test_every_setting_is_answered_with_what_it_is(): void
    {
        $this->actingAsRole('admin');

        $answer = collect($this->getJson('/api/settings')->assertOk()->json())->keyBy('key');

        $this->assertSame(array_keys(Settings::all()), $answer->keys()->all(), 'Every setting, in the registry\'s order, and nothing else.');
        $this->assertSame('number', $answer['upload.slots']['kind']);
        $this->assertTrue($answer['upload.slots']['devices']);
        $this->assertSame([1, 64], [$answer['upload.slots']['min'], $answer['upload.slots']['max']]);
        $this->assertSame('switch', $answer['proxy.enabled']['kind']);
        $this->assertFalse($answer['proxy.enabled']['devices'], 'The previews are the server\'s own work.');

        // A setting the server reads without a row yet is answered with its default, and said so
        foreach (['cleanup.enabled' => false, 'cleanup.trash_after_days' => 3, 'cleanup.purge_after_days' => 7, 'cleanup.unkept' => true, 'retention.archive_after_days' => 30] as $key => $default) {
            $this->assertSame($default, $answer[$key]['value'], $key);
            $this->assertFalse($answer[$key]['is_set'], $key);
        }

        // A switch reads as true or false and a list as a list, whatever the table keeps
        $this->assertTrue($answer['devices.auto_approve']['value']);
        $this->assertSame(['mp4', 'mov', 'mts', 'm2ts', 'mxf', 'avi'], $answer['ingest.extensions']['value']);
        $this->assertSame(Settings::PRESETS, $answer['proxy.preset']['choices']);
        $this->assertSame(Settings::BROADCAST_FIELDS, $answer['broadcast.visible_fields']['fields']);
        $this->assertTrue($answer['firebase_server_key']['retired'], 'Read by nothing since the first build.');
        $this->assertSame('••••••••', $answer['smtp_password']['value'] === '' ? '••••••••' : $answer['smtp_password']['value']);

        // By a group: that group alone, with the tag form's own kind
        $devices = $this->getJson('/api/settings?group=devices')->assertOk()->json();

        $this->assertSame(['devices.auto_approve'], array_column($devices, 'key'));
        $this->getJson('/api/settings?group=tag_form')->assertOk()->assertJsonPath('0.kind', 'tag_form');
        $this->assertCount(6, $this->getJson('/api/settings?group=tag_form')->json());

        // A row of no setting the server reads (an earlier build's) is answered as it is, and retired
        SystemSetting::set('earlier_build.thing', 'x', 'string', 'general');

        $old = collect($this->getJson('/api/settings')->json())->firstWhere('key', 'earlier_build.thing');

        $this->assertTrue($old['retired']);
        $this->assertSame('x', $old['value']);
    }

    public function test_a_value_that_cannot_be_kept_is_refused_in_words_with_its_rule_and_nothing_is_saved(): void
    {
        $this->actingAsRole('admin');
        $before = SystemSetting::orderBy('key')->get()->map(fn ($one) => [$one->key, $one->value])->all();

        $refused = fn (string $key, mixed $value, string $rule, array $with = []) => $this->putJson('/api/settings', ['settings' => [['key' => $key, 'value' => $value]]])
            ->assertStatus(422)->assertJsonPath('error', 'invalid_setting')->assertJsonPath('key', $key)->assertJsonPath('rule', $rule);

        $refused('upload.slots', 100, 'range', ['min' => 1, 'max' => 64])->assertJsonPath('min', 1)->assertJsonPath('max', 64);
        $refused('upload.slots', 2.5, 'range');
        $refused('upload.slots', 'many', 'range');
        $refused('upload.per_editor_mb_s', -1, 'range');
        $refused('proxy.enabled', 'maybe', 'switch');
        $refused('closeout.block_close', 2, 'switch');
        $refused('oversight.close_warning_time', '25:00', 'time');
        $refused('oversight.close_warning_time', 'evening', 'time');
        $refused('backup.round_times', '13:00,9 pm', 'time');
        $refused('backup.round_times', '', 'time');
        $refused('proxy.preset', 'turbo', 'choice');
        $refused('smtp_encryption', 'starttls', 'choice');
        $refused('broadcast.visible_fields', ['full_name', 'shoe_size'], 'fields');
        $refused('ingest.extensions', ' , , ', 'list');
        $refused('app_name', str_repeat('a', 101), 'text');
        $refused('cleanup.trash_after_days', 400, 'range');
        $refused('retention.archive_after_days', 3, 'range');
        $refused('tag_form.filename_template', 'NO TAG', 'tag_form');

        // A bad value beside good ones: nothing of the save is taken, and no record is written
        $this->putJson('/api/settings', ['settings' => [
            ['key' => 'upload.slots', 'value' => 6],
            ['key' => 'proxy.preset', 'value' => 'turbo'],
        ]])->assertStatus(422)->assertJsonPath('key', 'proxy.preset');

        $this->assertEquals($before, SystemSetting::orderBy('key')->get()->map(fn ($one) => [$one->key, $one->value])->all());
        $this->assertSame(0, AuditLog::where('action', 'settings.update')->count());
    }

    public function test_a_save_keeps_the_value_as_the_server_reads_it_and_a_row_is_born_where_the_registry_puts_it(): void
    {
        $this->actingAsRole('admin');

        $this->putJson('/api/settings', ['settings' => [
            ['key' => 'upload.slots', 'value' => '6'],
            ['key' => 'ingest.extensions', 'value' => 'MP4, mov ,MOV. , avi'],
            ['key' => 'ingest.sidecars', 'value' => ['JPG', 'wav', 'jpg']],
            ['key' => 'oversight.close_warning_time', 'value' => '9:30'],
            ['key' => 'backup.round_times', 'value' => ['13:00', '09:00', '13:00']],
            ['key' => 'cleanup.trash_after_days', 'value' => '5'],
            ['key' => 'cleanup.enabled', 'value' => true],
            ['key' => 'retention.archive_after_days', 'value' => '45'],
            ['key' => 'proxy.preset', 'value' => 'fast'],
            ['key' => 'broadcast.visible_fields', 'value' => ['clip_tag', 'full_name']],
            ['key' => 'smtp_password', 'value' => '••••••••'],
        ]])->assertOk();

        $this->assertSame(6, SystemSetting::get('upload.slots'));
        $this->assertSame(['mp4', 'mov', 'avi'], SystemSetting::get('ingest.extensions'), 'Lower case, without dots, each once, in the order typed.');
        $this->assertSame(['jpg', 'wav'], SystemSetting::get('ingest.sidecars'));
        $this->assertSame('09:30', SystemSetting::get('oversight.close_warning_time'));
        $this->assertSame('13:00,09:00', SystemSetting::get('backup.round_times'));
        $this->assertSame(5, SystemSetting::get('cleanup.trash_after_days'));
        $this->assertTrue(SystemSetting::get('cleanup.enabled'));
        $this->assertSame(45, SystemSetting::get('retention.archive_after_days'));
        $this->assertSame('fast', SystemSetting::get('proxy.preset'));
        $this->assertSame(['clip_tag', 'full_name'], SystemSetting::get('broadcast.visible_fields'));

        // Rows that did not exist are born in the group and type the registry gives them
        $born = fn (string $key) => SystemSetting::where('key', $key)->first();

        $this->assertSame(['cleanup', 'integer'], [$born('cleanup.trash_after_days')->group, $born('cleanup.trash_after_days')->type]);
        $this->assertSame(['cleanup', 'boolean'], [$born('cleanup.enabled')->group, $born('cleanup.enabled')->type]);
        $this->assertSame(['retention', 'integer'], [$born('retention.archive_after_days')->group, $born('retention.archive_after_days')->type]);

        // A secret shown masked is left as it was
        $this->assertEmpty(SystemSetting::get('smtp_password'));

        $this->assertSame(1, AuditLog::where('action', 'settings.update')->count());
    }

    public function test_the_clearing_of_cards_stays_among_the_cards_whatever_switch_saves_it(): void
    {
        $this->actingAsRole('admin');

        $this->putJson('/api/settings/clear-card', ['enabled' => false])->assertOk()->assertJsonPath('enabled', false);
        $this->assertSame('cards', SystemSetting::where('key', 'clear_card.enabled')->value('group'));

        $this->putJson('/api/settings/clear-card', ['enabled' => true])->assertOk();
        $this->putJson('/api/settings', ['settings' => [['key' => 'clear_card.enabled', 'value' => false]]])->assertOk();
        $this->assertSame('cards', SystemSetting::where('key', 'clear_card.enabled')->value('group'));
    }

    public function test_a_device_is_told_of_exactly_the_settings_the_registry_says_it_is(): void
    {
        // An administrator's own device, so that the saves and the device's config are the same account's
        $this->actingAsRole('admin');
        $agentId = $this->postJson('/api/agent/enrol', [
            'device_id' => '9f2c1a7e-DEVICE-ONE', 'device_name' => 'DESKTOP-A17', 'os' => 'windows', 'os_version' => '11 23H2',
            'app_version' => '3.0.0', 'working_root' => 'D:/Gate1', 'disk_type' => 'ssd', 'encryption_enabled' => true,
        ])->assertCreated()->json('agent_id');

        $version = fn () => $this->getJson('/api/agent/device/config', ['X-Agent-Id' => $agentId])->assertOk()->json('config_version');
        $told = 0;

        foreach (Settings::all() as $key => $definition) {
            $kept = SystemSetting::get($key);
            $other = $this->anotherValue($definition, $kept);

            if ($other === null) {
                continue;
            }

            $before = $version();
            $saved = $this->putJson('/api/settings', ['settings' => [['key' => $key, 'value' => $other]]]);
            $this->assertSame(200, $saved->status(), "{$key}: ".$saved->getContent());
            $changed = $version() !== $before;

            $this->assertSame($definition['devices'], $changed, "{$key}: told ".($definition['devices'] ? 'at the next check-in' : 'never'));
            $told += $definition['devices'] ? 1 : 0;

            // Back as it was, for the next one
            $restored = $this->putJson('/api/settings', ['settings' => [['key' => $key, 'value' => $kept ?? Settings::defaultOf($definition)]]]);
            $this->assertSame(200, $restored->status(), "{$key}, back as it was: ".$restored->getContent());
        }

        $this->assertGreaterThan(8, $told, 'The uploads, what a device takes in, how long it may be silent, the clearing of cards and the tag form.');
    }

    /** A value a save will keep, other than the one kept now (null when none is worth the trouble) */
    private function anotherValue(array $definition, mixed $kept): mixed
    {
        return match ($definition['kind']) {
            'number' => $kept === $definition['min'] ? $definition['max'] : $definition['min'],
            'switch' => ! $kept,
            'text' => 'Another '.$kept,
            'secret' => 'another-secret',
            'time' => $kept === '09:15' ? '10:45' : '09:15',
            'times' => '08:00,20:00',
            'word_list' => array_merge((array) $kept, ['mkv']),
            'choice' => $definition['choices'][0] === $kept ? $definition['choices'][1] : $definition['choices'][0],
            'fields' => array_values(array_diff((array) $kept, ['age'])),
            'tag_form' => $this->anotherTagFormValue($kept),
            default => null,
        };
    }

    private function anotherTagFormValue(mixed $kept): mixed
    {
        if (is_array($kept) && isset($kept[0]['value'])) {
            return array_merge($kept, [['value' => 'zz-extra', 'label' => 'A value of the test']]);
        }

        if (is_array($kept) && is_array($kept['full_name'] ?? null)) {
            return ['condition' => ['kind' => 'chosen', 'label' => 'Condition']] + $kept;
        }

        if (is_array($kept) && isset($kept['age'])) {
            return ['full_name' => true, 'age' => false, 'condition' => false, 'region' => false, 'consent' => false];
        }

        return '{CLIPTAG}_{FULLNAME}';
    }
}
