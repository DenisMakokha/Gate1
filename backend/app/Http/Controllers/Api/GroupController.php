<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Models\Event;
use App\Models\Group;
use App\Models\User;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Str;

class GroupController extends Controller
{
    /**
     * Public endpoint for agent setup - returns simple list of groups
     */
    public function listForAgent(Request $request): JsonResponse
    {
        $groups = Group::select('id', 'group_code', 'name')
            ->orderBy('name')
            ->get();

        return response()->json([
            'status' => 'success',
            'groups' => $groups,
        ]);
    }

    public function index(Request $request): JsonResponse
    {
        $user = auth('api')->user();

        $query = Group::query()
            ->with(['leader', 'event'])
            ->withCount(['members', 'issues as open_issues' => fn($q) => $q->whereIn('status', ['open', 'acknowledged'])]);

        if ($request->filled('event_id')) {
            $query->where('event_id', $request->event_id);
        }

        if (!$user->hasOperationalAccess()) {
            // Group leaders see only their groups
            if ($user->isGroupLeader()) {
                $query->where('leader_id', $user->id);
            } else {
                // Editors see groups they belong to
                $query->whereHas('members', fn($q) => $q->where('user_id', $user->id));
            }
        }

        $groups = $query->orderBy('group_code')->paginate($request->get('per_page', 20));

        return response()->json($groups);
    }

    public function store(Request $request): JsonResponse
    {
        $request->validate([
            'name' => 'required|string|max:255',
            'description' => 'nullable|string',
            'event_id' => 'nullable|exists:events,id',
            'leader_id' => 'nullable|exists:users,id',
            'leader_phone' => 'nullable|string|max:20',
        ]);

        $user = auth('api')->user();

        if (!$user->isAdmin()) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        $eventId = $request->event_id;
        if (!$eventId) {
            $activeEvent = Event::where('status', 'active')->orderByDesc('start_date')->first();
            if (!$activeEvent) {
                return response()->json([
                    'error' => 'No active event. Create and activate an event before creating groups.',
                    'code' => 'NO_ACTIVE_EVENT',
                ], 409);
            }
            $eventId = $activeEvent->id;
        }

        if ($request->filled('leader_id') && ($refusal = $this->refuseLeaderNotYetLetIn($request->integer('leader_id')))) {
            return $refusal;
        }

        $group = Group::create([
            'group_code' => $this->nextGroupCode(),
            'name' => $request->name,
            'description' => $request->description,
            'event_id' => $eventId,
            'leader_id' => $request->leader_id,
            'leader_phone' => $request->leader_phone,
            'is_active' => true,
        ]);

        // A group's leader leads
        if ($request->leader_id) {
            $this->giveLeadingRole(User::findOrFail($request->leader_id));
        }

        AuditLog::log('group.create', $user, 'Group', $group->id);

        return response()->json([
            'status' => 'created',
            'group' => $group->load('leader'),
        ], 201);
    }

    /**
     * The next code nobody has. The code is looked up over every group and is unique over all
     * of them, so a meeting's groups are not counted from one: until 29 December 2026 they were,
     * and the first group of every meeting after the first was refused with a server error.
     * A group that was removed keeps its code.
     */
    private function nextGroupCode(): string
    {
        $number = Group::withTrashed()->count() + 1;

        do {
            $code = 'G-' . str_pad((string) $number, 2, '0', STR_PAD_LEFT);
            $number++;
        } while (Group::withTrashed()->where('group_code', $code)->exists());

        return $code;
    }

    /**
     * A leader must be let in: an account approved and on. Until 31 December 2026 the server made a person
     * who had asked for an account and was still waiting into a group leader, with the leading role; the
     * venue's administrator did it by accident on the NAS that day, looking for a way to approve them.
     * Returns the refusal, or null when the person may lead.
     */
    private function refuseLeaderNotYetLetIn(int $leaderId): ?JsonResponse
    {
        $leader = User::find($leaderId);

        if ($leader && $leader->approval_status === 'approved' && $leader->is_active) {
            return null;
        }

        $standing = match (true) {
            $leader === null => 'is not known',
            $leader->approval_status === 'pending' => 'is still waiting for approval',
            $leader->approval_status === 'rejected' => 'was refused an account',
            default => 'is switched off',
        };
        $named = $leader?->name ?? 'This person';
        $sentence = "{$named} {$standing}, so they cannot lead a group. Approve them first, on Approvals.";

        return response()->json([
            'error' => $sentence,
            'code' => 'LEADER_NOT_APPROVED',
            'errors' => ['leader_id' => [$sentence]],
        ], 422);
    }

    /** A group's leader leads: the role comes with the group, and with a change of leader (the one before keeps it: they may lead another group). */
    private function giveLeadingRole(User $leader): void
    {
        if ($leader->hasRole('group-leader')) {
            return;
        }

        $leaderRole = \App\Models\Role::where('slug', 'group-leader')->first();

        if ($leaderRole) {
            $leader->roles()->attach($leaderRole->id);
        }
    }

