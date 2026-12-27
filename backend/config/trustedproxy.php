<?php

/*
|--------------------------------------------------------------------------
| The reverse proxies in front of the server
|--------------------------------------------------------------------------
|
| Gate 1 is reached through a reverse proxy: the stack's Caddy, or the host's
| nginx on the current server. Who asked and over which scheme end there, and
| the proxy says so in its headers. The proxies named here are believed about
| both; nothing else is, or anybody could claim an address and a scheme.
|
| '*' when nothing but the proxy can reach the server: the address a request
| came from is taken as the proxy's own. Otherwise the addresses or ranges of
| the proxies, apart by commas, when more than they can reach the server.
|
*/

return [
    'proxies' => env('TRUSTED_PROXIES'),
];
