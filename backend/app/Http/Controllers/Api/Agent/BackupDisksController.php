<?php

namespace App\Http\Controllers\Api\Agent;

use App\Http\Controllers\Controller;
use App\Models\Agent;
use App\Models\BackupDrive;
use App\Models\BackupRun;
use App\Services\BackupService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * A backup disk at an editor's desk (docs/upgrade/07-delivery-plan.md, 6.3). Called by the
 * editor's agent, in the X-Agent-Id header, as every route of the agent's work is: the disk that
 * was plugged in, the plan for it, the run, what was copied and with which hash, and the read-back.
 * The server decides every count: the agent reports, and a copy counts only when its hash is
 * the server's own.
 */
class BackupDisksController extends Controller
{
    public function __construct(private readonly BackupService $backup)
    {
    }

    private function device(Request $request): Agent
    {
        return $request->attributes->get('agent_device');
    }

    private function drive(Request $request): BackupDrive
    {
        return BackupDrive::whereKey((int) $request->route('drive'))->firstOrFail();
    }

    /** @param array{ok?: bool, status?: int}|array $answer */
    private function send(array $answer): JsonResponse
    {
        if (array_key_exists('ok', $answer) && $answer['ok'] === false) {
            return response()->json($answer + ['ok' => false], $answer['status'] ?? 409);
        }

        return response()->json($answer + ['ok' => true], 200);
    }

    /** A disk was plugged in. Unknown, never marked, in service, lost: said which. */
    public function seen(Request $request): JsonResponse
    {
        $request->validate([
            'token' => 'nullable|string|max:48',
            'hardware_id' => 'nullable|string|max:255',
            'fs_uuid' => 'nullable|string|max:255',
            'label' => 'nullable|string|max:100',
            'capacity_bytes' => 'nullable|integer|min:0',
            'free_bytes' => 'nullable|integer|min:0',
            'filesystem' => 'nullable|string|max:16',
        ]);

        return $this->send($this->backup->seen($this->device($request), $request->only(['token', 'hardware_id', 'fs_uuid', 'label', 'capacity_bytes', 'free_bytes', 'filesystem'])));
    }

    /** The first time a registered disk is plugged in: the code a backup lead has marks it. */
    public function bind(Request $request): JsonResponse
    {
        $request->validate([
            'code' => 'required|string|max:16',
            'hardware_id' => 'nullable|string|max:255',
            'fs_uuid' => 'nullable|string|max:255',
            'label' => 'nullable|string|max:100',
            'capacity_bytes' => 'nullable|integer|min:0',
            'free_bytes' => 'nullable|integer|min:0',
            'filesystem' => 'nullable|string|max:16',
        ]);

        return $this->send($this->backup->bind($this->device($request), $request->input('code'), $request->only(['hardware_id', 'fs_uuid', 'label', 'capacity_bytes', 'free_bytes', 'filesystem'])));
    }

    /** The editor's clips not yet on this disk, and where they go on it. */
    public function plan(Request $request): JsonResponse
    {
        $drive = $this->drive($request);

        if (! $drive->inService()) {
            return response()->json(['ok' => false, 'error' => 'disk_not_in_service', 'message' => "{$drive->display_label} cannot be written to.", 'state' => $drive->state], 409);
        }

        return response()->json(['ok' => true, 'disk' => ['id' => $drive->id, 'label' => $drive->display_label], 'current_for_me' => $this->backup->currentDisk((int) $this->device($request)->user_id)?->id === $drive->id, 'has_current' => $this->backup->currentDisk((int) $this->device($request)->user_id) !== null, 'verify_due' => $this->backup->verificationDue($drive)] + $this->backup->plan($this->device($request), $drive));
    }

    /** What became of each copy of a removed clip this disk was asked to erase (07, 6.5). */
    public function erased(Request $request): JsonResponse
    {
        $request->validate([
            'items' => 'present|array|max:500',
            'items.*.media_id' => 'required|string',
            'items.*.state' => 'required|string|in:erased,missing,failed',
        ]);

        return response()->json(['ok' => true] + $this->backup->erased($this->device($request), $this->drive($request), $request->input('items', [])));
    }

