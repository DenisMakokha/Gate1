<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * The numbers the oversight lives by (05-oversight, sections 2 and 5), each with the document's
 * value until the owner sets another: how long a card may stay in a computer, how long a device
 * is silent before it is looked away, after how long a warning still true is raised a level,
 * how often something still true is told again, and from what hour of the last day the clips
 * still to name are pressed for. Each has a default in the code as well.
 */
return new class extends Migration
{
    public function up(): void
    {
        $settings = [
            ['key' => 'cards.return_target_minutes', 'value' => '20', 'type' => 'integer', 'group' => 'cards', 'description' => 'How long a card may stay in an editor’s computer after it is copied before the camera is waiting'],
            ['key' => 'oversight.stale_after_seconds', 'value' => '90', 'type' => 'integer', 'group' => 'oversight', 'description' => 'How long a device may be silent before it is shown as away'],
            ['key' => 'escalation.sla_minutes', 'value' => '30', 'type' => 'integer', 'group' => 'oversight', 'description' => 'After how long a warning still true is raised a level and the next role up is told'],
            ['key' => 'oversight.renotify_minutes', 'value' => '60', 'type' => 'integer', 'group' => 'oversight', 'description' => 'How long before something still true is told again'],
            ['key' => 'oversight.close_warning_time', 'value' => '16:00', 'type' => 'string', 'group' => 'oversight', 'description' => 'From this hour of the meeting’s last day, an editor with clips still to name is told'],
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
        DB::table('system_settings')->whereIn('key', ['cards.return_target_minutes', 'oversight.stale_after_seconds', 'escalation.sla_minutes', 'oversight.renotify_minutes', 'oversight.close_warning_time'])->delete();
    }
};
