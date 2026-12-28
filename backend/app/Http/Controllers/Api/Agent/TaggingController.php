<?php

namespace App\Http\Controllers\Api\Agent;

use App\Http\Controllers\Controller;
use App\Models\Agent;
use App\Models\Media;
use App\Services\TaggingService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * Tagging a clip from an editor's computer. docs/upgrade/03-api.md, section 5.
 * Called by a device, in the X-Agent-Id header, as every route of the agent's work is;
 * clips are named by their public id.
 */
class TaggingController extends Controller
{
    public function __construct(private readonly TaggingService $tagging) {}

    /** What this device holds, with each clip's latest saved values and where the file is. */
    public function clips(Request $request): JsonResponse
    {
        $data = $request->validate([
            'event_id' => 'nullable|integer|min:1',
            'status' => 'nullable|string|in:' . implode(',', TaggingService::STATUSES),
        ]);

        return $this->send($this->tagging->clips($this->device($request), isset($data['event_id']) ? (int) $data['event_id'] : null, $data['status'] ?? ''));
    }

    public function tagForm(): JsonResponse
    {
        return $this->send($this->tagging->tagForm());
    }

    /** A save: the values with the revision they were made against. */
    public function tag(Request $request, string $mediaId): JsonResponse
    {
        $data = $request->validate([
            'revision' => 'required|integer|min:1',
            'values' => 'present|array',
            'reason' => 'nullable|string|max:500',
        ]);

        return $this->send($this->tagging->tag($this->device($request), $request->user(), $this->clip($mediaId), $data));
    }

    public function discard(Request $request, string $mediaId): JsonResponse
    {
        $data = $request->validate([
            'reason' => 'required|string|max:60',
            'note' => 'nullable|string|max:500',
        ]);

        return $this->send($this->tagging->discard($this->device($request), $request->user(), $this->clip($mediaId), $data));
    }

    public function undiscard(Request $request, string $mediaId): JsonResponse
    {
        return $this->send($this->tagging->undiscard($this->device($request), $request->user(), $this->clip($mediaId)));
    }

    /** The device says the file on the computer carries the clip's name now. */
    public function renamed(Request $request, string $mediaId): JsonResponse
    {
        $data = $request->validate([
            'filename' => 'required|string|max:255',
            'local_path' => 'required|string|max:500',
            // The person renamed the file in the folder, not the agent on a save (04, section 9)
            'from_file_manager' => 'nullable|boolean',
        ]);

        return $this->send($this->tagging->renamed($this->device($request), $request->user(), $this->clip($mediaId), $data['filename'], $data['local_path'], (bool) ($data['from_file_manager'] ?? false)));
    }

    /** The computer saw the copy of a clip disappear: said here, and escalated. */
    public function deleted(Request $request, string $mediaId): JsonResponse
    {
        $data = $request->validate([
            'path' => 'required|string|max:500',
            'detected_at' => 'required|date',
        ]);

        return $this->send($this->tagging->deleted($this->device($request), $request->user(), $this->clip($mediaId), $data));
    }

    private function device(Request $request): Agent
    {
        return $request->attributes->get('agent_device');
    }

    private function clip(string $mediaId): Media
    {
        return Media::where('media_id', $mediaId)->firstOrFail();
    }

    /** @param array{status: int, body: array} $result */
    private function send(array $result): JsonResponse
    {
        return response()->json($result['body'], $result['status']);
    }
}
