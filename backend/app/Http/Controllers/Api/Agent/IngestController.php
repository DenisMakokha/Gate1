<?php

namespace App\Http\Controllers\Api\Agent;

use App\Http\Controllers\Controller;
use App\Models\Agent;
use App\Models\CameraSession;
use App\Models\Media;
use App\Services\IngestService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;

/**
 * A card's clips as a computer brings them in. docs/upgrade/03-api.md, section 4.
 * Called by a device, in the X-Agent-Id header, as every route of the agent's work is.
 */
class IngestController extends Controller
{
    public function __construct(private readonly IngestService $ingest) {}

    public function start(Request $request): JsonResponse
    {
        $data = $request->validate([
            'sd_card_id' => 'required|integer|min:1',
            'files' => 'required|array|min:1',
            'files.*.path' => 'required|string|max:500',
            'files.*.name' => 'required|string|max:255',
            'files.*.size' => 'required|integer|min:0',
            'files.*.mtime' => 'nullable|integer|min:0',
        ]);

        $result = $this->ingest->start($this->device($request), $request->user(), $data);

        return response()->json($result['body'], $result['status']);
    }

    public function progress(Request $request, string $session): JsonResponse|Response
    {
        $data = $request->validate([
            'bytes_copied' => 'nullable|integer|min:0',
            'current_media_id' => 'nullable|string|max:64',
            'files_verified' => 'nullable|integer|min:0',
            'files_failed' => 'nullable|integer|min:0',
        ]);

        $result = $this->ingest->progress($this->device($request), $this->knownSession($session), $data);

        return $result['status'] === 204 ? response()->noContent() : response()->json($result['body'], $result['status']);
    }

    public function copied(Request $request, string $media): JsonResponse
    {
        $data = $request->validate([
            'sha256' => 'required|string|size:64|regex:/^[a-fA-F0-9]{64}$/',
            'size_bytes' => 'required|integer|min:0',
            'local_path' => 'required|string|max:500',
        ]);

        $result = $this->ingest->copied($this->device($request), $media, $data);

        return response()->json($result['body'], $result['status']);
    }

    /** A file a person put in the working folder, hashed in full by the computer (04, section 9). */
    public function manualCopies(Request $request): JsonResponse
    {
        $data = $request->validate([
            'files' => 'required|array|min:1|max:50',
            'files.*.name' => 'required|string|max:255',
            'files.*.path' => 'required|string|max:500',
            'files.*.size_bytes' => 'required|integer|min:1',
            'files.*.sha256' => ['required', 'string', 'regex:/^[a-fA-F0-9]{64}$/'],
            'files.*.mtime' => 'nullable|integer',
        ]);

        $result = $this->ingest->manualCopies($this->device($request), $request->user(), $data);

        return response()->json($result['body'], $result['status']);
    }

    public function pause(Request $request, string $session): JsonResponse
    {
        $result = $this->ingest->setPaused($this->device($request), $this->knownSession($session), true);

        return response()->json($result['body'], $result['status']);
    }

    public function resume(Request $request, string $session): JsonResponse
    {
        $result = $this->ingest->setPaused($this->device($request), $this->knownSession($session), false);

        return response()->json($result['body'], $result['status']);
    }

    public function cancel(Request $request, string $session): JsonResponse
    {
        $result = $this->ingest->cancel($this->device($request), $this->knownSession($session));

        return response()->json($result['body'], $result['status']);
    }

    public function finish(Request $request, string $session): JsonResponse
    {
        $data = $request->validate([
            'state' => 'nullable|string|in:completed,partial',
            'failed' => 'nullable|array',
            'failed.*.media_id' => 'required|string|max:64',
            'failed.*.reason' => 'required|string|in:'.implode(',', [Media::INGEST_COPY_FAILED, Media::INGEST_UNREADABLE]),
            'failed.*.error' => 'nullable|string|max:500',
        ]);

        $result = $this->ingest->finish($this->device($request), $this->knownSession($session), $data);

        return response()->json($result['body'], $result['status']);
    }

    private function device(Request $request): Agent
    {
        return $request->attributes->get('agent_device');
    }

    private function knownSession(string $session): CameraSession
    {
        return CameraSession::findOrFail((int) $session);
    }
}
