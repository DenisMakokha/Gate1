<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Refuses every authenticated request from an account that is switched off
 * or has not been approved, whatever token it presents.
 */
class EnsureAccountActive
{
    public function handle(Request $request, Closure $next): Response
    {
        $user = auth('api')->user();

        if (!$user) {
            return response()->json(['error' => 'Unauthenticated'], 401);
        }

        if (!$user->is_active || $user->approval_status !== 'approved') {
            return response()->json([
                'error' => 'account_not_active',
                'message' => $user->approval_status === 'pending'
                    ? 'Your account is waiting for approval.'
                    : 'Your account is not active. Contact your administrator.',
            ], 403);
        }

        return $next($request);
    }
}
