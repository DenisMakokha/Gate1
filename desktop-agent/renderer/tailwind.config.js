// The agent's window is built on the dashboard's kit (web-dashboard/src/ui), so it reads the
// same theme from the same tokens. What differs is only where the classes are looked for.
import base from '../../web-dashboard/tailwind.config.js';

export default {
  ...base,
  content: ['./index.html', './src/**/*.{ts,tsx}', '../../web-dashboard/src/ui/**/*.{js,jsx}'],
};
