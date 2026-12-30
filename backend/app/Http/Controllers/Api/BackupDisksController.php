<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\BackupDrive;
use App\Models\BackupRound;
use App\Models\Event;
use App\Models\User;
use App\Services\BackupService;
use App\Services\OversightService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\StreamedResponse;

/**
 * The backup team's dashboard and its actions (docs/upgrade/07-delivery-plan.md, 6.3): the report
 * of the meeting (the team, every editor, every disk, today's rounds, the problems, the runs), and
 * what a backup lead or an administrator does about a disk or a round.
 */
class BackupDisksController extends Controller
{
    public function __construct(private readonly BackupService $backup, private readonly OversightService $oversight)
    {
    }

    private function meeting(Request $request): Event
    {
        return Event::whereKey($request->integer('event_id'))->first() ?? ($this->backup->activeMeeting() ?? abort(404, 'No meeting is in progress.'));
    }

    public function report(Request $request): JsonResponse
    {
        return response()->json($this->backup->reportOf($this->meeting($request)));
    }

    public function summary(Request $request): JsonResponse
    {
        $meeting = $this->meeting($request);
        $viewer = $request->user();

        // The backup team, the coordinator and an administrator see the whole meeting; a group leader only their own editors (05, O-3)
        $whole = $viewer->isAdmin() || $viewer->isTeamLead() || $viewer->isBackupLead() || $viewer->isBackupTeam();

        return response()->json($this->backup->summary($meeting, $whole ? null : $this->oversight->scope($viewer, $meeting)['editors']));
    }

    /**
     * The share of the meeting's clips on disks for whoever looks after the meeting (the Operations page, 08,
     * section 11), counted by the one rule the Backup page counts by: a copy is on a disk in service and its hash
     * matched. A group leader's numbers are over their own editors, as everywhere on that page (05, O-3). The
     * disks themselves are the backup team's and an administrator's; the others have the numbers.
     */
    public function coverage(Request $request): JsonResponse
    {
        $request->validate(['event_id' => 'nullable|integer|exists:events,id']);
        $meeting = Event::whereKey($request->integer('event_id'))->first() ?? $this->backup->activeMeeting();
        $viewer = $request->user();
        $whole = $viewer->isAdmin() || $viewer->isTeamLead() || $viewer->isBackupLead() || $viewer->isBackupTeam();
        $mine = $viewer->isAdmin() || $viewer->isBackupLead() || $viewer->isBackupTeam();

        if ($meeting === null) {
            return response()->json(['event' => null, 'team' => ['clips' => 0, 'on_disk' => 0, 'not_yet' => 0, 'percent' => null], 'disks' => $mine ? [] : null]);
        }

        $coverage = $this->backup->coverage($meeting);
        $rows = $whole ? $coverage['editors'] : array_intersect_key($coverage['editors'], array_flip(array_map('intval', $this->oversight->scope($viewer, $meeting)['editors'])));
        $clips = array_sum(array_column($rows, 'clips'));
        $onDisk = array_sum(array_column($rows, 'on_disk'));
        $disks = null;

        if ($mine) {
            $disks = BackupDrive::query()->get()->sortBy(fn (BackupDrive $drive) => [$drive->state !== 'in_service', mb_strtolower($drive->display_label)])->values()
                ->map(fn (BackupDrive $drive) => $this->backup->describeDisk($drive) + [
                    'clips' => $coverage['disks'][$drive->id]['clips'] ?? 0,
                    'bytes' => $coverage['disks'][$drive->id]['bytes'] ?? 0,
                ])->values()->all();
        }

        return response()->json([
            'event' => ['id' => $meeting->id, 'code' => $meeting->code, 'name' => $meeting->name],
            'team' => ['clips' => $clips, 'on_disk' => $onDisk, 'not_yet' => $clips - $onDisk, 'percent' => BackupService::percent($onDisk, $clips)],
            'disks' => $disks,
        ]);
    }

    public function editorClips(Request $request, int $user): JsonResponse
    {
        $editor = User::whereKey($user)->firstOrFail();
        $status = $request->input('status', 'not_yet');

        return response()->json(['editor' => ['id' => $editor->id, 'name' => $editor->name], 'status' => in_array($status, ['not_yet', 'on_disk'], true) ? $status : 'not_yet', 'clips' => $this->backup->editorClips($this->meeting($request), $editor, $status === 'on_disk' ? 'on_disk' : 'not_yet')]);
    }

    public function export(Request $request): StreamedResponse
    {
        $meeting = $this->meeting($request);

        return response()->streamDownload(fn () => print($this->backup->exportCsv($meeting)), 'backup-'.$meeting->code.'-'.now()->format('Ymd-Hi').'.csv', ['Content-Type' => 'text/csv']);
    }

