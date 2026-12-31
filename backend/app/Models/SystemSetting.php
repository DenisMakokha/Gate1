<?php

namespace App\Models;

use App\Support\Settings;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Crypt;

class SystemSetting extends Model
{
    protected $fillable = [
        'key',
        'value',
        'type',
        'group',
        'description',
    ];

    protected static function boot()
    {
        parent::boot();

        static::saved(function () {
            Cache::forget('system_settings');
        });
    }

    public static function get(string $key, $default = null)
    {
        $settings = Cache::remember('system_settings', 3600, function () {
            return static::all()->keyBy('key');
        });

        $setting = $settings->get($key);

        if (! $setting) {
            return $default;
        }

        return static::castValue($setting->value, $setting->type);
    }

    public static function set(string $key, $value, ?string $type = null, ?string $group = null): void
    {
        $setting = static::firstOrNew(['key' => $key]);
        $definition = Settings::of($key);

        // A row is born in the group and type the registry gives it (App\Support\Settings), so that a setting never
        // moves from one part of Settings to another by the page that saved it; until 31 December 2026 the clearing of
        // cards, seeded among the cards, was moved to the devices by its own switch
        if (! $setting->exists && $definition !== null) {
            $setting->type = $definition['type'];
            $setting->group = $definition['group'];
        }

        if ($type) {
            $setting->type = $type;
        }

        if ($group) {
            $setting->group = $group;
        }

        // Encrypt sensitive values
        if ($setting->type === 'encrypted' && $value) {
            $value = Crypt::encryptString($value);
        }

        // A boolean false is "0": an empty value reads as never set, so a switch could not be turned off
        $setting->value = is_array($value) ? json_encode($value) : ($setting->type === 'boolean' ? (filter_var($value, FILTER_VALIDATE_BOOLEAN) ? '1' : '0') : (string) $value);
        $setting->save();

        // What was set is read at once, not an hour later when the cache runs out
        Cache::forget('system_settings');
    }

    public static function getGroup(string $group): array
    {
        $settings = static::where('group', $group)->get();
        $result = [];

        foreach ($settings as $setting) {
            $result[$setting->key] = static::castValue($setting->value, $setting->type);
        }

        return $result;
    }

    /** A row's value as its type reads it (a switch as true or false, a number as a number, a list as a list). */
    public static function cast(self $setting): mixed
    {
        if ($setting->type === 'encrypted') {
            return $setting->value ? '••••••••' : '';
        }

        return static::castValue($setting->value, $setting->type);
    }

    protected static function castValue($value, string $type)
    {
        if ($value === null || $value === '') {
            return null;
        }

        return match ($type) {
            'boolean' => filter_var($value, FILTER_VALIDATE_BOOLEAN),
            'integer' => (int) $value,
            'json' => json_decode($value, true),
            'encrypted' => self::decryptValue($value),
            default => $value,
        };
    }

    protected static function decryptValue($value)
    {
        try {
            return Crypt::decryptString($value);
        } catch (\Exception $e) {
            return $value; // Return as-is if decryption fails
        }
    }
}
