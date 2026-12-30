<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Models\HealingCase;
use App\Models\Media;
use App\Models\User;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Str;

/**
 * Healing cases: a person's testimony, the clips that show it, and the steps
 * from recording to publication (record, confirm, publish).
 *
 * Since 30 December 2026 the list is one meeting's cases by standing with the counts whole, each
 * case said as the page needs it (a clip's code and file, never a path), and the clips are given by
 * their codes. The separate statistics route is gone, read by the old page alone. Testimony is
 * personal data: leaders alone read it (PersonalDataAccessTest).
 */
class HealingCaseController extends Controller
{
    private const WITH = ['event', 'group', 'beforeMedia', 'afterMedia', 'verifier'];

    public function index(Request $request): JsonResponse
    {
        $request->validate([
            'event_id' => 'nullable|integer|exists:events,id',
            'group_id' => 'nullable|integer|exists:groups,id',
            'status' => 'nullable|in:pending,verified,published',
            'q' => 'nullable|string|max:255',
            'per_page' => 'nullable|integer|min:1|max:100',
            'page' => 'nullable|integer|min:1',
        ]);

        $scope = HealingCase::visibleTo(auth('api')->user())
            ->when($request->filled('event_id'), fn ($q) => $q->where('event_id', $request->integer('event_id')))
            ->when($request->filled('group_id'), fn ($q) => $q->where('group_id', $request->integer('group_id')));

        // Whole, in the reader's scope, before the standing and the search narrow the list
        $counts = [
            'all' => (clone $scope)->count(),
            'pending' => (clone $scope)->whereNull('published_at')->where('verification_status', '!=', 'confirmed')->count(),
            'verified' => (clone $scope)->whereNull('published_at')->where('verification_status', 'confirmed')->count(),
            'published' => (clone $scope)->whereNotNull('published_at')->count(),
        ];

        $search = trim((string) $request->input('q', ''));
        $cases = $scope
            ->when($request->filled('status'), fn ($q) => $q->withStatus($request->input('status')))
            ->when($search !== '', fn ($q) => $q->where(fn ($inner) => $inner
                ->where('case_id', 'ilike', "%{$search}%")
                ->orWhere('person_name', 'ilike', "%{$search}%")))
            ->with(self::WITH)
            ->orderByRaw('healing_date desc nulls last')
            ->orderByDesc('created_at')
            ->paginate($request->integer('per_page', 20));

        return response()->json([
            'event_id' => $request->filled('event_id') ? $request->integer('event_id') : null,
            'cases' => $cases->getCollection()->map(fn (HealingCase $case) => $this->describe($case))->values()->all(),
            'counts' => $counts,
            'page' => $cases->currentPage(),
            'per_page' => $cases->perPage(),
            'pages' => $cases->lastPage(),
            'total' => $cases->total(),
            'generated_at' => now()->toISOString(),
        ]);
    }

    public function store(Request $request): JsonResponse
    {
        $user = auth('api')->user();
        $validated = $request->validate($this->rules());

        if (! $this->mayFileUnderGroup($user, $validated['group_id'] ?? null)) {
            return response()->json(['error' => 'You may record cases only for your own group'], 403);
        }

        $clips = $this->clipsOf($validated);

        $healingCase = HealingCase::create([
            'case_id' => $this->unusedCaseId(),
            'verification_status' => 'pending',
            'event_id' => $validated['event_id'],
            'group_id' => $validated['group_id'] ?? null,
            'person_name' => $validated['person_name'],
            'age' => $validated['age'] ?? null,
            'condition' => $validated['condition'] ?? null,
            'region' => $validated['region'] ?? null,
            'description' => $validated['description'] ?? null,
            'healing_date' => $validated['healing_date'] ?? null,
            'before_media_id' => $clips['before_media_id'] ?? null,
            'after_media_id' => $clips['after_media_id'] ?? null,
        ]);

        AuditLog::log('healing_case_created', $user, 'HealingCase', $healingCase->id, null, $healingCase->toArray());

        return response()->json([
            'message' => 'Healing case created successfully',
            'case' => $this->describe($healingCase),
        ], 201);
    }

