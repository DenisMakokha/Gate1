<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Media;
use App\Services\BroadcastService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * The Broadcast library's endpoints (docs/upgrade/03-api.md, section 7): search and the flagged
 * queue for Broadcast and the two who stand in for it, flagging for every member of staff, and the
 * downloads with their manifest and audit rows.
 */
class BroadcastController extends Controller
{
    public function __construct(private readonly BroadcastService $broadcast)
    {
    }

    public function search(Request $request): JsonResponse
    {
        return $this->answer($this->broadcast->search($request->user(), $request->validate([
            'event_id' => 'nullable|integer', 'q' => 'nullable|string|max:200', 'condition' => 'nullable|string|max:100', 'region' => 'nullable|string|max:100',
            'age_min' => 'nullable|integer|min:0|max:130', 'age_max' => 'nullable|integer|min:0|max:130', 'date_from' => 'nullable|date', 'date_to' => 'nullable|date',
            'flagged' => 'nullable|in:0,1,true,false', 'page' => 'nullable|integer|min:1', 'per_page' => 'nullable|integer|min:1|max:100',
        ]) + ['flagged' => $request->query('flagged')]));
    }

    public function flagged(Request $request): JsonResponse
    {
        return $this->answer($this->broadcast->flagged($request->user(), $request->validate(['event_id' => 'nullable|integer'])));
    }

    public function flag(string $media): JsonResponse
    {
        return $this->answer($this->broadcast->flag(request()->user(), $this->clip($media), true));
    }

    public function unflag(string $media): JsonResponse
    {
        return $this->answer($this->broadcast->flag(request()->user(), $this->clip($media), false));
    }

    public function downloads(Request $request): JsonResponse
    {
        $data = $request->validate(['media_ids' => 'required|array|min:1|max:500', 'media_ids.*' => 'string|max:64']);

        return $this->answer($this->broadcast->downloads($request->user(), $data['media_ids'], $request->ip()));
    }

    public function downloadComplete(Request $request, string $media): JsonResponse
    {
        $data = $request->validate(['bytes' => 'nullable|integer|min:0', 'sha_ok' => 'nullable|boolean']);

        return $this->answer($this->broadcast->downloadComplete($request->user(), $this->clip($media), isset($data['bytes']) ? (int) $data['bytes'] : null, isset($data['sha_ok']) ? (bool) $data['sha_ok'] : null));
    }

    private function clip(string $media): Media
    {
        return Media::where('media_id', $media)->firstOrFail();
    }

    private function answer(array $result): JsonResponse
    {
        return response()->json($result['body'], $result['status']);
    }
}
