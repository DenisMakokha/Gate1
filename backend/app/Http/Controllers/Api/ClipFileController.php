<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Media;
use App\Services\ClipFileService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * The files of a clip that is on the server: signed links to them for the
 * people who may watch, and the files themselves for whoever holds a link.
 * docs/upgrade/03-api.md, section 7.
 */
class ClipFileController extends Controller
{
    public function __construct(private readonly ClipFileService $files)
    {
    }

    public function streamUrl(string $media): JsonResponse
    {
        return $this->send($this->files->streamUrl($this->clip($media), auth('api')->user()));
    }

    public function downloadUrl(string $media): JsonResponse
    {
        return $this->send($this->files->downloadUrl($this->clip($media), auth('api')->user()));
    }

    /** The signature was checked before this was reached; it is the permission. */
    public function file(string $media, string $kind)
    {
        $kind = strtolower($kind);

        if (! in_array($kind, ClipFileService::KINDS, true)) {
            abort(404);
        }

        return $this->files->file($this->clip($media), $kind);
    }

    private function clip(string $media): Media
    {
        return Media::where('media_id', $media)->firstOrFail();
    }

    /** @param array{status: int, body: array} $result */
    private function send(array $result): JsonResponse
    {
        return response()->json($result['body'], $result['status']);
    }
}
