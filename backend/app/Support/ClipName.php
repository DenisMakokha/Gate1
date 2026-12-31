<?php

namespace App\Support;

/**
 * A clip's file name carries the person's details, shaped
 * FULLNAME_AGE_CONDITION_REGION. The name may hold several words, so the last
 * three parts are the age, the condition and the region:
 * MARY_WANJIKU_34_ASTHMA_NAIROBI.
 *
 * This is the one place that rule lives: indexing, the repair command and any
 * later client all read a name the same way.
 */
class ClipName
{
    /**
     * A file's name as the person's details. Since 31 December 2026 the name is read by the tag
     * form's template first (TagForm::readName), so that `MARY_WANJIKU_34_ASTHMA_NAIROBI__7F3A91C2`
     * is Mary Wanjiku, 34, asthma, Nairobi; until then the last three parts were the age, the
     * condition and the region, so that name read as a person called Mary Wanjiku 34 with no age.
     * A name the template does not fit is read by the older rule.
     *
     * @return array{full_name: ?string, age: ?int, condition: ?string, region: ?string}
     */
    public static function read(string $filename): array
    {
        $byTemplate = TagForm::current()->readName($filename);

        if ($byTemplate !== null) {
            return [
                'full_name' => $byTemplate['full_name'] !== '' ? $byTemplate['full_name'] : null,
                'age' => $byTemplate['age'] !== null ? (int) $byTemplate['age'] : null,
                'condition' => $byTemplate['condition'] !== '' ? $byTemplate['condition'] : null,
                'region' => $byTemplate['region'] !== '' ? $byTemplate['region'] : null,
            ];
        }

        $parts = array_values(array_filter(explode('_', pathinfo($filename, PATHINFO_FILENAME)), 'strlen'));

        if (count($parts) < 4) {
            return ['full_name' => null, 'age' => null, 'condition' => null, 'region' => null];
        }

        $agePart = $parts[count($parts) - 3];
        $age = ctype_digit($agePart) ? (int) $agePart : null;

        return [
            'full_name' => implode(' ', array_slice($parts, 0, -3)),
            'age' => $age !== null && $age <= 200 ? $age : null,
            'condition' => $parts[count($parts) - 2],
            'region' => $parts[count($parts) - 1],
        ];
    }

    /**
     * What is missing or unusual in a name. Name and condition are what a case
     * is found by, so a name without them is an error; age and region can be
     * completed later, so they are warnings.
     *
     * @return array{status: string, issues: array<int, array{field: string, message: string}>}
     */
    public static function review(string $filename): array
    {
        $details = self::read($filename);
        $issues = [];
        $status = 'valid';

        // A name may hold several words; inside a word, underscores are expected
        if (strpos(pathinfo($filename, PATHINFO_FILENAME), ' ') !== false) {
            $issues[] = ['field' => 'format', 'message' => 'Use underscores instead of spaces'];
            $status = 'warning';
        }

        if (empty($details['full_name'])) {
            $issues[] = ['field' => 'full_name', 'message' => 'Name is missing or unclear'];
            $status = 'error';
        }

        if (empty($details['age'])) {
            $issues[] = ['field' => 'age', 'message' => 'Age is missing'];
            $status = $status === 'error' ? 'error' : 'warning';
        }

        if (empty($details['condition'])) {
            $issues[] = ['field' => 'condition', 'message' => 'Condition is missing'];
            $status = 'error';
        }

        if (empty($details['region'])) {
            $issues[] = ['field' => 'region', 'message' => 'Region is missing'];
            $status = $status === 'error' ? 'error' : 'warning';
        }

        return [
            'status' => $status,
            'issues' => $issues,
        ];
    }
}
