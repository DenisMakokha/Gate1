<?php

namespace Tests\Feature\Settings;

use App\Support\TagForm;
use Tests\ApiTestCase;

/**
 * The form an editor fills for a clip is a setting (02, section 3): every device is told it,
 * an administrator can change it, and what cannot name a clip is refused.
 */
class TagFormSettingsTest extends ApiTestCase
{
    public function test_a_device_is_told_the_form_as_it_is_set(): void
    {
        $this->actingAsRole('editor');
        $agentId = $this->postJson('/api/agent/enrol', ['device_id' => 'G1-TAG-1', 'device_name' => 'Mary\'s Mac'])->assertCreated()->json('agent_id');

        $config = $this->getJson('/api/agent/device/config', $this->headers($agentId))->assertOk()->json('tag_form');

        $this->assertSame(TagForm::DEFAULT_REQUIRED, $config['required']);
        $this->assertSame(TagForm::DEFAULT_TEMPLATE, $config['filename_template']);
        $this->assertContains('asthma', array_column($config['conditions'], 'value'));
        $this->assertContains('nairobi', array_column($config['regions'], 'value'));
        $this->assertContains('duplicate', array_column($config['discard_reasons'], 'value'));
    }

    public function test_an_administrator_changes_the_form_and_every_device_hears_of_it(): void
    {
        $editor = $this->actingAsRole('editor');
        $agentId = $this->postJson('/api/agent/enrol', ['device_id' => 'G1-TAG-2'])->json('agent_id');
        $before = $this->getJson('/api/agent/device/config', $this->headers($agentId))->json();

        $this->actingAsRole('admin');
        $this->putJson('/api/settings', ['settings' => [
            ['key' => 'tag_form.required', 'value' => ['full_name' => true, 'age' => true, 'condition' => false, 'region' => false, 'consent' => false]],
            ['key' => 'tag_form.conditions', 'value' => [['value' => ' Flu ', 'label' => 'Influenza'], ['value' => 'Measles']]],
            ['key' => 'tag_form.filename_template', 'value' => ' {FULLNAME}_{AGE}_{CLIPTAG} '],
        ]])->assertOk();

        $this->actingAs($editor, 'api');
        $after = $this->getJson('/api/agent/device/config', $this->headers($agentId))->assertOk()->json();

        $this->assertNotSame($before['config_version'], $after['config_version'], 'The version changes with the form.');
        $this->assertSame(['full_name' => true, 'age' => true, 'condition' => false, 'region' => false, 'consent' => false], $after['tag_form']['required']);
        $this->assertSame([['value' => 'flu', 'label' => 'Influenza'], ['value' => 'measles', 'label' => 'measles']], $after['tag_form']['conditions']);
        $this->assertSame('{FULLNAME}_{AGE}_{CLIPTAG}', $after['tag_form']['filename_template']);
        $this->assertSame($before['policies'], $after['policies'], 'Nothing else moved.');
    }

    public function test_a_template_that_cannot_name_a_clip_is_refused_and_nothing_is_saved(): void
    {
        $this->actingAsRole('admin');

        $this->putJson('/api/settings', ['settings' => [
            ['key' => 'tag_form.regions', 'value' => [['value' => 'kajiado', 'label' => 'Kajiado']]],
            ['key' => 'tag_form.filename_template', 'value' => '{FULLNAME}_{AGE}'],
        ]])->assertStatus(422)->assertJsonPath('error', 'invalid_setting')->assertJsonPath('key', 'tag_form.filename_template');

        $form = TagForm::current()->config();
        $this->assertSame(TagForm::DEFAULT_TEMPLATE, $form['filename_template']);
        $this->assertNotContains('kajiado', array_column($form['regions'], 'value'), 'The keys saved with it were not saved either.');
    }

    public function test_a_list_without_values_is_refused(): void
    {
        $this->actingAsRole('admin');

        $this->putJson('/api/settings', ['settings' => [
            ['key' => 'tag_form.conditions', 'value' => [['label' => 'Asthma']]],
        ]])->assertStatus(422)->assertJsonPath('error', 'invalid_setting')->assertJsonPath('key', 'tag_form.conditions');

        $this->putJson('/api/settings', ['settings' => [
            ['key' => 'tag_form.required', 'value' => ['full_name' => true]],
        ]])->assertStatus(422)->assertJsonPath('key', 'tag_form.required');
    }

    public function test_a_setting_of_the_form_that_does_not_exist_is_refused(): void
    {
        $this->actingAsRole('admin');

        $this->putJson('/api/settings', ['settings' => [
            ['key' => 'tag_form.colours', 'value' => ['red']],
        ]])->assertStatus(422)->assertJsonPath('error', 'invalid_setting')->assertJsonPath('key', 'tag_form.colours');
    }

    private function headers(string $agentId): array
    {
        return ['X-Agent-Id' => $agentId];
    }
}
