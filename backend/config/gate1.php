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

];
