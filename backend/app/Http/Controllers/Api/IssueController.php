<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Models\Group;
use App\Models\Issue;
use App\Models\Media;
use App\Models\User;
use App\Services\NotificationService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * Issues (03, section 7; 08, section 11): the review queue. An issue is reported on a clip by its
 * editor, by QA, by a group leader or by whoever runs the meeting; QA, the leaders and the
 * coordinator acknowledge, resolve and escalate it. A group leader reads and works the issues on
 * the clips of the editors they lead; an editor reads those they reported. Every answer says the
 * least about a person that the work needs: names, never accounts; a clip's code and file, never a
 * path.
 *
 * Until 30 December 2026 the list ignored the meeting asked for; the coordinator was answered only
 * the issues he had reported himself; QA could never see a resolved issue; a group leader was scoped
 * by the reporter's group rather than by whose clip it was, and could read and work any group's
 * issue by its id; the answers carried whole clip and account rows; a report was filed under the
 * reporter's group and told nobody, though the code meant to tell the leader; an escalation was
 * kept by a notification and an audit row, and the issue itself said nothing of why it stood.
 */
class IssueController extends Controller
{
    /** An issue still standing: in somebody's hands, or waiting to be */
    private const OPEN = ['open', 'acknowledged', 'in_progress', 'escalated'];

    /** What a page may ask for: one standing, `open` being every issue still standing */
    private const STANDING = ['open', 'escalated', 'resolved', 'closed', 'all'];

    /** Escalated first, then waiting, then in hand; then the most severe; then the newest, the one made last among equals */
    private const ORDER = "case status when 'escalated' then 0 when 'open' then 1 when 'acknowledged' then 2 when 'in_progress' then 3 when 'resolved' then 4 else 5 end, case severity when 'critical' then 0 when 'high' then 1 when 'medium' then 2 else 3 end, created_at desc, id desc";

    public function report(Request $request, NotificationService $notifications): JsonResponse
    {
        $request->validate([
            'media_id' => 'required|string|exists:media,media_id',
            'type' => 'required|in:no_audio,low_audio,blurry,shaky,cut_interview,filename_error,duplicate,other',
            'severity' => 'nullable|in:low,medium,high,critical',
            'description' => 'nullable|string|max:1000',
        ]);

        $user = auth('api')->user();
        $media = Media::where('media_id', $request->media_id)->firstOrFail();

        // An editor reports on their own clips; QA and whoever looks after the meeting on any clip they read; a group leader on their own editors'
        if (! $this->mayReportOn($user, $media)) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        // The issue is filed under the clip's editor, not under whoever reports it: that is whose it is
        $editor = $media->editor_id ? User::find($media->editor_id) : null;
        $group = $editor ? $this->groupOf($editor, $media->event_id) : null;

        $issue = Issue::create([
            'issue_id' => 'ISS-' . Str::random(8),
            'media_id' => $media->id,
            'reported_by' => $user->id,
            'group_id' => $group?->id,
            'type' => $request->type,
            'severity' => $request->severity ?? 'medium',
            'description' => $request->description,
            'status' => 'open',
        ]);

        $media->update(['status' => 'issue']);

        AuditLog::log('issue.report', $user, 'Issue', $issue->id);

        $this->tellOfReport($notifications, $issue, $media, $user, $editor);

        return response()->json(['status' => 'reported', 'issue_id' => $issue->issue_id, 'issue' => $this->describe($issue->load(['media.editor', 'reporter']), $group)], 201);
    }

