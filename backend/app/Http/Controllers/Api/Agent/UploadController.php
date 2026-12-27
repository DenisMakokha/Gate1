<?php

namespace App\Http\Controllers\Api\Agent;

use App\Http\Controllers\Controller;
use App\Models\Agent;
use App\Models\Media;
use App\Services\UploadService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * The upload of a renamed clip, in pieces that can stop and continue.
 * docs/upgrade/03-api.md, section 6, has the calls and their answers.
 *
 * The device that calls is checked before any of this runs: it is named in
 * the X-Agent-Id header and must belong to the signed-in account.
 */
class UploadController extends Controller
{
    /** The largest clip the server takes: one terabyte. */
    private const MAX_CLIP_BYTES = 1_099_511_627_776;

    /** More than the largest chunk the settings allow (64 MB) is never a chunk. */
    private const MAX_BODY_BYTES = 67_108_864;

    public function __construct(private readonly UploadService $uploads)
    {
    }

    public function initiate(Request $request, string $mediaId): JsonResponse
    {
        $data = $request->validate([
            'size_bytes' => 'required|integer|min:1|max:' . self::MAX_CLIP_BYTES,
            'sha256' => ['required', 'string', 'regex:/^[a-fA-F0-9]{64}$/'],
        ]);

        return $this->send($this->uploads->initiate(
            $this->device($request),
            $this->clip($mediaId),
            (int) $data['size_bytes'],
            $data['sha256'],
        ));
    }

    public function status(Request $request, string $mediaId): JsonResponse
    {
        return $this->send($this->uploads->status($this->device($request), $this->clip($mediaId)));
    }

    public function chunk(Request $request, string $mediaId): JsonResponse
    {
        $token = $this->token($request);

        if ($token === null) {
            return $this->refuse('upload_token_missing', 'Send the upload token in the X-Upload-Token header.');
        }

        $offset = filter_var($request->header('X-Upload-Offset'), FILTER_VALIDATE_INT);

        if ($offset === false || $offset < 0) {
            return $this->refuse('offset_invalid', 'Send the offset as a whole number in the X-Upload-Offset header.');
        }

        // The reverse proxy caps the body; this keeps a larger one out of memory all the same
        if ((int) $request->server('CONTENT_LENGTH') > self::MAX_BODY_BYTES) {
            return $this->refuse('chunk_too_large', 'This chunk is larger than any the server takes.', 413);
        }

        return $this->send($this->uploads->chunk(
            $this->device($request),
            $this->clip($mediaId),
            $token,
            $offset,
            (string) $request->getContent(),
        ));
    }

    public function complete(Request $request, string $mediaId): JsonResponse
    {
        $token = $this->token($request);

        if ($token === null) {
            return $this->refuse('upload_token_missing', 'Send the upload token in the X-Upload-Token header.');
        }

        return $this->send($this->uploads->complete($this->device($request), $this->clip($mediaId), $token));
    }

    public function cancel(Request $request, string $mediaId): JsonResponse
    {
        $token = $this->token($request);

        if ($token === null) {
            return $this->refuse('upload_token_missing', 'Send the upload token in the X-Upload-Token header.');
        }

        return $this->send($this->uploads->cancel($this->device($request), $this->clip($mediaId), $token));
    }

    private function device(Request $request): Agent
    {
        return $request->attributes->get('agent_device');
    }

    /** Clips are named by their public id on agent routes. */
    private function clip(string $mediaId): Media
    {
        return Media::where('media_id', $mediaId)->firstOrFail();
    }

    private function token(Request $request): ?string
    {
        $token = trim((string) $request->header('X-Upload-Token'));

        return $token === '' ? null : $token;
    }

    /** @param array{status: int, body: array} $result */
    private function send(array $result): JsonResponse
    {
        return response()->json($result['body'], $result['status']);
    }

    private function refuse(string $error, string $message, int $status = 422): JsonResponse
    {
        return response()->json(['error' => $error, 'message' => $message], $status);
    }
}
