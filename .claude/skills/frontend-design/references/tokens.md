# Design tokens

The source of truth for values. The values come from `prototype/cognivo-prototype.html`. Tokens are organised in three layers, so a change happens in one place:

1. **Primitives** (`src/renderer/styles/primitives.css`): raw named values, such as `--palette-blue-600`. They are never used directly in components.
2. **Theme files** (`src/renderer/styles/themes/light.css`, `dark.css`): map semantic names onto primitives. Each theme is one file.
3. **Semantic tokens** (`--color-accent`, `--color-panel`): the only names components use.

Changing the accent means changing one primitive. Adding a theme means adding one file and one entry in `themes/index.ts`. Components never change.

Shared, non-colour tokens (type, spacing, radius, motion, layout) live in `src/renderer/styles/tokens.css` and apply to every theme.

The prototype names its tokens `--bg`, `--surface`, `--ink`, `--line`, `--accent`, `--s1` and so on. The table below maps them to the semantic names used in the app.

| Prototype      | App token                  |
| -------------- | -------------------------- |
| `--bg`         | `--color-page`             |
| `--surface`    | `--color-panel`            |
| `--ink`        | `--color-ink`              |
| `--muted`      | `--color-ink-muted`        |
| `--line`       | `--color-rule`             |
| `--accent`     | `--color-accent`           |
| `--accent-ink` | `--color-accent-strong`    |
| `--accent-soft`| `--color-accent-soft`      |
| `--smooth`     | `--color-ok`               |
| `--mixed`      | `--color-warn`             |
| `--rough`      | `--color-bad`              |
| `--na`         | `--color-ink-muted`        |
| `--side*`      | `--color-rail*`            |
| `--s1`..`--s4` | `--color-series-1`..`-4`   |

`--color-accent-ink` keeps its meaning: the text colour on a filled accent button (white in light mode).

## Primitives

```css
/* src/renderer/styles/primitives.css
   Raw values only. Components must not use these names; use semantic tokens. */

:root {
  /* neutrals, light */
  --palette-white: #ffffff;
  --palette-gray-50: #f6f7f9; /* page */
  --palette-gray-200: #e2e5ea; /* rules */
  --palette-gray-500: #818a9a; /* control borders, 3:1 on white and on the page */
  --palette-slate-600: #5b6474; /* muted text */
  --palette-navy-900: #1d2330; /* ink and the sidebar */

  /* neutrals, dark */
  --palette-navy-1000: #0d1017; /* sidebar, dark */
  --palette-navy-950: #12161f; /* page, dark */
  --palette-navy-900-dark: #1a202c; /* panel, dark */
  --palette-navy-700: #2d3547; /* rules, dark */
  --palette-gray-500-dark: #6b7588; /* control borders, dark */
  --palette-gray-400: #9aa3b2; /* muted text, dark */
  --palette-gray-100: #e8ebf1; /* ink, dark */

  /* accent */
  --palette-blue-600: #2f5bd3;
  --palette-blue-800: #1d3f9e;
  --palette-blue-100: #e7edfc;
  --palette-blue-300: #7b9cf0;
  --palette-blue-200: #b9c9f7;
  --palette-blue-900-soft: #253253;

  /* status */
  --palette-green-700: #1f7a4d;
  --palette-green-300: #5fd39a;
  --palette-amber-700: #8a5a00;
  --palette-amber-300: #f0c05a;
  --palette-red-700: #b42318;
  --palette-red-300: #ff8a80;

  /* categorical series */
  --palette-teal-600: #0e8f8a;
  --palette-teal-300: #4cc7c0;
  --palette-orange-600: #c4730a;
  --palette-orange-300: #f0a64a;
  --palette-purple-600: #7a3fb0;
  --palette-purple-300: #c39af0;

  /* sidebar, light theme (the sidebar is dark in both themes) */
  --palette-rail-ink: #d7dce5;
  --palette-rail-hover: #2a3244;
  --palette-rail-current: #33405a;
  --palette-rail-label: #8b95a7;
}
```

Legacy aliases: none remain except `--color-canvas`, kept for compatibility; do not use it in new code.

Naming note: dark-theme primitives that share a name with a light one carry a `-dark` suffix or a different step number, so one name never means two values.

## Theme: light