    public function index(Request $request): JsonResponse
    {
        $request->validate([
            'event_id' => 'nullable|integer|exists:events,id',
            'status' => 'nullable|in:'.implode(',', self::STANDING),
            'severity' => 'nullable|in:low,medium,high,critical',
            'type' => 'nullable|in:no_audio,low_audio,blurry,shaky,cut_interview,filename_error,duplicate,other',
            'per_page' => 'nullable|integer|min:1|max:100',
            'page' => 'nullable|integer|min:1',
        ]);

        $user = auth('api')->user();
        $scoped = $this->scoped($user)->when($request->filled('event_id'), fn ($q) => $q->whereHas('media', fn ($m) => $m->where('event_id', $request->integer('event_id'))));

        // What there is of each standing, whole, before the standing asked for is chosen
        $byStatus = (clone $scoped)->selectRaw('status, count(*) as count')->groupBy('status')->pluck('count', 'status');
        $open = (int) $byStatus->only(self::OPEN)->sum();

        $counts = [
            'open' => $open,
            'escalated' => (int) ($byStatus['escalated'] ?? 0),
            'resolved' => (int) ($byStatus['resolved'] ?? 0),
            'closed' => (int) ($byStatus['closed'] ?? 0),
            'all' => (int) $byStatus->sum(),
        ];

        $standing = $request->get('status', 'open');
        $page = $scoped
            ->with(['media.editor', 'reporter', 'assignee', 'resolver', 'escalator'])
            ->when($standing !== 'all', fn ($q) => $standing === 'open' ? $q->whereIn('status', self::OPEN) : $q->where('status', $standing))
            ->when($request->filled('severity'), fn ($q) => $q->where('severity', $request->severity))
            ->when($request->filled('type'), fn ($q) => $q->where('type', $request->type))
            ->orderByRaw(self::ORDER)
            ->paginate($request->integer('per_page', 50));

        $issues = $this->withGroups($page->getCollection());

        return response()->json([
            'event_id' => $request->filled('event_id') ? $request->integer('event_id') : null,
            'standing' => $standing,
            'counts' => $counts,
            'issues' => $page->map(fn (Issue $issue) => $this->describe($issue))->values()->all(),
            'page' => $page->currentPage(),
            'per_page' => $page->perPage(),
            'pages' => $page->lastPage(),
            'total' => $page->total(),
            'generated_at' => now()->toIso8601String(),
        ]);
    }

    public function show(string $issueId): JsonResponse
    {
        $user = auth('api')->user();
        $issue = $this->scoped($user)->with(['media.editor', 'reporter', 'assignee', 'resolver', 'escalator'])->where('issue_id', $issueId)->firstOrFail();

        AuditLog::log('issue.view', $user, 'Issue', $issue->id);

        return response()->json(['issue' => $this->describe($this->withGroups(collect([$issue]))->first())]);
    }

    public function acknowledge(Request $request, string $issueId): JsonResponse
    {
        return $this->step($issueId, 'acknowledge', $request);
    }

    public function resolve(Request $request, string $issueId): JsonResponse
    {
        $request->validate(['resolution_notes' => 'nullable|string|max:1000']);

        return $this->step($issueId, 'resolve', $request);
    }

    public function escalate(Request $request, string $issueId, NotificationService $notifications): JsonResponse
    {
        $request->validate(['reason' => 'nullable|string|max:500']);

        return $this->step($issueId, 'escalate', $request, $notifications);
    }

    /** Acknowledge, resolve or escalate: the same rules of whose and in what state, then the one step */
    private function step(string $issueId, string $do, Request $request, ?NotificationService $notifications = null): JsonResponse
    {
        $user = auth('api')->user();

        if (! $user->hasOperationalAccess() && ! $user->isGroupLeader() && ! $user->isQA() && ! $user->isQALead()) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        $issue = Issue::where('issue_id', $issueId)->firstOrFail();

        // A group leader works the issues on their own editors' clips, never another group's by its id
        if (! $this->inScope($user, $issue)) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        $issue->load(['media.editor', 'reporter', 'assignee', 'resolver', 'escalator']);

        if ($do !== 'acknowledge' && ! in_array($issue->status, self::OPEN, true)) {
            return response()->json(['error' => "Only an issue still standing can be {$do}d."], 422);
        }

        if ($do === 'acknowledge') {
            if ($issue->status !== 'open') {
                return response()->json(['error' => 'Only an open issue can be acknowledged: this one is already '.str_replace('_', ' ', $issue->status).'.'], 422);
            }

            $issue->acknowledge($user);
            AuditLog::log('issue.acknowledge', $user, 'Issue', $issue->id);
            $answer = 'acknowledged';
        } elseif ($do === 'resolve') {
            $issue->resolve($user, $request->filled('resolution_notes') ? $request->resolution_notes : null);

            if (! $issue->media->hasIssues()) {
                $issue->media->update(['status' => 'synced']);
            }

            AuditLog::log('issue.resolve', $user, 'Issue', $issue->id);
            $answer = 'resolved';
        } else {
            $this->escalate_($issue, $user, (string) $request->reason, $notifications);
            $answer = 'escalated';
        }

        return response()->json(['status' => $answer, 'issue_id' => $issue->issue_id, 'issue' => $this->describe($this->withGroups(collect([$issue->refresh()->load(['media.editor', 'reporter', 'assignee', 'resolver', 'escalator'])]))->first())]);
    }

