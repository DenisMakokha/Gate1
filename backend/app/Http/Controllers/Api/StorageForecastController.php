<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Event;
use App\Services\BackupService;
use App\Services\StorageForecast;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * The storage forecast (08, section 11): GET /storage, read by whoever runs the meeting with the
 * storage team. The meeting is named, or the one in progress; without one, nothing is said.
 *
 * Until 30 December 2026 the route read columns the registry of Phase 6 replaced, so it had been a
 * server error, and it refused the coordinator the menu and the manuals send there; its disk detail
 * and its alert check were called by nothing (the server's room is the clock's own alert).
 */
class StorageForecastController extends Controller
{
    public function __construct(private readonly StorageForecast $forecast, private readonly BackupService $backup)
    {
    }

    public function index(Request $request): JsonResponse
    {
        $request->validate(['event_id' => 'nullable|integer|exists:events,id']);

        $meeting = $request->filled('event_id') ? Event::find($request->integer('event_id')) : $this->backup->activeMeeting();

        return response()->json($this->forecast->reportOf($meeting));
    }
}
