<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Event;
use App\Models\Issue;
use App\Models\Media;
use App\Models\User;
use App\Support\TagForm;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;

/**
 * Quality control (08, section 11): how completely the meeting's clips are named, against the form
 * the administrators set, and the clips for QA to look at. A clip is named when it was saved
 * through the form (or, from before the form, indexed by its name); it lacks a field when the form
 * as it stands requires that field and the clip has nothing there. A group leader reads their own
 * editors only. Nothing here ranks anybody: the editors are by name and the groups by code.
 *
 * Until 30 December 2026 the route counted every clip, named or not, as *valid* unless the old
 * indexing path had reviewed its name against the old shape; its common issues were checked against
 * a date-and-camera convention nobody names by; its editors were ranked by an error rate under a
 * *needs training* flag; and the controller refused the coordinator, whom the menu sends here.
 */
class QualityControlController extends Controller
{
    /** What "the clip has nothing in this field" is in the records, for each field of the form */
    private const EMPTY = [
        'full_name' => "(m.full_name IS NULL OR m.full_name = '')",
        'age' => 'm.age IS NULL',
        'condition' => "(m.condition IS NULL OR m.condition = '')",
        'region' => "(m.region IS NULL OR m.region = '')",
        'consent_status' => "(m.consent_status IS NULL OR m.consent_status = '".Media::CONSENT_UNKNOWN."')",
    ];

    /** The fields of the form, in the order the form asks them */
    private const FIELDS = ['full_name', 'age', 'condition', 'region', 'consent_status'];

    /** An issue still standing: in somebody's hands, or waiting to be */
    private const OPEN = ['open', 'acknowledged', 'in_progress', 'escalated'];

    /** Named through the form, or indexed by its name from before the form */
    private const NAMED = "(m.tag_status IN ('".Media::TAG_TAGGED."', '".Media::LEGACY."'))";

