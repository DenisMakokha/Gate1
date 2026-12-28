<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\RemovalRequest;
use App\Services\RemovalService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * Removal requests as administrators make and decide them and the coordinator reads them
 * (docs/upgrade/07-delivery-plan.md, 6.5; 06, S-18). An administrator asks with a reason; a
 * second administrator approves or refuses; whoever asked may take it back before that.
 */
class RemovalRequestController extends Controller
{
    public function __construct(private readonly RemovalService $removals)
    {
    }

    public function index(Request $request): JsonResponse
    {
        return response()->json($this->removals->board($request->user()) + ['ok' => true]);
    }

    /** What the keys name, before a request is made: the clips and whether each may be asked for. */
    public function lookUp(Request $request): JsonResponse
    {
        $request->validate(['clips' => 'present|array|max:'.RemovalService::MAX_CLIPS, 'clips.*' => 'required|string|max:64']);

        return response()->json(['ok' => true, 'clips' => $this->removals->lookUp($request->input('clips', []))]);
    }

    public function store(Request $request): JsonResponse
    {
        $request->validate([
            'reason' => 'required|string|max:1000',
            'clips' => 'required|array|min:1|max:'.RemovalService::MAX_CLIPS,
            'clips.*' => 'required|string|max:64',
        ]);

        $answer = $this->removals->request($request->user(), (string) $request->input('reason'), $request->input('clips', []));

        return response()->json($answer, $answer['ok'] ? 200 : $answer['status']);
    }

    public function approve(Request $request, int $removal): JsonResponse
    {
        $request->validate(['note' => 'nullable|string|max:1000']);

        return $this->answer($this->removals->approve($request->user(), $this->the($removal), $request->input('note')));
    }

    public function refuse(Request $request, int $removal): JsonResponse
    {
        $request->validate(['note' => 'nullable|string|max:1000']);

        return $this->answer($this->removals->refuse($request->user(), $this->the($removal), (string) $request->input('note', '')));
    }

    public function cancel(Request $request, int $removal): JsonResponse
    {
        return $this->answer($this->removals->cancel($request->user(), $this->the($removal)));
    }

    public function retry(Request $request, int $removal): JsonResponse
    {
        return $this->answer($this->removals->retry($request->user(), $this->the($removal)));
    }

    private function the(int $id): RemovalRequest
    {
        return RemovalRequest::whereKey($id)->firstOrFail();
    }

    private function answer(array $answer): JsonResponse
    {
        return response()->json($answer, $answer['ok'] ? 200 : $answer['status']);
    }
}
