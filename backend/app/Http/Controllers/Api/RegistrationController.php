<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Models\Group;
use App\Models\Role;
use App\Models\SystemSetting;
use App\Models\User;
use App\Services\EmailService;
use App\Support\Frontend;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\Rules\Unique;

/**
 * Asking for an account, and coming in by an invitation link: the Register page's two ways.
 *
 * Since 30 December 2026 the page can ask whether asking is open and whether an account waits
 * (GET /auth/register), so that it never shows a form that cannot succeed; an address is kept in
 * lower case and one address is one account whatever the case it was typed in (sign-in and the
 * reset already compared addresses without regard to case, so two accounts of one address could
 * both have answered one sign-in); and an invitation link says its group's name.
 */
class RegistrationController extends Controller
{
    protected EmailService $emailService;

    public function __construct(EmailService $emailService)
    {
        $this->emailService = $emailService;
    }

    /** What asking for an account is like on this server: whether it is open, and whether the account waits for approval. Read by the Register page before it shows a form. */
    public function open(Request $request): JsonResponse
    {
        return response()->json([
            'open' => (bool) SystemSetting::get('allow_self_registration', true),
            'waits_for_approval' => (bool) SystemSetting::get('require_approval', true),
        ]);
    }

    public function register(Request $request): JsonResponse
    {
        // Check if self-registration is allowed
        if (!SystemSetting::get('allow_self_registration', true)) {
            return response()->json([
                'error' => 'Self-registration is currently disabled. Please contact an administrator.',
            ], 403);
        }

        $this->keepAddressLowerCase($request);

        $request->validate([
            'name' => 'required|string|max:255',
            'email' => ['required', 'string', 'clean_email', 'max:255', $this->oneAccountPerAddress()],
            'password' => 'required|string|min:8|confirmed',
            'phone' => 'nullable|string|max:20',
            'registration_notes' => 'nullable|string|max:1000',
        ]);

        $requireApproval = SystemSetting::get('require_approval', true);

        $user = User::create([
            'name' => $request->name,
            'email' => $request->email,
            'password' => Hash::make($request->password),
            'phone' => $request->phone,
            'registration_notes' => $request->registration_notes,
            'is_active' => !$requireApproval,
            'approval_status' => $requireApproval ? 'pending' : 'approved',
            'approved_at' => $requireApproval ? null : now(),
        ]);

        // If no approval required, assign editor role immediately
        if (!$requireApproval) {
            $editorRole = Role::where('slug', 'editor')->first();
            if ($editorRole) {
                $user->roles()->attach($editorRole->id);
            }
        }

        AuditLog::log('user.self_register', null, 'User', $user->id, null, [
            'email' => $user->email,
            'requires_approval' => $requireApproval,
        ]);

        // Send confirmation email
        if ($requireApproval) {
            $this->emailService->sendRegistrationPending($user->email, $user->name);
        }

        return response()->json([
            'status' => 'success',
            'message' => $requireApproval 
                ? 'Registration submitted successfully. Please wait for admin approval.'
                : 'Registration successful. You can now login.',
            'requires_approval' => $requireApproval,
        ], 201);
    }

