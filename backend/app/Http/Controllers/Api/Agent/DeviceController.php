<?php

namespace App\Http\Controllers\Api\Agent;

use App\Http\Controllers\Controller;
use App\Models\Agent;
use App\Services\DeviceService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * Devices of the agent: a computer joins, is told its settings, and says it
 * is still there. An administrator decides which devices may in.
 * docs/upgrade/03-api.md, section 2.
 */
class DeviceController extends Controller
{
    public function __construct(private readonly DeviceService $devices)
    {
    }

    public function enrol(Request $request): JsonResponse
    {
        $data = $request->validate([
            'device_id' => 'required|string|max:255',
            'device_name' => 'nullable|string|max:255',
            'os' => 'nullable|string|max:100',
            'os_version' => 'nullable|string|max:100',
            'app_version' => 'nullable|string|max:50',
            'working_root' => 'nullable|string|max:500',
            'disk_type' => 'nullable|string|in:ssd,hdd,unknown',
            'encryption_enabled' => 'nullable|boolean',
            'device_type' => 'nullable|string|in:editor,backup_station',
            'pinned_ca_fp' => 'nullable|string|max:128',
        ]);

        $result = $this->devices->enrol(auth('api')->user(), $data);

        return response()->json($result['body'], $result['status']);
    }

    public function config(Request $request): JsonResponse
    {
        return response()->json($this->devices->config($this->device($request)));
    }

    public function heartbeat(Request $request): JsonResponse
    {
        $data = $request->validate([
            'disk.type' => 'nullable|string|in:ssd,hdd,unknown',
            'disk.free_mb' => 'nullable|integer|min:0',
            'encryption_enabled' => 'nullable|boolean',
            'app_version' => 'nullable|string|max:50',
            'os_version' => 'nullable|string|max:100',
            'latency_ms' => 'nullable|integer|min:0',
            // Shown on the device's own screen; the server keeps no counts from devices
            'counts' => 'nullable|array',
            'counts.copying' => 'nullable|integer|min:0',
            'counts.uploading' => 'nullable|integer|min:0',
            'counts.queued_uploads' => 'nullable|integer|min:0',
        ]);

        return response()->json($this->devices->heartbeat($this->device($request), $data));
    }

    public function index(Request $request): JsonResponse
    {
        $data = $request->validate([
            'state' => 'nullable|string|in:pending,approved,revoked',
        ]);

        return response()->json(['devices' => $this->devices->devices($data['state'] ?? null)]);
    }

    public function approve(Request $request, string $agentId): JsonResponse
    {
        $device = $this->devices->approve($this->knownDevice($agentId), auth('api')->user());

        return response()->json(['device' => $this->devices->describe($device)]);
    }

    public function revoke(Request $request, string $agentId): JsonResponse
    {
        $data = $request->validate([
            'reason' => 'nullable|string|max:500',
        ]);

        $device = $this->devices->revoke($this->knownDevice($agentId), auth('api')->user(), $data['reason'] ?? null);

        return response()->json(['device' => $this->devices->describe($device)]);
    }

    private function device(Request $request): Agent
    {
        return $request->attributes->get('agent_device');
    }

    /** Devices are named by their public id (EDT-…). */
    private function knownDevice(string $agentId): Agent
    {
        return Agent::where('agent_id', $agentId)->firstOrFail();
    }
}
