import settings from '../../messages/settings';
import { words } from '../../messages';

const say = words(settings);

/** What a page catches is the server's answer itself, its status riding along out of sight */
const statusOf = (error) => error?.status;
export const refusalOf = (error, fallback) => (statusOf(error) != null ? error.message || error.error || fallback : fallback);
export const fieldError = (error, field) => (statusOf(error) === 422 ? error.errors?.[field]?.[0] ?? null : null);

export { say };