    public function registerWithInvitation(Request $request): JsonResponse
    {
        $request->validate([
            'token' => 'required|string',
            'email' => 'nullable|clean_email',
            'name' => 'required|string|max:255',
            'password' => 'required|string|min:8|confirmed',
            'phone' => 'nullable|string|max:20',
        ]);

        // 1) Email-based invitation (stored on users table)
        $userInvite = User::where('invitation_token', $request->token)
            ->whereNull('password')
            ->where('invitation_expires_at', '>', now())
            ->first();

        if ($userInvite) {
            $userInvite->update([
                'name' => $request->name,
                'password' => Hash::make($request->password),
                'phone' => $request->phone,
                'is_active' => true,
                'approval_status' => 'approved',
                'approved_at' => now(),
                'invitation_token' => null,
                'invitation_expires_at' => null,
            ]);

            // Assign editor role
            $editorRole = Role::where('slug', 'editor')->first();
            if ($editorRole && !$userInvite->roles()->where('role_id', $editorRole->id)->exists()) {
                $userInvite->roles()->attach($editorRole->id);
            }

            AuditLog::log('user.register_via_invitation', null, 'User', $userInvite->id, null, [
                'invited_by' => $userInvite->invited_by,
                'source' => 'user.invitation_token',
            ]);

            return response()->json([
                'status' => 'success',
                'message' => 'Registration completed successfully. You can now login.',
            ]);
        }

        // 2) Role/group invitation links (stored in invitations table)
        $invitation = DB::table('invitations')
            ->where('token', $request->token)
            ->where('expires_at', '>', now())
            ->whereRaw('uses_count < max_uses')
            ->first();

        if (!$invitation) {
            return response()->json([
                'error' => 'Invalid or expired invitation token.',
            ], 400);
        }

        if (!$request->filled('email')) {
            return response()->json([
                'error' => 'Email is required for this invitation link.',
            ], 422);
        }

        $this->keepAddressLowerCase($request);

        $request->validate([
            'email' => ['required', 'clean_email', $this->oneAccountPerAddress()],
        ]);

        $role = Role::where('slug', $invitation->role_slug)->first();
        if (!$role) {
            return response()->json([
                'error' => 'Invitation role is invalid.',
            ], 400);
        }

        $createdUser = null;

        DB::transaction(function () use ($request, $invitation, $role, &$createdUser) {
            // Lock invitation row to avoid over-using tokens
            $locked = DB::table('invitations')
                ->where('id', $invitation->id)
                ->lockForUpdate()
                ->first();

            if (!$locked || $locked->expires_at <= now() || $locked->uses_count >= $locked->max_uses) {
                throw new \RuntimeException('Invitation is no longer valid.');
            }

            $createdUser = User::create([
                'name' => $request->name,
                'email' => $request->email,
                'password' => Hash::make($request->password),
                'phone' => $request->phone,
                'is_active' => true,
                'approval_status' => 'approved',
                'approved_at' => now(),
            ]);

            $createdUser->roles()->attach($role->id);

            if (!empty($locked->group_id)) {
                $createdUser->groups()->attach($locked->group_id);
            }

            DB::table('invitations')
                ->where('id', $locked->id)
                ->update([
                    'uses_count' => DB::raw('uses_count + 1'),
                    'updated_at' => now(),
                ]);
        });

        AuditLog::log('user.register_via_invitation', null, 'User', $createdUser->id, null, [
            'source' => 'invitations_table',
            'invitation_id' => $invitation->id,
            'role' => $invitation->role_slug,
            'group_id' => $invitation->group_id,
        ]);

        return response()->json([
            'status' => 'success',
            'message' => 'Registration completed successfully. You can now login.',
        ]);
    }

    public function sendInvitation(Request $request): JsonResponse
    {
        $authUser = auth('api')->user();
        
        if (!$authUser->hasOperationalAccess() && !$authUser->isGroupLeader()) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        $request->validate([
            'email' => 'required|clean_email|unique:users,email',
            'group_id' => 'nullable|exists:groups,id',
        ]);

        // Group leaders can only invite to their own groups
        if ($authUser->isGroupLeader() && !$authUser->hasOperationalAccess()) {
            $ledGroupIds = $authUser->ledGroups->pluck('id')->toArray();
            if ($request->group_id && !in_array($request->group_id, $ledGroupIds)) {
                return response()->json(['error' => 'You can only invite users to your own groups'], 403);
            }
        }

        $token = Str::random(64);
        
        $user = User::create([
            'name' => 'Pending',
            'email' => $request->email,
            'password' => null,
            'is_active' => false,
            'approval_status' => 'pending',
            'invitation_token' => $token,
            'invitation_expires_at' => now()->addDays(7),
            'invited_by' => $authUser->id,
        ]);

        // Pre-assign to group if specified
        if ($request->group_id) {
            $user->groups()->attach($request->group_id);
        }

        $inviteUrl = Frontend::url() . '/register?token=' . $token;
        $this->emailService->sendInvitation($request->email, $authUser->name, $inviteUrl);

        AuditLog::log('user.send_invitation', $authUser, 'User', $user->id, null, [
            'invited_email' => $request->email,
            'group_id' => $request->group_id,
        ]);

        return response()->json([
            'message' => 'Invitation sent successfully',
            'invitation_url' => $inviteUrl, // For testing, remove in production
        ]);
    }

