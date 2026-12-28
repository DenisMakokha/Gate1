<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Event;
use App\Services\CleanupService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * Local cleanup as the leaders see it and administrators set it (docs/upgrade/07-delivery-plan.md,
 * 6.4; 05, section 7): the policy, the board of every meeting whose clips are on computers, and
 * what an administrator does about one meeting: hold it, release it, start it now.
 */
class CleanupController extends Controller
{
    public function __construct(private readonly CleanupService $cleanup)
    {
    }

    public function policy(): JsonResponse
    {
        return response()->json(['settings' => $this->cleanup->policy()]);
    }

    public function savePolicy(Request $request): JsonResponse
    {
        $known = ['enabled', 'trash_after_days', 'purge_after_days', 'unkept'];
        $settings = $request->validate(['enabled' => 'nullable|boolean', 'trash_after_days' => 'nullable', 'purge_after_days' => 'nullable', 'unkept' => 'nullable|boolean']);
        $unknown = array_diff(array_keys($request->all()), $known);

        // A setting there is no such name for is refused before anything is kept
        if ($unknown !== []) {
            return response()->json(['ok' => false, 'error' => 'bad_setting', 'key' => array_values($unknown)[0], 'message' => 'There is no setting named cleanup.'.array_values($unknown)[0].'.'], 422);
        }

        $answer = $this->cleanup->savePolicy($request->user(), array_filter($settings, fn ($value) => $value !== null));

        return response()->json($answer, $answer['ok'] ? 200 : $answer['status']);
    }

    public function board(Request $request): JsonResponse
    {
        $meeting = $request->filled('event_id') ? Event::whereKey($request->integer('event_id'))->first() : null;

        return response()->json($this->cleanup->board($meeting) + ['ok' => true]);
    }

    public function hold(Request $request, int $eventId): JsonResponse
    {
        return $this->acted($this->cleanup->hold($request->user(), $this->meeting($eventId), $request->input('reason')));
    }

    public function release(Request $request, int $eventId): JsonResponse
    {
        return $this->acted($this->cleanup->release($request->user(), $this->meeting($eventId)));
    }

    public function start(Request $request, int $eventId): JsonResponse
    {
        return $this->acted($this->cleanup->startNow($request->user(), $this->meeting($eventId)));
    }

    private function meeting(int $eventId): Event
    {
        return Event::whereKey($eventId)->firstOrFail();
    }

    private function acted(array $answer): JsonResponse
    {
        return response()->json($answer + ['ok' => true], $answer['ok'] ? 200 : $answer['status']);
    }
}
