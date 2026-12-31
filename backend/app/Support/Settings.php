<?php

namespace App\Support;

/**
 * Every setting the server keeps, in one place: the group its row is in, the type it is kept as,
 * the kind of value it is (which tells a page what to show), its default until an administrator
 * sets it, what it may be, and whether a device is told when it changes (03, the settings routes).
 *
 * A save goes through here (SettingsController), so a value is refused in words before anything is
 * kept, whatever page asks for it. The readers keep their own clamps; the ranges here are theirs.
 *
 * Until 31 December 2026 only a third of the settings could be set from any page, four that the
 * server reads had no row at all (the cleanup policy's and the retention days), and a save kept
 * any value for a number or a switch.
 */
final class Settings
{
    public const KINDS = ['switch', 'number', 'text', 'secret', 'time', 'times', 'word_list', 'choice', 'fields', 'tag_form'];

    /** What Broadcast may ever see of a clip (BroadcastService::FIELDS); the setting chooses among these, and `clip_tag` is always there */
    public const BROADCAST_FIELDS = ['full_name', 'age', 'condition', 'region', 'event', 'date', 'clip_tag'];

    /** How hard the server works on a preview (FfmpegService) */
    public const PRESETS = ['ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium', 'slow'];

    /** The tag form's own keys, kept as the tag form keeps them (TagForm) */
    public const TAG_FORM = ['tag_form.required', 'tag_form.conditions', 'tag_form.regions', 'tag_form.discard_reasons', 'tag_form.filename_template', 'tag_form.fields'];

    public const DEFAULT_EXTENSIONS = ['mp4', 'mov', 'mts', 'm2ts', 'mxf', 'avi'];

    public const DEFAULT_SIDECARS = ['jpg', 'thm', 'xmp', 'wav', 'nrt'];