    /** The escalation and its telling, as 05, section 5 says: the next role up, once while the issue stays escalated */
    private function escalate_(Issue $issue, User $user, string $reason, NotificationService $notifications): void
    {
        $again = $issue->status === 'escalated';

        $issue->escalate($user, $reason !== '' ? $reason : null);
        AuditLog::log('issue.escalate', $user, 'Issue', $issue->id, null, null, $reason !== '' ? $reason : null);

        if ($again) {
            return;
        }

        $clip = $issue->media?->media_id ?? $issue->media_id;
        $kind = str_replace('_', ' ', $issue->type);
        $told = User::query()->whereHas('roles', fn ($query) => $query->whereIn('slug', ['admin', 'team-lead']))->whereNull('deleted_at')->whereKeyNot($user->id)->orderBy('users.id')->get();

        foreach ($told as $person) {
            $notifications->tell($person, 'issue_escalated', in_array($issue->severity, ['high', 'critical'], true) ? 'critical' : 'warning', 'An issue was escalated', "{$user->name} escalated {$kind} on {$clip}.".($reason !== '' ? " Their reason: {$reason}" : ''), ['issue' => true, 'issue_id' => $issue->issue_id, 'media_id' => $clip]);
        }
    }

    /**
     * A report tells the people who can do something about it: the editor whose clip it is, when
     * somebody else reported it (the agent's Today says it, with the clip), and, when it is rated
     * high or critical, the leaders of that editor's groups, whose boards already count it.
     */
    private function tellOfReport(NotificationService $notifications, Issue $issue, Media $media, User $reporter, ?User $editor): void
    {
        $kind = str_replace('_', ' ', $issue->type);
        $serious = in_array($issue->severity, ['high', 'critical'], true);

        if ($editor && (int) $editor->id !== (int) $reporter->id) {
            $notifications->tell($editor, 'issue_reported', $serious ? 'warning' : 'info', 'An issue on one of your clips', "{$reporter->name} reported {$kind} on {$media->media_id}.", ['clip' => $media->media_id]);
        }

        if (! $serious || ! $editor) {
            return;
        }

        $leaders = Group::query()->whereHas('members', fn ($q) => $q->where('users.id', $editor->id))->whereNotNull('leader_id')->where('leader_id', '!=', $reporter->id)->pluck('leader_id')->unique();

        foreach (User::whereIn('id', $leaders)->get() as $leader) {
            $notifications->tell($leader, 'issue_reported', 'warning', 'An issue on one of your editors’ clips', "{$reporter->name} reported {$kind} on {$media->media_id}, {$editor->name}’s clip.", ['issue' => true, 'issue_id' => $issue->issue_id, 'media_id' => $media->media_id]);
        }
    }

    /** An editor reports on their own clips; QA and whoever looks after the meeting on any; a group leader on their own editors' */
    private function mayReportOn(User $user, Media $media): bool
    {
        if ($media->editor_id !== null && (int) $media->editor_id === (int) $user->id) {
            return true;
        }

        if ($user->hasOperationalAccess() || $user->isQA() || $user->isQALead()) {
            return true;
        }

        return $user->isGroupLeader() && $media->editor_id !== null && $user->editorsSeen()->contains(fn ($id) => (int) $id === (int) $media->editor_id);
    }

