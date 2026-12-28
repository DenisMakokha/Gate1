<?php

namespace Tests\Feature\Media;

use App\Http\Middleware\SignedLinkHasNotExpired;
use Illuminate\Http\Request;
use Illuminate\Routing\Exceptions\InvalidSignatureException;
use Tests\ApiTestCase;

/**
 * The expiry of a clip's signed link is read from the query as PHP parsed it,
 * and a link whose expiry did not survive parsing is refused (06, S-16). The
 * framework in use (Laravel 10) verifies the signature against the query as it
 * was sent but reads the expiry from the parsed one (GHSA-v5ch-g375-82r6, fixed
 * in Laravel 12 only): a link padded with more pairs than PHP keeps held its
 * signature and lost its expiry.
 */
class SignedLinkExpiryTest extends ApiTestCase
{
    public function test_a_link_whose_expiry_did_not_survive_parsing_is_refused(): void
    {
        // The link as PHP parsed it after the padding pushed its expiry out
        $request = Request::create('/api/clips/MED-TEST0001/file/original?expires=1700000000&signature=' . str_repeat('a', 64));
        $request->query->remove('expires');

        $this->assertRefused($request);
    }

    public function test_the_expiry_must_be_a_whole_number_that_lies_ahead(): void
    {
        $base = '/api/clips/MED-TEST0001/file/original?signature=' . str_repeat('a', 64);

        foreach (['abc', '1e9', '-1', '0', ' 1', (string) (time() - 1)] as $expires) {
            $this->assertRefused(Request::create($base . '&expires=' . $expires), $expires);
        }

        // An expiry that is an array, as padding could make it
        $request = Request::create($base . '&expires[]=1700000000');
        $this->assertRefused($request, 'array');
    }

    public function test_a_link_whose_expiry_lies_ahead_goes_on_to_the_signature_check(): void
    {
        $request = Request::create('/api/clips/MED-TEST0001/file/original?expires=' . (time() + 600) . '&signature=' . str_repeat('a', 64));
        $reached = false;

        (new SignedLinkHasNotExpired)->handle($request, function () use (&$reached) {
            $reached = true;
        });

        $this->assertTrue($reached, 'The signature is the next check, the framework\'s own.');
    }

    private function assertRefused(Request $request, ?string $why = null): void
    {
        $reached = false;

        try {
            (new SignedLinkHasNotExpired)->handle($request, function () use (&$reached) {
                $reached = true;
            });
        } catch (InvalidSignatureException) {
            $this->assertFalse($reached, "Refused before the signature check ({$why}).");

            return;
        }

        $this->fail("The link was not refused ({$why}).");
    }
}
