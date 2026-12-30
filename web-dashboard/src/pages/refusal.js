/**
 * What a page catches is the server's answer itself, its status riding along out of sight. Until 30
 * December 2026 these three were copied, in three slightly different variants, into fifteen pages.
 */

/** The status the server answered with, when the error is its answer. */
export const statusOf = (error) => error?.status;

/** The server's own words when it refused: its message, else its error word, else the page's words. Never "Network Error". */
export const refusalOf = (error, fallback) => (statusOf(error) != null ? error.message || error.error || fallback : fallback);

/** What the server said about one field when it refused what was typed (422). */
export const fieldError = (error, field) => (statusOf(error) === 422 ? error.errors?.[field]?.[0] ?? null : null);