    public function register(Request $request): JsonResponse
    {
        $request->validate(['label' => 'required|string|max:100', 'purpose' => 'nullable|in:primary,secondary,offsite', 'capacity_bytes' => 'nullable|integer|min:0', 'location' => 'nullable|string|max:255', 'custodian' => 'nullable|string|max:255', 'note' => 'nullable|string|max:2000']);

        $answer = $this->backup->register($request->user(), $request->only(['label', 'purpose', 'capacity_bytes', 'location', 'custodian', 'note']));

        return response()->json($answer, $answer['ok'] ? 201 : $answer['status']);
    }

    public function update(Request $request, int $drive): JsonResponse
    {
        $request->validate(['label' => 'nullable|string|max:100', 'purpose' => 'nullable|in:primary,secondary,offsite', 'capacity_bytes' => 'nullable|integer|min:0', 'location' => 'nullable|string|max:255', 'custodian' => 'nullable|string|max:255', 'note' => 'nullable|string|max:2000']);
        $disk = BackupDrive::whereKey($drive)->firstOrFail();

        try {
            $disk = $this->backup->update($request->user(), $disk, array_filter($request->only(['label', 'purpose', 'capacity_bytes', 'location', 'custodian', 'note']), fn ($value) => $value !== null));
        } catch (\InvalidArgumentException $e) {
            return response()->json(['ok' => false, 'error' => 'label_taken', 'message' => $e->getMessage()], 409);
        }

        return response()->json(['ok' => true, 'disk' => $this->backup->describeDisk($disk)]);
    }

    public function assign(Request $request, int $drive): JsonResponse
    {
        $request->validate(['user_id' => 'required|integer']);
        $disk = BackupDrive::whereKey($drive)->firstOrFail();
        $editor = User::whereKey($request->integer('user_id'))->firstOrFail();

        try {
            $this->backup->assign($request->user(), $disk, $editor);
        } catch (\InvalidArgumentException $e) {
            return response()->json(['ok' => false, 'error' => 'disk_not_assignable', 'message' => $e->getMessage()], 409);
        }

        return response()->json(['ok' => true, 'disk' => $this->backup->describeDisk($disk->fresh())]);
    }

    public function lost(Request $request, int $drive): JsonResponse
    {
        $request->validate(['note' => 'nullable|string|max:2000']);
        $disk = BackupDrive::whereKey($drive)->firstOrFail();

        return $this->acted($disk, fn () => $this->backup->lost($request->user(), $disk, $request->input('note')));
    }

    public function found(Request $request, int $drive): JsonResponse
    {
        $disk = BackupDrive::whereKey($drive)->firstOrFail();

        return $this->acted($disk, fn () => $this->backup->found($request->user(), $disk));
    }

    public function retire(Request $request, int $drive): JsonResponse
    {
        $disk = BackupDrive::whereKey($drive)->firstOrFail();

        return $this->acted($disk, fn () => $this->backup->retire($request->user(), $disk));
    }

    /** A disk acted on; what cannot be done is refused with why. */
    private function acted(BackupDrive $disk, callable $action): JsonResponse
    {
        try {
            $action();
        } catch (\InvalidArgumentException $e) {
            return response()->json(['ok' => false, 'error' => 'disk_not_now', 'message' => $e->getMessage()], 409);
        }

        return response()->json(['ok' => true, 'disk' => $this->backup->describeDisk($disk->fresh())]);
    }

    public function skip(Request $request): JsonResponse
    {
        $request->validate(['at' => 'required|date', 'user_id' => 'required|integer', 'reason' => 'required|string|max:500']);
        $meeting = $this->meeting($request);
        $editor = User::whereKey($request->integer('user_id'))->firstOrFail();
        $round = $this->backup->skip($request->user(), $meeting, $request->input('at'), $editor, $request->input('reason'));

        return response()->json(['ok' => true, 'round' => $round->only(['id', 'state', 'reason'])]);
    }

    public function settings(Request $request): JsonResponse
    {
        $request->validate(['round_times' => 'nullable', 'every_hours' => 'nullable|integer', 'verify_every_days' => 'nullable|integer']);

        $answer = $this->backup->saveSettings($request->user(), $request->only(['round_times', 'every_hours', 'verify_every_days']));

        return response()->json($answer, $answer['ok'] ? 200 : $answer['status']);
    }

    public function rounds(Request $request): JsonResponse
    {
        return response()->json(['ok' => true] + $this->backup->rounds($this->meeting($request)));
    }
}