    /**
     * Whether a group leader may see an account waiting for approval: it is in one of
     * their groups, or in none yet. An administrator and the coordinator see every one.
     */
    private function aLeaderMaySee(User $leader, User $account): bool
    {
        if (!$leader->isGroupLeader() || $leader->hasOperationalAccess()) {
            return true;
        }

        return $account->groups()->count() === 0
            || $account->groups()->whereIn('groups.id', $leader->ledGroups()->pluck('id'))->exists();
    }

    public function getPendingRegistrations(Request $request): JsonResponse
    {
        $authUser = auth('api')->user();

        if (!$authUser->hasOperationalAccess() && !$authUser->isGroupLeader()) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        // People who asked for their own account; an invitation not yet taken up is not among them
        $query = User::query()
            ->where('approval_status', 'pending')
            ->whereNotNull('password')
            ->with('groups:id,group_code,name')
            // Of an account, only what the page shows
            ->select(['id', 'name', 'email', 'phone', 'registration_notes', 'created_at']);

        // A group leader sees the people of their groups, and those of no group yet
        if ($authUser->isGroupLeader() && !$authUser->hasOperationalAccess()) {
            $query->where(function ($q) use ($authUser) {
                $q->whereHas('groups', fn ($gq) => $gq->whereIn('groups.id', $authUser->ledGroups()->pluck('id')))
                    ->orWhereDoesntHave('groups');
            });
        }

        $users = $query->orderBy('created_at', 'desc')->paginate(20);

        return response()->json($users);
    }

    /** The account waiting for approval, among those the list shows; 404 when there is none such */
    private function waitingForApproval(int $id): User
    {
        return User::where('approval_status', 'pending')
            ->whereNotNull('password')
            ->findOrFail($id);
    }

    public function approveRegistration(Request $request, int $id): JsonResponse
    {
        $authUser = auth('api')->user();

        if (!$authUser->hasOperationalAccess() && !$authUser->isGroupLeader()) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        $request->validate([
            'group_id' => 'required|exists:groups,id',
            'notes' => 'nullable|string|max:500',
        ]);

        $user = $this->waitingForApproval($id);

        // A group leader decides only for people they can see (03, the accounts waiting)
        if (!$this->aLeaderMaySee($authUser, $user)) {
            return response()->json(['error' => 'You can only decide for people in your own groups'], 403);
        }

        // Group leaders can only approve for their own groups
        if ($authUser->isGroupLeader() && !$authUser->hasOperationalAccess()) {
            $ledGroupIds = $authUser->ledGroups->pluck('id')->toArray();
            if (!in_array($request->group_id, $ledGroupIds)) {
                return response()->json(['error' => 'You can only approve users for your own groups'], 403);
            }
        }

        $user->update([
            'is_active' => true,
            'approval_status' => 'approved',
            'approval_notes' => $request->notes,
            'approved_by' => $authUser->id,
            'approved_at' => now(),
        ]);

        // Assign editor role
        $editorRole = Role::where('slug', 'editor')->first();
        if ($editorRole) {
            $user->roles()->syncWithoutDetaching([$editorRole->id]);
        }

        // Assign to group
        $user->groups()->syncWithoutDetaching([$request->group_id]);

        // Get group name for email
        $group = \App\Models\Group::find($request->group_id);

        AuditLog::log('user.approve_registration', $authUser, 'User', $user->id, null, [
            'group_id' => $request->group_id,
        ]);

        // Send approval email
        $this->emailService->sendRegistrationApproved($user->email, $user->name, $group?->name);

        return response()->json([
            'message' => 'User approved successfully',
            'user' => $user->fresh()->load('roles', 'groups'),
        ]);
    }