```css
/* src/renderer/styles/themes/light.css */

:root,
:root[data-theme='light'] {
  color-scheme: light;

  --color-page: var(--palette-gray-50); /* content background cards sit on */
  --color-panel: var(--palette-white); /* cards, tables' containers, inputs, dialogs */
  --color-ink: var(--palette-navy-900); /* primary text */
  --color-ink-muted: var(--palette-slate-600); /* secondary text, captions, table headers */
  --color-rule: var(--palette-gray-200); /* card borders and dividers (decorative) */
  --color-control-border: var(--palette-gray-500); /* inputs, checkboxes (3:1 minimum) */
  --color-accent: var(--palette-blue-600); /* links, primary actions, focus */
  --color-accent-ink: var(--palette-white); /* text on a filled accent */
  --color-accent-strong: var(--palette-blue-800); /* text on accent-soft (selected chips) */
  --color-accent-soft: var(--palette-blue-100); /* selected chip, note, row hover */
  --color-focus: var(--color-accent);
  --color-ok: var(--palette-green-700); /* Smooth, Measured */
  --color-warn: var(--palette-amber-700); /* Mixed, Estimate */
  --color-bad: var(--palette-red-700); /* Rough, errors, danger */

  /* sidebar */
  --color-rail: var(--palette-navy-900);
  --color-rail-ink: var(--palette-rail-ink);
  --color-rail-label: var(--palette-rail-label);
  --color-rail-hover: var(--palette-rail-hover);
  --color-rail-current: var(--palette-rail-current);
  --color-rail-brand: var(--palette-white);

  /* tooltips: dark overlay in both themes (no dark override) */
  --color-tooltip: var(--palette-navy-1000);
  --color-tooltip-ink: var(--palette-white);

  /* categorical series: models and token types */
  --color-series-1: var(--palette-blue-600);
  --color-series-2: var(--palette-teal-600);
  --color-series-3: var(--palette-orange-600);
  --color-series-4: var(--palette-purple-600);

  /* tints for pills, flags, and notes: a background and the text that goes on it */
  --color-ok-soft: #dff5ea;
  --color-on-ok-soft: #145c39;
  --color-warn-soft: #fff4e0;
  --color-on-warn-soft: #7a4b00;
  --color-bad-soft: #fdecea;
  --color-on-bad-soft: #912018;
  --color-neutral-soft: #eef0f4;
  --color-on-neutral-soft: #37404f;
  --color-violet-soft: #efe7fb;
  --color-on-violet-soft: #5b2e8a;
  --color-sky-soft: #e6f1fb;
  --color-on-sky-soft: #1b4f7a;

  --shadow-overlay: 0 8px 24px rgba(29, 35, 48, 0.16);
}
```

## Theme: dark

```css
/* src/renderer/styles/themes/dark.css */

:root[data-theme='dark'] {
  color-scheme: dark;

  --color-page: var(--palette-navy-950);
  --color-panel: var(--palette-navy-900-dark);
  --color-ink: var(--palette-gray-100);
  --color-ink-muted: var(--palette-gray-400);
  --color-rule: var(--palette-navy-700);
  --color-control-border: var(--palette-gray-500-dark);
  --color-accent: var(--palette-blue-300);
  --color-accent-ink: var(--palette-navy-950);
  --color-accent-strong: var(--palette-blue-200);
  --color-accent-soft: var(--palette-blue-900-soft);
  --color-focus: var(--color-accent);
  --color-ok: var(--palette-green-300);
  --color-warn: var(--palette-amber-300);
  --color-bad: var(--palette-red-300);

  --color-rail: var(--palette-navy-1000);
  --color-rail-ink: #c5ccd8;
  --color-rail-label: var(--palette-rail-label);
  --color-rail-hover: #1e2431;
  --color-rail-current: #2b3446;
  --color-rail-brand: var(--palette-white);

  --color-series-1: var(--palette-blue-300);
  --color-series-2: var(--palette-teal-300);
  --color-series-3: var(--palette-orange-300);
  --color-series-4: var(--palette-purple-300);

  /* The prototype does not define dark tints. These are proposed and must be contrast-checked. */
  --color-ok-soft: #1d3a2b;
  --color-on-ok-soft: #9be6bf;
  --color-warn-soft: #3d2f10;
  --color-on-warn-soft: #f0c05a;
  --color-bad-soft: #402022;
  --color-on-bad-soft: #ff9d94;
  --color-neutral-soft: #2a3244;
  --color-on-neutral-soft: #c5ccd8;
  --color-violet-soft: #33284a;
  --color-on-violet-soft: #d3b5f5;
  --color-sky-soft: #1f3350;
  --color-on-sky-soft: #9cc3ea;

  --shadow-overlay: 0 8px 24px rgba(0, 0, 0, 0.5);
}
```

Theme selection: `theme.ts` resolves the user's preference (`system`, `light`, or `dark`) into a concrete value and sets `data-theme` on `<html>`. The CSS therefore only needs the attribute, with no media query. `system` is resolved with `matchMedia('(prefers-color-scheme: dark)')` and re-applied when it changes. The `:root` default in `light.css` is the fallback before JavaScript runs. Until `theme.ts` exists, `dark.css` also applies the dark values under `@media (prefers-color-scheme: dark)` when no `data-theme` attribute is set. (The prototype uses a media query plus `data-theme`; the app does it in `theme.ts` only.)

