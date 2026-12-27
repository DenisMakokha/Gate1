<?php

namespace App\Support;

use App\Models\SystemSetting;
use Illuminate\Support\Str;

/**
 * The form an editor fills for a clip, as the server tells every device (02, section 3; 03,
 * section 5): which fields are required, the lists a field takes its value from, the reasons a
 * clip may be discarded for, and the template a clip's name is made from. An administrator
 * changes any of it in the settings; each has a default here, so a missing row stops nothing.
 */
final class TagForm
{
    public const REQUIRED = 'tag_form.required';
    public const CONDITIONS = 'tag_form.conditions';
    public const REGIONS = 'tag_form.regions';
    public const DISCARD_REASONS = 'tag_form.discard_reasons';
    public const TEMPLATE = 'tag_form.filename_template';

    /** What the form asks. The consent's note and the clip's notes are free text, never required. */
    public const FIELDS = ['full_name', 'age', 'condition', 'region', 'consent_status'];

    public const CONSENT = ['yes', 'no', 'unknown'];

    public const DEFAULT_REQUIRED = ['full_name' => true, 'age' => false, 'condition' => true, 'region' => true, 'consent' => true];

    public const DEFAULT_TEMPLATE = '{FULLNAME}_{AGE}_{CONDITION}_{REGION}__{CLIPTAG}';

    /** What the template may name: the clip's tag once, so that no two clips share a name. */
    public const TOKENS = ['FULLNAME', 'AGE', 'CONDITION', 'REGION', 'CLIPTAG'];

    public const NAME_MAX = 120;
    public const NOTE_MAX = 500;
    public const NOTES_MAX = 2000;
    public const AGE_MAX = 200;

    private const VALUE_MAX = 60;

    public function __construct(private readonly array $config)
    {
    }

    /** The form as it is set now. */
    public static function current(): self
    {
        return new self([
            'required' => self::listRequired(SystemSetting::get(self::REQUIRED, self::DEFAULT_REQUIRED)),
            'conditions' => self::options(SystemSetting::get(self::CONDITIONS, [])),
            'regions' => self::options(SystemSetting::get(self::REGIONS, [])),
            'discard_reasons' => self::options(SystemSetting::get(self::DISCARD_REASONS, [])),
            'filename_template' => (string) SystemSetting::get(self::TEMPLATE, self::DEFAULT_TEMPLATE),
        ]);
    }

    /** As a device or the administrator's page reads it. */
    public function config(): array
    {
        return $this->config;
    }

    public function template(): string
    {
        return $this->config['filename_template'];
    }

    public function isRequired(string $field): bool
    {
        $key = $field === 'consent_status' ? 'consent' : $field;

        return (bool) ($this->config['required'][$key] ?? false);
    }

    /** Whether a value is one of a list's. An empty list takes any value that is not empty. */
    public function accepts(string $list, string $value): bool
    {
        $values = array_column($this->config[$list], 'value');

        return $values === [] || in_array($value, $values, true);
    }

