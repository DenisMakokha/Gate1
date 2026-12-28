<?php

namespace Tests\Feature\Drills;

use App\Models\Agent;
use App\Models\Event;
use App\Models\Media;
use App\Models\MediaUpload;
use App\Models\SystemSetting;
use App\Models\User;
use Illuminate\Filesystem\Filesystem;
use Illuminate\Support\Str;
use Tests\ApiTestCase;
use Tests\Support\MakesClips;

/**
 * The shape of the load drill (06, section 8.5) on a hundred devices, run on
 * every push: a hundred editors enrol a computer each, every computer sends its
 * heartbeat and reads its own numbers, eight uploads are started and fed, and
 * the leaders read the board. Nothing is lost, and no kind of request is slow
 * enough to mean a query per device. The drill itself, a hundred agents for two
 * hours on the server, is run on site (AT-19); this keeps the paths it takes
 * from growing a query per device between one release and the next.
 */
class HundredDevicesTest extends ApiTestCase
{
    use MakesClips;

    private const DEVICES = 100;

    private const UPLOADS = 8;

    private const CHUNK = 1048576;

    /** Generous for a shared runner: three times the drill's own target, which is measured on the server */
    private const P95_UNDER_MS = 1000;

    private string $root;

    protected function setUp(): void
    {
        parent::setUp();

        $this->root = sys_get_temp_dir() . '/gate1-hundred-' . Str::random(8);
        config([
            'gate1.media.masters_path' => $this->root . '/masters',
            'gate1.media.landing_path' => $this->root . '/landing',
        ]);
        SystemSetting::set('upload.chunk_mb', '1', 'integer', 'upload');
    }

    protected function tearDown(): void
    {
        if (is_dir($this->root)) {
            (new Filesystem)->deleteDirectory($this->root);
        }

        parent::tearDown();
    }

