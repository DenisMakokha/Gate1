<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Models\SystemSetting;
use App\Services\CardService;
use App\Services\EmailService;
use App\Support\Frontend;
use App\Support\Settings;
use App\Support\TagForm;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class SettingsController extends Controller
{
    protected function toBool($value, bool $default = false): bool
    {
        if ($value === null) {
            return $default;
        }

        if (is_bool($value)) {
            return $value;
        }

        return filter_var($value, FILTER_VALIDATE_BOOLEAN, FILTER_NULL_ON_FAILURE) ?? $default;
    }

    public function index(Request $request): JsonResponse
    {
        $user = auth('api')->user();

        if (! $user->isAdmin()) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        $group = $request->get('group');
        $rows = SystemSetting::query()->when($group, fn ($asked) => $asked->where('group', $group))->orderBy('id')->get()->keyBy('key');
        $answer = [];

        // Every setting the server keeps, each with what it is (App\Support\Settings): the kind of value, what it may
        // be, whether a device is told when it changes, and its default until an administrator sets it. A setting that
        // has no row yet is answered with its default and is_set false, so that a page can set it
        foreach (Settings::all() as $key => $definition) {
            if ($group && $definition['group'] !== $group) {
                continue;
            }

            /** @var SystemSetting|null $row */
            $row = $rows->get($key);

            $answer[] = [
                'key' => $key,
                'group' => $definition['group'],
                'type' => $definition['type'],
                'description' => $row?->description,
                'value' => $row ? SystemSetting::cast($row) : Settings::defaultOf($definition),
                'is_set' => $row !== null,
                'kind' => $definition['kind'],
                'default' => $definition['default'],
                'devices' => $definition['devices'],
                'retired' => ($definition['retired'] ?? false),
                'min' => $definition['min'] ?? null,
                'max' => $definition['max'] ?? null,
                'max_length' => $definition['max_length'] ?? null,
                'choices' => $definition['choices'] ?? null,
                'fields' => $definition['fields'] ?? null,
            ];
        }

        // A row of no setting the server reads any more (a retired one, or one of an earlier build) is kept as it is
        foreach ($rows as $key => $row) {
            if (! isset($answer[$key]) && Settings::of($key) === null) {
                $answer[] = ['key' => $key, 'group' => $row->group, 'type' => $row->type, 'description' => $row->description, 'value' => SystemSetting::cast($row), 'is_set' => true, 'kind' => 'text', 'default' => '', 'devices' => false, 'retired' => true];
            }
        }

        return response()->json($answer);
    }

    public function update(Request $request): JsonResponse
    {
        $user = auth('api')->user();

        if (! $user->isAdmin()) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        $request->validate([
            'settings' => 'required|array',
            'settings.*.key' => 'required|string',
            'settings.*.value' => 'nullable',
        ]);

        // Every key is checked before anything is saved, so that a mistake in one leaves every key as it was: the
        // key must be a setting the server keeps (until 31 December 2026 one it did not have was skipped in silence,
        // the save answered 200, and the record named it as saved), and its value must be one it may keep (until the
        // same day any value was kept for a number or a switch). A refusal names the key, the rule and its numbers,
        // so that a page can say it in its own words under the field
        if ($error = $this->unknownSettingError($request->settings)) {
            return response()->json(['error' => 'invalid_setting'] + $error, 422);
        }

        foreach ($request->settings as $item) {
            $key = (string) $item['key'];

            // A secret shown masked is left as it is
            if (Settings::of($key)['kind'] === 'secret' && $item['value'] === '••••••••') {
                continue;
            }

            if ($fault = Settings::error($key, $item['value'] ?? null)) {
                return response()->json(['error' => 'invalid_setting', 'key' => $key] + $fault, 422);
            }
        }

        foreach ($request->settings as $item) {
            $key = (string) $item['key'];

            if (Settings::of($key)['kind'] === 'secret' && $item['value'] === '••••••••') {
                continue;
            }

            SystemSetting::set($key, Settings::valueToKeep($key, $item['value'] ?? null));
        }

        AuditLog::log('settings.update', $user, 'SystemSetting', null, null, [
            'keys' => collect($request->settings)->pluck('key')->toArray(),
        ]);

        return response()->json(['message' => 'Settings updated successfully']);
    }

    /**
     * A key that is no setting of the server (the tag form's own keys are asked of the form): the
     * key and a sentence for the person. Refused before anything is saved, so the record of a save
     * names what was saved.
     */
    private function unknownSettingError(array $settings): ?array
    {
        $asked = collect($settings)->pluck('key')->filter()->values()->all();
        $kept = SystemSetting::query()->whereIn('key', $asked)->pluck('key')->all();

        foreach ($asked as $key) {
            if (Settings::of($key) === null && ! in_array($key, $kept, true)) {
                return ['key' => $key, 'message' => 'There is no setting named '.$key.'.'];
            }
        }

        return null;
    }

    /**
     * What editors have typed into Condition and Region that is on no list, with how many clips carry
     * each (03, Settings; the Tag form's page): so that an administrator can offer a value from now on
     * with one click, instead of reading it nowhere.
     */
    public function tagFormInUse(): JsonResponse
    {
        if (! auth('api')->user()?->isAdmin()) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        return response()->json(['in_use' => TagForm::current()->typedBeyondTheLists()]);
    }

    public function getSmtp(): JsonResponse
    {
        $user = auth('api')->user();

        if (! $user->isAdmin()) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        $settings = SystemSetting::where('group', 'smtp')->get()->keyBy('key');

        return response()->json([
            'smtp_host' => $settings['smtp_host']->value ?? '',
            'smtp_port' => (int) ($settings['smtp_port']->value ?? 587),
            'smtp_username' => $settings['smtp_username']->value ?? '',
            'smtp_password' => $settings['smtp_password']->value ? '••••••••' : '',
            'smtp_encryption' => $settings['smtp_encryption']->value ?? 'tls',
            'smtp_from_address' => $settings['smtp_from_address']->value ?? '',
            'smtp_from_name' => $settings['smtp_from_name']->value ?? 'Gate 1 System',
        ]);
    }

    public function updateSmtp(Request $request): JsonResponse
    {
        $user = auth('api')->user();

        if (! $user->isAdmin()) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        $request->validate([
            'smtp_host' => 'required|string',
            'smtp_port' => 'required|integer|min:1|max:65535',
            'smtp_username' => 'nullable|string',
            'smtp_password' => 'nullable|string',
            'smtp_encryption' => 'required|in:tls,ssl,none',
            'smtp_from_address' => 'required|clean_email',
            'smtp_from_name' => 'required|string',
        ], [
            // As above: the page's own words, shown under the field they are about
            'smtp_host.required' => 'Say the mail server.',
            'smtp_port.required' => 'Say the port.',
            'smtp_port.integer' => 'The port is a number.',
            'smtp_port.min' => 'The port is a number from 1 to 65535.',
            'smtp_port.max' => 'The port is a number from 1 to 65535.',
            'smtp_encryption.required' => 'Choose the security.',
            'smtp_encryption.in' => 'Choose TLS, SSL or None.',
            'smtp_from_address.required' => 'Say the from address.',
            'smtp_from_address.clean_email' => 'The from address is not an email address.',
            'smtp_from_name.required' => 'Say the from name.',
        ]);

        SystemSetting::set('smtp_host', $request->smtp_host);
        SystemSetting::set('smtp_port', $request->smtp_port);
        SystemSetting::set('smtp_username', $request->smtp_username);

        // Only update password if not masked
        if ($request->smtp_password && $request->smtp_password !== '••••••••') {
            SystemSetting::set('smtp_password', $request->smtp_password);
        }

        SystemSetting::set('smtp_encryption', $request->smtp_encryption);
        SystemSetting::set('smtp_from_address', $request->smtp_from_address);
        SystemSetting::set('smtp_from_name', $request->smtp_from_name);

        AuditLog::log('settings.smtp_update', $user);

        return response()->json(['message' => 'SMTP settings updated successfully']);
    }

    public function testSmtp(Request $request): JsonResponse
    {
        $user = auth('api')->user();

        if (! $user->isAdmin()) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        $request->validate([
            'email' => 'required|clean_email',
        ]);

        $emailService = new EmailService;

        // First test connection
        $connectionTest = $emailService->testConnection();

        if (! $connectionTest['success']) {
            return response()->json([
                'success' => false,
                'message' => 'Connection failed: '.$connectionTest['message'],
            ], 400);
        }

        // Send test email
        $sent = $emailService->sendTestMail($request->email);

        if ($sent) {
            AuditLog::log('settings.smtp_test', $user, null, null, null, [
                'test_email' => $request->email,
            ]);

            return response()->json([
                'success' => true,
                'message' => 'Test email sent successfully to '.$request->email,
            ]);
        }

        return response()->json([
            'success' => false,
            'message' => 'Failed to send test email',
        ], 400);
    }

    /** The switch that stops the clearing of cards everywhere (06, S-11): an administrator's, read by the coordinator too. */
    public function clearCard(CardService $cards): JsonResponse
    {
        return response()->json(['enabled' => $cards->clearingEnabled()]);
    }

    public function updateClearCard(Request $request, CardService $cards): JsonResponse
    {
        $request->validate(['enabled' => 'required|boolean']);

        $answer = $cards->saveClearingEnabled($request->user(), (bool) $request->boolean('enabled'));

        return response()->json($answer);
    }

    public function getGeneral(): JsonResponse
    {
        $user = auth('api')->user();

        if (! $user->isAdmin()) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        return response()->json([
            'app_name' => SystemSetting::get('app_name', 'Gate 1 System'),
            // The setting only when it is a real address: the default seeded was a developer's
            'app_url' => Frontend::setting() ?? '',
            'app_url_in_use' => Frontend::url(),
            'require_approval' => $this->toBool(SystemSetting::get('require_approval', true), true),
            'allow_self_registration' => $this->toBool(SystemSetting::get('allow_self_registration', true), true),
        ]);
    }

    public function updateGeneral(Request $request): JsonResponse
    {
        $user = auth('api')->user();

        if (! $user->isAdmin()) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        $request->validate([
            'app_name' => 'required|string|max:100',
            'app_url' => 'nullable|url|max:255',
            'require_approval' => 'required|boolean',
            'allow_self_registration' => 'required|boolean',
        ], [
            // The page shows a refusal under its field as the server says it: in the page's own words, never the framework's with the field's raw name
            'app_name.required' => 'Say what the server calls itself.',
            'app_name.max' => 'The name is at most 100 characters.',
            'app_url.url' => 'The dashboard\'s address is not an address.',
            'app_url.max' => 'The dashboard\'s address is at most 255 characters.',
        ]);

        SystemSetting::set('app_name', $request->app_name);
        // Empty, or a developer's address: the installer's is used again
        SystemSetting::set('app_url', Frontend::real((string) $request->app_url) ?? '');
        SystemSetting::set('require_approval', $request->require_approval ? 'true' : 'false');
        SystemSetting::set('allow_self_registration', $request->allow_self_registration ? 'true' : 'false');

        AuditLog::log('settings.general_update', $user);

        return response()->json(['message' => 'General settings updated successfully']);
    }
}
