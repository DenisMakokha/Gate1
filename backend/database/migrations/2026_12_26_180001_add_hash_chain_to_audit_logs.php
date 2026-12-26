<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Database\Schema\Blueprint;

return new class extends Migration
{
    /**
     * Makes the audit log tamper-evident.
     *
     * Every new entry stores the hash of the entry before it and a hash of its
     * own contents, so a changed or removed entry breaks the chain. A database
     * trigger refuses any change or removal outright.
     *
     * Entries written before this migration have no hash; the chain starts at
     * the first entry written after it.
     *
     * Consequence: a user who has audit entries cannot be erased from the
     * database (the reference would have to be blanked). Accounts are switched
     * off or archived instead, which is how the application already works.
     */
    public function up(): void
    {
        Schema::table('audit_logs', function (Blueprint $table) {
            $table->char('prev_hash', 64)->nullable()->after('device_id');
            $table->char('entry_hash', 64)->nullable()->after('prev_hash');
            $table->index('entry_hash');
        });

        DB::statement(<<<'SQL'
            CREATE OR REPLACE FUNCTION audit_logs_reject_change() RETURNS trigger AS $$
            BEGIN
                RAISE EXCEPTION 'audit_logs is append-only: % is not allowed on this table', TG_OP;
            END;
            $$ LANGUAGE plpgsql
            SQL);

        DB::statement('CREATE TRIGGER audit_logs_reject_row_change BEFORE UPDATE OR DELETE ON audit_logs FOR EACH ROW EXECUTE FUNCTION audit_logs_reject_change()');
        DB::statement('CREATE TRIGGER audit_logs_reject_truncate BEFORE TRUNCATE ON audit_logs FOR EACH STATEMENT EXECUTE FUNCTION audit_logs_reject_change()');
    }

    public function down(): void
    {
        DB::statement('DROP TRIGGER IF EXISTS audit_logs_reject_row_change ON audit_logs');
        DB::statement('DROP TRIGGER IF EXISTS audit_logs_reject_truncate ON audit_logs');
        DB::statement('DROP FUNCTION IF EXISTS audit_logs_reject_change()');

        Schema::table('audit_logs', function (Blueprint $table) {
            $table->dropIndex(['entry_hash']);
            $table->dropColumn(['prev_hash', 'entry_hash']);
        });
    }
};
