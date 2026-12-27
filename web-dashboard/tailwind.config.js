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

// The pages built before the kit name Tailwind's own colours (gray, blue, green, red, amber...).
// Those names are kept and filled from the tokens, each a scale of ten steps around a token
// colour, so that every page takes on the new look without being rewritten, and nothing shows
// a colour the design does not have. The steps are mixed in sRGB: 50 to 500 the colour into
// white, 600 the colour itself, 700 to 900 the colour into ink. A test holds every step that is
// used for words to at least the contrast Tailwind's own step had, and 600 and above to 4.5:1.
const toRgb = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
const toHex = (rgb) => `#${rgb.map((value) => Math.round(value).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
const mix = (from, to, amount) => toHex(toRgb(from).map((value, at) => value + (toRgb(to)[at] - value) * amount));

const scale = (base, soft, hover) => ({
  50: soft || mix(base, color.surface, 0.94),
  100: mix(base, color.surface, 0.9),
  200: mix(base, color.surface, 0.78),
  300: mix(base, color.surface, 0.6),
  400: mix(base, color.surface, 0.3),
  500: mix(base, color.surface, 0.12),
  600: base,
  700: hover || mix(base, color.ink, 0.25),
  800: mix(base, color.ink, 0.48),
  900: mix(base, color.ink, 0.7),
});

// The neutrals are the tokens themselves, each step one of them or between two
const neutral = {
  50: color.canvas,
  100: mix(color.canvas, color.border, 0.5),
  200: color.border,
  300: mix(color.border, color.inkMuted, 0.5),
  400: color.inkMuted,
  500: mix(color.inkMuted, color.inkSecondary, 0.55),
  600: color.inkSecondary,
  700: mix(color.inkSecondary, color.ink, 0.45),
  800: mix(color.inkSecondary, color.ink, 0.8),
  900: color.ink,
};

const legacyScales = {
  gray: neutral,
  slate: neutral,
  blue: scale(color.primary, color.primarySoft, color.primaryHover),
  indigo: scale(color.primary, color.primarySoft, color.primaryHover),
  green: scale(color.success, color.successSoft),
  emerald: scale(color.success, color.successSoft),
  red: scale(color.danger, color.dangerSoft),
  rose: scale(color.danger, color.dangerSoft),
  amber: scale(color.warning, color.warningSoft),
  orange: scale(mix(color.danger, color.warning, 0.5)),
  yellow: scale(tokens.legacy.yellow),
};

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
        ...legacyScales,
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
