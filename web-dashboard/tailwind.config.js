/**
 * @type {import('tailwindcss').Config}
 *
 * The look comes from one file, design/tokens.json (docs/upgrade/08-design-system-and-ux.md,
 * section 4): its colours, type sizes, radii, shadow and motion are theme names here
 * (ink, canvas, surface, line, primary, success, warning, danger, highlight; text-display,
 * text-title, text-body, text-label, text-caption; rounded-control, rounded-card, rounded-pill;
 * shadow-dialog; duration-press, duration-panel). Tailwind's own names stay until every page
 * has been rebuilt on the kit in src/ui; a page takes nothing from them again.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Under Vite's test runner the module's URL is not a file; the folder of this project is then the working folder
const here = import.meta.url.startsWith('file:') ? dirname(fileURLToPath(import.meta.url)) : process.cwd();

// The tokens are read from wherever the build keeps them: in a checkout the dashboard is a folder
// of the repository and they are one level up; the server's image receives the dashboard with the
// design folder inside it (backend/Dockerfile).
const tokenFiles = [join(here, '..', 'design', 'tokens.json'), join(here, 'design', 'tokens.json')];
const tokensFile = tokenFiles.find((file) => existsSync(file));

if (!tokensFile) {
  throw new Error(`design/tokens.json was not found beside the dashboard or inside it. Looked in: ${tokenFiles.join(', ')}`);
}

const tokens = JSON.parse(readFileSync(tokensFile, 'utf8'));
const color = tokens.color;

const withSoft = (name) => ({ DEFAULT: color[name], soft: color[`${name}Soft`] });
const type = (name) => {
  const style = tokens.font.styles[name];

  return [`${style.size}px`, { lineHeight: `${style.line}px`, fontWeight: String(style.weight) }];
};

export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        ink: { DEFAULT: color.ink, secondary: color.inkSecondary, muted: color.inkMuted },
        canvas: color.canvas,
        surface: color.surface,
        line: { DEFAULT: color.border, strong: color.borderStrong },
        primary: { DEFAULT: color.primary, hover: color.primaryHover, soft: color.primarySoft },
        success: withSoft('success'),
        warning: withSoft('warning'),
        danger: withSoft('danger'),
        highlight: color.highlight,
      },
      fontFamily: {
        sans: tokens.font.family,
      },
      fontSize: {
        display: type('display'),
        title: type('title'),
        body: type('body'),
        label: type('label'),
        caption: type('caption'),
      },
      borderRadius: {
        control: `${tokens.radius.control}px`,
        card: `${tokens.radius.card}px`,
        pill: `${tokens.radius.pill}px`,
      },
      boxShadow: {
        dialog: tokens.shadow,
      },
      transitionDuration: {
        press: tokens.motion.press,
        panel: tokens.motion.panel,
      },
      keyframes: {
        // A toast arrives from below, once
        'toast-in': {
          from: { opacity: '0', transform: 'translateY(8px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
      },
      animation: {
        'toast-in': `toast-in ${tokens.motion.panel} ease-out`,
      },
    },
  },
  plugins: [],
}
