<?php

namespace Tests\Unit\Models;

use App\Models\CameraSession;
use Tests\TestCase;

class CameraSessionProgressTest extends TestCase
{
    public function test_progress_is_the_share_of_files_copied(): void
    {
        $session = new CameraSession(['files_detected' => 10, 'files_copied' => 5]);

        $this->assertSame(50.0, $session->copy_progress);
    }

    public function test_progress_is_rounded_to_two_decimals(): void
    {
        $session = new CameraSession(['files_detected' => 7, 'files_copied' => 3]);

        $this->assertSame(42.86, $session->copy_progress);
    }

    public function test_a_session_with_nothing_left_to_copy_is_complete(): void
    {
        $session = new CameraSession(['files_detected' => 0, 'files_copied' => 0, 'files_pending' => 0]);

        $this->assertSame(100.0, $session->copy_progress);
        $this->assertTrue($session->isComplete());
    }

    public function test_a_session_with_files_still_to_copy_is_not_complete(): void
    {
        $session = new CameraSession(['files_detected' => 10, 'files_copied' => 5, 'files_pending' => 5]);

        $this->assertFalse($session->isComplete());
    }
}