    public function show(int $healingCase): JsonResponse
    {
        return response()->json(['case' => $this->describe($this->findCaseFor(auth('api')->user(), $healingCase))]);
    }

    public function update(Request $request, int $healingCase): JsonResponse
    {
        $user = auth('api')->user();
        $healingCase = $this->findCaseFor($user, $healingCase);

        $validated = $request->validate(array_map(fn (string $rule) => "sometimes|{$rule}", $this->rules()));

        // The stage of a case changes through verify and publish, never through editing,
        // so "status" is simply not one of the fields an edit can set.
        if (array_key_exists('group_id', $validated) && ! $this->mayFileUnderGroup($user, $validated['group_id'])) {
            return response()->json(['error' => 'You may record cases only for your own group'], 403);
        }

        $clips = $this->clipsOf($validated);
        $old = $healingCase->toArray();

        $healingCase->update(collect($validated)->except(['before_clip', 'after_clip'])->all() + $clips);

        AuditLog::log('healing_case_updated', $user, 'HealingCase', $healingCase->id, $old, $healingCase->toArray());

        return response()->json([
            'message' => 'Healing case updated successfully',
            'case' => $this->describe($healingCase),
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
            'verification_status' => 'nullable|in:'.implode(',', HealingCase::VERIFICATION_STATUSES),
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
            'case' => $this->describe($healingCase),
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
            'case' => $this->describe($healingCase),
        ]);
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
            'before_clip' => 'nullable|string|max:64',
            'after_clip' => 'nullable|string|max:64',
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

    /**
     * The clips before and after, by the codes the page knows them by, only for the codes an edit
     * names; a code no clip has is refused.
     *
     * @return array{before?: ?int, after?: ?int}
     */
    private function clipsOf(array $validated): array
    {
        $found = [];

        foreach (['before', 'after'] as $which) {
            if (! array_key_exists("{$which}_clip", $validated)) {
                continue;
            }

            $code = $validated["{$which}_clip"];

            if ($code === null) {
                $found["{$which}_media_id"] = null;

                continue;
            }

            $clip = Media::where('media_id', $code)->first();

            if ($clip === null) {
                abort(response()->json(['error' => 'clip_not_found', 'message' => "No clip has the code {$code}."], 422));
            }

            $found["{$which}_media_id"] = $clip->id;
        }

        return $found;
    }

    /** A case as the page says it: who, what happened, when, the clips by code and file, the finding and the publication. */
    private function describe(HealingCase $case): array
    {
        $case->loadMissing(self::WITH);

        return [
            'id' => $case->id,
            'case_id' => $case->case_id,
            'event' => ['id' => $case->event_id, 'code' => $case->event?->code, 'name' => $case->event?->name],
            'group' => $case->group_id ? ['id' => $case->group_id, 'group_code' => $case->group?->group_code, 'name' => $case->group?->name] : null,
            'person' => ['name' => $case->person_name, 'age' => $case->age, 'condition' => $case->condition, 'region' => $case->region],
            'description' => $case->description,
            'healing_date' => $case->healing_date?->toDateString(),
            'status' => $case->status,
            'verification' => $case->verified_at ? ['by' => ['id' => $case->verified_by, 'name' => $case->verifier?->name], 'at' => $case->verified_at->toISOString(), 'notes' => $case->verification_notes, 'finding' => $case->verification_status] : null,
            'published_at' => $case->published_at?->toISOString(),
            'before' => $this->clip($case->beforeMedia),
            'after' => $this->clip($case->afterMedia),
            'recorded_at' => $case->created_at->toISOString(),
            'updated_at' => $case->updated_at->toISOString(),
        ];
    }

    private function clip(?Media $media): ?array
    {
        return $media ? ['media_id' => $media->media_id, 'file' => $media->display_filename ?: $media->filename] : null;
    }

    private function unusedCaseId(): string
    {
        do {
            $caseId = 'HC-'.Str::upper(Str::random(8));
        } while (HealingCase::withTrashed()->where('case_id', $caseId)->exists());

        return $caseId;
    }
}
