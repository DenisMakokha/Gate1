<?php

use App\Http\Controllers\Api\ActivityFeedController;
use App\Http\Controllers\Api\AgentController;
use App\Http\Controllers\Api\Agent\DeviceController;
use App\Http\Controllers\Api\Agent\CardController;
use App\Http\Controllers\Api\Agent\IngestController;
use App\Http\Controllers\Api\Agent\TaggingController;
use App\Http\Controllers\Api\Agent\UploadController;
use App\Http\Controllers\Api\AuditLogController;
use App\Http\Controllers\Api\AuthController;
use App\Http\Controllers\Api\BackupController;
use App\Http\Controllers\Api\BackupDisksController;
use App\Http\Controllers\Api\Agent\BackupDisksController as AgentBackupDisksController;
use App\Http\Controllers\Api\Agent\CleanupController as AgentCleanupController;
use App\Http\Controllers\Api\CameraController;
use App\Http\Controllers\Api\ClipFileController;
use App\Http\Controllers\Api\DashboardController;
use App\Http\Controllers\Api\EventController;
use App\Http\Controllers\Api\ExportController;
use App\Http\Controllers\Api\GroupController;
use App\Http\Controllers\Api\HealingCaseController;
use App\Http\Controllers\Api\IssueController;
use App\Http\Controllers\Api\MediaController;
use App\Http\Controllers\Api\NotificationController;
use App\Http\Controllers\Api\OversightController;
use App\Http\Controllers\Api\BroadcastController;
use App\Http\Controllers\Api\CloseoutController;
use App\Http\Controllers\Api\CleanupController;
use App\Http\Controllers\Api\PasswordResetController;
use App\Http\Controllers\Api\QualityControlController;
use App\Http\Controllers\Api\RegistrationController;
use App\Http\Controllers\Api\SessionController;
use App\Http\Controllers\Api\SettingsController;
use App\Http\Controllers\Api\RemovalRequestController;
use App\Http\Controllers\Api\RetentionController;
use App\Http\Controllers\Api\ShiftController;
use App\Http\Controllers\Api\StorageForecastController;
use App\Http\Controllers\Api\UserController;
use Illuminate\Support\Facades\Route;

/*
|--------------------------------------------------------------------------
| Gate 1 System API Routes
|--------------------------------------------------------------------------
*/

// Health Check Endpoint (public, no auth required)
Route::get('/health', function () {
    return response()->json([
        'status' => 'healthy',
        'app' => config('app.name'),
        'version' => '1.0.0',
        'timestamp' => now()->toISOString(),
        'services' => [
            'database' => \DB::connection()->getPdo() ? 'connected' : 'disconnected',
            'cache' => \Cache::store()->getStore() ? 'connected' : 'disconnected',
        ]
    ]);
});

// Public routes. Sign-in, registration and password reset are limited per account.
Route::middleware('throttle:auth')->group(function () {
    Route::post('/auth/login', [AuthController::class, 'login']);
    Route::post('/auth/register', [RegistrationController::class, 'register']);
    Route::post('/auth/register/invitation', [RegistrationController::class, 'registerWithInvitation']);
    Route::post('/auth/forgot-password', [PasswordResetController::class, 'forgotPassword']);
    Route::post('/auth/reset-password', [PasswordResetController::class, 'resetPassword']);
});

// A sign-in token is exchanged for a new one here. This must work once the old
// token has run out, so the route is not behind the sign-in check; the token
// itself is checked, and the account must still be allowed in.
Route::middleware('throttle:refresh')->group(function () {
    Route::post('/auth/refresh', [AuthController::class, 'refresh']);
});

Route::get('/auth/invitation/{token}', [RegistrationController::class, 'checkInvitation']);

// A clip's file for a browser, whose video tag cannot send a bearer token. The
// signature is the permission: it lasts ten minutes and is tied to one clip
// and one kind of file (docs/upgrade/03-api.md, section 7).
Route::get('/clips/{media}/file/{kind}', [ClipFileController::class, 'file'])->middleware(['link.expiry', 'signed'])->name('clips.file');