    /** Whether an issue is one this person reads (the rule of `scoped`, asked of one issue) */
    private function inScope(User $user, Issue $issue): bool
    {
        if ($user->hasOperationalAccess() || $user->isQA() || $user->isQALead()) {
            return true;
        }

        if (! $user->isGroupLeader()) {
            return (int) $issue->reported_by === (int) $user->id;
        }

        $editors = $user->editorsSeen()->map(fn ($id) => (int) $id)->all();

        return in_array((int) $issue->media?->editor_id, $editors, true)
            || in_array((int) $issue->reported_by, $editors, true)
            || in_array((int) $issue->group_id, $user->ledGroups()->pluck('id')->map(fn ($id) => (int) $id)->all(), true);
    }

    /** The issues this person reads: every one for whoever looks after the meeting and for QA; a group leader's, their editors'; an editor's, their own reports */
    private function scoped(User $user)
    {
        $query = Issue::query();

        if ($user->hasOperationalAccess() || $user->isQA() || $user->isQALead()) {
            return $query;
        }

        if ($user->isGroupLeader()) {
            $editors = $user->editorsSeen()->all();
            $groups = $user->ledGroups()->pluck('id')->all();

            return $query->where(function ($q) use ($editors, $groups): void {
                $q->whereHas('media', fn ($m) => $m->whereIn('editor_id', $editors))
                    ->orWhereIn('reported_by', $editors)
                    ->orWhereIn('group_id', $groups);
            });
        }

        return $query->where('reported_by', $user->id);
    }

    /** The group a person is a member of in a meeting, or their first: an issue is filed under the clip's editor's group */
    private function groupOf(User $editor, ?int $eventId): ?Group
    {
        return $editor->groups()->when($eventId !== null, fn ($q) => $q->where('groups.event_id', $eventId))->orderBy('groups.id')->first() ?? $editor->groups()->orderBy('groups.id')->first();
    }

    /** Each issue's editor's group, in one question of the records */
    private function withGroups($issues)
    {
        $editorIds = $issues->map(fn (Issue $issue) => $issue->media?->editor_id)->filter()->unique()->values();

        $groups = $editorIds->isEmpty() ? collect() : DB::table('group_members as gm')->join('groups as g', 'g.id', '=', 'gm.group_id')
            ->whereIn('gm.user_id', $editorIds->all())->orderBy('gm.group_id')->get(['gm.user_id', 'g.id', 'g.group_code', 'g.name'])
            ->groupBy('user_id')->map(fn ($rows) => $rows->first());

        foreach ($issues as $issue) {
            $issue->setRelation('editor_group', $groups->get($issue->media?->editor_id));
        }

        return $issues;
    }

    /** What the page needs of an issue, and no more */
    private function describe(Issue $issue, ?object $group = null): array
    {
        $clip = $issue->getRelation('media');
        $editor = $clip ? $clip->getRelation('editor') : null;
        $group = $group ?? ($issue->relationLoaded('editor_group') ? $issue->getRelation('editor_group') : null);
        $who = fn (?User $user) => $user ? ['id' => $user->id, 'name' => $user->name] : null;

        return [
            'issue_id' => $issue->issue_id,
            'type' => $issue->type,
            'severity' => $issue->severity,
            'status' => $issue->status,
            'description' => $issue->description,
            'reported_by' => $who($issue->reporter),
            'reported_at' => $issue->created_at?->toIso8601String(),
            'clip' => $clip ? [
                'media_id' => $clip->media_id,
                'clip_tag' => $clip->clip_tag,
                'file' => $clip->display_filename ?: $clip->filename,
                'camera_number' => $clip->camera_number,
                'editor' => $who($editor),
            ] : null,
            'group' => $group ? ['id' => $group->id, 'group_code' => $group->group_code, 'name' => $group->name] : null,
            'acknowledged_at' => $issue->acknowledged_at?->toIso8601String(),
            'in_hand_with' => $who($issue->assignee),
            'escalation' => $issue->escalated_at ? ['by' => $who($issue->escalator), 'at' => $issue->escalated_at->toIso8601String(), 'reason' => $issue->escalation_reason] : null,
            'resolved_at' => $issue->resolved_at?->toIso8601String(),
            'resolved_by' => $who($issue->resolver),
            'resolution_notes' => $issue->resolution_notes,
            'updated_at' => $issue->updated_at?->toIso8601String(),
        ];
    }
}
