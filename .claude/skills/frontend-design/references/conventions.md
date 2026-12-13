# Conventions

Code conventions for the renderer. This file covers what is specific to this app. The look to match is `prototype/cognivo-prototype.html`; translate its global classes and inline styles into Tailwind utilities and tokens.

## 1. Folder layout

```
src/
  shared/
    contract/                # typed request and response shapes, one file per domain, shared by main and renderer
    ipc-contract.ts          # re-exports contract/, so imports use @shared/ipc-contract
  main/                      # Node: files, database, importer, analysis (not covered here)
  renderer/
    styles/
      primitives.css         # raw palette values (never used in components)
      themes/
        light.css            # semantic tokens for light, in an `@theme static` block
        dark.css             # the same tokens overridden for dark (plain CSS, unlayered)
        index.ts             # the list of themes, read by the preference UI
      tokens.css             # type, spacing, radius, motion, layout (all themes)
      base.css               # body typography, focus, reduced motion (in @layer base)
      index.css              # `@import 'tailwindcss'` plus the files above
    components/ui/           # generic components from components.md (no contract types, no IPC)
    components/domain/       # reusable pieces that know the contract: Money, Figure, CertaintyMark, label pickers
    app/providers/           # app-wide state: ConsentProvider, LeaveGuard
    data/
      ipc.ts                 # the one wrapper around window.api
      useImportRun.ts, useLabels.ts   # hooks shared by several screens
    features/
      overview/
      projects/
      sessions/
      usage/
      prompts/
      skills/
      privacy/
      settings/              # each feature: components/, hooks/, index.ts
    lib/
      format.ts              # every number, money, date, and token formatter
    App.tsx
    main.tsx
```

Rules:

- Import the file you need. Barrels (`index.ts`) are optional in the renderer, not required. Layers point down only (`features/` and `app/` over `components/domain/` over `components/ui/`; `data/` and `lib/` below the components), and lint enforces it.
- Only `data/ipc.ts` touches `window.api`. Features call hooks built on it.
- `shared/` holds types only. It holds no logic that depends on Node or the DOM.

## 2. Naming

- Components: PascalCase files and exports (`SessionTable.tsx`).
- Hooks: `useX.ts` returning typed values.
- Feature folders: lowercase, one word where possible.
- Styling: Tailwind utility classes in the component's JSX. There are no per-component stylesheets.
- Props for variants use a union string, never a boolean per variant (`variant="danger"`, not `isDanger`).

## 3. Styling

- Tailwind v4, configured in CSS (`styles/index.css`, no `tailwind.config`). The semantic tokens are the theme: `--color-*` gives `bg-panel`, `text-ink-muted`, `border-rule`; `--text-*` gives `text-sm`; `--radius-*` gives `rounded-panel`; `--font-*`, `--leading-*` and `--ease-*` work the same way. One spacing step is 4px, so `p-3` is the old `--space-3`. Default Tailwind colours, sizes and radii are cleared, so only tokens exist.
- Tokens with no Tailwind namespace are used as arbitrary values: `min-h-(--control-height)`, `h-(--row-height)`, `max-w-(--measure)`, `duration-(--duration-state)`.
- Narrow windows use `max-narrow:` (width 1000px and below) and `narrow:` (1001px and up).
- Never use a primitive (`--palette-*`), a raw colour, a hex value or a font name in a component. Colours come from the semantic utilities only. Do not copy the prototype's inline `style="..."` values or its raw hex colours; use the `-soft` tint tokens.
- Never put two utilities for the same property on one element and expect the later one to win. Tailwind orders by its own rules, not by class order. Choose between them in code (`selected ? 'border-accent' : 'border-rule'`) and keep a shared base string free of the property that varies.
- Write full class names. `bg-${x}` is invisible to Tailwind; use a lookup object of whole strings (see `SERIES_BG`).
- Variants (`primary`, `selected`) are a `Record` of class strings keyed by the prop, not nested ternaries.
- Global element rules live in `base.css` inside `@layer base`. Anything outside a layer beats every utility.
- Cards use `border border-rule` (the old `--border-card`) and no shadow. Do not add `box-shadow` to a card.
- Theme switching is handled once, in the theme CSS (`styles/themes/`). No component reads the OS preference or uses a media query for colour.
- Style the element itself. Avoid descendant selectors such as `[&_td]:` unless the markup is shared across files and a constant holds the string (see `CONSENT_TABLE`).
- Focus: `base.css` sets one `:focus-visible` outline for the whole app. Never remove the outline without a replacement.

## 4. Data access

- Every call to the main process goes through `data/ipc.ts`. Components never touch `window.api` directly.
- Server-like state (anything the main process owns) uses TanStack Query over the typed bridge. Use query keys as a factory: `['sessions', 'list', filters] as const`.
- Client-only UI state (open panels, selected tab) uses `useState` or `useReducer`. Add Zustand only when two distant components need the same UI state.
- The renderer does not calculate money, health, or limits. If a screen needs a derived number, add it to the analysis output in `main/` and the contract in `shared/`.
- Every response carries its certainty and, where a value is missing, its reason. The renderer maps these straight into `Figure` and `CertaintyMark`.

