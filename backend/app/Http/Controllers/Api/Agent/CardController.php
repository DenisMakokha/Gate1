<?php

namespace App\Http\Controllers\Api\Agent;

use App\Http\Controllers\Controller;
use App\Models\Agent;
use App\Models\SdCard;
use App\Services\CardService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * Cards as an editor's computer meets them. docs/upgrade/03-api.md, section 3.
 * Called by a device, in the X-Agent-Id header, as every route of the agent's work is.
 */
class CardController extends Controller
{
    public function __construct(private readonly CardService $cards) {}

    public function seen(Request $request): JsonResponse
    {
        $data = $request->validate([
            'volume_id' => 'nullable|string|max:191',
            'label' => 'nullable|string|max:255',
            'capacity_bytes' => 'nullable|integer|min:0',
            'free_bytes' => 'nullable|integer|min:0',
            'mount' => 'nullable|string|max:255',
            'filesystem' => 'nullable|string|max:32',
        ]);

        $result = $this->cards->seen($this->device($request), $request->user(), $data);

        return response()->json($result['body'], $result['status']);
    }

    public function register(Request $request): JsonResponse
    {
        $data = $request->validate([
            'label' => 'required|string|max:255',
            'volume_id' => 'nullable|string|max:191',
            'capacity_bytes' => 'nullable|integer|min:0',
            'camera_number' => 'nullable|integer|min:0',
        ]);

        $result = $this->cards->register($this->device($request), $request->user(), $data);

        return response()->json($result['body'], $result['status']);
    }

    public function relink(Request $request, string $card): JsonResponse
    {
        $data = $request->validate([
            'volume_id' => 'nullable|string|max:191',
            'capacity_bytes' => 'nullable|integer|min:0',
        ]);

        $result = $this->cards->relink($this->knownCard($card), $this->device($request), $request->user(), $data);

        return response()->json($result['body'], $result['status']);
    }

    public function custody(Request $request, string $card): JsonResponse
    {
        $data = $request->validate([
            'type' => 'required|string|in:'.implode(',', CardService::SAID_BY_A_COMPUTER),
            'note' => 'nullable|string|max:500',
            'mount' => 'nullable|string|max:255',
        ]);

        $result = $this->cards->custody(
            $this->knownCard($card),
            $this->device($request),
            $request->user(),
            $data['type'],
            ['note' => $data['note'] ?? null, 'mount' => $data['mount'] ?? null],
        );

        return response()->json($result['body'], $result['status']);
    }

    public function quarantine(Request $request, string $card): JsonResponse
    {
        $data = $request->validate([
            'symptoms' => 'required|string|max:2000',
            'error_code' => 'nullable|string|max:64',
            'mount' => 'nullable|string|max:255',
        ]);

        $result = $this->cards->quarantine($this->knownCard($card), $this->device($request), $request->user(), $data);

        return response()->json($result['body'], $result['status']);
    }

    /** Which files of the card this computer may clear, and why the rest may not. */
    public function releaseCheck(Request $request, string $card): JsonResponse
    {
        $result = $this->cards->releaseCheck($this->device($request), $request->user(), $this->knownCard($card));

        return response()->json($result['body'], $result['status']);
    }

    /** What the computer deleted from the card, and what it kept. */
    public function cleared(Request $request, string $card): JsonResponse
    {
        $data = $request->validate([
            'deleted' => 'present|array',
            'deleted.*.media_id' => 'required|string|max:64',
            'deleted.*.path' => 'nullable|string|max:500',
            'deleted.*.size' => 'nullable|integer|min:0',
            'deleted.*.mtime' => 'nullable|integer|min:0',
            'kept' => 'nullable|array',
            'kept.*.media_id' => 'nullable|string|max:64',
            'kept.*.path' => 'nullable|string|max:500',
            'kept.*.reason' => 'required|string|max:500',
        ]);

        $result = $this->cards->cleared($this->device($request), $request->user(), $this->knownCard($card), $data);

        return response()->json($result['body'], $result['status']);
    }

    private function device(Request $request): Agent
    {
        return $request->attributes->get('agent_device');
    }

    private function knownCard(string $card): SdCard
    {
        return SdCard::findOrFail((int) $card);
    }
}
