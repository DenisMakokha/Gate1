<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Camera;
use App\Models\AuditLog;
use App\Models\Event;
use App\Models\Group;
use App\Models\SdCard;
use Illuminate\Http\Request;
use Illuminate\Http\JsonResponse;

class CameraController extends Controller
{
    protected function resolveEventId(Request $request): ?int
    {
        $eventId = $request->get('event_id');
        if ($eventId) {
            return (int) $eventId;
        }

        $active = Event::where('status', 'active')->orderByDesc('start_date')->first();
        return $active?->id;
    }

    /**
     * The cards seen in the meeting in the given camera numbers, in the order they were
     * first seen, grouped by camera number. Of a card, only what the page shows.
     */
    private function cardsOfTheMeeting(int $eventId, array $cameraNumbers): \Illuminate\Support\Collection
    {
        if ($cameraNumbers === []) {
            return collect();
        }

        return SdCard::query()
            ->where('current_event_id', $eventId)
            ->whereIn('camera_number', $cameraNumbers)
            ->orderBy('last_seen_at')
            ->orderBy('id')
            ->get(['id', 'sd_label', 'card_status', 'camera_number', 'current_event_id', 'last_seen_at'])
            ->groupBy('camera_number');
    }

    /**
     * Whether another camera of the meeting already has this code, or this number
     * (a number names one camera in a meeting, whatever its code says): the field
     * and a sentence for the person, or null.
     *
     * @return array{0: string, 1: string}|null
     */
    private function takenInMeeting(int $eventId, string $cameraId, int $cameraNumber, ?int $exceptId): ?array
    {
        $query = Camera::where('event_id', $eventId)->where('id', '!=', $exceptId ?? 0);

        if ((clone $query)->where('camera_id', $cameraId)->exists()) {
            return ['camera_id', 'Another camera of this meeting has this code.'];
        }

        if ((clone $query)->where('camera_number', $cameraNumber)->exists()) {
            return ['camera_id', 'Another camera of this meeting has this number.'];
        }

        return null;
    }

    protected function cameraNumberFromCameraId(string $cameraId): ?int
    {
        if (preg_match('/(\d+)/', $cameraId, $m)) {
            return (int) $m[1];
        }
        return null;
    }

    public function index(Request $request): JsonResponse
    {
        $eventId = $this->resolveEventId($request);
        if (!$eventId) {
            return response()->json([
                'error' => 'No active event. Activate an event before viewing cameras.',
                'code' => 'NO_ACTIVE_EVENT',
            ], 409);
        }

        $query = Camera::with(['group', 'currentSdCard'])
            ->where('event_id', $eventId);

        // A filter sent empty is no filter: until 30 December 2026 an empty one matched nothing, and the page sent it empty
        if ($request->filled('group_id')) {
            $query->where('group_id', $request->group_id);
        }

        if ($request->filled('status')) {
            $query->where('status', $request->status);
        }

        if ($request->filled('search')) {
            $search = $request->search;
            $query->where(function ($q) use ($search) {
                $q->where('camera_id', 'like', "%{$search}%")
                  ->orWhere('model', 'like', "%{$search}%")
                  ->orWhere('serial_number', 'like', "%{$search}%");
            });
        }

        // By the number, which is what a card knows a camera by; the code as text would put CAM-10 before CAM-2
        $cameras = $query->orderBy('camera_number')->orderBy('camera_id')->paginate($request->get('per_page', 20));

        // Each camera with the cards seen in it during the meeting: a card carries the number of the camera it was in
        $cards = $this->cardsOfTheMeeting($eventId, $cameras->getCollection()->pluck('camera_number')->all());

        $cameras->getCollection()->transform(function (Camera $camera) use ($cards) {
            $seen = $cards->get($camera->camera_number, collect());

            $camera->cards_of_the_meeting = $seen->values()->all();
            $camera->cards_of_the_meeting_count = $seen->count();

            return $camera;
        });

        return response()->json($cameras);
    }

    public function store(Request $request): JsonResponse
    {
        $user = auth('api')->user();
        if (!$user->isAdmin()) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        $validated = $request->validate([
            // Unique within the meeting, which is known only once the group is read: takenInMeeting() says so at the field
            'camera_id' => 'required|string|max:255',
            'group_id' => 'required|exists:groups,id',
            'model' => 'nullable|string|max:100',
            'serial_number' => 'nullable|string|max:100',
            'status' => 'nullable|in:active,inactive,maintenance',
            'notes' => 'nullable|string',
        ]);

        $group = Group::with('event')->findOrFail($validated['group_id']);
        $eventId = $group->event_id;

        $cameraNumber = $this->cameraNumberFromCameraId($validated['camera_id']);
        if (!$cameraNumber) {
            return response()->json([
                'error' => 'Invalid camera_id. Must contain a numeric camera number (e.g. CAM-001).',
                'code' => 'INVALID_CAMERA_ID',
            ], 422);
        }

        if ($taken = $this->takenInMeeting($eventId, $validated['camera_id'], $cameraNumber, null)) {
            return response()->json(['message' => 'The camera is already in this meeting.', 'errors' => [$taken[0] => [$taken[1]]]], 422);
        }

        $camera = Camera::create([
            'camera_id' => $validated['camera_id'],
            'camera_number' => $cameraNumber,
            'group_id' => $validated['group_id'],
            'event_id' => $eventId,
            'model' => $validated['model'] ?? null,
            'serial_number' => $validated['serial_number'] ?? null,
            'status' => $validated['status'] ?? 'active',
            'notes' => $validated['notes'] ?? null,
        ]);

        AuditLog::log('camera_created', $user, 'Camera', $camera->id, null, $camera->toArray());

        return response()->json([
            'message' => 'Camera created successfully',
            'camera' => $camera->load('group'),
        ], 201);
    }

