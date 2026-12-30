<?php

namespace Tests\Feature\HealingCases;

use App\Models\Group;
use App\Models\HealingCase;
use App\Models\Media;
use App\Models\User;
use Illuminate\Support\Str;
use Tests\ApiTestCase;
use Tests\Support\MakesClips;

/**
 * The Healing cases page's list (08, section 11): one meeting's cases by standing, with the counts
 * whole before anything is narrowed, each case said as the page needs it and no more (a clip's code
 * and file, never a path). Testimony is personal data: leaders alone read it (PersonalDataAccessTest).
 */
class HealingCaseListTest extends ApiTestCase
{
    use MakesClips;

    private $meeting;

    private Group $east;

    private Group $west;

    private User $leader;

    private HealingCase $mary;

    private HealingCase $john;

    private HealingCase $ada;

    private HealingCase $faith;

    protected function setUp(): void
    {
        parent::setUp();

        $this->ensureRolesExist();
        $this->meeting = $this->meeting(['code' => 'NAIROBI-2027', 'name' => 'Nairobi 2027']);
        $this->leader = $this->userWithRoles('group-leader');
        $this->east = Group::create(['group_code' => 'GRP-EAST', 'name' => 'Nairobi East', 'event_id' => $this->meeting->id, 'is_active' => true, 'leader_id' => $this->leader->id]);
        $this->west = Group::create(['group_code' => 'GRP-WEST', 'name' => 'Coast', 'event_id' => $this->meeting->id, 'is_active' => true]);

        $editor = User::factory()->create();
        $before = $this->clip($this->meeting, $editor, ['media_id' => 'MED-BEFORE1', 'filename' => 'MARY_BEFORE.MP4', 'display_filename' => 'MARY_BEFORE.MP4', 'size_bytes' => 2000]);
        $after = $this->clip($this->meeting, $editor, ['media_id' => 'MED-AFTER01', 'filename' => 'MARY_AFTER.MP4', 'display_filename' => 'MARY_AFTER.MP4']);
        $sam = $this->userWithRoles('qa');
        $sam->update(['name' => 'Sam QA']);

        $this->mary = $this->case('Mary Wanjiku', ['group_id' => $this->east->id, 'age' => 34, 'condition' => 'Asthma', 'region' => 'Nairobi', 'description' => 'Healed of asthma', 'healing_date' => '2027-01-05', 'verification_status' => 'confirmed', 'verified_by' => $sam->id, 'verified_at' => now()->subDay(), 'verification_notes' => 'Watched both clips', 'published_at' => now()->subHours(5), 'before_media_id' => $before->id, 'after_media_id' => $after->id]);
        $this->john = $this->case('John Doe', ['group_id' => $this->west->id, 'healing_date' => '2027-01-03', 'verification_status' => 'confirmed', 'verified_by' => $sam->id, 'verified_at' => now()->subHours(2)]);
        $this->ada = $this->case('Ada Lovelace', ['verification_status' => 'pending']);
        $this->faith = $this->case('Faith Auma', ['group_id' => $this->east->id, 'verification_status' => 'not_confirmed', 'verified_by' => $sam->id, 'verified_at' => now()->subHour(), 'verification_notes' => 'The after clip shows someone else']);
    }

    private function case(string $name, array $over = []): HealingCase
    {
        return HealingCase::create($over + ['case_id' => 'HC-'.Str::upper(Str::random(8)), 'event_id' => $this->meeting->id, 'person_name' => $name]);
    }

    /** Signed in as a role, the list asked for */
    private function ask(string $role, string $url = '/api/healing-cases')
    {
        $this->actingAsRole($role);

        return $this->getJson($url);
    }

