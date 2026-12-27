// Everything the kit itself says (docs/upgrade/08-design-system-and-ux.md, section 6).
// Pages keep their own words in their own file under messages/, never inside a component.
export default {
  kit: {
    loading: 'Loading…',
    close: 'Close',
    dismiss: 'Dismiss',
    previous: 'Previous',
    next: 'Next',
    page: 'Page {page} of {pages}',
    of: '{value} of {max}',
    percent: '{value} %',
  },
  time: {
    justNow: 'just now',
    secondsAgo: '{count} s ago',
    minutesAgo: '{count} min ago',
    hoursAgo: '{count} h ago',
    inSeconds: 'in {count} s',
    inMinutes: 'in {count} min',
    inHours: 'in {count} h',
  },
};