    /**
     * Every setting, in the order a page shows them. `devices` is whether a change is told to the
     * agents at their next check-in (DeviceService::versionedParts); `retired` is a setting nothing
     * reads any more, kept for the record and shown by no page.
     *
     * @return array<string, array{group: string, type: string, kind: string, default: mixed, devices: bool, retired?: bool, min?: int, max?: int, max_length?: int, choices?: list<string>, fields?: list<string>}>
     */
    public static function all(): array
    {
        return [
            // The server's own
            'app_name' => ['group' => 'general', 'type' => 'string', 'kind' => 'text', 'default' => 'Gate 1 System', 'max_length' => 100, 'devices' => false],
            'app_url' => ['group' => 'general', 'type' => 'string', 'kind' => 'text', 'default' => '', 'max_length' => 255, 'devices' => false],
            'allow_self_registration' => ['group' => 'registration', 'type' => 'boolean', 'kind' => 'switch', 'default' => '1', 'devices' => false],
            'require_approval' => ['group' => 'registration', 'type' => 'boolean', 'kind' => 'switch', 'default' => '1', 'devices' => false],

            // The mail
            'smtp_host' => ['group' => 'smtp', 'type' => 'string', 'kind' => 'text', 'default' => '', 'max_length' => 255, 'devices' => false],
            'smtp_port' => ['group' => 'smtp', 'type' => 'integer', 'kind' => 'number', 'default' => '587', 'min' => 1, 'max' => 65535, 'devices' => false],
            'smtp_encryption' => ['group' => 'smtp', 'type' => 'string', 'kind' => 'choice', 'default' => 'tls', 'choices' => ['tls', 'ssl', 'none'], 'devices' => false],
            'smtp_username' => ['group' => 'smtp', 'type' => 'string', 'kind' => 'text', 'default' => '', 'max_length' => 255, 'devices' => false],
            'smtp_password' => ['group' => 'smtp', 'type' => 'encrypted', 'kind' => 'secret', 'default' => '', 'devices' => false],
            'smtp_from_address' => ['group' => 'smtp', 'type' => 'string', 'kind' => 'text', 'default' => '', 'max_length' => 255, 'devices' => false],
            'smtp_from_name' => ['group' => 'smtp', 'type' => 'string', 'kind' => 'text', 'default' => 'Gate 1 System', 'max_length' => 100, 'devices' => false],

            // Uploads: told to the agents (UploadPolicy)
            'upload.slots' => ['group' => 'upload', 'type' => 'integer', 'kind' => 'number', 'default' => '8', 'min' => 1, 'max' => 64, 'devices' => true],
            'upload.chunk_mb' => ['group' => 'upload', 'type' => 'integer', 'kind' => 'number', 'default' => '16', 'min' => 1, 'max' => 64, 'devices' => true],
            'upload.per_editor_mb_s' => ['group' => 'upload', 'type' => 'integer', 'kind' => 'number', 'default' => '60', 'min' => 0, 'max' => 10_000, 'devices' => true],
            'upload.parallel_per_editor' => ['group' => 'upload', 'type' => 'integer', 'kind' => 'number', 'default' => '2', 'min' => 1, 'max' => 16, 'devices' => true],

            // What a device takes in, and how long it may be silent (told to the agents)
            'ingest.extensions' => ['group' => 'ingest', 'type' => 'json', 'kind' => 'word_list', 'default' => self::DEFAULT_EXTENSIONS, 'devices' => true],
            'ingest.sidecars' => ['group' => 'ingest', 'type' => 'json', 'kind' => 'word_list', 'default' => self::DEFAULT_SIDECARS, 'devices' => true],
            'devices.auto_approve' => ['group' => 'devices', 'type' => 'boolean', 'kind' => 'switch', 'default' => '1', 'devices' => false],
            'oversight.stale_after_seconds' => ['group' => 'oversight', 'type' => 'integer', 'kind' => 'number', 'default' => '90', 'min' => 15, 'max' => 3600, 'devices' => true],
            'clear_card.enabled' => ['group' => 'cards', 'type' => 'boolean', 'kind' => 'switch', 'default' => '1', 'devices' => true],

            // The previews the server makes (ProcessStoredClip)
            'proxy.enabled' => ['group' => 'proxy', 'type' => 'boolean', 'kind' => 'switch', 'default' => '1', 'devices' => false],
            'proxy.height' => ['group' => 'proxy', 'type' => 'integer', 'kind' => 'number', 'default' => '480', 'min' => 144, 'max' => 2160, 'devices' => false],
            'proxy.preset' => ['group' => 'proxy', 'type' => 'string', 'kind' => 'choice', 'default' => 'veryfast', 'choices' => self::PRESETS, 'devices' => false],

            // Oversight
            'cards.return_target_minutes' => ['group' => 'cards', 'type' => 'integer', 'kind' => 'number', 'default' => '20', 'min' => 5, 'max' => 1440, 'devices' => false],
            'escalation.sla_minutes' => ['group' => 'oversight', 'type' => 'integer', 'kind' => 'number', 'default' => '30', 'min' => 5, 'max' => 1440, 'devices' => false],
            'oversight.renotify_minutes' => ['group' => 'oversight', 'type' => 'integer', 'kind' => 'number', 'default' => '60', 'min' => 5, 'max' => 1440, 'devices' => false],
            'oversight.close_warning_time' => ['group' => 'oversight', 'type' => 'string', 'kind' => 'time', 'default' => '16:00', 'devices' => false],

            // Broadcast, the close-out, the backup rounds
            'broadcast.visible_fields' => ['group' => 'broadcast', 'type' => 'json', 'kind' => 'fields', 'default' => self::BROADCAST_FIELDS, 'fields' => self::BROADCAST_FIELDS, 'devices' => false],
            'closeout.block_close' => ['group' => 'closeout', 'type' => 'boolean', 'kind' => 'switch', 'default' => '1', 'devices' => false],
            'backup.round_times' => ['group' => 'backup', 'type' => 'string', 'kind' => 'times', 'default' => '13:00,18:00', 'devices' => false],
            'backup.every_hours' => ['group' => 'backup', 'type' => 'integer', 'kind' => 'number', 'default' => '12', 'min' => 1, 'max' => 168, 'devices' => false],
            'backup.verify_every_days' => ['group' => 'backup', 'type' => 'integer', 'kind' => 'number', 'default' => '7', 'min' => 1, 'max' => 365, 'devices' => false],

            // What a computer keeps and what the server keeps (CleanupPolicy, RetentionService)
            'cleanup.enabled' => ['group' => 'cleanup', 'type' => 'boolean', 'kind' => 'switch', 'default' => '0', 'devices' => false],
            'cleanup.trash_after_days' => ['group' => 'cleanup', 'type' => 'integer', 'kind' => 'number', 'default' => '3', 'min' => 0, 'max' => 365, 'devices' => false],
            'cleanup.purge_after_days' => ['group' => 'cleanup', 'type' => 'integer', 'kind' => 'number', 'default' => '7', 'min' => 1, 'max' => 90, 'devices' => false],
            'cleanup.unkept' => ['group' => 'cleanup', 'type' => 'boolean', 'kind' => 'switch', 'default' => '1', 'devices' => false],
            'retention.archive_after_days' => ['group' => 'retention', 'type' => 'integer', 'kind' => 'number', 'default' => '30', 'min' => 7, 'max' => 3650, 'devices' => false],

            // The form an editor fills for a clip: the tag form's own rules (TagForm); told to the agents
            'tag_form.filename_template' => ['group' => 'tag_form', 'type' => 'string', 'kind' => 'tag_form', 'default' => TagForm::DEFAULT_TEMPLATE, 'devices' => true],
            'tag_form.required' => ['group' => 'tag_form', 'type' => 'json', 'kind' => 'tag_form', 'default' => TagForm::DEFAULT_REQUIRED, 'devices' => true],
            'tag_form.conditions' => ['group' => 'tag_form', 'type' => 'json', 'kind' => 'tag_form', 'default' => [], 'devices' => true],
            'tag_form.regions' => ['group' => 'tag_form', 'type' => 'json', 'kind' => 'tag_form', 'default' => [], 'devices' => true],
            'tag_form.discard_reasons' => ['group' => 'tag_form', 'type' => 'json', 'kind' => 'tag_form', 'default' => [], 'devices' => true],
            'tag_form.fields' => ['group' => 'tag_form', 'type' => 'json', 'kind' => 'tag_form', 'default' => TagForm::DEFAULT_FIELDS, 'devices' => true],

            // Read by nothing since the first build (PushNotificationService is a stub): kept for the record
            'firebase_server_key' => ['group' => 'notifications', 'type' => 'encrypted', 'kind' => 'secret', 'default' => '', 'devices' => false, 'retired' => true],
        ];
    }