    public function test_the_list_is_one_meetings_cases_by_standing_with_the_counts_whole_and_each_case_said_as_the_page_needs_it(): void
    {
        $answer = $this->ask('admin', "/api/healing-cases?event_id={$this->meeting->id}")->assertStatus(200)
            ->assertJsonPath('event_id', $this->meeting->id)
            ->assertJsonPath('counts', ['all' => 4, 'pending' => 2, 'verified' => 1, 'published' => 1])
            ->assertJsonPath('total', 4)
            ->assertJsonPath('pages', 1);

        $cases = $answer->json('cases');

        $this->assertSame([$this->mary->id, $this->john->id, $this->faith->id, $this->ada->id], array_column($cases, 'id'), 'the most recently healed first, then the newest recorded; a case without a day last');
        $this->assertSame(
            ['id', 'case_id', 'event', 'group', 'person', 'description', 'healing_date', 'status', 'verification', 'published_at', 'before', 'after', 'recorded_at', 'updated_at'],
            array_keys($cases[0]),
        );
        $this->assertSame(['id' => $this->meeting->id, 'code' => 'NAIROBI-2027', 'name' => 'Nairobi 2027'], $cases[0]['event']);
        $this->assertSame(['id' => $this->east->id, 'group_code' => 'GRP-EAST', 'name' => 'Nairobi East'], $cases[0]['group']);
        $this->assertSame(['name' => 'Mary Wanjiku', 'age' => 34, 'condition' => 'Asthma', 'region' => 'Nairobi'], $cases[0]['person']);
        $this->assertSame('2027-01-05', $cases[0]['healing_date']);
        $this->assertSame('published', $cases[0]['status']);
        $this->assertSame(['by', 'at', 'notes', 'finding'], array_keys($cases[0]['verification']));
        $this->assertSame('Sam QA', $cases[0]['verification']['by']['name']);
        $this->assertSame('Watched both clips', $cases[0]['verification']['notes']);
        $this->assertSame('confirmed', $cases[0]['verification']['finding']);
        $this->assertSame(['media_id' => 'MED-BEFORE1', 'file' => 'MARY_BEFORE.MP4'], $cases[0]['before']);
        $this->assertSame(['media_id' => 'MED-AFTER01', 'file' => 'MARY_AFTER.MP4'], $cases[0]['after']);
        $this->assertSame('GRP-WEST', $cases[1]['group']['group_code']);
        $this->assertNull($cases[3]['group'], 'a case may stand in no group');
        $this->assertSame('verified', $cases[1]['status']);
        $this->assertNull($cases[2]['published_at']);
        $this->assertSame('not_confirmed', $cases[2]['verification']['finding']);
        $this->assertSame('pending', $cases[2]['status'], 'a finding short of confirmed leaves the case to be looked at again');
        $this->assertNull($cases[3]['verification']);
        $this->assertSame('pending', $cases[3]['status']);

        // Never a path, never a whole clip row, never the meeting's code under the old name
        $this->assertStringNotContainsString('file_path', $answer->getContent());
        $this->assertStringNotContainsString('event_code', $answer->getContent());
        $this->assertStringNotContainsString('/Volumes', $answer->getContent());
    }

    public function test_the_standing_the_search_the_group_and_the_page_narrow_the_list_and_never_the_counts(): void
    {
        $url = "/api/healing-cases?event_id={$this->meeting->id}";

        $this->ask('admin', "{$url}&status=pending")->assertStatus(200)->assertJsonCount(2, 'cases')->assertJsonPath('counts.all', 4)->assertJsonPath('total', 2);
        $this->ask('admin', "{$url}&status=verified")->assertJsonCount(1, 'cases')->assertJsonPath('cases.0.id', $this->john->id);
        $this->ask('admin', "{$url}&status=published")->assertJsonCount(1, 'cases')->assertJsonPath('cases.0.id', $this->mary->id);
        $this->ask('admin', "{$url}&q=ada")->assertJsonCount(1, 'cases')->assertJsonPath('cases.0.id', $this->ada->id);
        $this->ask('admin', "{$url}&q=".substr($this->mary->case_id, 0, 6))->assertJsonCount(1, 'cases')->assertJsonPath('cases.0.id', $this->mary->id);
        $this->ask('admin', "{$url}&group_id={$this->east->id}")->assertJsonCount(2, 'cases');
        $this->ask('admin', "{$url}&status=nothing")->assertStatus(422);
        $this->ask('admin', "{$url}&per_page=101")->assertStatus(422);
        $this->ask('admin', "{$url}&per_page=3")->assertJsonPath('pages', 2)->assertJsonPath('total', 4)->assertJsonCount(3, 'cases');
        $this->ask('admin', "{$url}&per_page=3&page=2")->assertJsonPath('page', 2)->assertJsonCount(1, 'cases');
    }

