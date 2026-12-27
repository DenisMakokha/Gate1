<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * How uploads are shared out. An administrator can change each of them from
 * the settings screen; App\Support\UploadPolicy reads them and falls back to
 * these values when a row is missing.
 */
return new class extends Migration
{
    public const SETTINGS = [
        ['key' => 'upload.slots', 'value' => '8', 'description' => 'Uploads that may run at the same time on the whole server'],
        ['key' => 'upload.chunk_mb', 'value' => '16', 'description' => 'Size of one uploaded chunk in megabytes'],
        ['key' => 'upload.per_editor_mb_s', 'value' => '60', 'description' => 'Fastest one device may upload, in megabytes per second; 0 for no limit'],
        ['key' => 'upload.parallel_per_editor', 'value' => '2', 'description' => 'Uploads one device may run at the same time'],
    ];

    public function up(): void
    {
        foreach (self::SETTINGS as $setting) {
            DB::table('system_settings')->insertOrIgnore(array_merge($setting, [
                'type' => 'integer',
                'group' => 'upload',
                'created_at' => now(),
                'updated_at' => now(),
            ]));
        }
    }

    public function down(): void
    {
        DB::table('system_settings')->whereIn('key', array_column(self::SETTINGS, 'key'))->delete();
    }
};
