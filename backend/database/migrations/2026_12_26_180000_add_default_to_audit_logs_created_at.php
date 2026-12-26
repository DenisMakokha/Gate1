<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    /**
     * Rows written without a timestamp (for example by a raw insert) used to
     * fail. The database now supplies the time itself.
     */
    public function up(): void
    {
        DB::statement('ALTER TABLE audit_logs ALTER COLUMN created_at SET DEFAULT now()');
    }

    public function down(): void
    {
        DB::statement('ALTER TABLE audit_logs ALTER COLUMN created_at DROP DEFAULT');
    }
};
