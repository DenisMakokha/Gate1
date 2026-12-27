<?php

/*
 | Settings of Gate 1 itself.
 */

return [

    /*
     | Removing clips from editors' machines on request. This stays off until
     | every clip is covered by a verified copy elsewhere; until then nothing
     | is deleted, and the dashboard says so.
     */
    'media_deletion_enabled' => env('MEDIA_DELETION_ENABLED', false),

    /*
     | Where clips live on the server. Uploads land in their own folder while
     | they arrive and are moved into the masters folder once the server has
     | checked them. The two may be on different volumes.
     */
    'media' => [
        'masters_path' => env('MEDIA_MASTERS_PATH', '/srv/gate1/masters'),
        'landing_path' => env('MEDIA_LANDING_PATH', '/srv/gate1/landing'),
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

];