    /**
     * What is wrong with a clip's values, field by field; nothing when all is well.
     * Only what the form asks is taken: a field it does not have is refused, not kept.
     */
    public function validate(array $values): array
    {
        $errors = [];

        foreach (array_keys($values) as $key) {
            if (!in_array($key, [...self::FIELDS, 'consent_note', 'notes'], true)) {
                $errors['values'][] = "The form has no field named {$key}.";
            }
        }

        $name = trim((string) ($values['full_name'] ?? ''));

        if ($name === '') {
            if ($this->isRequired('full_name')) {
                $errors['full_name'] = ['Enter the full name.'];
            }
        } elseif (mb_strlen($name) > self::NAME_MAX) {
            $errors['full_name'] = ['The name is longer than ' . self::NAME_MAX . ' characters.'];
        } elseif (self::slug($name) === '') {
            $errors['full_name'] = ['The name has no letters or digits in it.'];
        }

        $age = $values['age'] ?? null;

        if ($age === null || $age === '') {
            if ($this->isRequired('age')) {
                $errors['age'] = ['Enter the age.'];
            }
        } elseif (!((is_int($age) && $age >= 0) || (is_string($age) && ctype_digit($age))) || (int) $age > self::AGE_MAX) {
            $errors['age'] = ['The age is a whole number from 0 to ' . self::AGE_MAX . '.'];
        }

        $words = [
            'condition' => ['Choose a condition.', 'That condition is not on the list.'],
            'region' => ['Choose a region.', 'That region is not on the list.'],
        ];

        foreach ($words as $field => [$missing, $offList]) {
            $value = trim((string) ($values[$field] ?? ''));

            if ($value === '') {
                if ($this->isRequired($field)) {
                    $errors[$field] = [$missing];
                }
            } elseif (!$this->accepts($field . 's', $value)) {
                $errors[$field] = [$offList];
            }
        }

        $consent = $values['consent_status'] ?? '';

        if ($consent === '' || $consent === 'unknown') {
            if ($this->isRequired('consent_status')) {
                $errors['consent_status'] = ['Say whether the person consented.'];
            }
        } elseif (!in_array($consent, self::CONSENT, true)) {
            $errors['consent_status'] = ['Consent is yes or no.'];
        }

        foreach (['consent_note' => self::NOTE_MAX, 'notes' => self::NOTES_MAX] as $field => $max) {
            if (isset($values[$field]) && !is_string($values[$field]) && $values[$field] !== null) {
                $errors[$field] = ['This is text.'];
            } elseif (isset($values[$field]) && mb_strlen($values[$field]) > $max) {
                $errors[$field] = ['Keep this under ' . $max . ' characters.'];
            }
        }

        return array_filter($errors);
    }

    /** What is wrong with a discard; nothing when all is well. A reason from the list is required. */
    public function validateDiscard(array $input): array
    {
        $errors = [];
        $reason = trim((string) ($input['reason'] ?? ''));

        if ($reason === '') {
            $errors['reason'] = ['Choose why this clip is set aside.'];
        } elseif (!$this->accepts('discard_reasons', $reason)) {
            $errors['reason'] = ['That reason is not on the list.'];
        }

        if (isset($input['note']) && !is_string($input['note'])) {
            $errors['note'] = ['This is text.'];
        } elseif (isset($input['note']) && mb_strlen($input['note']) > self::NOTE_MAX) {
            $errors['note'] = ['Keep this under ' . self::NOTE_MAX . ' characters.'];
        }

        return array_filter($errors);
    }

    /**
     * The clip's name from the template and its values (02, section 3). A value becomes
     * upper case, with what is not a letter, a digit or an underline taken out; a value that is
     * empty (the age, usually) takes its separator with it. The extension is the file's own.
     */
    public function filename(array $values, string $clipTag, string $extension): string
    {
        $age = $values['age'] ?? null;
        $parts = [
            'FULLNAME' => self::slug((string) ($values['full_name'] ?? '')),
            'AGE' => $age === null || $age === '' ? '' : (string) (int) $age,
            'CONDITION' => self::slug((string) ($values['condition'] ?? '')),
            'REGION' => self::slug((string) ($values['region'] ?? '')),
            'CLIPTAG' => self::slug($clipTag),
        ];

        $name = $this->template();

        foreach ($parts as $token => $value) {
            // An empty value goes with the separator in front of it, so that no "__" is left behind
            $name = preg_replace($value === '' ? '/_?\{' . $token . '\}/' : '/\{' . $token . '\}/', $value, $name);
        }

        return ltrim($name, '_') . '.' . ltrim($extension, '.');
    }

