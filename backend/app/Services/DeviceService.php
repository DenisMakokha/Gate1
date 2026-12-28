<?php

namespace App\Services;

use App\Models\Agent;
use App\Models\AuditLog;
use App\Models\Event;
use App\Models\SystemSetting;
use App\Models\User;
use App\Services\CleanupService;
use App\Support\TagForm;
use App\Support\UploadPolicy;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * Devices of the agent: how a computer joins, what it is told, and how it
 * says it is still there. docs/upgrade/03-api.md, section 2.
 *
 * A device joins by enrolling for the account that is signed in. From then
 * on it is named in the X-Agent-Id header of every call it makes, and a
 * device an administrator has withdrawn is refused everywhere.
 */
class DeviceService
{
    private const DEFAULT_EXTENSIONS = ['mp4', 'mov', 'mts', 'm2ts', 'mxf', 'avi'];

    private const DEFAULT_SIDECARS = ['jpg', 'thm', 'xmp', 'wav', 'nrt'];

    /** Minutes since its last sign of life that a device counts as online. */
    private const ONLINE_MINUTES = 2;

    public function __construct(private readonly CleanupService $cleanup)
    {
    }

    /**
     * Registers a device, or recognises it when it comes back.
     *
     * @return array{status: int, body: array}
     */
    public function enrol(User $user, array $info): array
    {
        $autoApprove = (bool) (SystemSetting::get('devices.auto_approve') ?? true);

        $found = DB::transaction(function () use ($user, $info, $autoApprove) {
            $device = Agent::withTrashed()->where('device_id', $info['device_id'])->lockForUpdate()->first();

            if ($device !== null && ! $device->trashed() && (int) $device->user_id !== (int) $user->id) {
                return ['refusal' => $this->refuse(409, 'device_owned_by_other_user', 'This device is already registered to another account.')];
            }

            // A device that was retired and comes back joins again from the start
            $joining = $device === null || $device->trashed();

            if ($device === null) {
                $device = new Agent([
                    // A placeholder until the row has its number; unique all the same
                    'agent_id' => 'EDT-' . strtoupper(Str::random(10)),
                    'user_id' => $user->id,
                    'device_id' => $info['device_id'],
                    'token' => Str::random(64),
                    'status' => 'active',
                    // The earlier agent only indexed clips; devices of the new agent upload them
                    'sync_mode' => 'full_upload',
                    'device_type' => $info['device_type'] ?? Agent::TYPE_EDITOR,
                    'enrollment_state' => $autoApprove ? Agent::ENROLLMENT_APPROVED : Agent::ENROLLMENT_PENDING,
                    'approved_at' => $autoApprove ? now() : null,
                ]);
                $device->save();

                // The number follows the row, so it is never given twice
                $device->agent_id = 'EDT-' . str_pad((string) $device->id, 3, '0', STR_PAD_LEFT);
            } elseif ($device->trashed()) {
                $device->restore();

                $device->fill([
                    'user_id' => $user->id,
                    'status' => 'active',
                    'device_type' => $info['device_type'] ?? Agent::TYPE_EDITOR,
                    'enrollment_state' => Agent::ENROLLMENT_PENDING,
                    'approved_at' => null,
                    'approved_by' => null,
                    'revoked_at' => null,
                    'revoke_reason' => null,
                ]);
            }

            $device->fill([
                'device_name' => $info['device_name'] ?? null,
                'os' => $info['os'] ?? null,
                'os_version' => $info['os_version'] ?? null,
                'app_version' => $info['app_version'] ?? null,
                // The screens that show devices today read this field
                'agent_version' => $info['app_version'] ?? null,
                'working_root' => $info['working_root'] ?? null,
                'disk_type' => $info['disk_type'] ?? null,
                'encryption_enabled' => $info['encryption_enabled'] ?? null,
                'pinned_ca_fp' => $info['pinned_ca_fp'] ?? null,
                'last_seen_at' => now(),
                'last_ip' => request()->ip(),
            ]);

            // Approved when the setting says so; one an administrator withdrew stays withdrawn
            if ($device->enrollment_state === Agent::ENROLLMENT_PENDING && $autoApprove) {
                $device->enrollment_state = Agent::ENROLLMENT_APPROVED;
                $device->approved_at = now();
            }

            $device->save();

            return ['device' => $device, 'joining' => $joining];
        });

        if (isset($found['refusal'])) {
            return $found['refusal'];
        }

        $device = $found['device'];
        $joining = $found['joining'];

        if ($device->isRevoked()) {
            return [
                'status' => 403,
                'body' => [
                    'error' => 'device_revoked',
                    'message' => 'This device has been withdrawn. Ask an administrator.',
                    'agent_id' => $device->agent_id,
                    'enrollment_state' => $device->enrollment_state,
                ],
            ];
        }

        if ($joining) {
            AuditLog::log('agent.enrol', $user, 'Agent', $device->id, null, [
                'device_type' => $device->device_type,
                'enrollment_state' => $device->enrollment_state,
            ]);
        }

        return [
            'status' => $joining ? 201 : 200,
            'body' => [
                'agent_id' => $device->agent_id,
                'enrollment_state' => $device->enrollment_state,
                'server_time' => now()->toISOString(),
            ],
        ];
    }

    /** Everything a device needs in one answer. */
    public function config(Agent $device): array
    {
        return [
            'server_time' => now()->toISOString(),
            'config_version' => $this->version($this->versionedParts()),
            'device' => [
                'agent_id' => $device->agent_id,
                'device_type' => $device->device_type,
                'enrollment_state' => $device->enrollment_state,
            ],
            'event' => $this->activeMeeting(),
            'policies' => $this->policies(),
            // The form an editor fills for a clip (03, section 5); part of the version, so that a change is heard of
            'tag_form' => TagForm::current()->config(),
        ];
    }

