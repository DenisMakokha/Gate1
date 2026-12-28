<?php

namespace Tests\Support;

use App\Models\Agent;
use App\Models\CustodyEvent;
use App\Models\Event;
use App\Models\Group;
use App\Models\Media;
use App\Models\SdCard;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * A meeting to look at, as 05-oversight describes one: two groups, three editors, clips in every
 * state of section 2.2, cards in hand and devices reporting. The people, cards and devices are
 * given back so a test can name them.
 */
trait SeedsOversight
{
    /** @return array{east: Group, west: Group, jane: User, peter: User, mary: User, leaderEast: User, leaderWest: User, sd014: SdCard, sd007: SdCard} */
    private function seedBoard(Event $event, array $options = []): array
    {
        $leaderEast = $this->person('group-leader', 'Leader East');
        $leaderWest = $this->person('group-leader', 'Leader West');
        $east = Group::create(['group_code' => 'GRP-'.Str::random(4), 'name' => 'Nairobi East', 'event_id' => $event->id, 'leader_id' => $leaderEast->id]);
        $west = Group::create(['group_code' => 'GRP-'.Str::random(4), 'name' => 'Coast', 'event_id' => $event->id, 'leader_id' => $leaderWest->id]);

        $jane = $this->person('editor', 'Jane W.', $east);
        $peter = $this->person('editor', 'Peter K.', $east);
        $mary = $this->person('editor', 'Mary N.', $west);

        // Jane: three named (one on the server, one queued, one failed twenty minutes ago), two waiting for a name, one set aside, one whose copy failed
        $this->aClip($event, $jane, ['tag_status' => Media::TAG_TAGGED, 'storage_state' => Media::STORAGE_STORED, 'size_bytes' => 1000]);
        $this->aClip($event, $jane, ['tag_status' => Media::TAG_TAGGED, 'storage_state' => Media::STORAGE_QUEUED, 'size_bytes' => 2000]);
        $this->aClip($event, $jane, ['tag_status' => Media::TAG_TAGGED, 'storage_state' => Media::STORAGE_FAILED, 'storage_failed_at' => now()->subMinutes(20), 'size_bytes' => 3000]);
        $this->aClip($event, $jane);
        $this->aClip($event, $jane);
        $this->aClip($event, $jane, ['tag_status' => Media::TAG_DISCARDED]);
        $this->aClip($event, $jane, ['ingest_state' => Media::INGEST_COPY_FAILED, 'tag_status' => Media::TAG_PENDING]);

        // Peter: two named (one on the server, one failed five minutes ago), one waiting
        $this->aClip($event, $peter, ['tag_status' => Media::TAG_TAGGED, 'storage_state' => Media::STORAGE_STORED]);
        $this->aClip($event, $peter, ['tag_status' => Media::TAG_TAGGED, 'storage_state' => Media::STORAGE_FAILED, 'storage_failed_at' => now()->subMinutes(5)]);
        $this->aClip($event, $peter);

        // Mary: five named, all on the server, one of them corrected
        for ($at = 0; $at < 4; $at++) {
            $this->aClip($event, $mary, ['tag_status' => Media::TAG_TAGGED, 'storage_state' => Media::STORAGE_STORED]);
        }
        $this->aClip($event, $mary, ['tag_status' => Media::TAG_TAGGED, 'storage_state' => Media::STORAGE_STORED, 'revision' => 3]);

        // Cards: SD-014 in Jane's computer for 25 minutes, copied (overdue); SD-007 in Peter's for 5 minutes (fine); SD-003 taken out
        $sd014 = $this->card($event, 'SD-014', $jane, SdCard::COPIED, [CustodyEvent::RECEIVED => 25, CustodyEvent::COPY_STARTED => 24, CustodyEvent::COPY_COMPLETED => 23]);
        $sd007 = $this->card($event, 'SD-007', $peter, SdCard::COPIED, [CustodyEvent::RECEIVED => 5, CustodyEvent::COPY_STARTED => 4, CustodyEvent::COPY_COMPLETED => 3]);
        $this->card($event, 'SD-003', $mary, SdCard::REMOVED, [CustodyEvent::RECEIVED => 60, CustodyEvent::CLEARED => 50, CustodyEvent::REMOVED => 40]);

        // Devices: Jane online on an SSD with room and a lock; Peter away on a hard disk with 10 GB and no lock; Mary none
        $this->deviceWith($jane, ['last_seen_at' => now()->subSeconds(10), 'disk_type' => 'ssd', 'free_disk_mb' => 500_000, 'encryption_enabled' => true]);
        $this->deviceWith($peter, ['last_seen_at' => now()->subMinutes(2), 'disk_type' => 'hdd', 'free_disk_mb' => 10_000, 'encryption_enabled' => false]);

        return ['east' => $east, 'west' => $west, 'jane' => $jane, 'peter' => $peter, 'mary' => $mary, 'leaderEast' => $leaderEast, 'leaderWest' => $leaderWest, 'sd014' => $sd014, 'sd007' => $sd007];
    }

    private function person(string $role, string $name, ?Group $group = null): User
    {
        $user = $this->userWithRoles($role);
        $user->forceFill(['name' => $name])->save();

        if ($group) {
            DB::table('group_members')->insert(['group_id' => $group->id, 'user_id' => $user->id, 'created_at' => now(), 'updated_at' => now()]);
        }

        return $user;
    }

    private function aClip(Event $event, User $editor, array $over = []): Media
    {
        return $this->clip($event, $editor, $over + ['tag_status' => Media::TAG_PENDING]);
    }

    /** A card with its custody events, each the given minutes ago, held by `editor` */
    private function card(Event $event, string $label, User $editor, string $status, array $events): SdCard
    {
        $card = SdCard::create([
            'hardware_id' => 'HW-'.Str::random(8), 'sd_label' => $label, 'camera_number' => (int) filter_var($label, FILTER_SANITIZE_NUMBER_INT),
            'card_status' => $status, 'last_editor_id' => $editor->id, 'current_event_id' => $event->id, 'volume_id' => 'V-'.Str::random(6),
        ]);

        foreach ($events as $type => $ago) {
            CustodyEvent::create(['sd_card_id' => $card->id, 'event_id' => $event->id, 'user_id' => $editor->id, 'type' => $type, 'files_count' => 1, 'created_at' => now()->subMinutes($ago)]);
        }

        return $card;
    }

    /** A device that reports what `over` says about itself */
    private function deviceWith(User $editor, array $over = []): Agent
    {
        return Agent::create($over + [
            'agent_id' => 'EDT-'.Str::random(6), 'user_id' => $editor->id, 'device_id' => 'DEV-'.Str::random(6), 'device_name' => $editor->name.'’s Mac', 'os' => 'macos',
            'app_version' => '3.0.0', 'device_type' => 'editor', 'token' => Str::random(40), 'enrollment_state' => Agent::ENROLLMENT_APPROVED, 'approved_at' => now(),
        ]);
    }
}
