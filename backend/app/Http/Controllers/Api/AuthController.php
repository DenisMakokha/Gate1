<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Models\User;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use Tymon\JWTAuth\Exceptions\JWTException;

class AuthController extends Controller
{
    /** Why an account cannot sign in, in words the person can act on. */
    private function accessRefusalMessage(User $user): string
    {
        return match ($user->approval_status) {
            'pending' => 'Your account is waiting for approval.',
            'rejected' => 'Your registration was not approved. Contact your administrator.',
            default => 'Your account has been deactivated.',
        };
    }

    public function login(Request $request): JsonResponse
    {
        $request->validate([
            'email' => 'required|email',
            'password' => 'required|string',
        ]);

        $email = Str::lower(trim($request->email));

        $user = User::whereRaw('LOWER(email) = ?', [$email])->first();

        if (!$user || !Hash::check($request->password, $user->password)) {
            throw ValidationException::withMessages([
                'email' => ['The provided credentials are incorrect.'],
            ]);
        }

        if (!$user->is_active || $user->approval_status !== 'approved') {
            throw ValidationException::withMessages([
                'email' => [$this->accessRefusalMessage($user)],
            ]);
        }

        $token = auth('api')->login($user);

        AuditLog::log('user.login', $user);

        return response()->json([
            'status' => 'success',
            'user' => [
                'id' => $user->id,
                'name' => $user->name,
                'email' => $user->email,
                'roles' => $user->roles->pluck('slug'),
            ],
            'authorization' => [
                'token' => $token,
                'type' => 'bearer',
                'expires_in' => auth('api')->factory()->getTTL() * 60,
            ],
        ]);
    }

    public function register(Request $request): JsonResponse
    {
        $request->validate([
            'name' => 'required|string|max:255',
            'email' => 'required|string|email|max:255|unique:users',
            'password' => 'required|string|min:8|confirmed',
            'phone' => 'nullable|string|max:20',
        ]);

        $user = User::create([
            'name' => $request->name,
            'email' => $request->email,
            'password' => Hash::make($request->password),
            'phone' => $request->phone,
        ]);

        AuditLog::log('user.register', $user, 'User', $user->id);

        return response()->json([
            'status' => 'success',
            'message' => 'User registered successfully',
            'user' => [
                'id' => $user->id,
                'name' => $user->name,
                'email' => $user->email,
            ],
        ], 201);
    }

    public function logout(): JsonResponse
    {
        $user = auth('api')->user();
        AuditLog::log('user.logout', $user);
        
        auth('api')->logout();

        return response()->json([
            'status' => 'success',
            'message' => 'Successfully logged out',
        ]);
    }

    /**
     * Exchange a sign-in token for a new one. Works while the old token is
     * still valid and for a while after it has run out; a token can be renewed
     * for two weeks from the moment of signing in, after which the person
     * signs in again.
     */
    public function refresh(): JsonResponse
    {
        try {
            $token = auth('api')->refresh();
        } catch (JWTException $e) {
            // Missing, forged, already replaced, or past renewal
            return response()->json([
                'error' => 'token_unusable',
                'message' => 'Your sign-in has ended. Sign in again.',
            ], 401);
        }

        // The old token has been withdrawn; the account is read from the new one
        $user = auth('api')->setToken($token)->user();

        if (!$user || !$user->is_active || $user->approval_status !== 'approved') {
            // Withdraw the new token as well
            auth('api')->logout();

            AuditLog::log('user.token_refresh_refused', $user, 'User', $user?->id, null, ['reason' => 'account_not_active']);

            return response()->json([
                'error' => 'account_not_active',
                'message' => $user ? $this->accessRefusalMessage($user) : 'Your account has been deactivated.',
            ], 403);
        }

        return response()->json([
            'status' => 'success',
            'authorization' => [
                'token' => $token,
                'type' => 'bearer',
                'expires_in' => auth('api')->factory()->getTTL() * 60,
            ],
        ]);
    }

    public function me(): JsonResponse
    {
        $user = auth('api')->user();
        $user->load('roles', 'groups', 'ledGroups');

        return response()->json([
            'status' => 'success',
            'user' => [
                'id' => $user->id,
                'name' => $user->name,
                'email' => $user->email,
                'phone' => $user->phone,
                'roles' => $user->roles->pluck('slug'),
                'groups' => $user->groups->map(fn($g) => [
                    'id' => $g->id,
                    'code' => $g->group_code,
                    'name' => $g->name,
                ]),
                'led_groups' => $user->ledGroups->map(fn($g) => [
                    'id' => $g->id,
                    'code' => $g->group_code,
                    'name' => $g->name,
                ]),
            ],
        ]);
    }

    public function updateFcmToken(Request $request): JsonResponse
    {
        $request->validate([
            'fcm_token' => 'required|string',
            'device_type' => 'nullable|in:ios,android',
        ]);

        $user = auth('api')->user();
        $user->update([
            'fcm_token' => $request->fcm_token,
            'device_type' => $request->device_type,
        ]);

        return response()->json([
            'status' => 'success',
            'message' => 'FCM token updated',
        ]);
    }
}
