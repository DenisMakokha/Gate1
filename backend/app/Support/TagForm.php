<?php

namespace App\Support;

use App\Models\Media;
use App\Models\SystemSetting;
use Illuminate\Support\Facades\DB;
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

    /** What each field is called, and whether the two with lists are typed into or chosen (since 31 December 2026). */
    public const FIELD_SETUP = 'tag_form.fields';

    /** What the form asks. The consent's note and the clip's notes are free text, never required. */
    public const FIELDS = ['full_name', 'age', 'condition', 'region', 'consent_status'];

    /** The fields with a list: typed into, with the list as suggestions, or chosen from the list alone */
    public const LISTED = ['condition', 'region'];

    public const KINDS = ['typed', 'chosen'];

    public const LABEL_MAX = 40;

    public const DEFAULT_FIELDS = [
        'full_name' => ['label' => 'Full name'],
        'age' => ['label' => 'Age'],
        'condition' => ['kind' => 'typed', 'label' => 'Condition'],
        'region' => ['kind' => 'typed', 'label' => 'Region'],
        'consent' => ['label' => 'Consent'],
    ];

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

    public function __construct(private readonly array $config) {}

    /** The form as it is set now. */
    public static function current(): self
    {
        return new self([
            'required' => self::listRequired(SystemSetting::get(self::REQUIRED, self::DEFAULT_REQUIRED)),
            'conditions' => self::options(SystemSetting::get(self::CONDITIONS, [])),
            'regions' => self::options(SystemSetting::get(self::REGIONS, [])),
            'discard_reasons' => self::options(SystemSetting::get(self::DISCARD_REASONS, [])),
            'filename_template' => (string) SystemSetting::get(self::TEMPLATE, self::DEFAULT_TEMPLATE),
            'fields' => self::listFields(SystemSetting::get(self::FIELD_SETUP, self::DEFAULT_FIELDS)),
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

    /** What a field is called on the form, as the administrator named it; the default when nothing was named. */
    public function label(string $field): string
    {
        return $this->config['fields'][$field]['label'] ?? self::DEFAULT_FIELDS[$field]['label'];
    }

    /** Whether a field with a list is typed into (`typed`), the list as suggestions, or chosen from it (`chosen`); typed into when nothing was said. */
    public function kind(string $field): string
    {
        return $this->config['fields'][$field]['kind'] ?? self::DEFAULT_FIELDS[$field]['kind'] ?? self::KINDS[0];
    }

    /**
     * A value as it is kept: trimmed, and spelled as the list spells it when it is one of the
     * list's whatever its case (Nairobi for nairobi); a value typed that is on no list is kept as
     * typed. The name is trimmed; nothing else is touched.
     */
    public function settled(array $values): array
    {
        foreach (self::FIELDS as $field) {
            if (isset($values[$field]) && is_string($values[$field])) {
                $values[$field] = trim($values[$field]);
            }
        }

        foreach (self::LISTED as $field) {
            $value = $values[$field] ?? null;

            if (is_string($value) && $value !== '') {
                $values[$field] = $this->spelledAsTheList($field, $value);
            }
        }

        return $values;
    }

    /**
     * Whether a value is one of a list's. A field that is typed into takes any value that is not
     * empty; so does an empty list. The discard reasons are always chosen from their list.
     */
    public function accepts(string $list, string $value): bool
    {
        $field = rtrim($list, 's');

        if (in_array($field, self::LISTED, true) && $this->kind($field) === 'typed') {
            return $value !== '';
        }

        $values = array_column($this->config[$list], 'value');

        return $values === [] || in_array($value, $values, true);
    }

    /**
     * The values on the meeting's clips that are on no list, each with how many clips carry it, the
     * most carried first: what an editor has typed that the administrator may want to offer from
     * now on. At most fifty of each.
     */
    public function typedBeyondTheLists(): array
    {
        $answer = [];

        foreach (self::LISTED as $field) {
            // A value is on the list when it would be named as one of the list's is, as a file is named by it
            $listed = array_map(fn ($option) => self::slug($option['value']), $this->config[$field.'s']);

            $used = Media::query()
                ->whereNotNull($field)->where($field, '!=', '')
                ->groupBy($field)->orderByDesc(DB::raw('count(*)'))->orderBy($field)
                ->limit(500)->get([$field, DB::raw('count(*) as carried')]);

            $answer[$field] = $used
                ->filter(fn ($row) => ! in_array(self::slug($row->{$field}), $listed, true))
                ->take(50)
                ->map(fn ($row) => ['value' => $row->{$field}, 'carried' => (int) $row->carried])
                ->values()->all();
        }

        return $answer;
    }

    /**
     * What is wrong with a clip's values, field by field; nothing when all is well.
     * Only what the form asks is taken: a field it does not have is refused, not kept.
     */
    public function validate(array $values): array
    {
        $errors = [];

        foreach (array_keys($values) as $key) {
            if (! in_array($key, [...self::FIELDS, 'consent_note', 'notes'], true)) {
                $errors['values'][] = "The form has no field named {$key}.";
            }
        }

        $name = trim((string) ($values['full_name'] ?? ''));

        if ($name === '') {
            if ($this->isRequired('full_name')) {
                $errors['full_name'] = ['Enter the full name.'];
            }
        } elseif (mb_strlen($name) > self::NAME_MAX) {
            $errors['full_name'] = ['The name is longer than '.self::NAME_MAX.' characters.'];
        } elseif (self::slug($name) === '') {
            $errors['full_name'] = ['The name has no letters or digits in it.'];
        }

        $age = $values['age'] ?? null;

        if ($age === null || $age === '') {
            if ($this->isRequired('age')) {
                $errors['age'] = ['Enter the age.'];
            }
        } elseif (! ((is_int($age) && $age >= 0) || (is_string($age) && ctype_digit($age))) || (int) $age > self::AGE_MAX) {
            $errors['age'] = ['The age is a whole number from 0 to '.self::AGE_MAX.'.'];
        }

        foreach (self::LISTED as $field) {
            $value = trim((string) ($values[$field] ?? ''));
            $label = $this->label($field);

            if ($value === '') {
                if ($this->isRequired($field)) {
                    $errors[$field] = [$this->kind($field) === 'typed' ? "Enter the {$label}." : "Choose a {$label}."];
                }
            } elseif (! $this->accepts($field.'s', $value)) {
                $errors[$field] = ["That {$label} is not on the list."];
            }
        }

        $consent = $values['consent_status'] ?? '';

        if ($consent === '' || $consent === 'unknown') {
            if ($this->isRequired('consent_status')) {
                $errors['consent_status'] = ['Say whether the person consented.'];
            }
        } elseif (! in_array($consent, self::CONSENT, true)) {
            $errors['consent_status'] = ['Consent is yes or no.'];
        }

        foreach (['consent_note' => self::NOTE_MAX, 'notes' => self::NOTES_MAX] as $field => $max) {
            if (isset($values[$field]) && ! is_string($values[$field]) && $values[$field] !== null) {
                $errors[$field] = ['This is text.'];
            } elseif (isset($values[$field]) && mb_strlen($values[$field]) > $max) {
                $errors[$field] = ['Keep this under '.$max.' characters.'];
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
        } elseif (! $this->accepts('discard_reasons', $reason)) {
            $errors['reason'] = ['That reason is not on the list.'];
        }

        if (isset($input['note']) && ! is_string($input['note'])) {
            $errors['note'] = ['This is text.'];
        } elseif (isset($input['note']) && mb_strlen($input['note']) > self::NOTE_MAX) {
            $errors['note'] = ['Keep this under '.self::NOTE_MAX.' characters.'];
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
            $name = preg_replace($value === '' ? '/_?\{'.$token.'\}/' : '/\{'.$token.'\}/', $value, $name);
        }

        return ltrim($name, '_').'.'.ltrim($extension, '.');
    }

    /**
     * A file's name read back into the form's values, as the template wrote it (02, section 3):
     * `MARY_WANJIKU_34_ASTHMA_NAIROBI__7F3A91C2.MP4` is Mary Wanjiku, 34, asthma, Nairobi, clip 7F3A91C2.
     * A value on a list is spelled as the list spells it; a name's words are capitalised as a person
     * writes them. `clip_tag` is the tag the name carries, null when it carries none. Null altogether
     * when the name does not fit the template: until 31 December 2026 a name was read by its last
     * three parts alone, so a name that fit the template read as a person aged nothing.
     *
     * @return array{full_name: string, age: ?string, condition: string, region: string, clip_tag: ?string}|null
     */
    public function readName(string $filename): ?array
    {
        $stem = pathinfo($filename, PATHINFO_FILENAME);
        $read = self::byTemplate($this->template(), $stem, $this->config) ?? self::byLegacyPattern($stem);

        if ($read === null) {
            return null;
        }

        foreach (self::LISTED as $field) {
            if (($read[$field] ?? '') !== '') {
                $read[$field] = $this->spelledAsTheList($field, $read[$field]);
            }
        }

        return $read;
    }

    /**
     * The name read by the template: each field where the template puts it, between the template's
     * own signs. As the template writes a name, a value that is empty takes the underline in front
     * of it with it, so a field but the tag may be absent with its underline. Two passes: first the
     * lists alone, which reads a name the form wrote exactly; then any words, for a value that was
     * typed into a field and is on no list.
     */
    private static function byTemplate(string $template, string $stem, array $config): ?array
    {
        foreach ([true, false] as $listsAlone) {
            $pattern = self::patternOf($template, $config, $listsAlone);

            if (preg_match('/^'.$pattern.'$/i', $stem, $parts)) {
                return self::fromParts($parts);
            }
        }

        return null;
    }

    /** The template as a pattern: its signs as themselves, each field a group that may be absent with its underline (but the tag). */
    private static function patternOf(string $template, array $config, bool $listsAlone): string
    {
        $pieces = preg_split('/(\{[A-Z]+\})/', $template, -1, PREG_SPLIT_DELIM_CAPTURE | PREG_SPLIT_NO_EMPTY);
        $pattern = '';
        $firstOpen = false;

        foreach ($pieces as $at => $piece) {
            if (preg_match('/^\{([A-Z]+)\}$/', $piece, $token)) {
                $name = $token[1];
                $value = '(?<'.$name.'>'.self::valuePattern($name, $config, $listsAlone).')';
                $mayBeAbsent = $name !== 'CLIPTAG' && ($listsAlone || $name !== 'AGE');

                if ($mayBeAbsent && str_ends_with($pattern, '(?:_)?')) {
                    // The underline in front of it was made optional by a first field that may be empty: it is this field's now
                    $pattern = substr($pattern, 0, -6).'(?:_'.$value.')?';
                } elseif ($mayBeAbsent && str_ends_with($pattern, '\_') && ! str_ends_with($pattern, '\_\_')) {
                    $pattern = substr($pattern, 0, -2).'(?:_'.$value.')?';
                } elseif ($mayBeAbsent && $pattern === '' && isset($pieces[$at + 1]) && str_starts_with($pieces[$at + 1], '_') && ! str_starts_with($pieces[$at + 1], '__')) {
                    // A first field may be empty too, and the underline after it with it
                    $pattern .= $value.'?';
                    $firstOpen = true;
                } else {
                    $pattern .= $value;
                }

                continue;
            }

            // After a first field that may be empty, the underline that follows it may be gone with it
            $pattern .= $firstOpen ? '(?:_)?'.preg_quote(substr($piece, 1), '/') : preg_quote($piece, '/');
            $firstOpen = false;
        }

        return $pattern;
    }

    /** What a field's value may be in a name: a list's values when the field has one and the pass is the lists alone; else words of letters and digits, a name's first word starting with a letter. */
    private static function valuePattern(string $token, array $config, bool $listsAlone): string
    {
        if ($token === 'CLIPTAG') {
            return '[A-Za-z0-9]+';
        }

        if ($token === 'AGE') {
            return '\d+';
        }

        // A name's every word starts with a letter, so that the age's digits are never taken for a name's word; in the loose pass the
        // condition takes its words long and the region short, so that a value of several words stays whole
        $words = $token === 'FULLNAME' ? '[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z][A-Za-z0-9]*)*?' : ($token === 'CONDITION' ? '[A-Za-z0-9]+(?:_[A-Za-z0-9]+)*' : '[A-Za-z0-9]+(?:_[A-Za-z0-9]+)*?');
        $field = strtolower($token);

        if (! in_array($field, self::LISTED, true) || $config[$field.'s'] === []) {
            return $words;
        }

        // The longest first, so that a value that begins as another does not lose its tail
        $values = array_map(fn ($option) => preg_quote(str_replace(' ', '_', self::slug($option['value'])), '/'), $config[$field.'s']);
        usort($values, fn ($a, $b) => strlen($b) <=> strlen($a));

        return $listsAlone ? implode('|', $values) : implode('|', [...$values, $words]);
    }

    /** A name read by the rule before there was a template: the last three parts are the age, the condition and the region, and a tag may follow a double underline. */
    private static function byLegacyPattern(string $stem): ?array
    {
        return preg_match('/^(?<FULLNAME>[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+)*?)_(?<AGE>\d+)_(?<CONDITION>[A-Za-z0-9]+(?:_[A-Za-z0-9]+)*?)_(?<REGION>[A-Za-z0-9]+(?:_[A-Za-z0-9]+)*?)(?:__(?<CLIPTAG>[A-Za-z0-9]+))?$/i', $stem, $parts) ? self::fromParts($parts) : null;
    }

    /** @return array{full_name: string, age: ?string, condition: string, region: string, clip_tag: ?string} */
    private static function fromParts(array $parts): array
    {
        $words = fn (string $value) => ucwords(mb_strtolower(str_replace('_', ' ', $value)));

        return [
            'full_name' => $words($parts['FULLNAME'] ?? ''),
            'age' => isset($parts['AGE']) && $parts['AGE'] !== '' ? $parts['AGE'] : null,
            'condition' => $words($parts['CONDITION'] ?? ''),
            'region' => $words($parts['REGION'] ?? ''),
            'clip_tag' => isset($parts['CLIPTAG']) && $parts['CLIPTAG'] !== '' ? strtoupper($parts['CLIPTAG']) : null,
        ];
    }

    /** What is wrong with a template an administrator wrote; null when it will do. */
    public static function templateError(?string $template): ?string
    {
        $template = trim((string) $template);

        if ($template === '') {
            return 'The template is empty.';
        }

        if (! str_contains($template, '{CLIPTAG}')) {
            return 'The template needs {CLIPTAG}: it is what makes no two clips share a name.';
        }

        $known = array_map(fn ($token) => preg_quote('{'.$token.'}', '/'), self::TOKENS);
        $withoutTokens = preg_replace('/'.implode('|', $known).'/', '', $template);

        if (str_contains($withoutTokens, '{') || str_contains($withoutTokens, '}')) {
            return 'The template has braces around something that is not a field. The fields are {FULLNAME} {AGE} {CONDITION} {REGION} {CLIPTAG}.';
        }

        if (preg_match('/[^A-Za-z0-9_.\-]/', $withoutTokens)) {
            return 'The template has a character a file cannot be named with. Use letters, digits, _ . - and the fields in braces.';
        }

        foreach (self::TOKENS as $token) {
            if (substr_count($template, '{'.$token.'}') > 1) {
                return 'The template names {'.$token.'} twice.';
            }
        }

        return null;
    }

    /** What is wrong with a list of options an administrator wrote; null when it will do. */
    public static function optionsError(mixed $options): ?string
    {
        if (! is_array($options)) {
            return 'The list is not a list.';
        }

        $seen = [];

        foreach ($options as $option) {
            if (! is_array($option) || ! is_string($option['value'] ?? null) || trim($option['value']) === '') {
                return 'Every option needs a value.';
            }

            $value = self::optionValue($option['value']);

            if (mb_strlen($value) > self::VALUE_MAX) {
                return 'An option has a value longer than '.self::VALUE_MAX.' characters.';
            }

            if (isset($seen[$value])) {
                return "Two options have the value {$value}.";
            }

            $seen[$value] = true;

            if (isset($option['label']) && ! is_string($option['label'])) {
                return 'An option has a label that is not text.';
            }
        }

        return null;
    }

    /** What is wrong with the fields' names and kinds an administrator wrote; null when they will do. */
    public static function fieldsError(mixed $fields): ?string
    {
        if (! is_array($fields)) {
            return 'The fields are not a list.';
        }

        foreach (self::DEFAULT_FIELDS as $field => $default) {
            $setup = $fields[$field] ?? null;

            if (! is_array($setup) || ! is_string($setup['label'] ?? null) || trim($setup['label']) === '') {
                return "Every field needs a name; {$field} has none.";
            }

            if (mb_strlen(trim($setup['label'])) > self::LABEL_MAX) {
                return 'A name is at most '.self::LABEL_MAX.' characters.';
            }

            // A kind not said is the default (typed into); one said must be one of the two
            if (in_array($field, self::LISTED, true) && isset($setup['kind']) && ! in_array($setup['kind'], self::KINDS, true)) {
                return "The {$field} field is typed into or chosen from its list.";
            }
        }

        return null;
    }

    /** The fields' names and kinds as they are kept: the five fields, each with its name, and the two with lists with their kind. */
    public static function cleanFields(mixed $fields): array
    {
        $clean = [];

        foreach (self::DEFAULT_FIELDS as $field => $default) {
            $clean[$field] = ['label' => is_array($fields) && is_string($fields[$field]['label'] ?? null) ? trim($fields[$field]['label']) : $default['label']];

            if (in_array($field, self::LISTED, true)) {
                $clean[$field]['kind'] = in_array($fields[$field]['kind'] ?? null, self::KINDS, true) ? $fields[$field]['kind'] : $default['kind'];
            }
        }

        return $clean;
    }

    /** What is wrong with the required flags an administrator wrote; null when they will do. */
    public static function requiredError(mixed $required): ?string
    {
        if (! is_array($required)) {
            return 'The required flags are not a list.';
        }

        foreach (['full_name', 'age', 'condition', 'region', 'consent'] as $field) {
            if (! array_key_exists($field, $required) || ! is_bool($required[$field])) {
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

    private static function listFields(mixed $fields): array
    {
        return self::cleanFields(is_array($fields) ? $fields : []);
    }

    /** A value as the list spells it when it is one of the list's whatever its case or its signs, as a file would be named by it; as typed otherwise. */
    private function spelledAsTheList(string $field, string $value): string
    {
        foreach ($this->config[$field.'s'] as $option) {
            if (self::slug($option['value']) === self::slug($value)) {
                return $option['value'];
            }
        }

        return $value;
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