    /** A setting's default as its type reads it: a switch as true or false, a number as a number. */
    public static function defaultOf(array $definition): mixed
    {
        return match ($definition['type']) {
            'boolean' => filter_var($definition['default'], FILTER_VALIDATE_BOOLEAN),
            'integer' => (int) $definition['default'],
            default => $definition['default'],
        };
    }

    /** A setting's definition, or null when the server keeps no setting of that name. */
    public static function of(string $key): ?array
    {
        return self::all()[$key] ?? null;
    }

    /** The groups a page shows, in order, with a line on each: the keys are the registry's own. */
    public static function groups(): array
    {
        $groups = [];

        foreach (self::all() as $key => $definition) {
            if (($definition['retired'] ?? false) === true) {
                continue;
            }

            $groups[$definition['group']][] = $key;
        }

        return $groups;
    }

    /**
     * What is wrong with a value as sent, or null when it may be kept. The tag form's keys are
     * asked of the tag form, the cleanup policy's of its own rule and the retention days of theirs,
     * so that one rule stands behind every page.
     *
     * @return array{message: string, rule: string, min?: int, max?: int}|null
     */
    public static function error(string $key, mixed $value): ?array
    {
        $definition = self::of($key);

        if ($definition === null) {
            return null;
        }

        if (in_array($key, self::TAG_FORM, true)) {
            $message = match ($key) {
                TagForm::TEMPLATE => TagForm::templateError(is_string($value) ? $value : null),
                TagForm::REQUIRED => TagForm::requiredError($value),
                TagForm::CONDITIONS, TagForm::REGIONS, TagForm::DISCARD_REASONS => TagForm::optionsError($value),
                TagForm::FIELD_SETUP => TagForm::fieldsError($value),
                default => null,
            };

            return $message === null ? null : ['message' => $message, 'rule' => 'tag_form'];
        }

        if (str_starts_with($key, 'cleanup.')) {
            $message = CleanupPolicy::error(substr($key, strlen('cleanup.')), $value);

            return $message === null ? null : ['message' => $message, 'rule' => 'range'];
        }

        $message = match ($definition['kind']) {
            'switch' => self::switchError($value),
            'number' => self::numberError($value, $definition['min'], $definition['max']),
            'text' => self::textError($value, $definition['max_length']),
            'secret' => self::textError($value, 2000),
            'time' => self::timeError($value) ?? null,
            'times' => self::timesError($value),
            'word_list' => self::wordListError($value),
            'choice' => self::choiceError($value, $definition['choices']),
            'fields' => self::fieldsError($value, $definition['fields']),
            default => null,
        };

        if ($message === null) {
            return null;
        }

        $rule = match ($definition['kind']) {
            'number' => 'range', 'switch' => 'switch', 'time', 'times' => 'time', 'word_list' => 'list', 'choice' => 'choice', 'fields' => 'fields', default => 'text',
        };

        return ['message' => $message, 'rule' => $rule] + ($definition['kind'] === 'number' ? ['min' => $definition['min'], 'max' => $definition['max']] : []);
    }

