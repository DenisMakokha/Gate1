// The agent's window is built on the dashboard's kit (web-dashboard/src/ui), so it reads the
// same theme from the same tokens. What differs is where the classes are looked for, and that
// the agent keeps its own stylesheet: Tailwind's reset is left out (kit.css says what the kit
// needs, only where the kit is used), and the `container` plugin is off because the agent's
// stylesheet has a class of that name.
import base from '../../web-dashboard/tailwind.config.js';

export default {
  ...base,
  content: ['./index.html', './src/**/*.{ts,tsx}', '../../web-dashboard/src/ui/**/*.{js,jsx}'],
  corePlugins: { ...(base.corePlugins || {}), preflight: false, container: false },
};