    /**
     * A group leader reads their own groups and no other, here as in the list: another
     * group's id is refused to them. Administrators and the coordinator read every group.
     */
    private function refuseAnotherGroup(Group $group): ?JsonResponse
    {
        $user = auth('api')->user();

        $theirs = $user->isGroupLeader() && (int) $group->leader_id === (int) $user->id;

        if ($user->hasOperationalAccess() || $theirs) {
            return null;
        }

        return response()->json(['error' => 'not_your_group'], 403);
    }

    public function show(int $id): JsonResponse
    {
        $group = Group::findOrFail($id);

        if ($refusal = $this->refuseAnotherGroup($group)) {
            return $refusal;
        }

        $group->load(['leader', 'members', 'event'])->loadCount([
            'members',
            'issues as open_issues' => fn($q) => $q->whereIn('status', ['open', 'acknowledged']),
            'issues as resolved_today' => fn($q) => $q->where('status', 'resolved')->whereDate('resolved_at', today()),
        ]);

        return response()->json($group);
    }

    public function update(Request $request, int $id): JsonResponse
    {
        $request->validate([
            'name' => 'nullable|string|max:255',
            'description' => 'nullable|string',
            'leader_id' => 'nullable|exists:users,id',
            'leader_phone' => 'nullable|string|max:20',
            'is_active' => 'nullable|boolean',
        ]);

        $user = auth('api')->user();

        if (!$user->isAdmin()) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        $group = Group::findOrFail($id);
        $oldValues = $group->toArray();

        if ($request->filled('leader_id') && ($refusal = $this->refuseLeaderNotYetLetIn($request->integer('leader_id')))) {
            return $refusal;
        }

        $group->update($request->only(['name', 'description', 'leader_id', 'leader_phone', 'is_active']));

        // A change of leader gives the role as a new group does: until 29 December 2026 it did not, and the new leader could not see the group
        if ($request->filled('leader_id')) {
            $this->giveLeadingRole(User::findOrFail($request->leader_id));
        }

        AuditLog::log('group.update', $user, 'Group', $group->id, $oldValues, $group->toArray());

        return response()->json([
            'status' => 'updated',
            'group' => $group->load('leader'),
        ]);
    }

    public function addMember(Request $request, int $id): JsonResponse
    {
        $request->validate([
            'user_id' => 'required|exists:users,id',
        ]);

        $user = auth('api')->user();

        if (!$user->isAdmin()) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        $group = Group::findOrFail($id);
        
        if ($group->members()->where('user_id', $request->user_id)->exists()) {
            return response()->json(['error' => 'User already in group'], 409);
        }

        $group->members()->attach($request->user_id);

        AuditLog::log('group.add_member', $user, 'Group', $group->id, null, ['user_id' => $request->user_id]);

        return response()->json(['status' => 'added']);
    }

    public function removeMember(Request $request, int $id): JsonResponse
    {
        $request->validate([
            'user_id' => 'required|exists:users,id',
        ]);

        $user = auth('api')->user();

        if (!$user->isAdmin()) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        $group = Group::findOrFail($id);
        $group->members()->detach($request->user_id);

        AuditLog::log('group.remove_member', $user, 'Group', $group->id, null, ['user_id' => $request->user_id]);

        return response()->json(['status' => 'removed']);
    }

    public function members(int $id): JsonResponse
    {
        $group = Group::findOrFail($id);

        if ($refusal = $this->refuseAnotherGroup($group)) {
            return $refusal;
        }

        $members = $group->members()
            ->withCount([
                'media as media_today' => fn($q) => $q->whereDate('created_at', today()),
                'reportedIssues as open_issues' => fn($q) => $q->whereIn('status', ['open', 'acknowledged']),
            ])
            ->get()
            ->map(fn($m) => [
                'id' => $m->id,
                'name' => $m->name,
                'email' => $m->email,
                'media_today' => $m->media_today,
                'open_issues' => $m->open_issues,
                'is_online' => $m->agents()->where('status', 'active')
                    ->where('last_seen_at', '>', now()->subMinutes(2))->exists(),
            ]);

        return response()->json(['members' => $members]);
    }

    public function validateGroupCode(Request $request): JsonResponse
    {
        $request->validate([
            'group_code' => 'required|string',
        ]);

        $group = Group::where('group_code', $request->group_code)
            ->with('leader')
            ->first();

        if (!$group) {
            return response()->json([
                'valid' => false,
                'message' => 'Group not found',
            ], 404);
        }

        return response()->json([
            'valid' => true,
            'group' => [
                'id' => $group->id,
                'code' => $group->group_code,
                'name' => $group->name,
                'leader_name' => $group->leader?->name,
            ],
        ]);
    }
}
