<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Settings of the device flow that an administrator can change. Each has a
 * default in the code as well, so a missing row never stops anything:
 * DeviceService reads them with that default.
 */
return new class extends Migration
{
    public const SETTINGS = [
        ['key' => 'devices.auto_approve', 'value' => 'true', 'type' => 'boolean', 'group' => 'devices', 'description' => 'Approve a device when it enrols for an account that is allowed in; otherwise an administrator approves it'],
        ['key' => 'clear_card.enabled', 'value' => 'true', 'type' => 'boolean', 'group' => 'cards', 'description' => 'Let the agent offer clearing a card once every file on it is verified elsewhere'],
        ['key' => 'oversight.stale_after_seconds', 'value' => '90', 'type' => 'integer', 'group' => 'oversight', 'description' => 'After this long without a sign of life a device counts as out of touch'],
        ['key' => 'ingest.extensions', 'value' => '["mp4","mov","mts","m2ts","mxf","avi"]', 'type' => 'json', 'group' => 'ingest', 'description' => 'Files with these endings are treated as clips'],
        ['key' => 'ingest.sidecars', 'value' => '["jpg","thm","xmp","wav","nrt"]', 'type' => 'json', 'group' => 'ingest', 'description' => 'Files copied and cleared together with a clip of the same name'],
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