    /**
     * The value as it is kept: the tag form's lists and flags in their shape, a word list as a list
     * of words, a switch as the settings table keeps it, a number as a string.
     */
    public static function valueToKeep(string $key, mixed $value): mixed
    {
        $definition = self::of($key);

        if ($definition === null) {
            return $value;
        }

        if (in_array($key, self::TAG_FORM, true)) {
            return match ($key) {
                TagForm::TEMPLATE => trim((string) $value),
                TagForm::REQUIRED => TagForm::cleanRequired($value),
                TagForm::FIELD_SETUP => TagForm::cleanFields($value),
                default => TagForm::cleanOptions($value),
            };
        }

        if (str_starts_with($key, 'cleanup.')) {
            return CleanupPolicy::valueToKeep(substr($key, strlen('cleanup.')), $value);
        }

        return match ($definition['kind']) {
            'switch' => filter_var($value, FILTER_VALIDATE_BOOLEAN) ? '1' : '0',
            'number' => (string) (int) $value,
            'text', 'secret' => trim((string) $value),
            'time' => self::timeOf((string) $value),
            'times' => implode(',', self::timesOf($value)),
            'word_list' => self::wordsOf($value),
            'choice', 'fields' => $value,
            default => $value,
        };
    }

    private static function switchError(mixed $value): ?string
    {
        return is_bool($value) || in_array(is_scalar($value) ? (string) $value : $value, ['0', '1', 'true', 'false'], true) ? null : 'It is on or off.';
    }

    private static function numberError(mixed $value, int $min, int $max): ?string
    {
        $number = is_numeric($value) ? (float) $value : null;

        if ($number === null || floor($number) !== $number) {
            return "It is a whole number from {$min} to {$max}.";
        }

        return $number < $min || $number > $max ? "It is from {$min} to {$max}." : null;
    }

    private static function textError(mixed $value, int $maxLength): ?string
    {
        // An empty line arrives as null (the server turns empty strings to null): a text may be left empty
        if ($value !== null && ! is_string($value) && ! is_numeric($value)) {
            return 'It is a line of text.';
        }

        return mb_strlen((string) $value) > $maxLength ? "It is at most {$maxLength} characters." : null;
    }

    private static function timeError(mixed $value): ?string
    {
        if (! is_string($value) || ! preg_match('/^(\d{1,2}):(\d{2})$/', trim($value), $parts) || (int) $parts[1] > 23 || (int) $parts[2] > 59) {
            return 'It is a time of day, as 16:00.';
        }

        return null;
    }

    private static function timesError(mixed $value): ?string
    {
        $times = is_array($value) ? $value : explode(',', is_string($value) ? $value : '');

        if ($times === [] || $times === ['']) {
            return 'It is a list of times of day, as 13:00,18:00.';
        }

        foreach ($times as $time) {
            if (self::timeError($time) !== null) {
                return 'It is a list of times of day, as 13:00,18:00.';
            }
        }

        return null;
    }

    private static function wordListError(mixed $value): ?string
    {
        $words = is_array($value) ? $value : explode(',', is_string($value) ? $value : '');

        if (array_filter($words, fn ($word) => ! is_string($word) && ! is_numeric($word)) !== []) {
            return 'It is a list of words separated by commas, as mp4, mov.';
        }

        return self::wordsOf($value) === [] ? 'It has at least one word.' : null;
    }

    private static function choiceError(mixed $value, array $choices): ?string
    {
        if (! is_string($value) || ! in_array($value, $choices, true)) {
            return 'Choose one of: '.implode(', ', $choices).'.';
        }

        return null;
    }

    private static function fieldsError(mixed $value, array $fields): ?string
    {
        if (! is_array($value) || array_diff($value, $fields) !== []) {
            return 'It names fields among: '.implode(', ', $fields).'.';
        }

        return null;
    }

    private static function timeOf(string $value): string
    {
        preg_match('/^(\d{1,2}):(\d{2})$/', trim($value), $parts);

        return str_pad($parts[1], 2, '0', STR_PAD_LEFT).':'.$parts[2];
    }

    /** @return list<string> */
    private static function timesOf(mixed $value): array
    {
        return array_values(array_unique(array_map(fn ($time) => self::timeOf((string) $time), is_array($value) ? $value : explode(',', (string) $value))));
    }

    /** @return list<string> */
    private static function wordsOf(mixed $value): array
    {
        $words = is_array($value) ? $value : explode(',', is_string($value) ? $value : '');

        return array_values(array_unique(array_filter(array_map(
            fn ($word) => preg_replace('/[^a-z0-9]+/', '', mb_strtolower(trim((string) $word))),
            $words
        ), fn ($word) => $word !== '')));
    }
}
