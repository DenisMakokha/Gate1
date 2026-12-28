<?php

namespace App\Providers;

use Egulias\EmailValidator\EmailValidator;
use Egulias\EmailValidator\Validation\RFCValidation;
use Illuminate\Support\Facades\Validator;
use Illuminate\Support\ServiceProvider;

class AppServiceProvider extends ServiceProvider
{
    /** The longest address the rule takes: the length every mail system is held to carry */
    private const EMAIL_MAX_BYTES = 254;

    public function register(): void
    {
        //
    }

    public function boot(): void
    {
        // The framework's email rule in use (Laravel 10) lets a line break through
        // (GHSA-5vg9-5847-vvmq, fixed in Laravel 12 only), and a break in an address can add to a
        // mail sent to it what nobody wrote (docs/upgrade/06, S-20). Every address is checked with
        // this rule instead: the same address check, with no line break and a length.
        Validator::extend('clean_email', function (string $attribute, mixed $value): bool {
            return is_string($value)
                && strlen($value) <= self::EMAIL_MAX_BYTES
                && ! preg_match('/[\r\n]/', $value)
                && (new EmailValidator)->isValid($value, new RFCValidation());
        }, 'The :attribute must be a valid email address.');
    }
}
