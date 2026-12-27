<?php

namespace Tests\Feature\Media;

use App\Models\User;
use Tests\ApiTestCase;
use Tests\Support\MakesClips;

/**
 * Finding clips by who is in them. A name typed in lower case finds the same
 * clips as one typed as it was saved: the server's database tells upper case
 * from lower case unless asked not to.
 */
class MediaSearchTest extends ApiTestCase
{
    use MakesClips;

    public function test_a_search_finds_a_name_whatever_its_case(): void
    {
        $this->actingAsRole('admin');
        $event = $this->meeting();
        $editor = User::factory()->create();
        $mary = $this->clip($event, $editor, ['full_name' => 'Mary Wanjiku', 'condition' => 'Asthma', 'region' => 'Nairobi']);
        $this->clip($event, $editor, ['full_name' => 'John Kamau', 'condition' => 'Diabetes', 'region' => 'Mombasa']);

        $this->assertSame([$mary->media_id], $this->search(['full_name' => 'wanjiku']));
        $this->assertSame([$mary->media_id], $this->search(['full_name' => 'MARY']));
        $this->assertSame([$mary->media_id], $this->search(['condition' => 'asthma', 'region' => 'NAIROBI']));
        $this->assertSame([], $this->search(['full_name' => 'wanjiku', 'region' => 'mombasa']));
    }

    /** @return string[] */
    private function search(array $filters): array
    {
        return $this->getJson('/api/media/search?' . http_build_query($filters))->assertOk()->json('data.*.media_id');
    }
}
