# Zubra UI

Accessible web components you copy into any project: plain HTML, React, Vue, Svelte, Angular, or anything else that renders HTML. Install them with the shadcn CLI you may already use, theme them with shadcn/ui's CSS variables, and own the code.

```sh
npx shadcn add https://zubra-js.github.io/zubra-ui/r/toggle-switch.json
```

That's the whole setup:
- **No `components.json`, no Tailwind, no React required.** These are shadcn's "universal" registry items.
- **The CLI writes three things:** `src/components/zubra/toggle-switch.js`, the theme (`src/components/zubra/theme.css`), and `@zubra/runtime` in your dependencies.
- **Use it:**

```js
import './components/zubra/theme.css';
import './components/zubra/toggle-switch.js';
```

```html
<toggle-switch label="Email me" name="email"></toggle-switch>
```

It's a standard custom element:
- in React 19, `<toggle-switch onvaluechange={…}>` in JSX;
- in Vue, Svelte and Angular, the same tag;
- in a `<form>`, it submits like an input.

**One file, no dependencies.** Most components also come as a plain custom element that needs nothing installed and no build step:

```sh
npx shadcn add https://zubra-js.github.io/zubra-ui/r/element/toggle-switch.json
```

It writes the same file, compiled with Zubra's `--emit element`, and adds no dependencies; load it with a `<script type="module">`.

**No build at all.** The site serves the same plain elements for a script tag, so a page with no bundler and nothing installed can use them:

```html
<link rel="stylesheet" href="https://zubra-js.github.io/zubra-ui/themes/default.css">
<script type="module" src="https://zubra-js.github.io/zubra-ui/cdn/toggle-switch.js"></script>
```

A block's file loads the components it's made of; tab-list and dropdown-menu load the small runtime piece they use from the site too. On a page with one to three components it's the smaller choice (about 5–7 KB gzipped each); past that, the shared runtime is. flip-card (shadow DOM) and combo-box (Zag) are runtime-only.

**By name instead of URL.** In a project that has a `components.json`, add Zubra UI's registries once and install by name: `@zubra/<name>` for the compiled component, `@zubra-element/<name>` for the one-file element, `@zubra-src/<name>` for the `.zb` source. The site publishes them, ready to paste, at `r/registries.json`.

```json
"registries": {
  "@zubra": "https://zubra-js.github.io/zubra-ui/r/{name}.json",
  "@zubra-element": "https://zubra-js.github.io/zubra-ui/r/element/{name}.json",
  "@zubra-src": "https://zubra-js.github.io/zubra-ui/r/src/{name}.json"
}
```

```sh
npx shadcn add @zubra/toggle-switch @zubra/page-header
```

## Why

Web components are the platform's own component model, and they work everywhere. What's missing is an ecosystem as easy as shadcn/ui: good components you can take, read and change. Zubra UI is that, for web components.

