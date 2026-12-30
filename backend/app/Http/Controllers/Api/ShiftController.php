<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Models\Shift;
use App\Models\ShiftHandoff;
use App\Models\Event;
use App\Models\User;
use App\Models\CameraSession;
use App\Models\Media;
use App\Services\PushNotificationService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class ShiftController extends Controller
{
    protected PushNotificationService $pushService;

    public function __construct(PushNotificationService $pushService)
    {
        $this->pushService = $pushService;
    }

    /**
     * Whether a group leader may give this person a shift in this group: an administrator
     * and the coordinator may for anyone, anywhere; a leader only for the editors of the
     * groups they lead, and only into one of those groups.
     */
    private function aLeaderMaySchedule(User $leader, int $userId, ?int $groupId): bool
    {
        if (!$leader->isGroupLeader() || $leader->hasOperationalAccess()) {
            return true;
        }

        $led = $leader->ledGroups()->pluck('id');

        if ($groupId === null || !$led->contains($groupId)) {
            return false;
        }

        return User::whereKey($userId)->whereHas('groups', fn ($q) => $q->whereIn('groups.id', $led))->exists();
    }

    /** The leader's refusal, in words for the person: 422 at the group when no group of theirs was named, 403 otherwise */
    private function refuseLeader(?int $groupId): JsonResponse
    {
        if ($groupId === null) {
            return response()->json(['message' => 'A group leader gives shifts in their own groups.', 'errors' => ['group_id' => ['Choose one of your groups.']]], 422);
        }

        return response()->json(['error' => 'You can only give shifts to the editors of your own groups, in those groups'], 403);
    }

    /**
     * The shift the person already has that day which would overlap these hours, or null.
     * A person is never in two places at once.
     */
    private function clashFor(int $userId, string $date, string $start, string $end, ?int $exceptId = null): ?Shift
    {
        return Shift::with('user')
            ->where('user_id', $userId)
            ->where('shift_date', $date)
            ->where('status', '!=', Shift::STATUS_CANCELLED)
            ->where('id', '!=', $exceptId ?? 0)
            ->where('start_time', '<', $end)
            ->where('end_time', '>', $start)
            ->orderBy('start_time')
            ->first();
    }

    /** A shift is within one day: its end comes after its start */
    private function refusedHours(): JsonResponse
    {
        return response()->json(['message' => 'The hours are wrong.', 'errors' => ['end_time' => ['The end comes after the start, within one day.']]], 422);
    }

    /** Who is already on that day, and when, said at the field */
    private function refusedClash(string $name, string $start, string $end): JsonResponse
    {
        return response()->json(['message' => 'The person is already on that day.', 'errors' => ['end_time' => ["{$name} is already on that day from {$start} to {$end}."]]], 422);
    }

    private function clashesWith(string $start, string $end, array $others): ?array
    {
        foreach ($others as $other) {
            if ($other['start_time'] < $end && $other['end_time'] > $start) {
                return $other;
            }
        }

        return null;
    }

    /**
     * Get shifts for a date/event
     */
    public function index(Request $request): JsonResponse
    {
        $user = auth('api')->user();

        if (!$user->hasOperationalAccess() && !$user->isGroupLeader()) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        $eventId = $request->get('event_id');
        $date = $request->get('date', today()->toDateString());

        $query = Shift::with(['user', 'group', 'event'])
            ->where('shift_date', $date)
            ->orderBy('start_time');

        if ($eventId) {
            $query->where('event_id', $eventId);
        }

        // Group leaders only see their groups
        if (!$user->hasOperationalAccess()) {
            $groupIds = $user->ledGroups()->pluck('id');
            $query->whereIn('group_id', $groupIds);
        }

        $shifts = $query->get();

        // Whether each person is at their computer now, as today's overview says it
        $online = User::whereIn('id', $shifts->pluck('user_id')->unique())
            ->where('is_online', true)
            ->where('last_seen_at', '>', now()->subMinutes(5))
            ->pluck('id')
            ->all();

        // Group by time slots
        $grouped = $shifts->groupBy(fn($s) => $s->start_time->format('H:i') . '-' . $s->end_time->format('H:i'));

        return response()->json([
            'date' => $date,
            'shifts' => $shifts->map(fn($s) => $this->formatShift($s, $online)),
            'by_time_slot' => $grouped->map(fn($group) => $group->map(fn($s) => $this->formatShift($s, $online))),
            'summary' => [
                'total' => $shifts->count(),
                'scheduled' => $shifts->where('status', 'scheduled')->count(),
                'active' => $shifts->where('status', 'active')->count(),
                'completed' => $shifts->where('status', 'completed')->count(),
                'missed' => $shifts->where('status', 'missed')->count(),
            ],
        ]);
    }

    /**
     * Create a new shift
     */
    public function store(Request $request): JsonResponse
    {
        $user = auth('api')->user();

        if (!$user->hasOperationalAccess() && !$user->isGroupLeader()) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        $request->validate([
            'event_id' => 'required|exists:events,id',
            'user_id' => 'required|exists:users,id',
            'group_id' => 'nullable|exists:groups,id',
            'shift_date' => 'required|date',
            'start_time' => 'required|date_format:H:i',
            'end_time' => 'required|date_format:H:i|after:start_time',
            'notes' => 'nullable|string',
        ]);

        if (!$this->aLeaderMaySchedule($user, $request->user_id, $request->group_id ? (int) $request->group_id : null)) {
            return $this->refuseLeader($request->group_id ? (int) $request->group_id : null);
        }

        if ($clash = $this->clashFor((int) $request->user_id, $request->shift_date, $request->start_time, $request->end_time)) {
            return $this->refusedClash($clash->user?->name ?? 'The person', $clash->start_time->format('H:i'), $clash->end_time->format('H:i'));
        }

        $shift = Shift::create([
            'event_id' => $request->event_id,
            'user_id' => $request->user_id,
            'group_id' => $request->group_id,
            'shift_date' => $request->shift_date,
            'start_time' => $request->start_time,
            'end_time' => $request->end_time,
            'notes' => $request->notes,
            'created_by' => $user->id,
        ]);

        $shift->load(['user', 'group', 'event']);

        AuditLog::log('shift.made', $user, 'Shift', $shift->id, null, ['user_id' => $shift->user_id, 'group_id' => $shift->group_id, 'shift_date' => $shift->shift_date->toDateString(), 'start_time' => $shift->start_time->format('H:i'), 'end_time' => $shift->end_time->format('H:i')]);

        return response()->json([
            'message' => 'Shift created successfully',
            'shift' => $this->formatShift($shift),
        ], 201);
    }

    /**
     * Change a shift that has not begun
     */
    public function update(Request $request, int $shiftId): JsonResponse
    {
        $user = auth('api')->user();

        if (!$user->hasOperationalAccess() && !$user->isGroupLeader()) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        $shift = Shift::findOrFail($shiftId);

        if (!$user->hasOperationalAccess() && !$user->ledGroups()->pluck('id')->contains($shift->group_id)) {
            return response()->json(['error' => 'You can only change the shifts of your own groups'], 403);
        }

        if ($shift->status !== Shift::STATUS_SCHEDULED) {
            return response()->json(['error' => 'A shift that has begun cannot be changed'], 422);
        }

        $request->validate([
            'event_id' => 'required|exists:events,id',
            'user_id' => 'required|exists:users,id',
            'group_id' => 'nullable|exists:groups,id',
            'shift_date' => 'required|date',
            'start_time' => 'required|date_format:H:i',
            'end_time' => 'required|date_format:H:i|after:start_time',
            'notes' => 'nullable|string',
        ]);

        if (!$this->aLeaderMaySchedule($user, $request->user_id, $request->group_id ? (int) $request->group_id : null)) {
            return $this->refuseLeader($request->group_id ? (int) $request->group_id : null);
        }

        if ($clash = $this->clashFor((int) $request->user_id, $request->shift_date, $request->start_time, $request->end_time, $shift->id)) {
            return $this->refusedClash($clash->user?->name ?? 'The person', $clash->start_time->format('H:i'), $clash->end_time->format('H:i'));
        }

        $before = $this->formatShift($shift);

        $shift->update([
            'event_id' => $request->event_id,
            'user_id' => $request->user_id,
            'group_id' => $request->group_id,
            'shift_date' => $request->shift_date,
            'start_time' => $request->start_time,
            'end_time' => $request->end_time,
            'notes' => $request->notes,
        ]);

        $shift->load(['user', 'group', 'event']);

        AuditLog::log('shift.changed', $user, 'Shift', $shift->id, $before, $this->formatShift($shift));

        return response()->json([
            'message' => 'Shift updated successfully',
            'shift' => $this->formatShift($shift),
        ]);
    }

    /**
     * Remove a shift that has not begun; one that was worked stays on record
     */
    public function destroy(int $shiftId): JsonResponse
    {
        $user = auth('api')->user();

        if (!$user->hasOperationalAccess() && !$user->isGroupLeader()) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        $shift = Shift::with(['user', 'group', 'event'])->findOrFail($shiftId);

        if (!$user->hasOperationalAccess() && !$user->ledGroups()->pluck('id')->contains($shift->group_id)) {
            return response()->json(['error' => 'You can only remove the shifts of your own groups'], 403);
        }

        if ($shift->status !== Shift::STATUS_SCHEDULED) {
            return response()->json(['error' => 'A shift that has been worked stays on record'], 422);
        }

        $before = $this->formatShift($shift);

        $shift->delete();

        AuditLog::log('shift.removed', $user, 'Shift', $shiftId, $before, null);

        return response()->json(['message' => 'Shift removed']);
    }

    /**
     * Bulk create shifts: every one is checked before any is made, so that none is left half done
     */
    public function bulkStore(Request $request): JsonResponse
    {
        $user = auth('api')->user();

        if (!$user->hasOperationalAccess() && !$user->isGroupLeader()) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        $request->validate([
            'event_id' => 'required|exists:events,id',
            'shifts' => 'required|array|min:1',
            'shifts.*.user_id' => 'required|exists:users,id',
            'shifts.*.group_id' => 'nullable|exists:groups,id',
            'shifts.*.shift_date' => 'required|date',
            'shifts.*.start_time' => 'required|date_format:H:i',
            'shifts.*.end_time' => 'required|date_format:H:i',
        ]);

        // Checked against the shifts there are, then against each other; nothing is made unless every one may be
        $names = User::whereIn('id', array_column($request->shifts, 'user_id'))->pluck('name', 'id');
        $held = [];

        foreach ($request->shifts as $one) {
            if ($one['end_time'] <= $one['start_time']) {
                return $this->refusedHours();
            }

            if (!$this->aLeaderMaySchedule($user, (int) $one['user_id'], isset($one['group_id']) ? (int) $one['group_id'] : null)) {
                return $this->refuseLeader(isset($one['group_id']) ? (int) $one['group_id'] : null);
            }

            $name = $names[(int) $one['user_id']] ?? 'The person';
            $key = $one['user_id'].'|'.$one['shift_date'];

            if ($clash = $this->clashFor((int) $one['user_id'], $one['shift_date'], $one['start_time'], $one['end_time'])) {
                return $this->refusedClash($clash->user?->name ?? $name, $clash->start_time->format('H:i'), $clash->end_time->format('H:i'));
            }

            if ($other = $this->clashesWith($one['start_time'], $one['end_time'], $held[$key] ?? [])) {
                return $this->refusedClash($name, $other['start_time'], $other['end_time']);
            }

            $held[$key][] = ['start_time' => $one['start_time'], 'end_time' => $one['end_time']];
        }

        $created = 0;

        foreach ($request->shifts as $shiftData) {
            Shift::create([
                'event_id' => $request->event_id,
                'user_id' => $shiftData['user_id'],
                'group_id' => $shiftData['group_id'] ?? null,
                'shift_date' => $shiftData['shift_date'],
                'start_time' => $shiftData['start_time'],
                'end_time' => $shiftData['end_time'],
                'notes' => $shiftData['notes'] ?? null,
                'created_by' => $user->id,
            ]);
            $created++;
        }

        return response()->json([
            'message' => $created . ' shifts created successfully',
            'count' => $created,
        ], 201);
    }

    /**
     * Get my shifts (for editors)
     */
    public function myShifts(Request $request): JsonResponse
    {
        $user = auth('api')->user();

        $shifts = Shift::where('user_id', $user->id)
            ->where('shift_date', '>=', today())
            ->with(['event', 'group'])
            ->orderBy('shift_date')
            ->orderBy('start_time')
            ->limit(10)
            ->get();

        // The next one is the first still to come or under way; a shift of today already left is not next
        $next = $shifts->first(fn (Shift $shift) => in_array($shift->status, [Shift::STATUS_SCHEDULED, Shift::STATUS_ACTIVE], true));

        return response()->json([
            'shifts' => $shifts->map(fn($s) => $this->formatShift($s)),
            'next_shift' => $next ? $this->formatShift($next) : null,
        ]);
    }

    /**
     * Check in to shift
     */
    public function checkIn(Request $request, int $shiftId): JsonResponse
    {
        $user = auth('api')->user();
        $shift = Shift::findOrFail($shiftId);

        if ($shift->user_id !== $user->id && !$user->hasOperationalAccess()) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        if ($shift->status !== Shift::STATUS_SCHEDULED) {
            return response()->json(['error' => 'Shift cannot be checked in'], 400);
        }

        $shift->checkIn();

        AuditLog::log('shift.checked_in', $user, 'Shift', $shift->id, null, ['by_themselves' => $shift->user_id === $user->id, 'at' => $shift->checked_in_at]);

        return response()->json([
            'message' => 'Checked in successfully',
            'shift' => $this->formatShift($shift->fresh(['user', 'group'])),
        ]);
    }

    /**
     * Check out from shift
     */
    public function checkOut(Request $request, int $shiftId): JsonResponse
    {
        $user = auth('api')->user();
        $shift = Shift::findOrFail($shiftId);

        if ($shift->user_id !== $user->id && !$user->hasOperationalAccess()) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        if ($shift->status !== Shift::STATUS_ACTIVE) {
            return response()->json(['error' => 'Shift is not active'], 400);
        }

        $shift->checkOut();

        AuditLog::log('shift.checked_out', $user, 'Shift', $shift->id, null, ['by_themselves' => $shift->user_id === $user->id, 'at' => $shift->checked_out_at]);

        // Generate handoff report if there's an incoming shift
        $this->generateHandoffIfNeeded($shift);

        return response()->json([
            'message' => 'Checked out successfully',
            'shift' => $this->formatShift($shift->fresh(['user', 'group'])),
        ]);
    }

    /**
     * Get today's schedule overview
     */
    public function todayOverview(Request $request): JsonResponse
    {
        $user = auth('api')->user();

        if (!$user->hasOperationalAccess() && !$user->isGroupLeader()) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        $eventId = $request->get('event_id');

        $query = Shift::where('shift_date', today())
            ->with(['user', 'group']);

        if ($eventId) {
            $query->where('event_id', $eventId);
        }

        if (!$user->hasOperationalAccess()) {
            $groupIds = $user->ledGroups()->pluck('id');
            $query->whereIn('group_id', $groupIds);
        }

        $shifts = $query->orderBy('start_time')->get();

        // Get online status for scheduled users
        $userIds = $shifts->pluck('user_id')->unique();
        $onlineUsers = User::whereIn('id', $userIds)
            ->where('is_online', true)
            ->where('last_seen_at', '>', now()->subMinutes(5))
            ->pluck('id')
            ->toArray();

        // Current time slot
        $now = now();
        $currentShifts = $shifts->filter(fn($s) => $s->isCurrentlyActive());
        $upcomingShifts = $shifts->filter(fn($s) => 
            $s->status === Shift::STATUS_SCHEDULED && 
            $s->shift_date->copy()->setTimeFromTimeString($s->start_time->format('H:i:s'))->gt($now)
        );

        return response()->json([
            'current_shifts' => $currentShifts->map(fn($s) => $this->formatShift($s, $onlineUsers))->values(),
            'upcoming_shifts' => $upcomingShifts->take(10)->map(fn($s) => $this->formatShift($s, $onlineUsers))->values(),
            'summary' => [
                'total_today' => $shifts->count(),
                'currently_active' => $currentShifts->count(),
                'checked_in' => $shifts->where('status', Shift::STATUS_ACTIVE)->count(),
                'completed' => $shifts->where('status', Shift::STATUS_COMPLETED)->count(),
                'missed' => $shifts->where('status', Shift::STATUS_MISSED)->count(),
            ],
        ]);
    }

    /**
     * Create handoff report
     */
    public function createHandoff(Request $request): JsonResponse
    {
        $user = auth('api')->user();

        $request->validate([
            'outgoing_shift_id' => 'required|exists:shifts,id',
            'incoming_shift_id' => 'required|exists:shifts,id',
            'notes' => 'nullable|string',
            'pending_tasks' => 'nullable|array',
        ]);

        $outgoingShift = Shift::findOrFail($request->outgoing_shift_id);
        $incomingShift = Shift::findOrFail($request->incoming_shift_id);

        // Generate stats snapshot
        $statsSnapshot = $this->generateStatsSnapshot($outgoingShift);

        $handoff = ShiftHandoff::create([
            'event_id' => $outgoingShift->event_id,
            'outgoing_shift_id' => $outgoingShift->id,
            'incoming_shift_id' => $incomingShift->id,
            'outgoing_user_id' => $outgoingShift->user_id,
            'incoming_user_id' => $incomingShift->user_id,
            'notes' => $request->notes,
            'pending_tasks' => $request->pending_tasks,
            'stats_snapshot' => $statsSnapshot,
        ]);

        // Notify incoming user
        $this->pushService->sendToUser(
            $incomingShift->user,
            '📋 Shift Handoff',
            "{$outgoingShift->user->name} has created a handoff report for you",
            ['type' => 'shift_handoff', 'handoff_id' => $handoff->id]
        );

        return response()->json([
            'message' => 'Handoff created successfully',
            'handoff' => $handoff->load(['outgoingUser', 'incomingUser']),
        ], 201);
    }

    /**
     * Get handoff details
     */
    public function getHandoff(int $handoffId): JsonResponse
    {
        $handoff = ShiftHandoff::with([
            'outgoingUser', 
            'incomingUser', 
            'outgoingShift', 
            'incomingShift',
            'event'
        ])->findOrFail($handoffId);

        return response()->json(['handoff' => $handoff]);
    }

    /**
     * Acknowledge handoff
     */
    public function acknowledgeHandoff(int $handoffId): JsonResponse
    {
        $user = auth('api')->user();
        $handoff = ShiftHandoff::findOrFail($handoffId);

        if ($handoff->incoming_user_id !== $user->id && !$user->hasOperationalAccess()) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        $handoff->acknowledge();

        return response()->json([
            'message' => 'Handoff acknowledged',
            'handoff' => $handoff->fresh(),
        ]);
    }

    /**
     * Generate stats snapshot for handoff
     */
    protected function generateStatsSnapshot(Shift $shift): array
    {
        $userId = $shift->user_id;
        $eventId = $shift->event_id;

        return [
            'files_copied' => CameraSession::where('editor_id', $userId)
                ->where('event_id', $eventId)
                ->whereDate('created_at', today())
                ->sum('files_copied'),
            'sessions_completed' => CameraSession::where('editor_id', $userId)
                ->where('event_id', $eventId)
                ->where('status', 'completed')
                ->whereDate('created_at', today())
                ->count(),
            'media_synced' => Media::where('editor_id', $userId)
                ->where('event_id', $eventId)
                ->whereDate('created_at', today())
                ->count(),
            'generated_at' => now()->toIso8601String(),
        ];
    }

    /**
     * Generate handoff if there's an incoming shift
     */
    protected function generateHandoffIfNeeded(Shift $outgoingShift): void
    {
        // Find next shift for same group/event
        $incomingShift = Shift::where('event_id', $outgoingShift->event_id)
            ->where('group_id', $outgoingShift->group_id)
            ->where('shift_date', $outgoingShift->shift_date)
            ->where('start_time', '>=', $outgoingShift->end_time)
            ->where('status', Shift::STATUS_SCHEDULED)
            ->orderBy('start_time')
            ->first();

        if ($incomingShift) {
            ShiftHandoff::create([
                'event_id' => $outgoingShift->event_id,
                'outgoing_shift_id' => $outgoingShift->id,
                'incoming_shift_id' => $incomingShift->id,
                'outgoing_user_id' => $outgoingShift->user_id,
                'incoming_user_id' => $incomingShift->user_id,
                'stats_snapshot' => $this->generateStatsSnapshot($outgoingShift),
            ]);
        }
    }

    protected function formatShift(Shift $shift, array $online = []): array
    {
        return [
            'id' => $shift->id,
            'event_id' => $shift->event_id,
            'event_name' => $shift->event?->name,
            'user_id' => $shift->user_id,
            'user_name' => $shift->user?->name,
            'group_id' => $shift->group_id,
            'group_code' => $shift->group?->group_code,
            'group_name' => $shift->group?->name,
            'shift_date' => $shift->shift_date->toDateString(),
            'start_time' => $shift->start_time->format('H:i'),
            'end_time' => $shift->end_time->format('H:i'),
            'status' => $shift->status,
            'checked_in_at' => $shift->checked_in_at,
            'checked_out_at' => $shift->checked_out_at,
            'notes' => $shift->notes,
            'is_currently_active' => $shift->isCurrentlyActive(),
            'is_starting_soon' => $shift->isStartingSoon(),
            'is_online' => in_array($shift->user_id, $online),
        ];
    }
}