## Layer mapping

The app surfaces map as follows:

- **Rail** (`--color-rail`): the sidebar. It is dark navy in both themes, and darker still in dark mode.
- **Page** (`--color-page`): the content area behind cards. A very light grey in light mode.
- **Panel** (`--color-panel`): cards, table containers, inputs, and dialogs. White in light mode, separated from the page by a 1 px `--color-rule` border. There is no card shadow.

## Contrast

Estimated from the prototype values with the WCAG formula. Re-check with a tool whenever a primitive changes, and before shipping the dark tints.

- Ink and muted text reach at least 5:1 on `--color-page` and `--color-panel`.
- `--color-accent`, `--color-ok`, `--color-warn`, and `--color-bad` reach at least 5:1 as text on `--color-panel` in light mode.
- `--color-control-border` reaches about 3.5:1 on `--color-panel` and about 3.3:1 on `--color-page`. The prototype draws inputs with `--color-rule`, which is too faint for the 3:1 input border rule, so the app uses `--color-control-border` on inputs and selects. Chips and cards keep `--color-rule`.
- `--color-rule` is decorative and needs no contrast target.
- The dark accent, status, and series colours are light tints on dark panels and reach at least 4.5:1.

## Typography

One family. Inter is bundled with `@fontsource/inter` (weights 400, 500, 600, 700, imported in `main.tsx`). Do not load it from Google Fonts or any CDN, because the CSP blocks it.

```css
/* src/renderer/styles/tokens.css */

:root {
  --font-ui: 'Inter', system-ui, -apple-system, sans-serif;
  --font-mono: ui-monospace, SFMono-Regular, Menlo, monospace; /* code, paths, diffs only */

  --text-2xs: 0.6875rem; /* 11 px: tags, flags, sidebar group labels */
  --text-xs: 0.75rem; /* 12 px: captions, hints, table headers, .small */
  --text-sm: 0.8125rem; /* 13 px: chips, notes, turn rows */
  --text-base: 0.875rem; /* 14 px: body, table cells, buttons */
  --text-md: 0.9375rem; /* 15 px: card titles, brand */
  --text-title: 1.125rem; /* dialog titles */
  --text-title: 1.125rem; /* 18 px: dialog titles */
  --text-lg: 1.375rem; /* 22 px: page titles, token tile values */
  --text-kpi: 1.5rem; /* 24 px: KPI figures */

  --leading-ui: 1.45;
  --leading-prose: 1.6;
  --measure: 72ch;
}

body {
  font-family: var(--font-ui);
  font-size: var(--text-base);
  line-height: var(--leading-ui);
  font-variant-numeric: tabular-nums;
  font-weight: 400;
}
```

Roles:

- **Page title** (`h1`): `--text-lg`, weight 700, followed by one muted line of description.
- **Card title** (`h2`): `--text-md`, weight 700, margin below 12 px.
- **Sub-heading** (`h3`): `--text-base`, weight 700.
- **KPI figure**: `--text-kpi`, weight 700, tabular. Its label above or beside it is `--text-xs` in `--color-ink-muted`.
- **Token tile value**: `--text-lg`, weight 700, tabular.
- **Body and table cell**: `--text-base`, weight 400.
- **Table header**: `--text-xs`, weight 600, `--color-ink-muted`.
- **Caption and meta** (`.small`, `.hint`): `--text-xs`, `--color-ink-muted`.
- **Tag and flag**: `--text-2xs`, weight 600.
- **Sidebar group label**: `--text-2xs`, uppercase, `letter-spacing: 0.06em`, `--color-rail-label`. This is the only place uppercase or letter-spacing is allowed.

Rules:

- Use weights 400, 500, 600, and 700 only.
- Keep `tabular-nums` on for every number, so columns line up.
- Monospace is for code, file paths, raw identifiers, and diff blocks only.

## Spacing

A 4 px base scale. Use these for margin, padding, and gap. No arbitrary pixel values: round the prototype's 6, 10, and 14 px to the nearest step.

```css
:root {
  --space-1: 4px;
  --space-2: 8px;
  --space-3: 12px;
  --space-4: 16px; /* card padding, card gap, and the mobile side gutter */
  --space-5: 20px;
  --space-6: 24px;
  --space-8: 32px;
  --space-12: 48px;
}
```

Use `--space-2` between a label and its value, `--space-4` between cards and inside cards, `--space-3` between controls in a toolbar row, and `--space-6` between a page bar and its content. Content padding is `--space-6` top and `--space-8` sides, with `--space-12` at the bottom.

## Density

Balanced. Table rows are about 40 px tall.

```css
:root {
  --row-padding-y: 10px; /* the one value off the spacing scale, so rows match the prototype */
  --row-padding-x: var(--space-2);
  --control-height: 36px; /* buttons, inputs */
}
```