    public function index(Request $request): JsonResponse
    {
        $request->validate(['event_id' => 'nullable|integer|exists:events,id', 'days' => 'nullable|integer|min:1|max:90']);

        $user = auth('api')->user();
        $days = (int) $request->get('days', 7);
        $meeting = $request->filled('event_id')
            ? Event::find($request->integer('event_id'))
            : Event::where('status', 'active')->orderByDesc('start_date')->first();

        $form = TagForm::current();
        $required = array_values(array_filter(self::FIELDS, fn (string $field) => $form->isRequired($field)));

        $answer = [
            'event' => $meeting ? ['id' => $meeting->id, 'code' => $meeting->code, 'name' => $meeting->name] : null,
            'form' => ['required' => $required, 'template' => $form->template()],
            'overview' => null,
            'missing' => [],
            'to_review' => [],
            'to_review_total' => 0,
            'by_editor' => [],
            'by_group' => [],
            'by_day' => [],
            'issues' => ['open' => 0, 'by_type' => []],
            'generated_at' => now()->toIso8601String(),
        ];

        if (! $meeting) {
            return response()->json($answer);
        }

        // QA reads every editor's clips; a group leader reads the editors of the groups they lead
        $everybody = $user->hasOperationalAccess() || $user->isQA() || $user->isQALead();
        $editors = $everybody ? null : $user->editorsSeen()->all();
        $ledGroups = $everybody ? null : $user->ledGroups()->pluck('id')->all();

        // A named clip lacks something when a field the form requires now has nothing in it
        $problem = $required === [] ? 'false' : self::NAMED.' and ('.implode(' or ', array_map(fn (string $field) => self::EMPTY[$field], $required)).')';
        $within = function ($query) use ($meeting, $editors): void {
            $query->where('m.event_id', $meeting->id)
                ->where('m.storage_state', '<>', Media::STORAGE_REMOVED)
                ->when($editors !== null, fn ($q) => $q->whereIn('m.editor_id', $editors));
        };

        $overview = DB::table('media as m')->where($within)
            ->selectRaw(sprintf(
                'count(*) as brought_in,
                 count(*) filter (where %1$s) as named,
                 count(*) filter (where m.tag_status = ?) as to_name,
                 count(*) filter (where m.tag_status = ?) as set_aside,
                 count(*) filter (where m.tag_status = ?) as kept_unnamed,
                 count(*) filter (where %2$s) as problems,
                 count(*) filter (where m.tag_status = ? and m.consent_status = ?) as consent_no',
                self::NAMED, $problem
            ), [Media::TAG_PENDING, Media::TAG_DISCARDED, Media::TAG_UNTAGGED, Media::TAG_TAGGED, Media::CONSENT_NO])
            ->first();

        $complete = (int) $overview->named - (int) $overview->problems;

        $answer['overview'] = [
            'brought_in' => (int) $overview->brought_in,
            'named' => (int) $overview->named,
            'to_name' => (int) $overview->to_name,
            'set_aside' => (int) $overview->set_aside,
            'kept_unnamed' => (int) $overview->kept_unnamed,
            'problems' => (int) $overview->problems,
            'complete' => $complete,
            'complete_percentage' => $this->share($overview->named, $overview->problems),
            'consent_no' => (int) $overview->consent_no,
        ];

        // What is missing, field by field, the most wanted first
        if ($required !== []) {
            $missing = DB::table('media as m')->where($within)->whereRaw(self::NAMED)
                ->selectRaw(implode(', ', array_map(fn (string $field) => sprintf('count(*) filter (where %s) as %s', self::EMPTY[$field], $field), $required)))
                ->first();

            foreach ($required as $field) {
                if ((int) $missing->{$field} > 0) {
                    $answer['missing'][] = ['field' => $field, 'count' => (int) $missing->{$field}];
                }
            }

            usort($answer['missing'], fn (array $a, array $b) => $b['count'] <=> $a['count'] ?: array_search($a['field'], $required) <=> array_search($b['field'], $required));
        }

        // The clips to look at: the newest first, a hundred at most, each with what it lacks
        if ($overview->problems > 0) {
            $rows = DB::table('media as m')->join('users as u', 'u.id', '=', 'm.editor_id')->where($within)->whereRaw($problem)
                ->orderByRaw('coalesce(m.tagged_at, m.created_at) desc')->orderByDesc('m.id')->limit(100)
                ->get(['m.media_id', 'm.clip_tag', 'm.display_filename', 'm.filename', 'm.tagged_at', 'm.created_at', 'm.full_name', 'm.age', 'm.condition', 'm.region', 'm.consent_status', 'm.editor_id', 'u.name as editor_name']);

            $groups = DB::table('group_members as gm')->join('groups as g', 'g.id', '=', 'gm.group_id')
                ->whereIn('gm.user_id', $rows->pluck('editor_id')->unique())->where('g.event_id', $meeting->id)
                ->pluck('g.name', 'gm.user_id');

            $answer['to_review'] = $rows->map(fn (object $row) => [
                'media_id' => $row->media_id,
                'clip_tag' => $row->clip_tag,
                'file' => $row->display_filename ?: $row->filename,
                'editor' => ['id' => (int) $row->editor_id, 'name' => $row->editor_name],
                'group' => $groups->get($row->editor_id),
                'missing' => $this->lackingOf($row, $required),
                'at' => Carbon::parse($row->tagged_at ?? $row->created_at)->toIso8601String(),
            ])->all();

            $answer['to_review_total'] = (int) $overview->problems;
        }

        // By editor, by name
        $counts = DB::table('media as m')->where($within)
            ->selectRaw(sprintf('m.editor_id, count(*) filter (where %1$s) as named, count(*) filter (where %2$s) as problems', self::NAMED, $problem))
            ->groupBy('m.editor_id')->get();
        $names = $counts->isEmpty() ? collect() : User::whereIn('id', $counts->pluck('editor_id'))->pluck('name', 'id');

        $answer['by_editor'] = $counts->map(fn (object $row) => [
            'editor_id' => (int) $row->editor_id,
            'name' => $names->get($row->editor_id, 'Editor '.$row->editor_id),
            'named' => (int) $row->named,
            'problems' => (int) $row->problems,
            'complete_percentage' => $this->share($row->named, $row->problems),
        ])->sortBy(fn (array $row) => mb_strtolower($row['name']))->values()->all();

        // By group, by code: a clip is its editor's groups'
        $answer['by_group'] = DB::table('media as m')->join('group_members as gm', 'gm.user_id', '=', 'm.editor_id')->join('groups as g', 'g.id', '=', 'gm.group_id')
            ->where($within)->where('g.event_id', $meeting->id)->when($ledGroups !== null, fn ($q) => $q->whereIn('g.id', $ledGroups))
            ->selectRaw(sprintf('g.id, g.group_code, g.name, count(*) filter (where %1$s) as named, count(*) filter (where %2$s) as problems', self::NAMED, $problem))
            ->groupBy('g.id', 'g.group_code', 'g.name')->get()
            ->map(fn (object $row) => [
                'group_id' => (int) $row->id,
                'group_code' => $row->group_code,
                'name' => $row->name,
                'named' => (int) $row->named,
                'problems' => (int) $row->problems,
                'complete_percentage' => $this->share($row->named, $row->problems),
            ])->sortBy('group_code')->values()->all();

        // The last days: the clips named each day, and of them those that lack something
        $since = now()->subDays($days - 1)->startOfDay();
        $byDay = DB::table('media as m')->where($within)->whereRaw(self::NAMED)->whereRaw('coalesce(m.tagged_at, m.created_at) >= ?', [$since])
            ->selectRaw(sprintf('date(coalesce(m.tagged_at, m.created_at)) as date, count(*) as named, count(*) filter (where %s) as problems', $problem))
            ->groupBy('date')->get()->keyBy('date');

        for ($at = $since->copy(); $at->lte(now()); $at->addDay()) {
            $day = $at->toDateString();

            $answer['by_day'][] = ['date' => $day, 'named' => (int) ($byDay[$day]->named ?? 0), 'problems' => (int) ($byDay[$day]->problems ?? 0)];
        }

        // The issues open on these clips, by type
        $byType = Issue::query()
            ->whereHas('media', fn ($q) => $q->where('event_id', $meeting->id)->when($editors !== null, fn ($e) => $e->whereIn('editor_id', $editors)))
            ->whereIn('status', self::OPEN)
            ->selectRaw('type, count(*) as count')->groupBy('type')->pluck('count', 'type');

        $answer['issues'] = ['open' => (int) $byType->sum(), 'by_type' => $byType->map(fn ($count) => (int) $count)->all()];

        return response()->json($answer);
    }

    /** The share of named clips that lack nothing, in percent with one decimal; null for nobody with a named clip */
    private function share(int|string $named, int|string $problems): ?float
    {
        return $named > 0 ? round(($named - $problems) / $named * 100, 1) : null;
    }

    /** The required fields a clip has nothing in, in the order the form asks them */
    private function lackingOf(object $clip, array $required): array
    {
        return array_values(array_filter($required, function (string $field) use ($clip): bool {
            $value = $clip->{$field} ?? null;

            return match ($field) {
                'age' => $value === null,
                'consent_status' => $value === null || $value === Media::CONSENT_UNKNOWN,
                default => $value === null || trim((string) $value) === '',
            };
        }));
    }
}
