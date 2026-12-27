<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * The previews everyone watches are made on the server from the stored
 * clip. These say how; each has a default in the code as well
 * (App\Jobs\ProcessStoredClip reads them with that default).
 */
return new class extends Migration
{
    public const SETTINGS = [
        ['key' => 'proxy.enabled', 'value' => 'true', 'type' => 'boolean', 'group' => 'proxy', 'description' => 'Make a small preview of every clip that is stored'],
        ['key' => 'proxy.height', 'value' => '480', 'type' => 'integer', 'group' => 'proxy', 'description' => 'Height of the preview in pixels; a clip that is lower stays as it is'],
        ['key' => 'proxy.preset', 'value' => 'veryfast', 'type' => 'string', 'group' => 'proxy', 'description' => 'How hard the server works on a preview: ultrafast, superfast, veryfast, faster, fast, medium or slow'],
    ];

    public function up(): void
    {
        foreach (self::SETTINGS as $setting) {
            DB::table('system_settings')->insertOrIgnore($setting + [
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }
    }

    public function down(): void
    {
        DB::table('system_settings')->whereIn('key', array_column(self::SETTINGS, 'key'))->delete();
    }
};
