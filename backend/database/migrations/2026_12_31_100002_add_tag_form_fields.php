<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * What each field of the tag form is called, and whether Condition and Region are typed into (the
 * list offered as suggestions; the default since 31 December 2026) or chosen from the list. Until
 * then both were chosen from the list alone, and a condition nobody had listed could not be saved.
 *
 * @return void
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::table('system_settings')->insertOrIgnore([
            'key' => 'tag_form.fields',
            'value' => json_encode([
                'full_name' => ['label' => 'Full name'],
                'age' => ['label' => 'Age'],
                'condition' => ['kind' => 'typed', 'label' => 'Condition'],
                'region' => ['kind' => 'typed', 'label' => 'Region'],
                'consent' => ['label' => 'Consent'],
            ]),
            'type' => 'json',
            'group' => 'tag_form',
            'description' => 'What each field of the tag form is called, and whether Condition and Region are typed into (the list as suggestions) or chosen from the list',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    public function down(): void
    {
        DB::table('system_settings')->where('key', 'tag_form.fields')->delete();
    }
};
