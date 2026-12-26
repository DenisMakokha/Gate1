<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Models\HealingCase;
use App\Models\User;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Str;

/**
 * Healing cases: a person's testimony, the clips that show it, and the steps
 * from recording to publication (record, verify, publish).
 */
class HealingCaseController extends Controller
{
    /** What a case looks like to the screens. */
    private const WITH_DETAILS = ['event', 'group', 'beforeMedia', 'afterMedia', 'verifier'];

    public function index(Request $request): JsonResponse
    {
        $request->validate([
            'event_id' => 'nullable|integer',
            'group_id' => 'nullable|integer',
            'status' => 'nullable|in:pending,verified,published',
        ]);

        $query = HealingCase::with(self::WITH_DETAILS)
            ->visibleTo(auth('api')->user())
            ->when($request->filled('event_id'), fn ($q) => $q->where('event_id', $request->event_id))
            ->when($request->filled('group_id'), fn ($q) => $q->where('group_id', $request->group_id))
            ->when($request->filled('status'), fn ($q) => $q->withStatus($request->status))
            ->when($request->filled('search'), function ($q) use ($request) {
                $search = $request->search;

                $q->where(fn ($inner) => $inner
                    ->where('case_id', 'like', "%{$search}%")
                    ->orWhere('person_name', 'like', "%{$search}%")
                    ->orWhere('description', 'like', "%{$search}%"));
            });

        $cases = $query->orderByRaw('healing_date desc nulls last')
            ->orderByDesc('created_at')
            ->paginate($request->get('per_page', 20));

        return response()->json($cases);
    }

    public function store(Request $request): JsonResponse
    {
        $user = auth('api')->user();
        $validated = $request->validate($this->rules());

        if (! $this->mayFileUnderGroup($user, $validated['group_id'] ?? null)) {
            return response()->json(['error' => 'You may record cases only for your own group'], 403);
        }

        $healingCase = HealingCase::create($validated + [
            'case_id' => $this->unusedCaseId(),
            'verification_status' => 'pending',
        ]);

        AuditLog::log('healing_case_created', $user, 'HealingCase', $healingCase->id, null, $healingCase->toArray());

        return response()->json([
            'message' => 'Healing case created successfully',
            'healing_case' => $healingCase->load(self::WITH_DETAILS),
        ], 201);
    }

    public function show(int $healingCase): JsonResponse
    {
        return response()->json($this->findCaseFor(auth('api')->user(), $healingCase)->load(self::WITH_DETAILS));
    }

    public function update(Request $request, int $healingCase): JsonResponse
    {
        $user = auth('api')->user();
        $healingCase = $this->findCaseFor($user, $healingCase);

        $validated = $request->validate(array_map(fn ($rule) => "sometimes|{$rule}", $this->rules()));

        // The stage of a case changes through verify and publish, never through editing,
        // so "status" is simply not one of the fields an edit can set.
        if (array_key_exists('group_id', $validated) && ! $this->mayFileUnderGroup($user, $validated['group_id'])) {
            return response()->json(['error' => 'You may record cases only for your own group'], 403);
        }

        $old = $healingCase->toArray();

        $healingCase->update($validated);

        AuditLog::log('healing_case_updated', $user, 'HealingCase', $healingCase->id, $old, $healingCase->toArray());

        return response()->json([
            'message' => 'Healing case updated successfully',
            'healing_case' => $healingCase->load(self::WITH_DETAILS),
        ]);
    }

    public function destroy(int $healingCase): JsonResponse
    {
        $user = auth('api')->user();

        if (! $user->isAdmin() && ! $user->isGroupLeader()) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        $healingCase = $this->findCaseFor($user, $healingCase);

        $caseData = $healingCase->toArray();
        $healingCase->delete();

        AuditLog::log('healing_case_deleted', $user, 'HealingCase', $healingCase->id, $caseData, null);

        return response()->json(['message' => 'Healing case deleted successfully']);
    }

