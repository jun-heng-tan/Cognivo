---
name: frontend-design
description: The central frontend design guideline for Claude Usage Intelligence (Electron + React + TypeScript + Vite renderer). Use this whenever you build, change, or review any UI in this project: pages, components, styles, themes, dark mode, colour, typography, spacing, tables, charts, empty or error states, dialogs, or the copy in the interface. It defines the design tokens, the shared components, and the UI conventions that every agent must reuse, so features built separately still look and behave as one app. The visual reference is prototype/cognivo-prototype.html. Also use it when the user asks about consistency, look and feel, or design of the app, even if they never say "design system".
license: Complete terms in LICENSE.txt
---

# Frontend Design: Claude Usage Intelligence

This file is the single source of truth for visual and UI decisions in this project. Several agents may build features in parallel. They stay consistent only if each one reads this guideline first and reuses what already exists.

The visual reference is `prototype/cognivo-prototype.html`. Open it to see the look, the feel, and every page layout. It is a throwaway HTML dummy: copy what it looks like, not how it is written. Its inline `style=""` attributes, raw hex values, global class names, and Google Fonts link do not carry into the app. Where this guideline and the prototype disagree, the prototype's look wins and this guideline is out of date, so update it in the same change.

## 1. Before you build

1. Read this file.
2. Read the reference that matches your task:
   - `references/tokens.md` for colour, type, spacing, radius, motion, and layout values.
   - `references/components.md` for the shared component registry. Check it before creating any component.
   - `references/conventions.md` for folder layout, styling, data access, formatting, copy, and the pre-merge checklist.
3. If `graphify-out/graph.json` exists, run `graphify query "existing component for <what you need>"` as well. It finds shared components and who uses them faster than browsing `components/ui/`, and it catches a component the registry forgot to list.
4. Plan in this order: which existing tokens and components you will use, which new components you need (if any), and a rough wireframe. Then build.
5. If you add a token or a shared component, update the matching reference in the same change.

If the code and this guideline disagree, the code is out of date. Update the guideline or fix the code. Do not quietly do something different.

## 2. Stack and precedence

- Stack: Electron 45, React with TypeScript, Vite, renderer only. The main process owns files, the database, and all analysis.
- The renderer is sandboxed and reaches the main process only through a typed `contextBridge` API. It never reads files and never computes money or health values. It displays what the main process returns.
- The Content Security Policy blocks remote scripts and styles. Fonts and icons are bundled. Nothing loads from a CDN, so Inter comes from `@fontsource`, not Google Fonts.
- This app is a Vite single-page app inside Electron, with no server rendering. Do not use Next.js patterns (App Router, Server Components, Server Actions).

## 3. Subject and design direction

**What it is:** a private instrument that reads a person's own Claude Code usage history and answers three questions: where the usage and money went, whether the limits are close, and whether a session went well. It works offline and has no account.

**Who uses it:** developers on a subscription, freelancers paying per use, and non-technical people who want plain answers. Many users check it occasionally, so it must be readable at a glance.

**Direction: a clean, calm dashboard.** A light grey page, white bordered cards, a dark navy sidebar, one blue interactive colour, and Inter throughout. It is flat: cards are separated by a 1 px border, not by shadows. Colour is used sparingly and always means something: blue for action, green, amber and red for session health, and four categorical colours (blue, teal, amber, purple) for models and token types. The product's distinctive trait is honesty about certainty. Every figure carries a visible tag for how it was known (see section 5).

**Numbers are the content.** Use tabular figures everywhere a number appears. Right-align numbers in tables. KPI figures are 24 px bold, not a separate display face.

## 4. Non-negotiable product rules

These come from the product spec. Breaking them is a bug, not a style choice.

