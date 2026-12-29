<?php

namespace Tests\Feature\Accounts;

use Tests\ApiTestCase;

/**
 * An invitation link leads to the dashboard as this server serves it. Until the
 * walk of 29 December 2026 it was built from an address nobody set on a real
 * server, and read `http://localhost:5173`: a developer's machine.
 */
class InvitationLinkTest extends ApiTestCase
{
    public function test_an_invitation_link_leads_to_the_dashboard_of_the_servers_own_address(): void
    {
        $this->actingAsRole('admin');

        // Without an address of its own, the dashboard is where the server serves it: under /dashboard
        config(['app.frontend_url' => 'http://localhost:5173', 'app.url' => 'https://gate1.local']);

        $made = $this->postJson('/api/users/invitations', ['role' => 'editor', 'max_uses' => 3, 'expires_days' => 2])->assertCreated()->json('invitation');

        $this->assertSame('https://gate1.local/dashboard/register?token='.$made['token'], $made['link']);
        $this->assertSame($made['link'], $this->getJson('/api/users/invitations')->assertOk()->json('invitations.0.link'), 'the list says the same link');

        // With an address of its own, that one
        config(['app.frontend_url' => 'https://dashboard.gate1.local/']);

        $other = $this->postJson('/api/users/invitations', ['role' => 'editor'])->assertCreated()->json('invitation');

        $this->assertSame('https://dashboard.gate1.local/register?token='.$other['token'], $other['link']);
    }

    public function test_who_may_invite_and_for_which_roles(): void
    {
        $this->actingAsRole('group-leader');
        $this->postJson('/api/users/invitations', ['role' => 'team-lead'])->assertStatus(403);
        $this->postJson('/api/users/invitations', ['role' => 'editor'])->assertCreated();
        $this->assertNotEmpty($this->getJson('/api/users/invitations')->json('invitations'));

        $this->actingAsRole('editor');
        $this->getJson('/api/users/invitations')->assertStatus(403);
    }
}