    public function test_a_hundred_devices_heartbeat_read_their_numbers_and_eight_uploads_feed_at_once_with_nothing_lost_and_nothing_slow(): void
    {
        $took = [];

        // A meeting in progress: every number is of a meeting
        $meeting = $this->meeting(['status' => 'active']);

        // A hundred editors, a computer each, enrolled as the agent enrols
        $devices = [];

        for ($at = 0; $at < self::DEVICES; $at++) {
            $editor = $this->userWithRoles('editor');
            $this->actingAs($editor, 'api');
            $name = 'DEVICE-' . str_pad((string) $at, 3, '0', STR_PAD_LEFT);

            $devices[] = [
                'editor' => $editor,
                'id' => $this->timed($took, 'enrolment', fn () => $this->postJson('/api/agent/enrol', [
                    'device_id' => '9f2c1a7e-' . $name, 'device_name' => 'DESKTOP-' . $at, 'os' => 'windows', 'os_version' => '11 23H2', 'app_version' => '3.0.0',
                    'working_root' => 'D:/Gate1', 'disk_type' => 'ssd', 'encryption_enabled' => true,
                ])->assertCreated()->json('agent_id')),
            ];
        }

        $this->assertSame(self::DEVICES, Agent::count());

        // Every computer's heartbeat, and every editor's own numbers
        foreach ($devices as $at => $computer) {
            $this->actingAs($computer['editor'], 'api');
            $headers = ['X-Agent-Id' => $computer['id']];

            $this->timed($took, 'heartbeat', fn () => $this->postJson('/api/agent/device/heartbeat', [
                'disk' => ['type' => 'ssd', 'free_mb' => 412000 - $at], 'counts' => ['copying' => 1, 'uploading' => 2, 'queued_uploads' => 5],
                'encryption_enabled' => true, 'app_version' => '3.0.1', 'os_version' => '11 23H2', 'latency_ms' => 12,
            ], $headers)->assertOk()->assertJsonPath('ok', true));

            $this->timed($took, 'own numbers', fn () => $this->getJson('/api/agent/oversight/me', $headers)->assertOk());
        }

        $this->assertSame(self::DEVICES, Agent::whereNotNull('last_seen_at')->count(), 'Every heartbeat was kept.');
        $this->assertSame(412000, (int) Agent::where('free_disk_mb', 412000)->value('free_disk_mb'), 'And what it said about the computer.');

        // Eight uploads at once, each fed twice, by the first eight computers
        for ($at = 0; $at < self::UPLOADS; $at++) {
            $computer = $devices[$at];
            $this->actingAs($computer['editor'], 'api');
            // Eight different files: the server refuses the second of one file
            $content = str_repeat(chr(97 + $at), self::CHUNK);
            $hash = hash('sha256', $content);
            $mediaId = 'MED-' . Str::random(8);
            $name = 'MARY_WANJIKU_34_ASTHMA_NAIROBI__' . substr($mediaId, 4) . '.mp4';
            $clip = $this->clip($meeting, $computer['editor'], [
                'media_id' => $mediaId, 'clip_tag' => substr($mediaId, 4), 'filename' => $name, 'original_filename' => $name, 'display_filename' => $name,
                'size_bytes' => self::CHUNK * 3, 'checksum' => $hash, 'tag_status' => Media::TAG_TAGGED, 'tagged_at' => now(), 'renamed_at' => now(),
            ]);
            $url = '/api/agent/clips/' . $clip->media_id . '/upload';

            $token = $this->timed($took, 'upload begun', fn () => $this->postJson($url . '/init', ['size_bytes' => self::CHUNK * 3, 'sha256' => $hash], ['X-Agent-Id' => $computer['id']])->assertCreated())->json('token');

            for ($chunk = 0; $chunk < 2; $chunk++) {
                $this->timed($took, 'chunk', fn () => $this->call('PUT', $url, [], [], [], [
                    'CONTENT_TYPE' => 'application/octet-stream', 'HTTP_X_AGENT_ID' => $computer['id'], 'HTTP_X_UPLOAD_TOKEN' => $token, 'HTTP_X_UPLOAD_OFFSET' => (string) ($chunk * self::CHUNK),
                ], $content)->assertOk());
            }
        }

        $this->assertSame(self::UPLOADS, MediaUpload::count(), 'Every upload was begun and is where its chunks put it.');

        // The leaders' board, over the hundred
        $lead = $this->userWithRoles('team-lead');
        $admin = $this->userWithRoles('admin');

        $of = '?event_id=' . $meeting->id;

        $this->timed($took, 'the board', fn () => $this->actingAs($lead, 'api')->getJson('/api/oversight/overview' . $of)->assertOk());
        $this->timed($took, 'the board', fn () => $this->actingAs($lead, 'api')->getJson('/api/oversight/editors' . $of)->assertOk());
        $this->timed($took, 'the board', fn () => $this->actingAs($lead, 'api')->getJson('/api/oversight/groups' . $of)->assertOk());
        $this->timed($took, 'the board', fn () => $this->actingAs($admin, 'api')->getJson('/api/oversight/exceptions' . $of)->assertOk());

        // Said once, so a slow path is seen in the log of a run before it is felt on site
        $said = [];

        foreach ($took as $kind => $times) {
            sort($times);
            $said[] = "{$kind}: p95 " . $times[(int) floor(count($times) * 0.95)] . ' ms, the slowest ' . end($times) . ' ms, ' . count($times) . ' requests';
        }

        fwrite(STDERR, "\n" . implode('; ', $said) . '; on the test runner, in process, no network' . "\n");

        foreach ($took as $kind => $times) {
            sort($times);

            $this->assertLessThan(self::P95_UNDER_MS, $times[(int) floor(count($times) * 0.95)], "{$kind} must not be a query per device");
        }
    }

    /** Runs a request and keeps how long it took, in milliseconds */
    private function timed(array &$took, string $kind, callable $call): mixed
    {
        $started = microtime(true);
        $answer = $call();
        $took[$kind][] = (int) round((microtime(true) - $started) * 1000);

        return $answer;
    }
}
