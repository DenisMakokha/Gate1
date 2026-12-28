<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Event;
use App\Services\RetentionService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * The retention report as leaders read it and an administrator acts on it (docs/upgrade/07-
 * delivery-plan.md, 6.6): what each closed meeting holds and whether it may be archived; the
 * days an administrator sets once for every meeting; and archiving a meeting as a record.
 */
class RetentionController extends Controller
{
    public function __construct(private readonly RetentionService $retention)
    {
    }

    public function board(Request $request): JsonResponse
    {
        $meeting = $request->filled('event_id') ? Event::whereKey($request->integer('event_id'))->first() : null;

        return response()->json($this->retention->board($meeting) + ['ok' => true]);
    }

    public function savePolicy(Request $request): JsonResponse
    {
        $request->validate(['archive_after_days' => 'required']);

        $answer = $this->retention->savePolicy($request->user(), $request->input('archive_after_days'));

        return response()->json($answer, $answer['ok'] ? 200 : $answer['status']);
    }

    public function archive(Request $request, int $eventId): JsonResponse
    {
        $request->validate(['note' => 'nullable|string|max:1000']);

        $answer = $this->retention->archive($request->user(), Event::whereKey($eventId)->firstOrFail(), $request->input('note'));

        return response()->json($answer, $answer['ok'] ? 200 : $answer['status']);
    }
}