    public function show(Camera $camera): JsonResponse
    {
        $camera->load(['group', 'currentSdCard', 'sdCards']);

        return response()->json($camera);
    }

    public function update(Request $request, Camera $camera): JsonResponse
    {
        $user = auth('api')->user();
        if (!$user->isAdmin()) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        $validated = $request->validate([
            'camera_id' => 'sometimes|required|string|max:255',
            'group_id' => 'sometimes|required|exists:groups,id',
            'model' => 'nullable|string|max:100',
            'serial_number' => 'nullable|string|max:100',
            'status' => 'nullable|in:active,inactive,maintenance',
            'notes' => 'nullable|string',
        ]);

        if (array_key_exists('group_id', $validated)) {
            $group = Group::findOrFail($validated['group_id']);
            $validated['event_id'] = $group->event_id;
        }

        if (array_key_exists('camera_id', $validated)) {
            $cameraNumber = $this->cameraNumberFromCameraId($validated['camera_id']);
            if (!$cameraNumber) {
                return response()->json([
                    'error' => 'Invalid camera_id. Must contain a numeric camera number (e.g. CAM-001).',
                    'code' => 'INVALID_CAMERA_ID',
                ], 422);
            }
            $validated['camera_number'] = $cameraNumber;
        }

        // The code and the number are the meeting's own: a change is checked where the camera now is
        $eventId = $validated['event_id'] ?? $camera->event_id;

        if ($taken = $this->takenInMeeting($eventId, $validated['camera_id'] ?? $camera->camera_id, $validated['camera_number'] ?? $camera->camera_number, $camera->id)) {
            return response()->json(['message' => 'The camera is already in this meeting.', 'errors' => [$taken[0] => [$taken[1]]]], 422);
        }

        $oldData = $camera->toArray();
        $camera->update($validated);

        AuditLog::log('camera_updated', $user, 'Camera', $camera->id, $oldData, $camera->toArray());

        return response()->json([
            'message' => 'Camera updated successfully',
            'camera' => $camera->load('group'),
        ]);
    }

    public function destroy(Camera $camera): JsonResponse
    {
        $user = auth('api')->user();
        if (!$user->isAdmin()) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        $cameraData = $camera->toArray();
        $camera->delete();

        AuditLog::log('camera_deleted', $user, 'Camera', $camera->id, $cameraData, null);

        return response()->json(['message' => 'Camera deleted successfully']);
    }

    public function bindSdCard(Request $request, Camera $camera): JsonResponse
    {
        $validated = $request->validate([
            'sd_card_id' => 'required|exists:sd_cards,id',
        ]);

        $camera->update(['current_sd_card_id' => $validated['sd_card_id']]);

        AuditLog::log('sd_card_bound', auth('api')->user(), 'Camera', $camera->id, null, [
            'sd_card_id' => $validated['sd_card_id'],
        ]);

        return response()->json([
            'message' => 'SD card bound successfully',
            'camera' => $camera->load(['group', 'currentSdCard']),
        ]);
    }

    public function unbindSdCard(Camera $camera): JsonResponse
    {
        $oldSdCardId = $camera->current_sd_card_id;
        $camera->update(['current_sd_card_id' => null]);

        AuditLog::log('sd_card_unbound', auth('api')->user(), 'Camera', $camera->id, [
            'sd_card_id' => $oldSdCardId,
        ], null);

        return response()->json([
            'message' => 'SD card unbound successfully',
            'camera' => $camera->load('group'),
        ]);
    }

    public function getStats(): JsonResponse
    {
        $eventId = $this->resolveEventId(request());
        if (!$eventId) {
            return response()->json([
                'error' => 'No active event. Activate an event before viewing cameras.',
                'code' => 'NO_ACTIVE_EVENT',
            ], 409);
        }

        $base = Camera::where('event_id', $eventId);
        $numbers = (clone $base)->pluck('camera_number')->all();
        // Cameras a card was seen in during the meeting
        $withCards = count($this->cardsOfTheMeeting($eventId, $numbers));
        $stats = [
            'total' => count($numbers),
            'active' => (clone $base)->where('status', 'active')->count(),
            'inactive' => (clone $base)->where('status', 'inactive')->count(),
            'maintenance' => (clone $base)->where('status', 'maintenance')->count(),
            'with_cards' => $withCards,
            'without_cards' => count($numbers) - $withCards,
        ];

        return response()->json($stats);
    }
}
