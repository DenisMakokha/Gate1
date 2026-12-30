import issues from '../../messages/issues';
import { words } from '../../messages';

const say = words(issues);

/** What a word is for a type, a severity or a standing the words may not know; the server's own name stands in then */
export const wordOf = (path, fallback) => { const word = say(path); return word.includes('.') ? fallback : word; };

/** Red for critical and for escalated, amber for high and for open, blue for the rest in hand, green when resolved */
const SEVERITY_TONE = { critical: 'danger', high: 'warning', medium: 'primary', low: 'neutral' };
const STANDING_TONE = { open: 'warning', acknowledged: 'primary', in_progress: 'primary', escalated: 'danger', resolved: 'success', closed: 'neutral' };

export const severityTone = (severity) => SEVERITY_TONE[severity] ?? 'neutral';
export const standingTone = (status) => STANDING_TONE[status] ?? 'neutral';

/** What a page catches is the server's answer itself, its status riding along out of sight */
export const refusalOf = (error, fallback) => (error?.status != null ? error.message || error.error || fallback : fallback);

export { say };
