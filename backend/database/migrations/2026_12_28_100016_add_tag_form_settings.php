<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * The form an editor fills for a clip, as an administrator can change it (02, section 3):
 * which fields are required, the lists two of them take their value from, the reasons a clip
 * may be set aside for, and the template a clip's name is made from. Each has a default in
 * TagForm as well, so a missing row never stops anything. The lists are a start to be
 * replaced with the meeting's own.
 */
return new class extends Migration
{
    private const OPTIONS = [
        ['value' => 'asthma', 'label' => 'Asthma'],
        ['value' => 'diabetes', 'label' => 'Diabetes'],
        ['value' => 'hypertension', 'label' => 'Hypertension'],
        ['value' => 'malaria', 'label' => 'Malaria'],
        ['value' => 'pneumonia', 'label' => 'Pneumonia'],
        ['value' => 'other', 'label' => 'Other'],
    ];

    private const REGIONS = [
        ['value' => 'nairobi', 'label' => 'Nairobi'],
        ['value' => 'mombasa', 'label' => 'Mombasa'],
        ['value' => 'kisumu', 'label' => 'Kisumu'],
        ['value' => 'nakuru', 'label' => 'Nakuru'],
        ['value' => 'eldoret', 'label' => 'Eldoret'],
        ['value' => 'other', 'label' => 'Other'],
    ];

    private const DISCARD_REASONS = [
        ['value' => 'unusable', 'label' => 'Unusable footage'],
        ['value' => 'duplicate', 'label' => 'A duplicate'],
        ['value' => 'mistake', 'label' => 'Copied by mistake'],
        ['value' => 'other', 'label' => 'Other'],
    ];

    public function up(): void
    {
        $settings = [
            ['key' => 'tag_form.required', 'value' => json_encode(['full_name' => true, 'age' => false, 'condition' => true, 'region' => true, 'consent' => true]), 'type' => 'json', 'group' => 'tag_form', 'description' => 'Which fields of the tag form an editor must fill'],
            ['key' => 'tag_form.conditions', 'value' => json_encode(self::OPTIONS), 'type' => 'json', 'group' => 'tag_form', 'description' => 'What the condition field offers'],
            ['key' => 'tag_form.regions', 'value' => json_encode(self::REGIONS), 'type' => 'json', 'group' => 'tag_form', 'description' => 'What the region field offers'],
            ['key' => 'tag_form.discard_reasons', 'value' => json_encode(self::DISCARD_REASONS), 'type' => 'json', 'group' => 'tag_form', 'description' => 'Why a clip may be set aside'],
            ['key' => 'tag_form.filename_template', 'value' => '{FULLNAME}_{AGE}_{CONDITION}_{REGION}__{CLIPTAG}', 'type' => 'string', 'group' => 'tag_form', 'description' => 'How a clip is named from its values. Fields in braces; {CLIPTAG} is required'],
        ];

        foreach ($settings as $setting) {
            DB::table('system_settings')->insertOrIgnore($setting + [
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }
    }

    public function down(): void
    {
        DB::table('system_settings')->where('group', 'tag_form')->delete();
    }
};
