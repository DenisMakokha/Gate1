<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Event;
use App\Services\OversightService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * The oversight endpoints of 03-api section 7: every number counted on the server from records
 * (05-oversight), scoped to what the viewer may see.
 */
class OversightController extends Controller
{
    public function __construct(private readonly OversightService $oversight)
    {
    }

    public function overview(Request $request): JsonResponse
    {
        return response()->json($this->oversight->overview($request->user(), $this->meeting($request)));
    }

    public function groups(Request $request): JsonResponse
    {
        return response()->json($this->oversight->groups($request->user(), $this->meeting($request)));
    }

    public function editors(Request $request): JsonResponse
    {
        $groupId = $request->integer('group_id') ?: null;
        $board = $this->oversight->editors($request->user(), $this->meeting($request), $groupId);

        if (! $board['ok']) {
            return response()->json(['error' => $board['error'], 'message' => $board['message']], $board['status']);
        }

        return response()->json($board);
    }

    public function clips(Request $request, int $user): JsonResponse
    {
        $status = (string) ($request->query('status') ?? 'undecided');
        $list = $this->oversight->clips($request->user(), $this->meeting($request), $user, $status);

        if (! $list['ok']) {
            return response()->json(['error' => $list['error'], 'message' => $list['message']], $list['status']);
        }

        return response()->json($list);
    }

    public function exceptions(Request $request): JsonResponse
    {
        return response()->json($this->oversight->exceptions($request->user(), $this->meeting($request)));
    }

    /** The editor's own numbers, for the agent's home screen (05, section 3.6): the meeting in progress, or `404 no_active_event`. */
    public function me(Request $request): JsonResponse
    {
        $meeting = Event::where('status', 'active')->orderByDesc('start_date')->first();

        if (! $meeting) {
            return response()->json(['ok' => false, 'error' => 'no_active_event', 'message' => 'No meeting is in progress.'], 404);
        }

        return response()->json($this->oversight->mine($request->user(), $meeting));
    }

    /** The editor board as CSV: what is on screen, as a file for the daily review. */
    public function export(Request $request)
    {
        $meeting = $this->meeting($request);
        $csv = $this->oversight->export($request->user(), $meeting);

        return response($csv, 200, [
            'Content-Type' => 'text/csv; charset=UTF-8',
            'Content-Disposition' => 'attachment; filename="oversight-'.$meeting->code.'-'.now()->format('Ymd-Hi').'.csv"',
        ]);
    }

    public function nudge(Request $request, int $user): JsonResponse
    {
        $data = $request->validate(['message' => 'nullable|string|max:500']);
        $nudge = $this->oversight->nudge($request->user(), $this->meeting($request), $user, $data['message'] ?? null);

        if (! $nudge['ok']) {
            return response()->json(['error' => $nudge['error'], 'message' => $nudge['message']], $nudge['status']);
        }

        return response()->json($nudge, 201);
    }

    private function meeting(Request $request): Event
    {
        $meeting = Event::whereKey($request->integer('event_id'))->firstOrFail();

        abort_unless($meeting !== null, 404);

        return $meeting;
    }
}
