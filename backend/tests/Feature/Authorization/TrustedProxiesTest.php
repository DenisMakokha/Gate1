<?php

namespace Tests\Feature\Authorization;

use App\Models\AuditLog;
use App\Models\Event;
use App\Models\Media;
use Illuminate\Filesystem\Filesystem;
use Illuminate\Http\Request;
use Illuminate\Support\Str;
use Tests\ApiTestCase;

/**
 * Gate 1 is reached through a reverse proxy. The proxies named in the settings
 * are believed about who asked and over which scheme; nobody else is, or
 * anybody could claim an address, and every link would come out as plain HTTP.
 */
class TrustedProxiesTest extends ApiTestCase
{
    /** What the proxy says about the person it is passing on */
    private const FORWARDED = [
        'HTTP_X_FORWARDED_FOR' => '203.0.113.9',
        'HTTP_X_FORWARDED_PROTO' => 'https',
        'HTTP_X_FORWARDED_HOST' => 'gate1.local',
    ];

    private string $root;

    protected function setUp(): void
    {
        parent::setUp();

        $this->root = sys_get_temp_dir() . '/gate1-proxies-' . Str::random(8);
        config(['gate1.media.masters_path' => $this->root . '/masters']);
    }

    protected function tearDown(): void
    {
        // What the last request made the framework believe would stay in this process
        Request::setTrustedProxies([], 0);

        if (is_dir($this->root)) {
            (new Filesystem)->deleteDirectory($this->root);
        }

        parent::tearDown();
    }

    public function test_a_proxy_named_in_the_settings_is_believed(): void
    {
        config(['trustedproxy.proxies' => '10.0.0.0/8, 172.16.0.0/12']);
        $this->actingAsRole('admin');
        $clip = $this->storedClip();

        $response = $this->askForTheLink($clip, '10.0.0.5', self::FORWARDED);

        $response->assertOk();
        $this->assertStringStartsWith('https://gate1.local/api/clips/', $response->json('original_url'), 'The link carries the scheme the person used.');
        $this->assertSame('203.0.113.9', AuditLog::where('action', 'media.original_url_issued')->value('ip_address'), 'The record names the person, not the proxy.');
    }

    public function test_nobody_else_is_believed(): void
    {
        config(['trustedproxy.proxies' => '10.0.0.0/8, 172.16.0.0/12']);
        $this->actingAsRole('admin');
        $clip = $this->storedClip();

        $response = $this->askForTheLink($clip, '198.51.100.7', self::FORWARDED);

        $response->assertOk();
        $this->assertStringStartsWith(config('app.url') . '/api/clips/', $response->json('original_url'), 'What a stranger says about the address and the scheme changes nothing.');
        $this->assertSame('198.51.100.7', AuditLog::where('action', 'media.original_url_issued')->value('ip_address'), 'What a stranger says about who asked changes nothing.');
    }

    public function test_a_forwarded_prefix_that_is_not_a_plain_path_is_not_put_in_front_of_links(): void
    {
        // GHSA-mgcq-m6gm-6rf9, fixed in the framework in Laravel 12 only: a proxy passing on a client's
        // X-Forwarded-Prefix could make every link the server builds, the password reset's included,
        // point at another address. The request library in use ignores such a prefix; this pins it.
        config(['trustedproxy.proxies' => '10.0.0.0/8']);
        $this->actingAsRole('admin');
        $clip = $this->storedClip();

        foreach (['https://evil.example', '//evil.example', '/\\evil.example', 'https://evil.example/gate1'] as $prefix) {
            $response = $this->askForTheLink($clip, '10.0.0.5', self::FORWARDED + ['HTTP_X_FORWARDED_PREFIX' => $prefix]);

            $response->assertOk();
            $this->assertStringStartsWith('https://gate1.local/api/clips/', $response->json('original_url'), "The prefix {$prefix} changes nothing.");
        }
    }

    public function test_without_a_setting_nobody_is_believed(): void
    {
        config(['trustedproxy.proxies' => null]);
        $this->actingAsRole('admin');
        $clip = $this->storedClip();

        $response = $this->askForTheLink($clip, '10.0.0.5', self::FORWARDED);

        $response->assertOk();
        $this->assertStringStartsWith(config('app.url') . '/api/clips/', $response->json('original_url'));
        $this->assertSame('10.0.0.5', AuditLog::where('action', 'media.original_url_issued')->value('ip_address'));
    }

    /** With a star, the address a request came from is taken as the proxy's own: right when only the proxy can reach the server. */
    public function test_the_star_believes_the_address_the_request_came_from(): void
    {
        config(['trustedproxy.proxies' => '*']);
        $this->actingAsRole('admin');
        $clip = $this->storedClip();

        $response = $this->askForTheLink($clip, '172.18.0.12', self::FORWARDED);

        $response->assertOk();
        $this->assertStringStartsWith('https://gate1.local/api/clips/', $response->json('original_url'));
        $this->assertSame('203.0.113.9', AuditLog::where('action', 'media.original_url_issued')->value('ip_address'));
    }

    /** A link to the footage, asked for from an address, with what a proxy would have added */
    private function askForTheLink(Media $clip, string $from, array $forwarded)
    {
        return $this->call('GET', "/api/clips/{$clip->media_id}/stream-url", [], [], [], ['REMOTE_ADDR' => $from] + $forwarded);
    }

    private function storedClip(): Media
    {
        $editor = $this->userWithRoles('editor');
        $event = Event::first() ?? Event::create([
            'name' => 'Meeting', 'code' => '2027-01-NAIROBI', 'start_date' => today(),
            'created_by' => $editor->id, 'status' => 'active',
        ]);
        $mediaId = 'MED-' . Str::random(8);
        $name = 'MARY_WANJIKU_34_ASTHMA_NAIROBI__' . substr($mediaId, 4) . '.mp4';
        $path = "2027-01-NAIROBI/{$editor->id}/{$mediaId}.mp4";

        // A link to the footage is given only while the footage is there
        if (! is_dir($this->root . '/masters/' . dirname($path))) {
            mkdir($this->root . '/masters/' . dirname($path), 0775, true);
        }
        file_put_contents($this->root . '/masters/' . $path, 'THE FOOTAGE');

        return Media::create([
            'media_id' => $mediaId,
            'clip_tag' => substr($mediaId, 4),
            'filename' => $name,
            'original_filename' => $name,
            'display_filename' => $name,
            'file_path' => 'D:/Gate1/x.mp4',
            'size_bytes' => 10,
            'event_id' => $event->id,
            'editor_id' => $editor->id,
            'status' => 'indexed',
            'tag_status' => Media::TAG_TAGGED,
            'storage_state' => Media::STORAGE_STORED,
            'storage_path' => $path,
        ]);
    }
}