## 5. Formatting

All formatting goes through `lib/format.ts`. Do not call `toFixed`, `toLocaleString`, or `Intl` from components.

- Null or missing values: return the "Not available" text and the reason. Never return `0`, `$0.00`, or `0%`.
- Money: the currency and price table come from preferences. Show the currency code when it is not the user's default. Confirm the default currency before launch (USD is assumed until confirmed).
- Token counts: thousands separators, with `k` and `M` abbreviations above 10,000 in tables only. Give the full figure in the disclosure.
- Dates and times: the user's time zone from preferences. Relative times ("3 hours ago") only with an absolute time on hover or in a title.
- Percentages: one decimal place in tables, whole numbers in headline figures.
- Estimated money is written `≈ $412` with the `≈` prefix and whole dollars in KPI cards, and `≈ $5.76` with cents for per-session averages and small amounts. The `≈` is added by the formatter, not by the component.
- Durations: `48 min`, `1 h 32 min`. Token counts in tiles use `M` and `k`: `18.4M`.

## 6. Product words

Use these terms exactly. Do not invent synonyms in the interface.

| Term                | Meaning in the interface                                                                       |
| ------------------- | ---------------------------------------------------------------------------------------------- |
| Session             | one continuous Claude Code conversation                                                        |
| Turn                | one Claude response within a session                                                           |
| Project             | a group of sessions, by default one per folder                                                 |
| Health              | Smooth, Mixed, Rough, or Not enough data. Shown as the word with the signal count: "Mixed (2)". A summary of visible facts, never a quality verdict. |
| Rating              | the user's own mark on a session: Good, Okay, Poor, or Not yet rated. Kept separate from health. |
| Sync                | re-reading the Claude Code history. The action is "Sync now"; the status is "Last synced 2 min ago". |
| Outcome signals     | observable signs: tool errors, interruptions, rework, compaction, rejections                   |
| Plan type           | the user's chosen plan (subscription or pay-per-use). The app never guesses it.                |
| Limit window        | the 5-hour and weekly windows, for subscription users                                          |
| API-equivalent cost | an estimate at published pay-per-use prices. For subscribers it is a comparison, not a bill.   |

Certainty labels are the three words in `SKILL.md` section 5, capitalised as written there (Measured, Estimated, Inferred).

## 7. Accessibility

- WCAG 2.1 AA. Check contrast in both themes with the ratios in `tokens.md`.
- Every interactive element is reachable by keyboard in a logical order. The app has a skip link before the rail.
- Use native elements (`button`, `a`, `select`, `input`) before ARIA. Add ARIA only where native semantics cannot express the behaviour.
- Icons used alone have an accessible name. Decorative icons have `aria-hidden="true"`.
- Status updates use a polite live region. Errors use an assertive region only when the user must act now.
- Respect `prefers-reduced-motion` and `prefers-color-scheme`.

## 8. Testing expectations

- Formatting and the `null` rules in `lib/format.ts` have unit tests. They are easy to break, and the "no zero for missing data" rule depends on them.
- Shared components have tests for their keyboard behaviour and for the text and shape of each status. Use Testing Library.
- Any change to a certainty label or to the health words updates the tests in the same change.

## 9. Pre-merge checklist

Run this before calling a UI change done. Every item must be true.

- [ ] The change reuses components from `components.md`. Any new component is registered there.
- [ ] No raw colour, pixel spacing, or font name appears in a component file. Only tokens are used.
- [ ] Every number is formatted by `lib/format.ts`, and every computed figure carries a `CertaintyMark`.
- [ ] A missing value shows "Not available" with a reason, never `0`.
- [ ] Colour is never the only signal: every status has its word, and every certainty tag has its shape.
- [ ] Copy uses sentence case, the product words in section 6, and an action name that matches its toast or dialog.
- [ ] Uppercase and letter-spacing appear only on sidebar group labels. Arrows appear only as `←` on back buttons, `▲`/`▼` on a sorted column header, and `▲`/`▼` beside a percentage for a change against a previous period (always with the number, in ink, never coloured; see `formatChange`). `·` only separates short facts in a meta line.
- [ ] Cards use a border and no shadow. Money that is not a bill starts with `≈` and has an Estimated tag.
- [ ] A day or period with no data is a hatched bar, not a zero bar.
- [ ] The layout works at a narrow window width (the one-column layout at 1000 px and below) with a 16 px gutter and no page-level horizontal scroll.
- [ ] Every interactive element has a visible focus style and works with the keyboard alone.
- [ ] Contrast passes AA in light and dark themes.
- [ ] Reduced motion is respected, and any animation answers an action or shows data arriving.
- [ ] One thing was cut from the screen as a final review.
- [ ] Any new token or shared component is recorded in `tokens.md` or `components.md`.
