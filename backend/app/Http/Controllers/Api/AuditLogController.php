<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class AuditLogController extends Controller
{
    public function index(Request $request): JsonResponse
    {
        $user = auth('api')->user();
        
        if (!$user->isAdmin()) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        $query = AuditLog::with('user');

        if ($request->filled('action')) {
            $query->where('action', 'like', "%{$request->action}%");
        }

        if ($request->filled('user_id')) {
            $query->where('user_id', $request->user_id);
        }

        // The screen calls the target an "entity"; the column is named target.
        if ($request->filled('entity_type')) {
            $query->where('target_type', $request->entity_type);
        }

        if ($request->filled('entity_id')) {
            $query->where('target_id', $request->entity_id);
        }

        if ($request->filled('date_from')) {
            $query->whereDate('created_at', '>=', $request->date_from);
        }

        if ($request->filled('date_to')) {
            $query->whereDate('created_at', '<=', $request->date_to);
        }

        if ($request->filled('search')) {
            $search = $request->search;
            $query->where(function ($q) use ($search) {
                $q->where('action', 'like', "%{$search}%")
                  ->orWhere('target_type', 'like', "%{$search}%")
                  ->orWhereHas('user', function ($uq) use ($search) {
                      $uq->where('name', 'like', "%{$search}%")
                         ->orWhere('email', 'like', "%{$search}%");
                  });
            });
        }

        // The newest first; entries written in the same second by their number, so that the order is the record's own
        $logs = $query->orderByDesc('created_at')
            ->orderByDesc('id')
            ->paginate($request->get('per_page', 50));

        return response()->json($logs);
    }

    public function show(int $id): JsonResponse
    {
        $user = auth('api')->user();
        
        if (!$user->isAdmin()) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        $log = AuditLog::with('user')->findOrFail($id);

        return response()->json($log);
    }

    public function actions(): JsonResponse
    {
        $user = auth('api')->user();
        
        if (!$user->isAdmin()) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        $actions = AuditLog::select('action')
            ->distinct()
            ->orderBy('action')
            ->pluck('action');

        return response()->json($actions);
    }

    public function entityTypes(): JsonResponse
    {
        $user = auth('api')->user();
        
        if (!$user->isAdmin()) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        // The column is target_type: "entity" is the name the screens give it, an appended attribute and not a column.
        // Until 29 December 2026 this selected a column that does not exist and failed, and the page lost its filter.
        $types = AuditLog::select('target_type')
            ->whereNotNull('target_type')
            ->distinct()
            ->orderBy('target_type')
            ->pluck('target_type');

        return response()->json($types);
    }

    public function stats(): JsonResponse
    {
        $user = auth('api')->user();
        
        if (!$user->isAdmin()) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        $today = now()->startOfDay();
        $thisWeek = now()->startOfWeek();
        $thisMonth = now()->startOfMonth();

        return response()->json([
            'total' => AuditLog::count(),
            'today' => AuditLog::where('created_at', '>=', $today)->count(),
            'this_week' => AuditLog::where('created_at', '>=', $thisWeek)->count(),
            'this_month' => AuditLog::where('created_at', '>=', $thisMonth)->count(),
            'by_action' => AuditLog::select('action')
                ->selectRaw('count(*) as count')
                ->groupBy('action')
                ->orderByDesc('count')
                ->limit(10)
                ->get(),
            'by_user' => AuditLog::with('user:id,name')
                ->select('user_id')
                ->selectRaw('count(*) as count')
                ->groupBy('user_id')
                ->orderByDesc('count')
                ->limit(10)
                ->get(),
        ]);
    }

    /**
     * Whether the record is whole, checked now over every entry (06, the record). An
     * administrator's, asked for explicitly: the check walks the whole chain.
     */
    public function verify(): JsonResponse
    {
        $user = auth('api')->user();

        if (!$user->isAdmin()) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        $result = AuditLog::verify();

        // The check itself is recorded, without touching the chain's meaning: it changed nothing
        AuditLog::log('audit.verified', $user, 'AuditLog', null, null, ['verified' => $result['verified'], 'checked' => $result['checked']]);

        return response()->json($result + ['at' => now()->toIso8601String()]);
    }
}