    public function verify(Request $request, int $healingCase): JsonResponse
    {
        $user = auth('api')->user();

        if (! $user->isAdmin() && ! $user->isQA() && ! $user->isQALead()) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        $validated = $request->validate([
            'verification_status' => 'nullable|in:' . implode(',', HealingCase::VERIFICATION_STATUSES),
            'verification_notes' => 'nullable|string|max:2000',
        ]);

        $healingCase = $this->findCaseFor($user, $healingCase);
        $old = $healingCase->toArray();

        $healingCase->update([
            'verification_status' => $validated['verification_status'] ?? 'confirmed',
            'verified_by' => $user->id,
            'verified_at' => now(),
            'verification_notes' => $validated['verification_notes'] ?? null,
            // A case that is no longer confirmed cannot stay published
            'published_at' => ($validated['verification_status'] ?? 'confirmed') === 'confirmed'
                ? $healingCase->published_at
                : null,
        ]);

        AuditLog::log('healing_case_verified', $user, 'HealingCase', $healingCase->id, $old, $healingCase->toArray());

        return response()->json([
            'message' => 'Healing case verified',
            'healing_case' => $healingCase->load(self::WITH_DETAILS),
        ]);
    }

    public function publish(int $healingCase): JsonResponse
    {
        $user = auth('api')->user();

        if (! $user->isAdmin()) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        $healingCase = $this->findCaseFor($user, $healingCase);

        if (! $healingCase->isVerified()) {
            return response()->json(['error' => 'Case must be verified before publishing'], 400);
        }

        $old = $healingCase->toArray();

        $healingCase->update(['published_at' => now()]);

        AuditLog::log('healing_case_published', $user, 'HealingCase', $healingCase->id, $old, $healingCase->toArray());

        return response()->json([
            'message' => 'Healing case published',
            'healing_case' => $healingCase->load(self::WITH_DETAILS),
        ]);
    }

    public function getStats(Request $request): JsonResponse
    {
        $request->validate(['event_id' => 'nullable|integer']);

        $base = HealingCase::visibleTo(auth('api')->user())
            ->when($request->filled('event_id'), fn ($q) => $q->where('event_id', $request->event_id));

        $stats = [
            'total' => (clone $base)->count(),
            'pending' => (clone $base)->withStatus('pending')->count(),
            'verified' => (clone $base)->withStatus('verified')->count(),
            'published' => (clone $base)->withStatus('published')->count(),
            'this_month' => (clone $base)->whereMonth('created_at', now()->month)->count(),
        ];

        return response()->json($stats);
    }

    private function rules(): array
    {
        return [
            'event_id' => 'required|exists:events,id',
            'group_id' => 'nullable|exists:groups,id',
            'person_name' => 'required|string|max:255',
            'age' => 'nullable|integer|min:0|max:130',
            'condition' => 'nullable|string|max:255',
            'region' => 'nullable|string|max:255',
            'description' => 'nullable|string',
            'healing_date' => 'nullable|date',
            'before_media_id' => 'nullable|exists:media,id',
            'after_media_id' => 'nullable|exists:media,id',
        ];
    }

    /** The case with this id, as far as this user may see cases. */
    private function findCaseFor(User $user, int $id): HealingCase
    {
        return HealingCase::visibleTo($user)->findOrFail($id);
    }

    /** A group leader files cases under their own groups only. */
    private function mayFileUnderGroup(User $user, ?int $groupId): bool
    {
        if ($groupId === null || $user->hasOperationalAccess()) {
            return true;
        }

        return $user->ledGroups()->whereKey($groupId)->exists();
    }

    private function unusedCaseId(): string
    {
        do {
            $caseId = 'HC-' . Str::upper(Str::random(8));
        } while (HealingCase::withTrashed()->where('case_id', $caseId)->exists());

        return $caseId;
    }
}
