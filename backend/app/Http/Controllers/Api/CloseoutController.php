<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Event;
use App\Models\MeetingSignoff;
use App\Services\CloseoutService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * The close-out of a meeting (docs/upgrade/03-api.md, section "Close-out"; 05, section 6): the
 * board, the start, the sign-offs, the exemptions and the closing. Who may do what is the route's
 * rule; whether it can be done is the service's.
 */
class CloseoutController extends Controller
{
    public function __construct(private readonly CloseoutService $closeout)
    {
    }

    public function board(Request $request): JsonResponse
    {
        return $this->answer($this->closeout->board($request->user(), ['event_id' => $request->input('event_id')]));
    }

    public function start(Request $request): JsonResponse
    {
        $data = $request->validate(['event_id' => 'nullable|integer']);

        return $this->answer($this->closeout->start($request->user(), $this->meeting($data)));
    }

    public function signOff(Request $request, int $signoff): JsonResponse
    {
        return $this->answer($this->closeout->signOff($request->user(), MeetingSignoff::whereKey($signoff)->firstOrFail()));
    }

    public function bulkSign(Request $request): JsonResponse
    {
        $data = $request->validate(['event_id' => 'nullable|integer', 'group_id' => 'nullable|integer']);

        return $this->answer($this->closeout->bulkSign($request->user(), $this->meeting($data), isset($data['group_id']) ? (int) $data['group_id'] : null));
    }

    public function exempt(Request $request, int $signoff): JsonResponse
    {
        $data = $request->validate(['reason' => 'required|string|max:1000']);

        return $this->answer($this->closeout->exempt($request->user(), MeetingSignoff::whereKey($signoff)->firstOrFail(), $data['reason']));
    }

    public function uploadUntagged(Request $request): JsonResponse
    {
        $data = $request->validate(['event_id' => 'nullable|integer', 'media_ids' => 'required|array|min:1|max:500', 'media_ids.*' => 'string|max:64', 'reason' => 'required|string|max:1000']);

        return $this->answer($this->closeout->uploadUntagged($request->user(), $this->meeting($data), $data['media_ids'], $data['reason']));
    }

    public function allowUntagged(Request $request): JsonResponse
    {
        $data = $request->validate(['event_id' => 'nullable|integer', 'allowed' => 'required|boolean']);

        return $this->answer($this->closeout->allowUntagged($request->user(), $this->meeting($data), (bool) $data['allowed']));
    }

    public function finish(Request $request): JsonResponse
    {
        $data = $request->validate(['event_id' => 'nullable|integer']);

        return $this->answer($this->closeout->finish($request->user(), $this->meeting($data)));
    }

    /** The board as CSV, the record kept with the meeting. */
    public function export(Request $request)
    {
        $meeting = $this->meeting($request->validate(['event_id' => 'nullable|integer']));
        $csv = $this->closeout->export($request->user(), $meeting);

        return response($csv, 200, [
            'Content-Type' => 'text/csv; charset=UTF-8',
            'Content-Disposition' => 'attachment; filename="closeout-'.$meeting->code.'-'.now()->format('Ymd-Hi').'.csv"',
        ]);
    }

    /** The meeting asked for, or the one in progress. */
    private function meeting(array $data): Event
    {
        return Event::whereKey((int) ($data['event_id'] ?? 0))->first()
            ?? Event::where('status', 'active')->orderByDesc('start_date')->first()
            ?? abort(404, 'No meeting is in progress.');
    }

    private function answer(array $answer): JsonResponse
    {
        return response()->json($answer['body'], $answer['status']);
    }
}