- **Every computed value shows its certainty.** Render every figure through `<Figure>` or `<CertaintyMark>`. Never show a number that has no tag.
- **No data is not zero.** When a value is unavailable, show "Not available" and the reason. Never show `0`, `$0.00`, or an empty bar in its place. In a bar chart, a day with no imported data is a dashed hatched bar, not a zero-height bar.
- **Withhold thin data.** When a pattern, comparison, or forecast lacks enough data, show the "Not enough data" state (`<ThinDataNotice>`). Say what is needed.
- **Colour is never the only signal.** Every status carries its word. Certainty tags also carry a shape.
- **Estimates look like estimates.** Money that is not a bill is prefixed with `≈` and tagged Estimated.
- **Plain language.** Use the product's words from `conventions.md` section 6 and avoid technical jargon in the interface.
- **Keyboard and screen reader.** Target WCAG 2.1 AA. Every action works from the keyboard, focus is always visible, and the reduced-motion setting is respected.

## 5. Certainty tags

The three labels are fixed and match `CertaintyLabel` in `shared/contract/common.ts`. Use these exact words, capitalised as written, in every surface:

| Label     | Meaning                                                                   | Colour (token)              | Shape inside the tag |
| --------- | ------------------------------------------------------------------------- | --------------------------- | -------------------- |
| Measured  | read directly from the history, including counts of activity             | green (`--color-ok`)        | filled circle        |
| Estimated | calculated by a visible rule, for example cost from token usage at prices | blue (`--color-accent`)     | filled diamond       |
| Inferred  | a best guess                                                              | purple (`--color-series-4`) | dashed ring          |

The tag is a small pill: 11 px, weight 600, a 1 px outline and text in the tag colour, a fully rounded shape, and the shape icon before the word. It sits inline after the label or heading it qualifies. In a `KpiCard` it sits at the top right, opposite the label. When the tag has a rule, the tag is focusable and the rule shows in a tooltip on hover and keyboard focus: a translucent dark overlay (`bg-tooltip/85`, `text-tooltip-ink`) placed above the tag. Never use a click-to-expand disclosure. Tokens and sizes are in `tokens.md`.

## 6. Themes

- Light and dark are both first-class. Both are defined in `tokens.md`.
- The app follows the operating system by default. Preferences can set `system`, `light`, or `dark`. The choice sets `data-theme` on `<html>`.
- Components use semantic tokens only (`--color-ink`, `--color-panel`), never raw hex values or `--palette-*` primitives. A raw hex in a component is a review failure. The prototype's own raw hex values (for example in `.warn`, `.status`, `.flag`) are mapped to tint tokens in `tokens.md`.
- Theme values live in `styles/themes/light.css` and `dark.css`. Changing the accent means changing one primitive in `styles/primitives.css`. Adding a theme means adding a file. See `tokens.md`.
- Both themes must pass the contrast targets listed in `tokens.md`.

## 7. Layout

- An app shell: a fixed dark left sidebar (224 px) and a content column on the grey page, with a maximum width of 1200 px. Prose measure stays at or below 72 characters.
- The sidebar has the brand name, nav buttons in three labelled groups (See, Improve, Setup & control), and a footer line saying the app runs only on this computer and when it last read the history. The current page is marked with `aria-current="page"`.
- Every page starts with a page bar: the `h1` and a one-line muted description on the left, page actions on the right. Overview puts the Sync now button and a "Last synced" status there, and a row of period chips below it.
- Text is left-aligned. Numbers are right-aligned in tables. Do not centre body text.
- The unit of grouping is the **card**: white, 1 px border, 10 px radius, 16 px padding, 16 px gap between cards. A page is a stack of cards and card grids. Rows of KPI cards (4 across) are the standard summary pattern. Pair a wider card with a narrower one with the 2:1 grid.
- Tables sit inside a card. A table that is the whole content of a card removes the card padding and scrolls horizontally inside it.
- Cards are flat. Do not add shadows to cards. Only overlays (dialogs, menus, toasts) get a shadow.
- Do not number items (1, 2) unless the content is a real sequence, such as the first-run steps, which use the stepper.

Overview wireframe (the reference layout for other pages to follow; see the prototype for the full page):

