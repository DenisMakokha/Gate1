<?php

/*
 | Settings of Gate 1 itself.
 */

return [

    /*
     | Cleaning the editors' computers after a meeting closes is an administrator's
     | policy in the settings table (cleanup.*, 07, 6.4), read through
     | App\Support\CleanupPolicy: nothing here to switch.
     */

    /*
     | Where clips live on the server. Uploads land in their own folder while
     | they arrive and are moved into the masters folder once the server has
     | checked them. The two may be on different volumes.
     */
    'media' => [
        'masters_path' => env('MEDIA_MASTERS_PATH', '/srv/gate1/masters'),
        'landing_path' => env('MEDIA_LANDING_PATH', '/srv/gate1/landing'),
        'proxies_path' => env('MEDIA_PROXIES_PATH', '/srv/gate1/proxies'),
        'thumbs_path' => env('MEDIA_THUMBS_PATH', '/srv/gate1/thumbs'),

        // Where ffmpeg and ffprobe are; empty means "wherever the PATH has them"
        'ffmpeg_dir' => env('MEDIA_FFMPEG_DIR', ''),

        // How long a signed link to a clip's file works, in minutes
        'url_minutes' => 10,

        /*
         | The server hands a clip's file to nginx with this prefix and nginx
         | sends the bytes (X-Accel-Redirect). Empty: the server sends the
         | bytes itself, which is right only for a machine running the tests
         | or a developer's "artisan serve".
         */
        'x_accel_prefix' => env('MEDIA_X_ACCEL_PREFIX', '/gate1-files'),
    ],

    /*
     | Uploads. How many may run at once, how large a chunk is and how fast
     | one device may send are administrator settings (upload.* in
     | system_settings); these are the values nobody needs to change.
     */
    'upload' => [
        // An upload that has not moved for this long is swept and its part file removed
        'expire_hours' => 24,
        // An upload that holds a slot but sends nothing for this long gives the slot up
        'slot_idle_seconds' => 120,
        // Seconds a device is told to wait when it cannot send yet
        'retry_after_seconds' => 5,
        // Room kept free on the landing volume beyond what an upload asks for
        'reserve_mb' => 512,
    ],

    /*
     | What a request may carry. The names of everything sent, each under the
     | names above it, may not come to more than this together
     | (App\Http\Middleware\LimitsInputKeys): the largest body Gate 1 makes,
     | the manifest of a broadcast round, names a few kilobytes.
     */
    'input' => [
        'max_key_bytes' => 2 * 1024 * 1024,
    ],

];
