<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Event;
use App\Services\ActivityService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * What happened in the meeting (the Activity page; 03, what happened). One route, answered from
 * the server's own records (ActivityService). Until 30 December 2026 the three routes here read a
 * table nothing ever wrote to, and the counts answered a server error on PostgreSQL.
 */
class ActivityFeedController extends Controller
{
    public function __construct(private readonly ActivityService $activity)
    {
    }

    public function index(Request $request): JsonResponse
    {
        $user = auth('api')->user();

        if (!$user->hasOperationalAccess() && !$user->isGroupLeader()) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        $asked = $request->validate([
            'event_id' => 'nullable|integer|exists:events,id',
            'day' => 'nullable|date_format:Y-m-d',
            'kind' => 'nullable|in:cards,issues,shifts,meeting',
            'before' => 'nullable|string|max:64',
            'limit' => 'nullable|integer|min:1|max:100',
        ]);

        // The meeting in progress when none is named; without one there is nothing to read
        $eventId = (int) ($asked['event_id'] ?? 0);
        if ($eventId === 0) {
            $eventId = (int) Event::where('status', 'active')->value('id');
        }

        if ($eventId === 0) {
            return response()->json(['error' => 'No active event. Activate an event before reading what happened.', 'code' => 'NO_ACTIVE_EVENT'], 409);
        }

        $day = $asked['day'] ?? now()->toDateString();

        return response()->json($this->activity->read($user, $eventId, $day, $asked['kind'] ?? null, $asked['before'] ?? null, (int) ($asked['limit'] ?? 50)) + [
            'event_id' => $eventId,
            'generated_at' => now()->toIso8601String(),
        ]);
    }
}
