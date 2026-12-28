<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Services\NotificationService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/** What the server tells a person in the app (03-api, section 7). */
class NotificationController extends Controller
{
    public function __construct(private readonly NotificationService $notifications)
    {
    }

    public function index(Request $request): JsonResponse
    {
        return response()->json(['notifications' => $this->notifications->for($request->user()), 'unread' => $this->notifications->unreadCount($request->user())]);
    }

    public function read(Request $request, int $id): JsonResponse
    {
        return $this->notifications->markRead($request->user(), $id)
            ? response()->json(['ok' => true])
            : response()->json(['error' => 'not_found', 'message' => 'No such notification.'], 404);
    }

    public function readAll(Request $request): JsonResponse
    {
        return response()->json(['ok' => true, 'read' => $this->notifications->markAllRead($request->user())]);
    }
}