    public function rejectRegistration(Request $request, int $id): JsonResponse
    {
        $authUser = auth('api')->user();

        if (!$authUser->hasOperationalAccess() && !$authUser->isGroupLeader()) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        $request->validate([
            'reason' => 'nullable|string|max:500',
        ]);

        $user = $this->waitingForApproval($id);

        // A group leader decides only for people they can see: until 30 December 2026 the list
        // hid the people of other groups, and a leader could still refuse one by the id
        if (!$this->aLeaderMaySee($authUser, $user)) {
            return response()->json(['error' => 'You can only decide for people in your own groups'], 403);
        }

        $user->update([
            'is_active' => false,
            'approval_status' => 'rejected',
            'approval_notes' => $request->reason,
            'approved_by' => $authUser->id,
            'approved_at' => now(),
        ]);

        AuditLog::log('user.reject_registration', $authUser, 'User', $user->id, null, [
            'reason' => $request->reason,
        ]);

        // Send rejection email
        $this->emailService->sendRegistrationRejected($user->email, $user->name, $request->reason);

        return response()->json(['message' => 'Registration rejected']);
    }

    public function suspendUser(Request $request, int $id): JsonResponse
    {
        $authUser = auth('api')->user();
        
        if (!$authUser->isAdmin()) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        $request->validate([
            'reason' => 'nullable|string|max:500',
        ]);

        $user = User::findOrFail($id);

        if ($user->id === $authUser->id) {
            return response()->json(['error' => 'Cannot suspend your own account'], 400);
        }

        $user->update([
            'is_active' => false,
            'approval_status' => 'suspended',
            'approval_notes' => $request->reason,
        ]);

        AuditLog::log('user.suspend', $authUser, 'User', $user->id, null, [
            'reason' => $request->reason,
        ]);

        return response()->json(['message' => 'User suspended successfully']);
    }

    public function reactivateUser(int $id): JsonResponse
    {
        $authUser = auth('api')->user();
        
        if (!$authUser->isAdmin()) {
            return response()->json(['error' => 'Unauthorized'], 403);
        }

        $user = User::findOrFail($id);

        if (!in_array($user->approval_status, ['suspended', 'rejected'])) {
            return response()->json(['error' => 'User is not suspended or rejected'], 400);
        }

        $user->update([
            'is_active' => true,
            'approval_status' => 'approved',
        ]);

        AuditLog::log('user.reactivate', $authUser, 'User', $user->id);

        return response()->json(['message' => 'User reactivated successfully']);
    }

    /** An address as the server keeps it: in lower case and without a space at either end. */
    private function keepAddressLowerCase(Request $request): void
    {
        if ($request->filled('email')) {
            $request->merge(['email' => Str::lower(trim((string) $request->email))]);
        }
    }

    /** One address is one account, whatever the case it was first typed in (an address kept before this rule, in upper case, is still found). */
    private function oneAccountPerAddress(): Unique
    {
        $address = Str::lower(trim((string) request('email')));

        return Rule::unique('users', 'email')->where(fn ($query) => $query->whereRaw('LOWER(email) = ?', [$address]));
    }

    public function checkInvitation(string $token): JsonResponse
    {
        // 1) Email-based invitation (stored on users table)
        $user = User::where('invitation_token', $token)
            ->where('invitation_expires_at', '>', now())
            ->first();

        if ($user) {
            return response()->json([
                'valid' => true,
                'type' => 'user',
                'email' => $user->email,
                'groups' => $user->groups->map(fn($g) => ['id' => $g->id, 'name' => $g->name]),
            ]);
        }

        // 2) Role/group invitation links (stored in invitations table)
        $invitation = DB::table('invitations')
            ->where('token', $token)
            ->where('expires_at', '>', now())
            ->whereRaw('uses_count < max_uses')
            ->first();

        if (!$invitation) {
            return response()->json([
                'valid' => false,
                'message' => 'Invalid or expired invitation token',
            ], 400);
        }

        return response()->json([
            'valid' => true,
            'type' => 'invitation',
            'email' => null,
            'role' => $invitation->role_slug,
            'group_id' => $invitation->group_id,
            'group' => $invitation->group_id ? ['id' => $invitation->group_id, 'name' => Group::find($invitation->group_id)?->name] : null,
            'max_uses' => $invitation->max_uses,
            'uses_count' => $invitation->uses_count,
            'expires_at' => $invitation->expires_at,
        ]);
    }
}