    /** Every copy the server believes is on the disk, to be read back. */
    public function checklist(Request $request): JsonResponse
    {
        return response()->json(['ok' => true, 'root' => BackupService::ROOT, 'copies' => $this->backup->checklist($this->drive($request))]);
    }

    public function checked(Request $request): JsonResponse
    {
        $request->validate(['results' => 'present|array|max:5000', 'results.*.media_id' => 'required|string', 'results.*.state' => 'required|string|max:16']);

        return response()->json(['ok' => true] + $this->backup->checked($this->device($request), $this->drive($request), $request->input('results', [])));
    }

    public function detached(Request $request): JsonResponse
    {
        $this->backup->detached($this->device($request), $this->drive($request));

        return response()->json(['ok' => true]);
    }

    public function start(Request $request): JsonResponse
    {
        $request->validate(['drive_id' => 'required|integer', 'planned' => 'required|integer|min:0', 'triggered' => 'nullable|string|max:16']);

        $drive = BackupDrive::whereKey($request->integer('drive_id'))->firstOrFail();

        if (! $drive->inService()) {
            return response()->json(['ok' => false, 'error' => 'disk_not_in_service', 'message' => "{$drive->display_label} cannot be written to.", 'state' => $drive->state], 409);
        }

        if ($this->backup->activeMeeting() === null) {
            return response()->json(['ok' => false, 'error' => 'no_meeting', 'message' => 'No meeting is in progress.'], 409);
        }

        $run = $this->backup->startRun($this->device($request), $drive, $request->integer('planned'), $request->input('triggered', 'plug'));

        return response()->json(['ok' => true, 'run' => $run->only(['id', 'started_at'])], 201);
    }

    private function run(Request $request): BackupRun
    {
        $run = BackupRun::whereKey((int) $request->route('run'))->firstOrFail();

        abort_unless((int) $run->agent_id === (int) $this->device($request)->id, 403, 'Not this computer\'s run.');

        return $run;
    }

    public function progress(Request $request): JsonResponse
    {
        $request->validate(['copied' => 'nullable|integer|min:0', 'failed' => 'nullable|integer|min:0', 'skipped' => 'nullable|integer|min:0', 'bytes' => 'nullable|integer|min:0']);

        $run = $this->backup->numbers($this->run($request), $request->only(['copied', 'failed', 'skipped', 'bytes']));

        return response()->json(['ok' => true, 'run' => $run->only(['id', 'copied', 'failed', 'skipped', 'bytes'])]);
    }

    public function end(Request $request): JsonResponse
    {
        $request->validate(['reason' => 'required|string|max:24', 'copied' => 'nullable|integer|min:0', 'failed' => 'nullable|integer|min:0', 'skipped' => 'nullable|integer|min:0', 'bytes' => 'nullable|integer|min:0', 'failure' => 'nullable|string|max:2000']);

        $run = $this->backup->endRun($this->run($request), $request->input('reason'), $request->only(['copied', 'failed', 'skipped', 'bytes']), $request->input('failure'));

        return response()->json(['ok' => true, 'run' => $run->only(['id', 'ended_at', 'end_reason', 'copied', 'failed'])]);
    }

    /** What the computer copied, each file with the hash of what it wrote. */
    public function report(Request $request): JsonResponse
    {
        $request->validate([
            'drive_id' => 'required|integer',
            'run_id' => 'nullable|integer',
            'items' => 'present|array|max:500',
            'items.*.media_id' => 'required|string',
            'items.*.sha256' => 'required|string|max:64',
            'items.*.path' => 'nullable|string|max:1000',
            'items.*.bytes' => 'nullable|integer|min:0',
        ]);

        $drive = BackupDrive::whereKey($request->integer('drive_id'))->firstOrFail();
        $run = $request->filled('run_id') ? BackupRun::whereKey($request->integer('run_id'))->first() : null;

        if ($run !== null && (int) $run->agent_id !== (int) $this->device($request)->id) {
            abort(403, 'Not this computer\'s run.');
        }

        return response()->json(['ok' => true] + $this->backup->report($this->device($request), $drive, $run, $request->input('items', [])));
    }
}