Density is adjusted only through these tokens, never by changing a component.

## Radius

Radius encodes the kind of element. Tables sit square inside their card, so the card's corners are the only visible rounding around a table.

```css
:root {
  --radius-none: 0; /* tables and anything flush inside a card */
  --radius-panel: 10px; /* cards, token tiles, radio cards */
  --radius-control: 8px; /* buttons, inputs, selects, sidebar buttons, diff blocks */
  --radius-small: 6px; /* notes, progress bars, bar caps (3 px on bars) */
  --radius-pill: 999px; /* chips, tags, status pills, switches */
  --radius-overlay: 12px; /* dialogs and menus */
}
```

## Borders, elevation and focus

Cards are separated by a 1 px `--color-rule` border and no shadow. The only shadow is `--shadow-overlay`, for dialogs, menus, and toasts.

```css
:root {
  --border-card: 1px solid var(--color-rule);
  --focus-ring: 3px solid var(--color-focus);
  --focus-offset: 2px;
}
```

Use `--focus-ring` on every interactive element with `:focus-visible`. A clickable table row uses `outline-offset: -3px` so the ring stays inside the row. Never remove the outline without replacing it.

## Motion

```css
:root {
  --ease-standard: cubic-bezier(0.2, 0, 0, 1);
  --duration-state: 120ms; /* hover, expand, toggle */
  --duration-data: 400ms; /* bar and segment width changes */
  --duration-spin: 900ms; /* sync icon, linear, infinite while busy */
}

@media (prefers-reduced-motion: reduce) {
  :root {
    --duration-state: 0ms;
    --duration-data: 0ms;
  }
  /* the sync spinner is switched off, not just shortened */
}
```

## Layout

```css
:root {
  --rail-width: 224px;
  --content-max: 1200px;
  --gutter: var(--space-4); /* 16 px side gutter at narrow-window width */
  --dialog-width: 35rem; /* default dialog; rem so it scales with text size */
  --dialog-width-wide: 45rem; /* dialogs holding a table or form (`Modal size="wide"`) */
  --dialog-width-xwide: 56rem; /* two-pane dialogs (`Modal size="xwide"`) */
  --breakpoint-narrow: 1000px;
}
```

The sidebar is sticky, full height, and scrolls on its own. At 1000 px and below the shell is one column, the sidebar becomes static and sits above the content, and the content padding is `--space-5` top and `--gutter` at the sides. The page never scrolls horizontally. Wide tables scroll inside their own card.

Grid helpers, all with a `--space-4` gap:

- **Four-up** (`g4`): four equal columns for KPI cards and token tiles. Two columns at the narrow breakpoint.
- **Two-to-one** (`g3`): `2fr 1fr`. One column at the narrow breakpoint.
- **Even pair** (`g2`): `1fr 1fr`. One column at the narrow breakpoint.

## Charts

- Up to four series per chart. Series colours come from `--color-series-1` to `--color-series-4`: blue, teal, amber, purple. They are used for models and token types, and the same model or token type keeps the same series colour on every page.
- Colour is reinforced by a direct label or a swatch with the name on each series. Anything above four series goes to a table.
- A single-series bar chart uses `--color-accent` at 0.85 opacity, bars with a 3 px top radius, a 2 px minimum height, and a 1 px `--color-rule` baseline. The date axis below it is `--text-2xs` in `--color-ink-muted`.
- A period with no imported data is a hatched bar (`repeating-linear-gradient` at 45 degrees in `--color-rule`), never a zero-height bar. A caption says why.
- A stacked share bar is 14 px tall with fully rounded ends and a 2 px gap between segments.
- A progress bar is 8 px, a gauge is 18 px, and both use `--color-accent` on a `--color-rule` track.
- Token tiles have a 3 px top border in the series colour of their token type.

## Certainty tag sizing

```css
:root {
  --mark-size: 0.8em; /* the shape icon scales with the tag text */
  --mark-gap: var(--space-1);
}
```

The tag pill itself: `--text-2xs`, weight 600, padding `1px 7px`, 1 px outline in the tag colour, `--radius-pill`, no wrapping, aligned 1 px above the text baseline.

## Changing a value

- **Change the accent:** edit `--palette-blue-600` (light) and `--palette-blue-300` (dark) in `primitives.css`, plus the matching `blue-800`, `blue-100`, `blue-200`, and `blue-900-soft` steps. Nothing else changes.
- **Change a semantic role:** edit the mapping in the theme file for the affected theme only.
- **Add a theme:** add `themes/<name>.css` with a `:root[data-theme="<name>"]` block, and register it in `themes/index.ts`. The preference UI reads the list from there.
- **Change a non-colour token:** edit `tokens.css` and this file in the same change.

After any change, re-check contrast in every theme, and update `components.md` if a component depends on the value.