    /**
     * The device says it is there. What it reports about its disk is kept;
     * the counts it sends are for its own screen, because the server counts
     * from records and never from what devices say.
     *
     * Whether anything is on this computer that the cleanup could touch is said
     * with the answer (07, 6.4), so that the computer asks for the plan only then.
     *
     * @return array{ok: bool, server_time: string, config_version: int, cleanup_due: bool}
     */
    public function heartbeat(Agent $device, array $report): array
    {
        // Everything in a report is optional: what the device does not say stays as it was
        $kept = ['last_seen_at' => now(), 'last_ip' => request()->ip()];
        foreach (['disk.type' => 'disk_type', 'disk.free_mb' => 'free_disk_mb', 'encryption_enabled' => 'encryption_enabled', 'app_version' => 'app_version', 'os_version' => 'os_version'] as $told => $column) {
            $value = Arr::get($report, $told);
            if ($value !== null) {
                $kept[$column] = $value;
            }
        }

        $device->fill($kept);

        if (isset($report['latency_ms'])) {
            $device->latency_ms = $report['latency_ms'];
        }

        $device->save();

        return [
            'ok' => true,
            'server_time' => now()->toISOString(),
            'config_version' => $this->version($this->versionedParts()),
            'cleanup_due' => $this->cleanup->due($device),
        ];
    }

    /** Devices for the administrator's list, newest first, or only those in one state. */
    public function devices(?string $state): array
    {
        return Agent::query()
            ->with('user')
            ->when($state !== null && $state !== '', fn ($query) => $query->where('enrollment_state', $state))
            ->orderByDesc('id')
            ->get()
            ->map(fn (Agent $device) => $this->describe($device))
            ->values()
            ->all();
    }

    public function approve(Agent $device, User $admin): Agent
    {
        $device = DB::transaction(function () use ($device, $admin) {
            $device = Agent::whereKey($device->id)->lockForUpdate()->firstOrFail();

            $device->fill([
                'enrollment_state' => Agent::ENROLLMENT_APPROVED,
                'approved_by' => $admin->id,
                'approved_at' => now(),
                'revoked_at' => null,
                'revoke_reason' => null,
                'status' => 'active',
            ])->save();

            return $device;
        });

        AuditLog::log('agent.approve', $admin, 'Agent', $device->id);

        return $device;
    }

    public function revoke(Agent $device, User $admin, ?string $reason): Agent
    {
        $device = DB::transaction(function () use ($device, $admin, $reason) {
            $device = Agent::whereKey($device->id)->lockForUpdate()->firstOrFail();

            $device->fill([
                'enrollment_state' => Agent::ENROLLMENT_REVOKED,
                'revoked_at' => now(),
                'revoke_reason' => $reason,
                'status' => 'revoked',
            ])->save();

            return $device;
        });

        AuditLog::log('agent.revoke', $admin, 'Agent', $device->id, null, ['reason' => $reason], $reason);

        return $device;
    }

    /** The meeting in progress, in the words the device needs. */
    private function activeMeeting(): ?array
    {
        $event = Event::where('status', 'active')->orderByDesc('start_date')->first();

        return $event?->only(['id', 'code', 'name', 'status', 'closeout_state', 'timezone']);
    }

    private function policies(): array
    {
        return [
            'clear_card_enabled' => (bool) (SystemSetting::get('clear_card.enabled') ?? true),
            'stale_after_seconds' => (int) (SystemSetting::get('oversight.stale_after_seconds') ?? 90),
            'upload' => UploadPolicy::current()->toConfig(),
            'ingest' => [
                'extensions' => SystemSetting::get('ingest.extensions') ?? self::DEFAULT_EXTENSIONS,
                'sidecars' => SystemSetting::get('ingest.sidecars') ?? self::DEFAULT_SIDECARS,
            ],
        ];
    }

    /**
     * What a device must hear about when it changes. Anything in here is
     * part of the version; nothing else is.
     */
    private function versionedParts(): array
    {
        return ['event' => $this->activeMeeting(), 'policies' => $this->policies(), 'tag_form' => TagForm::current()->config()];
    }

    /**
     * The version is made from the content itself, so it can never be out of
     * step with what the device is told.
     */
    private function version(array $parts): int
    {
        return crc32(json_encode($parts) ?: '');
    }

    /** A device as the administrator's screens show it: no token, no counters. */
    public function describe(Agent $device): array
    {
        return [
            'agent_id' => $device->agent_id,
            'device_name' => $device->device_name,
            'device_type' => $device->device_type,
            'os' => $device->os,
            'os_version' => $device->os_version,
            'app_version' => $device->app_version,
            'working_root' => $device->working_root,
            'enrollment_state' => $device->enrollment_state,
            'online' => $device->last_seen_at !== null && $device->last_seen_at->gt(now()->subMinutes(self::ONLINE_MINUTES)),
            'last_seen_at' => $device->last_seen_at?->toISOString(),
            'enrolled_at' => $device->created_at?->toISOString(),
            'approved_at' => $device->approved_at?->toISOString(),
            'revoked_at' => $device->revoked_at?->toISOString(),
            'revoke_reason' => $device->revoke_reason,
            'owner' => $device->user ? ['id' => $device->user->id, 'name' => $device->user->name] : null,
        ];
    }

    /** @return array{status: int, body: array} */
    private function refuse(int $status, string $error, string $message): array
    {
        return ['status' => $status, 'body' => ['error' => $error, 'message' => $message]];
    }
}