    /** What is wrong with a template an administrator wrote; null when it will do. */
    public static function templateError(?string $template): ?string
    {
        $template = trim((string) $template);

        if ($template === '') {
            return 'The template is empty.';
        }

        if (!str_contains($template, '{CLIPTAG}')) {
            return 'The template needs {CLIPTAG}: it is what makes no two clips share a name.';
        }

        $known = array_map(fn ($token) => preg_quote('{' . $token . '}', '/'), self::TOKENS);
        $withoutTokens = preg_replace('/' . implode('|', $known) . '/', '', $template);

        if (str_contains($withoutTokens, '{') || str_contains($withoutTokens, '}')) {
            return 'The template has braces around something that is not a field. The fields are {FULLNAME} {AGE} {CONDITION} {REGION} {CLIPTAG}.';
        }

        if (preg_match('/[^A-Za-z0-9_.\-]/', $withoutTokens)) {
            return 'The template has a character a file cannot be named with. Use letters, digits, _ . - and the fields in braces.';
        }

        foreach (self::TOKENS as $token) {
            if (substr_count($template, '{' . $token . '}') > 1) {
                return 'The template names {' . $token . '} twice.';
            }
        }

        return null;
    }

    /** What is wrong with a list of options an administrator wrote; null when it will do. */
    public static function optionsError(mixed $options): ?string
    {
        if (!is_array($options)) {
            return 'The list is not a list.';
        }

        $seen = [];

        foreach ($options as $option) {
            if (!is_array($option) || !is_string($option['value'] ?? null) || trim($option['value']) === '') {
                return 'Every option needs a value.';
            }

            $value = self::optionValue($option['value']);

            if (mb_strlen($value) > self::VALUE_MAX) {
                return 'An option has a value longer than ' . self::VALUE_MAX . ' characters.';
            }

            if (isset($seen[$value])) {
                return "Two options have the value {$value}.";
            }

            $seen[$value] = true;

            if (isset($option['label']) && !is_string($option['label'])) {
                return 'An option has a label that is not text.';
            }
        }

        return null;
    }

    /** What is wrong with the required flags an administrator wrote; null when they will do. */
    public static function requiredError(mixed $required): ?string
    {
        if (!is_array($required)) {
            return 'The required flags are not a list.';
        }

        foreach (['full_name', 'age', 'condition', 'region', 'consent'] as $field) {
            if (!array_key_exists($field, $required) || !is_bool($required[$field])) {
                return "Say yes or no for whether {$field} is required.";
            }
        }

        return null;
    }

    /** The five flags as they are kept. */
    public static function cleanRequired(mixed $required): array
    {
        $clean = [];

        foreach (array_keys(self::DEFAULT_REQUIRED) as $field) {
            $clean[$field] = is_array($required) && ($required[$field] ?? false) === true;
        }

        return $clean;
    }

    /** A list of `{ value, label }` as it is kept: values trimmed and in lower case, a label where none was given. */
    public static function cleanOptions(mixed $options): array
    {
        return array_values(array_map(fn ($option) => [
            'value' => self::optionValue($option['value']),
            'label' => trim((string) ($option['label'] ?? '')) ?: self::optionValue($option['value']),
        ], is_array($options) ? $options : []));
    }

    private static function listRequired(mixed $required): array
    {
        return is_array($required) ? self::cleanRequired($required) : self::DEFAULT_REQUIRED;
    }

    private static function options(mixed $options): array
    {
        return self::cleanOptions(is_array($options) ? $options : []);
    }

    private static function optionValue(string $value): string
    {
        return mb_strtolower(trim($value));
    }

    /** Upper case, words joined by underlines, and nothing outside letters, digits and underlines. Accented letters become their nearest ones first; a sign between words is a space. */
    public static function slug(string $text): string
    {
        $plain = mb_strtoupper(Str::ascii(trim($text)));
        $plain = str_replace('_', ' ', $plain);
        $plain = preg_replace('/[^A-Z0-9\s]/', '', $plain);

        return trim((string) preg_replace('/\s+/', '_', $plain), '_');
    }
}