```
+-----------+--------------------------------------------------------+
| Cognivo   | Overview                              [ Sync now ]     |
|           | Where your spend went...             Last synced 2m    |
| SEE       | (7 days) (30 days) (90 days) (All history) (Custom...) |
| Overview  | +--------+ +--------+ +--------+ +--------+            |
| Sessions  | | Spend  | |Sessions| | Error  | | Rated  |  KPI cards |
| Projects  | | Estim. | |Measured| | Measur.| | Measur.|            |
| Usage     | +--------+ +--------+ +--------+ +--------+            |
| IMPROVE   | +----------------------------------------------+      |
| Prompts   | | Spend per day  (bars, dashed = no data)      |      |
| Skills    | +----------------------------------------------+      |
| AI tagging| +---------------------------+ +----------------+      |
| SETUP...  | | Spend by session health   | | Good vs Poor   |      |
| Official  | +---------------------------+ +----------------+      |
| Privacy   | | Spend by project (table) / model / tokens    |      |
| Prefs     | +----------------------------------------------+      |
| Runs only |                                                        |
+-----------+--------------------------------------------------------+
```

Below 1000 px the shell becomes one column with the sidebar stacked on top, the four-column grid becomes two columns, two-column grids become one, and the content padding drops to 16 px.

## 8. Motion

- Motion answers the user's action or shows data arriving. Hover and focus states are instant or 120 ms.
- Bars and stacked segments grow with a 400 ms width transition. The Sync now icon spins while a sync runs, and the button shows `aria-busy`.
- Do not animate sections on scroll, and do not add hover animations to cards.
- Under `prefers-reduced-motion`, all durations are 0 and the spinner stops.

## 9. Copy

- Use sentence case. Use plain verbs. Name each action by what it does: "Save changes", "Delete all data", "Export sessions".
- An action keeps the same name through the flow. If the button says "Delete all data", the confirmation and the toast say the same.
- Errors say what happened and what to do next, in the app's voice. They do not apologise, and they do not say "something went wrong".
- Empty states invite an action: say what the screen will show and how to get it.
- Page titles are one or two plain words ("Overview", "Usage & limits"). The line under them says what the page is for.
- Small typographic marks are allowed where the prototype uses them: `≈` before an estimated amount, `·` between short facts in a meta line, `←` at the start of a back button ("← Back to Sessions"), `…` for an action that opens more choices ("Custom…"), and `+` at the start of a create button ("+ New project"). Do not use arrows on links or buttons otherwise.
- Uppercase is for the sidebar group labels only (see `tokens.md`). Do not use it for headings, buttons, tags, or table headers.

## 10. Anti-template check

These are the common tells of a generated interface. Avoid them here:

- Gradient washes, glowing accents, or a neon-on-black developer theme. The look is flat, light, and blue.
- A hero with a gradient and one big number. Summary figures live in a plain KPI row.
- Shadows on every card. This app uses borders, not shadows, to separate cards.
- Pure `#000` or a tinted near-black used as "black" in the page. Text is `--color-ink`.
- A monospace face for small labels. Monospace is for code, file paths, and identifiers only.
- Decoration that carries no information: icons beside every heading, coloured backgrounds with no meaning, borders inside borders.
- Colour used for emphasis when a word would do. Green, amber, and red are reserved for health and status.

## 11. Restraint and quality floor

Spend colour in the places that carry meaning: certainty tags, session health, and the four series colours. Keep everything else neutral, and cut any decoration that does not carry information. Before you finish, take one element away.

The quality floor applies to every screen, without exception:

- Works at a 16 px side gutter on a narrow window, with no horizontal page scroll.
- Visible keyboard focus on every interactive element (a 3 px accent outline).
- Reduced motion respected.
- Contrast meets AA in both themes.
- Every status has its word, and every certainty tag has its shape, so colour is never alone.
- Every figure has a certainty tag, and every missing value has a reason.

Run the full checklist in `conventions.md` section 9 before you call the work done.