The components are written in [Zubra](https://github.com/zubra-js/zubra), which compiles HTML-first `.zb` files into custom elements. You don't need Zubra to use them. If you want to edit the source, install the `.zb` file instead:

```sh
npx shadcn add https://zubra-js.github.io/zubra-ui/r/src/toggle-switch.json   # writes src/components/toggle-switch.zb
```

## Theming

The theme is shadcn/ui's variables, with the same names and the same default values:
- `--primary`, `--foreground`, `--muted-foreground`, `--border`, `--card`, `--accent`, `--destructive`, `--radius` and the rest;
- light by default, and dark with `class="dark"` on `<html>`;
- `themes/system.css` follows the system's light or dark setting instead.

So:
- **In a shadcn/ui app,** the components already match: skip `theme.css`, or keep yours.
- **Any shadcn theme works,** including those from theme generators. Replace the variables and every component follows, including the ones with a shadow root, because CSS variables inherit into it.

**Themes with character, on a whole page or one section.** A theme here is more than a colour: it sets the colours for light and dark, the fonts, the corners (everything rounds from `--radius`) and the motion (`--duration-fast`, `--duration-normal`, `--duration-slow`, `--ease-out`). Five come with it: Zinc (shadcn's default), Paper, Terminal, Candy and Midnight. Each applies wherever `data-theme` is set, so one page can hold several:

```sh
npx shadcn add https://zubra-js.github.io/zubra-ui/r/themes/paper.json
```

```html
<html data-theme="paper">           <!-- the whole page -->
<section data-theme="terminal">     <!-- or just this part -->
```

A theme is a JSON file in `themes/sets/` that `extends` another and lists only what differs; the build compiles it to scoped CSS. The site's Themes page shows each one on the same small app, and has an editor that makes your own and gives you its JSON and CSS.

**Design your own.** The site's **theme studio** builds a theme on real components: every colour for light and dark (with dark made from light if you like), fonts, corners and motion, with contrast checked against WCAG AA as you go. Copy it as a theme file or CSS, share it as a link, or use it on the site.

**Put a page together.** The **page composer** adds components and sections to a page, arranges them (drag, or the keyboard), edits their text and settings, and previews the page in any theme at desktop, tablet and phone widths. It exports a page that runs as it is (script tags, nothing to install), React or Vue, and the install commands for everything on it.

**Motion:** every component that moves takes its timing and easing from the theme (`--duration-*`, `--ease-out`, `--ease-spring`, `--ease-bounce`), and stops moving for visitors who have asked their system for less motion. Dialogs, sheets, menus, popovers and tooltips animate in and out with the platform's own transitions (`@starting-style`, `transition-behavior: allow-discrete`), accordions grow open, toasts slide out while the rest close the gap (Zubra's `animate`), and the Motion components (reveal on scroll, number ticker, word rotate, marquee, shine border, spotlight and tilt cards, typing text, shimmer button) are there for pages that want more.

## The components

96, each tested for its roles, accessible names and keyboard behaviour. They include:
- form controls: toggle switch, star rating, choice cards, colour swatches, money input, quantity stepper, tag input, date range, segmented control;
- widgets: tabs, dropdown menu, combobox (with Zag.js), tooltip, accordion, modal dialog, flip card, step indicator;
- display: line, donut and spark line charts, progress ring, streak grid, an image gallery with a lightbox, and a masonry grid;
- layout: stack, cluster, sidebar and auto grid, which adapt to their space with no media queries;
- app pieces: chat message, message composer, kanban column.
- application controls: menu bar, context menu, toolbar, tree view, split panel, alert dialog, sortable list, carousel, colour picker, and password, search and time fields;
- motion: reveal on scroll, number ticker, word rotate, marquee strip, shine border, spotlight card, tilt card, typing text, shimmer button;
- blocks, which are components made of components: sign in, settings, pricing, and a dashboard shell. `npx shadcn add` on a block brings the components it uses.

`dist/r/registry.json` lists them all. The `legacy/` folder holds the original wcl, which these replace.

## Photos: zubra-imager

`imager/` is a separate package, `zubra-imager`, for the image gallery. It turns a folder of photos into web-ready images and a `gallery.json`:

```sh
npx zubra-imager photos/          # writes gallery/: AVIF, WebP and JPEG at 480, 960 and 1600px, and gallery.json
```

```html
<image-gallery src="gallery/gallery.json"></image-gallery>
```

- It turns each photo upright and strips its metadata, so no location or camera details are published.
- Alt text comes from `alt.json` beside the photos, then the photo's own description, then its file name.
- Each photo gets a tiny blurred placeholder, and unchanged photos are skipped next time.

## Developing

```sh
npm install
npm run build     # dist/: compiled components, plain elements, registry items, themes (and scoped themes from themes/sets/)
npm run serve     # http://127.0.0.1:4174/r/registry.json
npm run og        # site/assets/og.png, the social card, from dist/og/ (build first, and again after)
npm test          # builds, then installs components with the real shadcn CLI into fresh projects
```

- **The tests:**
  - `npx shadcn add` into throwaway plain-HTML and React projects;
  - every page in Chromium, including contrast, axe, and phone widths;
  - every page's code built into React, Vue, Svelte, Angular and HTML apps;
  - each component's edge cases;
  - zubra-imager on photos made in the test.
- **`npm run test:element`** runs the component, site, snippet, slot and motion tests again with every component swapped for its plain element. CI runs both.
- **`ZUBRA_UI_URL`** (or `--base-url`) sets the URL the registry items point at. The Pages workflow sets it to the published site.

ISC licence. By Mikey Nichols.
