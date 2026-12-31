<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Models\User;
use App\Services\EmailService;
use App\Support\Frontend;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;

class PasswordResetController extends Controller
{
    public function __construct(private readonly EmailService $emailService)
    {
    }

    public function forgotPassword(Request $request): JsonResponse
    {
        $request->validate([
            'email' => 'required|clean_email',
        ]);

        $email = Str::lower(trim($request->email));
        $user = User::whereRaw('LOWER(email) = ?', [$email])->first();

        // The answer is the same whether or not the account exists,
        // so this endpoint cannot be used to discover registered addresses.
        if ($user) {
            $token = Str::random(64);

            // Only the hash of the token is stored; the token itself travels by email alone.
            cache()->put('password_reset_' . hash('sha256', $token), $user->id, now()->addHour());

            $sent = $this->emailService->sendPasswordReset(
                $user->email,
                $user->name,
                Frontend::url() . '/reset-password?token=' . $token,
            );

            // A letter that did not leave is said by the service, with its cause; the answer is the same below

            AuditLog::log('auth.password_reset_requested', null, 'User', $user->id);
        }

        // The same whether or not the account exists, so that this cannot be used to discover addresses; whether the
        // server has mail is a fact about the server alone, which the page needs to tell a person why nothing came
        return response()->json([
            'message' => 'If an account exists for that email, password reset instructions have been sent to it.',
            'mail_set' => $this->emailService->configured(),
        ]);
    }

    public function resetPassword(Request $request): JsonResponse
    {
        $request->validate([
            'token' => 'required|string',
            'password' => 'required|string|min:8|confirmed',
        ]);

        $cacheKey = 'password_reset_' . hash('sha256', $request->token);
        $userId = cache()->get($cacheKey);

        if (! $userId) {
            return response()->json([
                'error' => 'Invalid or expired reset token',
            ], 422);
        }

        $user = User::find($userId);

        if (! $user) {
            return response()->json([
                'error' => 'User not found',
            ], 404);
        }

        $user->update([
            'password' => Hash::make($request->password),
        ]);

        // A token works once.
        cache()->forget($cacheKey);

        AuditLog::log('auth.password_reset_completed', null, 'User', $user->id);

        return response()->json([
            'message' => 'Password has been reset successfully',
        ]);
    }

    public function changePassword(Request $request): JsonResponse
    {
        $request->validate([
            'current_password' => 'required|string',
            'password' => 'required|string|min:8|confirmed',
        ]);

        $user = auth('api')->user();

        if (!Hash::check($request->current_password, $user->password)) {
            return response()->json([
                'error' => 'Current password is incorrect',
            ], 422);
        }

        $user->update([
            'password' => Hash::make($request->password),
        ]);

        AuditLog::log('auth.password_changed', $user, 'User', $user->id);

        return response()->json([
            'message' => 'Password changed successfully',
        ]);
    }
}