// Protected routes
//
// Every route below needs a token from an account that is active and approved.
// Routes that are not open to every signed-in user also name the roles that
// may call them. tests/Feature/Authorization/RouteAuthorizationTest.php fails
// if a route is added without a role rule or without being listed as open to all.
Route::middleware(['auth:api', 'account.active'])->group(function () {
    $operational = 'admin,team-lead';                               // runs the meeting
    $leaders = 'admin,team-lead,group-leader';                      // sees groups and their people
    $reviewers = 'admin,team-lead,group-leader,qa,qa-lead';         // watches clips
    $backupRoles = 'admin,backup,backup-lead';
    $managers = 'admin,team-lead,group-leader,qa-lead,backup-lead'; // may manage users

    // Auth (any signed-in user)
    Route::prefix('auth')->group(function () {
        Route::post('/logout', [AuthController::class, 'logout']);
        Route::get('/me', [AuthController::class, 'me']);
        Route::post('/change-password', [PasswordResetController::class, 'changePassword']);
        Route::post('/fcm-token', [AuthController::class, 'updateFcmToken']);
    });

    // Reference data (any signed-in user). List and validate must be declared before groups/{id}.
    Route::get('/groups/list', [GroupController::class, 'listForAgent']);
    Route::post('/groups/validate', [GroupController::class, 'validateGroupCode']);

    Route::prefix('events')->group(function () {
        Route::get('/', [EventController::class, 'index']);
        Route::get('/active', [EventController::class, 'active']);
        Route::get('/{id}', [EventController::class, 'show']);
        Route::get('/{id}/stats', [EventController::class, 'stats']);
    });

    Route::get('/dashboard/editor', [DashboardController::class, 'editor']);
    Route::get('/media/{mediaId}/status', [MediaController::class, 'status']);
    Route::post('/users/heartbeat', [UserController::class, 'heartbeat']);
    Route::post('/users/offline', [UserController::class, 'setOffline']);

    // The earlier deletion of a meeting's clips from editors' machines (unsafe, switched off
    // since 0.5) is gone with its endpoints; local cleanup is `/cleanup/*` below (07, 6.4).

    // The switch that stops the clearing of cards everywhere (06, S-11): set by an administrator on Data protection,
    // read by the coordinator; every device hears of it in the next config it is given
    Route::middleware('role:admin,team-lead')->group(function () {
        Route::get('/settings/clear-card', [SettingsController::class, 'clearCard']);
    });
    Route::middleware('role:admin')->group(function () {
        Route::put('/settings/clear-card', [SettingsController::class, 'updateClearCard']);
    });

    // System settings (admin only)
    Route::middleware('role:admin')->prefix('settings')->group(function () {
        Route::get('/', [SettingsController::class, 'index']);
        Route::put('/', [SettingsController::class, 'update']);
        Route::get('/smtp', [SettingsController::class, 'getSmtp']);
        Route::put('/smtp', [SettingsController::class, 'updateSmtp']);
        Route::post('/smtp/test', [SettingsController::class, 'testSmtp']);
        Route::get('/general', [SettingsController::class, 'getGeneral']);
        Route::put('/general', [SettingsController::class, 'updateGeneral']);
    });

    // Audit logs (admin only)
    Route::middleware('role:admin')->prefix('audit-logs')->group(function () {
        Route::get('/', [AuditLogController::class, 'index']);
        Route::get('/stats', [AuditLogController::class, 'stats']);
        Route::get('/actions', [AuditLogController::class, 'actions']);
        Route::get('/entity-types', [AuditLogController::class, 'entityTypes']);
        Route::post('/verify', [AuditLogController::class, 'verify']);
        Route::get('/{id}', [AuditLogController::class, 'show']);
    });

    // Cameras: staff who run the meeting may look; only an administrator changes
    Route::prefix('cameras')->group(function () use ($operational) {
        Route::middleware("role:{$operational}")->group(function () {
            Route::get('/', [CameraController::class, 'index']);
            Route::get('/stats', [CameraController::class, 'getStats']);
            Route::get('/{camera}', [CameraController::class, 'show']);
        });

        Route::middleware('role:admin')->group(function () {
            Route::post('/', [CameraController::class, 'store']);
            Route::put('/{camera}', [CameraController::class, 'update']);
            Route::delete('/{camera}', [CameraController::class, 'destroy']);
            Route::post('/{camera}/bind-sd', [CameraController::class, 'bindSdCard']);
            Route::post('/{camera}/unbind-sd', [CameraController::class, 'unbindSdCard']);
        });
    });

    // Agent routes (desktop agent)
    Route::middleware("role:{$operational},editor")->prefix('agent')->group(function () {
        Route::post('/register', [AgentController::class, 'register']);
        Route::post('/heartbeat', [AgentController::class, 'heartbeat']);
        Route::get('/config', [AgentController::class, 'config']);
        Route::post('/sd-card/bind', [AgentController::class, 'bindSdCard']);
        Route::get('/sd-card', [AgentController::class, 'getSdCard']);
    });

    // Devices of the new agent: a computer joins, is told its settings, and says
    // it is there (docs/upgrade/03-api.md, section 2). The device check is the
    // X-Agent-Id header; enrol is the one call made before there is a device.
    Route::middleware("role:admin,team-lead,group-leader,editor")->prefix('agent')->group(function () {
        Route::post('/enrol', [DeviceController::class, 'enrol']);

        // Named apart from the config and heartbeat of the current agent, which stay until it is retired
        Route::middleware('agent.device')->group(function () {
            Route::get('/device/config', [DeviceController::class, 'config']);
            Route::post('/device/heartbeat', [DeviceController::class, 'heartbeat']);

            // The editor's own numbers, as the board counts them (05-oversight, section 3.6)
            Route::get('/oversight/me', [OversightController::class, 'me']);

            // Cards and their custody (docs/upgrade/03-api.md, section 3)
            Route::post('/cards/seen', [CardController::class, 'seen']);
            Route::post('/cards', [CardController::class, 'register']);
            Route::post('/cards/{card}/relink', [CardController::class, 'relink']);
            Route::post('/cards/{card}/custody', [CardController::class, 'custody']);
            Route::post('/cards/{card}/quarantine', [CardController::class, 'quarantine']);
            Route::get('/cards/{card}/release-check', [CardController::class, 'releaseCheck']);
            Route::post('/cards/{card}/cleared', [CardController::class, 'cleared']);

            // Ingest: a card's clips brought in, one by one (03-api.md, section 4)
            Route::post('/ingest-sessions', [IngestController::class, 'start']);
            Route::post('/ingest-sessions/{session}/progress', [IngestController::class, 'progress']);
            Route::post('/ingest-sessions/{session}/pause', [IngestController::class, 'pause']);
            Route::post('/ingest-sessions/{session}/resume', [IngestController::class, 'resume']);
            Route::post('/ingest-sessions/{session}/cancel', [IngestController::class, 'cancel']);
            Route::post('/ingest-sessions/{session}/finish', [IngestController::class, 'finish']);
            Route::post('/clips/{media}/copied', [IngestController::class, 'copied']);

            // A file a person put in the working folder, brought in as a clip like any other (03-api.md, section 4; 04, section 9)
            Route::post('/manual-copies', [IngestController::class, 'manualCopies']);

            // Tagging: the clips this computer holds, and each clip's form (03-api.md, section 5)
            Route::get('/clips', [TaggingController::class, 'clips']);
            Route::get('/tag-form', [TaggingController::class, 'tagForm']);
            Route::post('/clips/{media}/tag', [TaggingController::class, 'tag']);
            Route::post('/clips/{media}/discard', [TaggingController::class, 'discard']);
            Route::post('/clips/{media}/undiscard', [TaggingController::class, 'undiscard']);
            Route::post('/clips/{media}/renamed', [TaggingController::class, 'renamed']);

            // A copy deleted on the computer: seen, said, and escalated (03-api.md, section 5; 04, section 7.5)
            Route::post('/clips/{media}/deleted', [TaggingController::class, 'deleted']);

            // A backup disk plugged in at this desk (07, 6.3): said which disk it is, the plan for it,
            // the run, what was copied and with which hash, and the read-back
            Route::post('/backup/disk/seen', [AgentBackupDisksController::class, 'seen']);
            Route::post('/backup/disk/bind', [AgentBackupDisksController::class, 'bind']);
            Route::get('/backup/disk/{drive}/plan', [AgentBackupDisksController::class, 'plan']);
            Route::get('/backup/disk/{drive}/checklist', [AgentBackupDisksController::class, 'checklist']);
            Route::post('/backup/disk/{drive}/checked', [AgentBackupDisksController::class, 'checked']);
            Route::post('/backup/disk/{drive}/detached', [AgentBackupDisksController::class, 'detached']);
            Route::post('/backup/runs', [AgentBackupDisksController::class, 'start']);
            Route::post('/backup/runs/{run}/progress', [AgentBackupDisksController::class, 'progress']);
            Route::post('/backup/runs/{run}/end', [AgentBackupDisksController::class, 'end']);
            Route::post('/backup/replicas', [AgentBackupDisksController::class, 'report']);

            // A copy on the disk of a clip removed by a request (07, 6.5), erased while the disk is at this desk
            Route::post('/backup/disk/{drive}/erased', [AgentBackupDisksController::class, 'erased']);

            // Cleaning this computer after a meeting closes (07, 6.4): what may go to the trash, be purged and put back, and what became of each
            Route::get('/cleanup/plan', [AgentCleanupController::class, 'plan']);
            Route::post('/cleanup/report', [AgentCleanupController::class, 'report']);
        });
    });

    // Which devices may in: an administrator approves and withdraws
    Route::middleware('role:admin')->prefix('agent/devices')->group(function () {
        Route::get('/', [DeviceController::class, 'index']);
        Route::post('/{agentId}/approve', [DeviceController::class, 'approve']);
        Route::post('/{agentId}/revoke', [DeviceController::class, 'revoke']);
    });

    // The upload of a renamed clip, in pieces (docs/upgrade/03-api.md, section 6).
    // The device is named in the X-Agent-Id header and must belong to the caller.
    Route::middleware("role:{$operational},editor", 'agent.device')->prefix('agent/clips/{mediaId}/upload')->group(function () {
        Route::post('/init', [UploadController::class, 'initiate']);
        Route::get('/', [UploadController::class, 'status']);
        Route::put('/', [UploadController::class, 'chunk']);
        Route::post('/complete', [UploadController::class, 'complete']);
        Route::post('/cancel', [UploadController::class, 'cancel']);
    });

    // Camera session routes
    Route::middleware("role:{$operational},editor")->prefix('session')->group(function () {
        Route::post('/start', [SessionController::class, 'start']);
        Route::put('/{sessionId}/progress', [SessionController::class, 'updateProgress']);
        Route::post('/{sessionId}/end', [SessionController::class, 'end']);
        Route::get('/{sessionId}', [SessionController::class, 'show']);
        Route::get('/', [SessionController::class, 'active']);
    });

    // Clips on the server: who watches them and who takes them out
    // (docs/upgrade/03-api.md, section 7). An editor watches their own clips;
    // ClipFileService sees to that. A team lead and Broadcast get the preview only.
    $watchers = 'admin,team-lead,group-leader,qa,qa-lead,editor,broadcast';

    Route::middleware("role:{$watchers}")->prefix('clips')->group(function () {
        Route::get('/{media}/stream-url', [ClipFileController::class, 'streamUrl']);
    });

    Route::middleware('role:broadcast,admin,team-lead')->prefix('clips')->group(function () {
        Route::get('/{media}/download-url', [ClipFileController::class, 'downloadUrl']);
    });

    // The Broadcast library (03-api, section 7; 06, S-17): named, stored clips and only the fields
    // Broadcast may see; the flagged queue; a manifest of signed links with a download row each
    Route::middleware('role:broadcast,admin,team-lead')->group(function () {
        Route::prefix('broadcast')->group(function () {
            Route::get('/search', [BroadcastController::class, 'search']);
            Route::get('/flagged', [BroadcastController::class, 'flagged']);
            Route::post('/downloads', [BroadcastController::class, 'downloads']);
        });

        Route::prefix('clips')->group(function () {
            Route::post('/{media}/download-complete', [BroadcastController::class, 'downloadComplete']);
        });
    });

    // Flagging a clip for Broadcast is anyone's on the staff; Broadcast itself only reads
    Route::middleware('role:admin,team-lead,group-leader,qa,qa-lead,backup-lead,backup,editor')->prefix('clips')->group(function () {
        Route::post('/{media}/flag', [BroadcastController::class, 'flag']);
        Route::delete('/{media}/flag', [BroadcastController::class, 'unflag']);
    });

    // Live oversight (docs/upgrade/05-oversight.md; 03-api.md, section 7): every number counted
    // here from records; a group leader's scope is their own groups, in the query
    Route::middleware('role:admin,team-lead,group-leader')->prefix('oversight')->group(function () {
        Route::get('/overview', [OversightController::class, 'overview']);
        Route::get('/groups', [OversightController::class, 'groups']);
        Route::get('/editors', [OversightController::class, 'editors']);
        Route::get('/editors/{user}/clips', [OversightController::class, 'clips']);
        Route::get('/exceptions', [OversightController::class, 'exceptions']);
        Route::get('/export', [OversightController::class, 'export']);
        Route::post('/editors/{user}/nudge', [OversightController::class, 'nudge']);
    });

    // The close-out of a meeting (docs/upgrade/05-oversight.md, section 6; 03-api.md): who has not
    // finished and whether the meeting may close. A group leader signs within their own groups;
    // the start is the coordinator's, the exemption and the closing an administrator's.
    Route::middleware("role:{$leaders}")->prefix('closeout')->group(function () {
        Route::get('/', [CloseoutController::class, 'board']);
        Route::get('/export', [CloseoutController::class, 'export']);
        Route::post('/signoffs/bulk-sign', [CloseoutController::class, 'bulkSign']);
        Route::post('/signoffs/{signoff}/sign-off', [CloseoutController::class, 'signOff']);
    });

    Route::middleware("role:{$operational}")->prefix('closeout')->group(function () {
        Route::post('/start', [CloseoutController::class, 'start']);
    });

    Route::middleware('role:admin')->prefix('closeout')->group(function () {
        Route::post('/signoffs/{signoff}/exempt', [CloseoutController::class, 'exempt']);
        Route::post('/upload-untagged', [CloseoutController::class, 'uploadUntagged']);
        Route::post('/untagged-allowed', [CloseoutController::class, 'allowUntagged']);
        Route::post('/finish', [CloseoutController::class, 'finish']);
    });

    // What the server tells a person in the app
    Route::prefix('notifications')->group(function () {
        Route::get('/', [NotificationController::class, 'index']);
        Route::post('/{id}/read', [NotificationController::class, 'read']);
        Route::post('/read-all', [NotificationController::class, 'readAll']);
    });

    // Media routes
    Route::prefix('media')->group(function () use ($operational, $watchers) {
        // Copying clips in is the editor's job
        Route::middleware("role:{$operational},editor")->group(function () {
            Route::post('/sync', [MediaController::class, 'sync']);
            Route::post('/batch-sync', [MediaController::class, 'batchSync']);
        });

        // Finding clips
        Route::middleware("role:admin,team-lead,group-leader,qa,qa-lead")->group(function () {
            Route::get('/search', [MediaController::class, 'search']);
            Route::post('/{mediaId}/log-playback', [MediaController::class, 'logPlayback']);
        });

        // Watching clips. The path stays; the answer is that of /clips/{media}/stream-url,
        // with the "source" the dashboard's players read next to it.
        Route::middleware("role:{$watchers}")->group(function () {
            Route::get('/{mediaId}/playback-source', [MediaController::class, 'getPlaybackSource']);
        });

        // Taking clips out
        Route::middleware("role:{$operational}")->group(function () {
            Route::get('/{mediaId}/download-url', [MediaController::class, 'getDownloadUrl']);
            Route::post('/{mediaId}/log-download', [MediaController::class, 'logDownload']);
        });
    });

    // Issue routes. group-summary must be declared before {issueId}.
    Route::prefix('issues')->group(function () use ($reviewers) {
        Route::middleware('role:admin,group-leader')->group(function () {
            Route::get('/group-summary', [IssueController::class, 'groupSummary']);
        });

        // An editor reports problems with their own clips; the controller checks that
        Route::middleware("role:{$reviewers},editor")->group(function () {
            Route::post('/report', [IssueController::class, 'report']);
        });

        Route::middleware("role:{$reviewers}")->group(function () {
            Route::get('/', [IssueController::class, 'index']);
            Route::get('/{issueId}', [IssueController::class, 'show']);
            Route::post('/{issueId}/acknowledge', [IssueController::class, 'acknowledge']);
            Route::post('/{issueId}/resolve', [IssueController::class, 'resolve']);
            Route::post('/{issueId}/escalate', [IssueController::class, 'escalate']);
        });
    });

    // The backup disks of Phase 6 (07, 6.3): the team's dashboard and what a lead does about a disk.
    // Leaders read the summary for their own boards.
    Route::middleware('role:admin,team-lead,group-leader,backup-lead,backup')->group(function () {
        Route::get('/backup/summary', [BackupDisksController::class, 'summary']);
    });
    Route::middleware("role:{$backupRoles},team-lead")->prefix('backup')->group(function () {
        Route::get('/', [BackupDisksController::class, 'report']);
        Route::get('/export', [BackupDisksController::class, 'export']);
        Route::get('/editors/{user}/clips', [BackupDisksController::class, 'editorClips']);
        Route::post('/rounds/skip', [BackupDisksController::class, 'skip'])->middleware('role:admin,backup-lead,backup');
        Route::post('/rounds', [BackupDisksController::class, 'rounds'])->middleware('role:admin,backup-lead');

        // Only a backup lead or an administrator decides what a disk is
        Route::middleware('role:admin,backup-lead')->group(function () {
            Route::post('/disks', [BackupDisksController::class, 'register']);
            Route::patch('/disks/{drive}', [BackupDisksController::class, 'update']);
            Route::post('/disks/{drive}/assign', [BackupDisksController::class, 'assign']);
            Route::post('/disks/{drive}/lost', [BackupDisksController::class, 'lost']);
            Route::post('/disks/{drive}/found', [BackupDisksController::class, 'found']);
            Route::post('/disks/{drive}/retire', [BackupDisksController::class, 'retire']);
            Route::put('/settings', [BackupDisksController::class, 'settings']);
        });
    });

    // Local cleanup after a meeting closes (07, 6.4): leaders read the board; the policy and
    // what is done about one meeting are an administrator's
    Route::middleware('role:admin,team-lead')->prefix('cleanup')->group(function () {
        Route::get('/board', [CleanupController::class, 'board']);

        Route::middleware('role:admin')->group(function () {
            Route::get('/policy', [CleanupController::class, 'policy']);
            Route::put('/policy', [CleanupController::class, 'savePolicy']);
            Route::post('/meetings/{eventId}/hold', [CleanupController::class, 'hold']);
            Route::post('/meetings/{eventId}/release', [CleanupController::class, 'release']);
            Route::post('/meetings/{eventId}/start', [CleanupController::class, 'start']);
        });
    });

    // Removal requests (07, 6.5; 06, S-18): an administrator asks that clips leave the server,
    // with a reason; a second administrator approves or refuses; whoever asked takes it back.
    // The coordinator reads everything and decides nothing.
    Route::middleware('role:admin,team-lead')->prefix('removal-requests')->group(function () {
        Route::get('/', [RemovalRequestController::class, 'index']);
        Route::post('/lookup', [RemovalRequestController::class, 'lookUp']);

        Route::middleware('role:admin')->group(function () {
            Route::post('/', [RemovalRequestController::class, 'store']);
            Route::post('/{removal}/approve', [RemovalRequestController::class, 'approve']);
            Route::post('/{removal}/refuse', [RemovalRequestController::class, 'refuse']);
            Route::post('/{removal}/cancel', [RemovalRequestController::class, 'cancel']);
            Route::post('/{removal}/retry', [RemovalRequestController::class, 'retry']);
        });
    });

    // The retention report (07, 6.6): what each closed meeting holds and whether it may be
    // archived; the days are an administrator's, and so is archiving a meeting as a record.
    Route::prefix('retention')->group(function () {
        // The report is the backup team's too, since the masters leave the server by their hands
        Route::middleware('role:admin,team-lead,backup-lead,backup')->group(function () {
            Route::get('/board', [RetentionController::class, 'board']);
        });

        Route::middleware('role:admin')->group(function () {
            Route::put('/policy', [RetentionController::class, 'savePolicy']);
            Route::post('/meetings/{eventId}/archive', [RetentionController::class, 'archive']);
        });
    });

    // Backup routes
    // The share of the meeting on disks: whoever looks after the meeting reads the numbers; the disks themselves are the backup team's and an administrator's
    Route::middleware("role:{$leaders},{$backupRoles}")->prefix('backup')->group(function () {
        Route::get('/coverage', [BackupController::class, 'coverage']);
    });

    Route::middleware("role:{$backupRoles}")->prefix('backup')->group(function () {
        Route::post('/disk/register', [BackupController::class, 'registerDisk']);
        Route::post('/create', [BackupController::class, 'backup']);
        Route::post('/verify', [BackupController::class, 'verify']);
        Route::get('/pending', [BackupController::class, 'pending']);
        Route::get('/analytics', [BackupController::class, 'analytics']);
        Route::get('/disk/{diskId}', [BackupController::class, 'diskStatus']);
        Route::get('/pending-by-editor', [BackupController::class, 'pendingByEditor']);
        Route::get('/pending-by-group', [BackupController::class, 'pendingByGroup']);
        Route::get('/editor-disk-assignments', [BackupController::class, 'editorDiskAssignments']);
        Route::get('/team-pending-total', [BackupController::class, 'teamPendingTotal']);
    });

    // Event routes: changing the meeting
    Route::middleware("role:{$operational}")->prefix('events')->group(function () {
        Route::post('/', [EventController::class, 'store']);
        Route::put('/{id}', [EventController::class, 'update']);
        Route::post('/{id}/activate', [EventController::class, 'activate']);
        Route::post('/{id}/complete', [EventController::class, 'complete']);
    });

    // Group routes
    Route::prefix('groups')->group(function () use ($leaders) {
        Route::middleware("role:{$leaders}")->group(function () {
            Route::get('/', [GroupController::class, 'index']);
            Route::get('/{id}', [GroupController::class, 'show']);
            Route::get('/{id}/members', [GroupController::class, 'members']);
        });

        Route::middleware('role:admin')->group(function () {
            Route::post('/', [GroupController::class, 'store']);
            Route::put('/{id}', [GroupController::class, 'update']);
            Route::post('/{id}/members', [GroupController::class, 'addMember']);
            Route::delete('/{id}/members', [GroupController::class, 'removeMember']);
        });
    });

    // Dashboard routes
    Route::prefix('dashboard')->group(function () use ($operational, $leaders, $backupRoles) {
        Route::middleware("role:{$operational}")->group(function () {
            Route::get('/admin', [DashboardController::class, 'admin']);
        });

        Route::middleware('role:admin,group-leader')->group(function () {
            Route::get('/group-leader', [DashboardController::class, 'groupLeader']);
        });

        // The Analytics page: whoever looks after the meeting, the coordinator included
        Route::middleware("role:{$leaders}")->group(function () {
            Route::get('/incidents', [DashboardController::class, 'incidents']);
            Route::get('/comparative', [DashboardController::class, 'comparativeAnalytics']);
            Route::get('/predictive', [DashboardController::class, 'predictiveMetrics']);
        });

        // The attention queue and the cards of the Operations center: whoever looks after the meeting, the coordinator included
        Route::middleware("role:{$leaders}")->group(function () {
            Route::get('/sd-card-lifecycle', [DashboardController::class, 'sdCardLifecycle']);
            Route::get('/alerts', [DashboardController::class, 'alerts']);
        });

        Route::middleware('role:admin,qa,qa-lead')->group(function () {
            Route::get('/qa', [DashboardController::class, 'qa']);
        });

        Route::middleware("role:{$backupRoles}")->group(function () {
            Route::get('/backup', [DashboardController::class, 'backup']);
        });

        Route::middleware("role:{$leaders}")->group(function () {
            Route::get('/workflow-progress', [DashboardController::class, 'workflowProgress']);
            Route::get('/time-analytics', [DashboardController::class, 'timeAnalytics']);
            Route::get('/live-operations', [DashboardController::class, 'liveOperations']);
        });
    });

    // User management routes. Static paths come before users/{id} at the end of this file.
    Route::prefix('users')->group(function () use ($leaders, $managers) {
        Route::middleware('role:admin')->group(function () {
            Route::get('/', [UserController::class, 'index']);
            Route::post('/', [UserController::class, 'store']);
            Route::delete('/{id}', [UserController::class, 'destroy']);
            Route::post('/{id}/toggle-status', [UserController::class, 'toggleStatus']);
        });

        Route::middleware("role:{$leaders}")->group(function () {
            Route::get('/editors-status', [UserController::class, 'editorsStatus']);
            Route::get('/editors/{id}/metrics', [UserController::class, 'editorMetrics']);
            Route::post('/{id}/groups', [UserController::class, 'assignGroups']);
        });

        // Bulk import and invitations
        Route::middleware("role:{$managers}")->group(function () {
            Route::get('/roles', [UserController::class, 'roles']);
            Route::post('/bulk-import', [UserController::class, 'bulkImport']);
            Route::get('/import-template', [UserController::class, 'downloadTemplate']);
            Route::get('/invitations', [UserController::class, 'listInvitations']);
            Route::post('/invitations', [UserController::class, 'createInvitation']);
            Route::delete('/invitations/{id}', [UserController::class, 'revokeInvitation']);
        });
    });

    // Registration management routes (admin and group leaders)
    Route::prefix('registrations')->group(function () use ($leaders) {
        Route::middleware("role:{$leaders}")->group(function () {
            Route::get('/pending', [RegistrationController::class, 'getPendingRegistrations']);
            Route::post('/invite', [RegistrationController::class, 'sendInvitation']);
            Route::post('/{id}/approve', [RegistrationController::class, 'approveRegistration']);
            Route::post('/{id}/reject', [RegistrationController::class, 'rejectRegistration']);
        });

        Route::middleware('role:admin')->group(function () {
            Route::post('/{id}/suspend', [RegistrationController::class, 'suspendUser']);
            Route::post('/{id}/reactivate', [RegistrationController::class, 'reactivateUser']);
        });
    });

    // Analytics routes
    Route::middleware("role:{$operational}")->prefix('analytics')->group(function () {
        Route::get('/overview', [DashboardController::class, 'analyticsOverview']);
        Route::get('/media-trends', [DashboardController::class, 'mediaTrends']);
        Route::get('/issues-trends', [DashboardController::class, 'issuesTrends']);
        Route::get('/user-activity', [DashboardController::class, 'userActivity']);
    });

    // Healing cases: personal testimony. Leaders see them; QA verifies; an administrator publishes.
    Route::prefix('healing-cases')->group(function () use ($leaders) {
        Route::middleware("role:{$leaders}")->group(function () {
            Route::get('/', [HealingCaseController::class, 'index']);
            Route::get('/stats', [HealingCaseController::class, 'getStats']);
            Route::get('/{healingCase}', [HealingCaseController::class, 'show']);
            Route::post('/', [HealingCaseController::class, 'store']);
            Route::put('/{healingCase}', [HealingCaseController::class, 'update']);
        });

        Route::middleware('role:admin,group-leader')->group(function () {
            Route::delete('/{healingCase}', [HealingCaseController::class, 'destroy']);
        });

        Route::middleware('role:admin,qa,qa-lead')->group(function () {
            Route::post('/{healingCase}/verify', [HealingCaseController::class, 'verify']);
        });

        Route::middleware('role:admin')->group(function () {
            Route::post('/{healingCase}/publish', [HealingCaseController::class, 'publish']);
        });
    });

    // Downloads in CSV (the Reports page, 03 the reports): whoever reads a page may take its list
    Route::prefix('export')->group(function () use ($operational, $leaders, $backupRoles) {
        Route::middleware("role:{$operational}")->group(function () {
            Route::get('/media', [ExportController::class, 'exportMedia']);
        });

        Route::middleware("role:{$leaders}")->group(function () {
            Route::get('/healing-cases', [ExportController::class, 'exportHealingCases']);
        });

        Route::middleware('role:admin')->group(function () {
            Route::get('/audit-logs', [ExportController::class, 'exportAuditLogs']);
        });

        // QA reads every issue, and whoever looks after the meeting does too (a group leader their own groups')
        Route::middleware('role:admin,team-lead,group-leader,qa,qa-lead')->group(function () {
            Route::get('/issues', [ExportController::class, 'exportIssues']);
        });

        Route::middleware("role:{$leaders}")->group(function () {
            Route::get('/editor-performance', [ExportController::class, 'editorPerformanceReport']);
        });

        Route::middleware("role:{$backupRoles}")->group(function () {
            Route::get('/backup-report', [ExportController::class, 'backupReport']);
        });
    });

    // Reports routes (JSON): the day in numbers and the meeting in numbers
    Route::prefix('reports')->group(function () use ($leaders) {
        Route::middleware("role:{$leaders}")->group(function () {
            Route::get('/', [ExportController::class, 'index']);
            Route::get('/daily-summary', [ExportController::class, 'dailySummary']);
            Route::get('/event/{eventId}', [ExportController::class, 'eventReport']);
        });
    });

    // What happened in the meeting: whoever looks after the meeting, the coordinator included
    Route::middleware("role:{$leaders}")->prefix('activity-feed')->group(function () {
        Route::get('/', [ActivityFeedController::class, 'index']);
    });

    // Shift/Schedule routes
    Route::prefix('shifts')->group(function () use ($leaders) {
        Route::middleware("role:{$leaders}")->group(function () {
            Route::get('/', [ShiftController::class, 'index']);
            Route::post('/', [ShiftController::class, 'store']);
            Route::post('/bulk', [ShiftController::class, 'bulkStore']);
            Route::get('/today-overview', [ShiftController::class, 'todayOverview']);
            Route::post('/handoff', [ShiftController::class, 'createHandoff']);
            Route::get('/handoff/{handoffId}', [ShiftController::class, 'getHandoff']);
            Route::post('/handoff/{handoffId}/acknowledge', [ShiftController::class, 'acknowledgeHandoff']);
            Route::put('/{shiftId}', [ShiftController::class, 'update']);
            Route::delete('/{shiftId}', [ShiftController::class, 'destroy']);
        });

        // Everyone sees their own shift and checks in and out of it
        Route::get('/my-shifts', [ShiftController::class, 'myShifts']);
        Route::post('/{shiftId}/check-in', [ShiftController::class, 'checkIn']);
        Route::post('/{shiftId}/check-out', [ShiftController::class, 'checkOut']);
    });

    // Storage Forecast routes
    Route::prefix('storage')->group(function () use ($backupRoles) {
        Route::middleware("role:{$backupRoles}")->group(function () {
            Route::get('/', [StorageForecastController::class, 'index']);
            Route::get('/disk/{diskId}', [StorageForecastController::class, 'diskDetail']);
        });

        Route::middleware('role:admin')->group(function () {
            Route::post('/check-alerts', [StorageForecastController::class, 'checkAlerts']);
        });
    });

    // Quality Control routes
    Route::middleware('role:admin,team-lead,group-leader,qa,qa-lead')->prefix('quality-control')->group(function () {
        Route::get('/', [QualityControlController::class, 'index']);
        Route::get('/needs-training', [QualityControlController::class, 'needsTraining']);
        Route::get('/editor/{editorId}', [QualityControlController::class, 'editorReport']);
    });

    // A user's own profile (any signed-in user; the controller allows an administrator to edit anyone)
    Route::prefix('users')->group(function () {
        Route::get('/{id}', [UserController::class, 'show']);
        Route::put('/{id}', [UserController::class, 'update']);
    });
});
