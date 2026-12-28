<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Models\User;
use App\Models\SystemSetting;
use App\Services\EmailService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Log;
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
                SystemSetting::get('app_url', config('app.url')) . '/reset-password?token=' . $token,
            );

            if (! $sent) {
                Log::warning('Password reset email could not be sent: email is not configured on this server.');
            }

            AuditLog::log('auth.password_reset_requested', null, 'User', $user->id);
        }

        return response()->json([
            'message' => 'If an account exists for that email, password reset instructions have been sent to it.',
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
