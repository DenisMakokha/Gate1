<?php

namespace App\Http\Controllers\Api\Agent;

use App\Http\Controllers\Controller;
use App\Models\Agent;
use App\Services\CleanupService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * Cleaning this computer after a meeting closes (docs/upgrade/07-delivery-plan.md, 6.4; 04,
 * section 17). Called by the editor's agent, in the X-Agent-Id header, as every route of the
 * agent's work is: the plan, of what this computer may move to its trash, purge and put back,
 * and the report of what became of each copy. The server decides what may be cleaned: the
 * computer does it and says so.
 */
class CleanupController extends Controller
{
    public function __construct(private readonly CleanupService $cleanup)
    {
    }

    private function device(Request $request): Agent
    {
        return $request->attributes->get('agent_device');
    }

    public function plan(Request $request): JsonResponse
    {
        return response()->json($this->cleanup->plan($this->device($request)));
    }

    /** What became of each copy the plan named; the answer says for each whether it stands, and what to do otherwise. */
    public function report(Request $request): JsonResponse
    {
        $data = $request->validate([
            'items' => 'required|array|min:1|max:500',
            'items.*.media_id' => 'required|string|max:32',
            'items.*.action' => 'required|string|in:trashed,purged,put_back,missing,failed',
            'items.*.trash_path' => 'nullable|string|max:1000',
            'items.*.path' => 'nullable|string|max:1000',
            'items.*.error' => 'nullable|string|max:500',
        ]);

        return response()->json($this->cleanup->report($this->device($request), $data['items']));
    }
}
