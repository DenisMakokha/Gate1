<?php

namespace App\Http\Middleware;

use App\Models\Agent;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * The routes of the upload flow are called by a device, not only by an
 * account. The device is named in the X-Agent-Id header, must belong to the
 * signed-in account, and must be allowed in: approved, and not withdrawn.
 */
class EnsureAgentDevice
{
    public function handle(Request $request, Closure $next): Response
    {
        $agentId = trim((string) $request->header('X-Agent-Id'));

        if ($agentId === '') {
            return $this->refuse('device_required', 'Name the device in the X-Agent-Id header.');
        }

        // A device that does not exist and one that belongs to someone else
        // answer the same, so that device ids cannot be probed
        $device = Agent::where('agent_id', $agentId)->where('user_id', auth('api')->id())->first();

        if (! $device) {
            return $this->refuse('device_not_recognised', 'This device is not registered to this account.');
        }

        if ($device->enrollment_state === Agent::ENROLLMENT_REVOKED || $device->status === 'revoked') {
            return $this->refuse('device_revoked', 'This device has been withdrawn. Ask an administrator.');
        }

        if (! $device->isEnrolled()) {
            return $this->refuse('device_pending', 'This device is waiting for approval.');
        }

        $request->attributes->set('agent_device', $device);

        return $next($request);
    }

    private function refuse(string $error, string $message): Response
    {
        return response()->json(['error' => $error, 'message' => $message], 403);
    }
}