    public function test_the_coordinator_reads_every_case_and_records_one_but_neither_publishes_nor_takes_one_out(): void
    {
        $this->ask('team-lead', "/api/healing-cases?event_id={$this->meeting->id}")->assertStatus(200)->assertJsonCount(4, 'cases');
        $this->ask('team-lead', "/api/healing-cases/{$this->john->id}")->assertStatus(200)->assertJsonPath('case.case_id', $this->john->case_id);
        $this->actingAsRole('team-lead');
        $this->postJson("/api/healing-cases/{$this->john->id}/publish")->assertStatus(403);
        $this->deleteJson("/api/healing-cases/{$this->john->id}")->assertStatus(403);
    }

    public function test_a_leader_reads_the_cases_of_their_own_groups_and_of_no_group(): void
    {
        // The leader of GRP-EAST, signed in as themselves
        $this->actingAs($this->leader, 'api');

        $this->getJson("/api/healing-cases?event_id={$this->meeting->id}")
            ->assertStatus(200)
            ->assertJsonPath('counts', ['all' => 3, 'pending' => 2, 'verified' => 0, 'published' => 1])
            ->assertJsonCount(3, 'cases');

        $this->getJson("/api/healing-cases/{$this->john->id}")->assertStatus(404);
        $this->postJson("/api/healing-cases/{$this->john->id}/verify")->assertStatus(403);

        // A leader of no group sees the cases of no group alone
        $this->ask('group-leader', "/api/healing-cases?event_id={$this->meeting->id}")->assertJsonPath('counts.all', 1)->assertJsonPath('cases.0.id', $this->ada->id);
    }

    public function test_those_with_no_part_in_it_may_not_read_it(): void
    {
        foreach (['editor', 'backup', 'backup-lead', 'broadcast'] as $role) {
            $this->ask($role, "/api/healing-cases?event_id={$this->meeting->id}")->assertStatus(403);
        }
    }

    public function test_the_clips_are_given_by_their_codes_and_an_unknown_code_is_refused(): void
    {
        $this->actingAsRole('team-lead');

        $this->postJson('/api/healing-cases', [
            'event_id' => $this->meeting->id, 'person_name' => 'Peter Kamau', 'age' => 41, 'condition' => 'Pneumonia', 'region' => 'Mombasa',
            'description' => 'Healed of pneumonia', 'healing_date' => '2027-01-04', 'before_clip' => 'MED-BEFORE1', 'after_clip' => 'MED-AFTER01',
        ])->assertStatus(201)
            ->assertJsonPath('case.before.media_id', 'MED-BEFORE1')
            ->assertJsonPath('case.after.file', 'MARY_AFTER.MP4')
            ->assertJsonPath('case.status', 'pending')
            ->assertJsonPath('case.person.age', 41);

        $made = HealingCase::where('person_name', 'Peter Kamau')->first();

        $this->postJson('/api/healing-cases', ['event_id' => $this->meeting->id, 'person_name' => 'No one', 'before_clip' => 'MED-NOTHERE'])->assertStatus(422)->assertJsonPath('error', 'clip_not_found');
        $this->putJson("/api/healing-cases/{$made->id}", ['after_clip' => null, 'description' => 'Healed, with a cough left'])->assertStatus(200);
        $this->assertNull($made->fresh()->after_media_id);
        $this->assertSame('Healed, with a cough left', $made->fresh()->description);
        $this->assertSame(5, HealingCase::count());
    }

    public function test_without_a_meeting_named_every_meeting_is_read_and_the_old_stats_address_is_gone(): void
    {
        $other = $this->meeting(['code' => 'NAIROBI-2026', 'name' => 'Nairobi 2026', 'status' => 'completed', 'start_date' => '2026-12-01']);
        $this->case('Last year', ['event_id' => $other->id]);

        $this->ask('admin')->assertStatus(200)->assertJsonPath('event_id', null)->assertJsonPath('counts.all', 5)->assertJsonCount(5, 'cases');
        $this->ask('admin', "/api/healing-cases?event_id=999999")->assertStatus(422);
        $this->ask('admin', "/api/healing-cases/stats?event_id={$this->meeting->id}")->assertStatus(404);
    }
}
