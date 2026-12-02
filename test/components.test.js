// The components' behaviour at its edges, on the site's live previews: each test is a defect a
// reviewer reproduced (keyboard focus lost, input silently changed, a dialog closing by accident).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';

const root = join(import.meta.dirname, '..');
let site, browser;
before(async () => { site = await serve(join(root, 'dist')); browser = await chromium.launch(); });
after(async () => { await browser?.close(); site?.close(); });

// ZUBRA_UI_EMIT=element runs the same tests on the plain custom elements written by
// `--emit element` (scripts/build.mjs writes dist/elements/): each preview module that has one is swapped for it.
const ELEMENTS = process.env.ZUBRA_UI_EMIT === 'element'
  ? new Set(readdirSync(join(root, 'dist/elements')).filter((file) => file.endsWith('.js')).map((file) => file.slice(0, -3)))
  : new Set();
async function open(name) {
  const page = await browser.newPage();
  const problems = [];
  page.on('pageerror', (error) => problems.push(error.message));
  if (ELEMENTS.size) {
    await page.route(/\/preview\/([\w-]+)\.js$/, (route) => {
      const component = route.request().url().match(/\/preview\/([\w-]+)\.js$/)[1];
      if (!ELEMENTS.has(component)) return route.continue();
      return route.fulfill({ contentType: 'text/javascript', body: readFileSync(join(root, 'dist/elements', `${component}.js`)) });
    });
  }
  await page.goto(`${site.url}/components/${name}/`, { waitUntil: 'networkidle' });
  return { page, problems, element: page.locator(`[data-preview="${name}"] ${name}`) };
}
/** The focused element, through shadow roots, as `tag.class` or `tag[aria-label]`. */
const focused = (page) => page.evaluate(() => {
  let active = document.activeElement;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
  return active ? `${active.localName}${active.getAttribute('aria-label') ? `[${active.getAttribute('aria-label')}]` : ''}${active.className && typeof active.className === 'string' ? `.${active.className.split(' ')[0]}` : ''}` : null;
});
const prop = (element, name) => element.evaluate((el, name) => el[name], name);

test('streak-grid: Tab reaches a day', async () => {
  const { page, problems } = await open('streak-grid');
  const reached = [];
  await page.locator('[data-preview="streak-grid"]').evaluate((stage) => { stage.tabIndex = -1; stage.focus(); });
  await page.keyboard.press('Tab');
  reached.push(await page.evaluate(() => { let a = document.activeElement; while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement; return a?.dataset?.day ?? a?.localName; }));
  assert.match(reached[0], /^\d{4}-\d{2}-\d{2}$/);
  await page.keyboard.press('ArrowUp');
  assert.notEqual(await page.evaluate(() => { let a = document.activeElement; while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement; return a?.dataset?.day; }), reached[0]);
  assert.deepEqual(problems, []);
  await page.close();
});

test('quantity-stepper: focus stays on the button at the limit, and code-set values are clamped', async () => {
  const { page, element, problems } = await open('quantity-stepper');
  await element.locator('.more').focus();
  for (let i = 0; i < 10; i++) await page.keyboard.press('Enter');
  assert.equal(await prop(element, 'value'), 8);
  assert.match(await focused(page), /^button\[More/);
  await element.evaluate((el) => { el.value = 99; });
  assert.equal(await element.locator('output').textContent(), '8');
  await element.evaluate((el) => { el.value = 'abc'; });
  assert.equal(await element.locator('output').textContent(), '1');
  assert.deepEqual(problems, []);
  await page.close();
});

test('tag-input: focus stays in the field at the limit and after removing; a pasted list is several tags', async () => {
  const { page, element, problems } = await open('tag-input');
  const input = element.locator('input');
  for (const tag of ['css', 'html', 'testing', 'performance']) { await input.fill(tag); await input.press('Enter'); }
  assert.equal((await prop(element, 'value')).length, 6);
  await input.focus();
  await page.keyboard.type('extra'); // read-only at the limit: typing does nothing
  await input.press('Enter');
  assert.equal((await prop(element, 'value')).length, 6);
  assert.match(await focused(page), /^input/);
  await input.press('Backspace');
  assert.equal((await prop(element, 'value')).length, 5);
  await element.getByRole('button', { name: 'Remove css' }).press('Enter');
  assert.equal((await prop(element, 'value')).includes('css'), false);
  assert.match(await focused(page), /^input/);

  await element.evaluate((el) => { el.value = []; });
  await input.focus();
  await input.evaluate((field) => {
    const data = new DataTransfer();
    data.setData('text', 'Pies, cakes\ncookies');
    field.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  assert.deepEqual(await prop(element, 'value'), ['pies', 'cakes', 'cookies']);
  // Text left in the field becomes a tag when focus moves on.
  await input.fill('scones');
  await page.locator('h1').click();
  assert.deepEqual(await prop(element, 'value'), ['pies', 'cakes', 'cookies', 'scones']);
  assert.deepEqual(problems, []);
  await page.close();
});

test('message-composer: Escape in the emoji picker puts focus back on its button', async () => {
  const { page, element, problems } = await open('message-composer');
  await element.getByRole('button', { name: 'Insert emoji' }).click();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Escape');
  assert.match(await focused(page), /^button\[Insert emoji/);
  assert.deepEqual(problems, []);
  await page.close();
});

test('tab-list: a panel that arrives later, or changes its tab, is set up like the first ones', async () => {
  const { page, problems, element } = await open('tab-list');
  await element.locator('[role=tabpanel]').first().waitFor({ state: 'attached' });
  /** Each panel as `tab:role:hidden:labelled`, in order. */
  const panels = () => element.evaluate((el) => [...el.querySelectorAll('[data-tab]')].map((p) => `${p.dataset.tab}:${p.getAttribute('role')}:${p.hidden}:${p.getAttribute('aria-labelledby')?.endsWith(`-tab-${p.dataset.tab}`) ?? false}`));
  assert.deepEqual(await panels(), ['profile:tabpanel:false:true', 'billing:tabpanel:true:true', 'team:tabpanel:true:true']);

  // Panels added after the tabs chose: one for another tab, one for the chosen one, one inside a
  // wrapper (as a framework's own element would put it).
  await element.evaluate((el) => {
    el.insertAdjacentHTML('beforeend', '<p data-tab="billing">Late billing</p><p data-tab="profile">Late profile</p><div><section data-tab="team">Wrapped team</section></div>');
  });
  await page.waitForFunction((el) => [...el.querySelectorAll('[data-tab]')].every((p) => p.getAttribute('role') === 'tabpanel'), await element.elementHandle());
  assert.deepEqual(await panels(), ['profile:tabpanel:false:true', 'billing:tabpanel:true:true', 'team:tabpanel:true:true', 'billing:tabpanel:true:true', 'profile:tabpanel:false:true', 'team:tabpanel:true:true']);

  // A panel that changes its tab: the first one becomes Team's (hidden), Billing's first becomes the chosen tab's.
  await element.evaluate((el) => {
    const [first, second] = el.querySelectorAll('[data-tab]');
    first.dataset.tab = 'team';
    second.dataset.tab = 'profile';
  });
  await page.waitForFunction((el) => el.querySelector('[data-tab]').hidden, await element.elementHandle());
  assert.deepEqual((await panels()).slice(0, 2), ['team:tabpanel:true:true', 'profile:tabpanel:false:true']);

  // And choosing a tab still shows each of its panels, old and new.
  await element.locator('[role=tab][data-value=team]').click();
  assert.deepEqual(await panels(), ['team:tabpanel:false:true', 'profile:tabpanel:true:true', 'team:tabpanel:false:true', 'billing:tabpanel:true:true', 'profile:tabpanel:true:true', 'team:tabpanel:false:true']);
  assert.deepEqual(problems, []);
  await page.close();
});

test('tool-tip: the pointer can move from the trigger into the tip', async () => {
  const { page, element, problems } = await open('tool-tip');
  const trigger = element.getByRole('button', { name: 'Save draft' });
  await trigger.hover();
  const tip = element.locator('[role=tooltip]');
  await tip.waitFor({ state: 'visible' });
  await page.waitForTimeout(250); // until it has faded in, where it stays
  const box = await tip.boundingBox();
  const from = await trigger.boundingBox();
  await page.mouse.move(from.x + from.width / 2, from.y + 2);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 8 });
  await page.waitForTimeout(400);
  assert.equal(await tip.isVisible(), true);
  await page.keyboard.press('Escape');
  assert.equal(await tip.evaluate((el) => el.matches(':popover-open')), false, 'closed at once (it fades out as it goes)');
  await tip.waitFor({ state: 'hidden', timeout: 1000 });
  assert.deepEqual(problems, []);
  await page.close();
});

test('modal-dialog: a drag that ends on the backdrop keeps it open; a data-close button closes it', async () => {
  const { page, element, problems } = await open('modal-dialog');
  await page.getByRole('button', { name: 'Delete project…' }).click();
  const text = element.locator('p').first();
  const box = await text.boundingBox();
  await page.mouse.move(box.x + 5, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(5, 5, { steps: 5 });
  await page.mouse.up();
  assert.equal(await prop(element, 'open'), true);
  await page.mouse.click(5, 5);
  assert.equal(await prop(element, 'open'), false);
  await page.getByRole('button', { name: 'Delete project…' }).click();
  await element.getByRole('button', { name: 'Cancel' }).click();
  assert.equal(await prop(element, 'open'), false);
  assert.deepEqual(problems, []);
  await page.close();
});

test('money-input: text that isn\'t an amount is kept with a message, not changed into another number', async () => {
  const { page, element, problems } = await open('money-input');
  const input = element.locator('input');
  for (const [typed, value, message] of [['12 dollars', null, true], ['1e5', null, true], ['9'.repeat(400), null, true], ['$1,234.5', 1234.5, false], ['-50', -50, false]]) {
    await input.fill(typed);
    assert.equal(await prop(element, 'value'), value, typed);
    assert.equal(Boolean((await element.locator('.error').textContent()).trim()), message, typed);
  }
  // -50 is below min 0: invalid, through the form.
  assert.equal(await element.evaluate((el) => el.internals?.validity?.valid ?? el.closest('form')?.checkValidity() ?? !el.matches(':invalid')), false);
  await input.fill('12 dollars');
  await page.locator('h1').click();
  assert.equal(await input.inputValue(), '12 dollars');
  assert.deepEqual(problems, []);
  await page.close();
});

test('date-range: dates in the wrong order say so, and extreme years don\'t break it', async () => {
  const { page, element, problems } = await open('date-range');
  await element.evaluate((el) => { el.value = { start: '2026-12-22', end: '2026-12-18' }; });
  assert.match(await element.locator('.error').textContent(), /Check-out must be after check-in/);
  await element.locator('.start').fill('9999-12-31');
  await element.locator('.start').dispatchEvent('change');
  assert.equal(await element.locator('.nights').textContent(), '—');
  await element.locator('.start').evaluate((input) => { input.value = '2026-03-01'; input.dispatchEvent(new Event('change', { bubbles: true })); });
  await element.locator('.end').evaluate((input) => { input.value = '2026-03-04'; input.dispatchEvent(new Event('change', { bubbles: true })); });
  assert.equal(await element.locator('.nights').textContent(), '3 nights');
  assert.deepEqual(problems, []);
  await page.close();
});

test('kanban-column: a dragged card reports its id on drop', async () => {
  const { page, problems } = await open('kanban-column');
  await page.locator('#card-notes').dragTo(page.locator('#card-theme'));
  await page.waitForFunction(() => document.querySelector('[data-events=kanban-column] output'));
  assert.match(await page.textContent('[data-events=kanban-column]'), /carddrop: \{"id":"card-notes","index":\d\}/);
  assert.deepEqual(problems, []);
  await page.close();
});

// ---- L3: the gallery, masonry and layouts

/** Items' boxes; true when none overlap and each sits a gap below the one above it in its column. */
const packed = (page, selector) => page.$$eval(selector, (items) => {
  const boxes = items.map((item) => item.getBoundingClientRect()).map(({ left, top, bottom, width }) => ({ left: Math.round(left), top, bottom, width }));
  const overlap = boxes.some((a, i) => boxes.some((b, j) => i !== j && a.left === b.left && a.top < b.bottom - 1 && b.top < a.bottom - 1));
  const columns = [...new Set(boxes.map((box) => box.left))].length;
  const gaps = boxes.map((box) => {
    const above = boxes.filter((other) => other.left === box.left && other.bottom <= box.top + 1).sort((a, b) => b.bottom - a.bottom)[0];
    return above ? box.top - above.bottom : null;
  }).filter((gap) => gap !== null);
  return { overlap, columns, count: boxes.length, widestGap: Math.max(0, ...gaps), firstRowInOrder: boxes.slice(0, columns).every((box, i, row) => i === 0 || box.left > row[i - 1].left) };
});

test('image-gallery: the manifest\'s photos, packed in reading order, with sizes and resolved URLs', async () => {
  const { page, element, problems } = await open('image-gallery');
  await element.locator('li').nth(7).waitFor();
  const manifest = await (await page.request.get(`${site.url}/gallery/gallery.json`)).json();
  const images = await element.locator('.grid img').evaluateAll((list) => list.map((img) => ({ alt: img.alt, width: img.getAttribute('width'), height: img.getAttribute('height'), src: img.src, srcset: img.getAttribute('srcset') })));
  assert.deepEqual(images.map((img) => img.alt), manifest.items.map((item) => item.alt), 'DOM order is the manifest\'s order');
  for (const img of images) {
    assert.ok(img.width && img.height, `${img.alt}: width and height, so nothing jumps`);
    assert.match(img.src, /\/gallery\/[\w-]+\.jpg$/, 'relative to the manifest');
    for (const candidate of img.srcset.split(', ')) assert.match(candidate, /^http:\/\/127\.0\.0\.1:\d+\/gallery\/[\w-]+\.webp \d+w$/);
  }
  const blurred = await element.locator('.thumb').evaluateAll((list) => list.map((thumb) => thumb.style.backgroundImage));
  manifest.items.forEach((item, i) => assert.equal(blurred[i], item.placeholder ? `url("${item.placeholder}")` : '', `${item.alt}: its placeholder is behind it`));
  assert.ok(manifest.items.some((item) => item.placeholder), 'the demo manifest has placeholders');
  await page.waitForFunction(() => [...document.querySelectorAll('image-gallery .grid img')].every((img) => img.complete));
  const layout = await packed(page, 'image-gallery .grid > li');
  assert.equal(layout.overlap, false);
  assert.ok(layout.columns >= 2, `${layout.columns} columns`);
  assert.ok(layout.firstRowInOrder, 'the first items run left to right');
  assert.ok(layout.widestGap < 24, `items pack up to the one above (largest gap ${layout.widestGap}px)`);
  assert.deepEqual(problems, []);
  await page.close();
});

test('image-gallery: the lightbox opens on a photo, steps with the arrows, and closes back to it', async () => {
  const { page, element, problems } = await open('image-gallery');
  const thumb = element.locator('.thumb').nth(1);
  await thumb.focus();
  await page.keyboard.press('Enter');
  const count = element.locator('.lightbox .count');
  await count.waitFor();
  assert.equal(await count.textContent(), '2 of 8');
  assert.equal(await prop(element, 'index'), 1);
  assert.match(await element.locator('.lightbox picture source').first().getAttribute('type'), /image\/avif/);
  await page.keyboard.press('ArrowRight');
  assert.equal(await count.textContent(), '3 of 8');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  assert.equal(await count.textContent(), '8 of 8', 'it wraps around');
  await page.keyboard.press('Escape');
  // The dialog's close event comes in a later task: wait for it, not a race.
  await element.evaluate((el) => new Promise((resolve) => { const check = () => (el.index === -1 ? resolve() : setTimeout(check, 10)); check(); }));
  assert.equal(await element.locator('.lightbox').evaluate((dialog) => dialog.open), false);
  assert.equal(await thumb.evaluate((button) => button === document.activeElement), true, 'focus is back on the photo it opened from');
  await element.evaluate((el) => { el.index = 4; });
  await element.getByRole('button', { name: 'Close' }).click();
  assert.equal(await prop(element, 'index'), -1);
  assert.deepEqual(problems, []);
  await page.close();
});

test('image-gallery: a manifest that won\'t load says so', async () => {
  const { page, element } = await open('image-gallery');
  await element.evaluate((el) => { el.src = '../../gallery/missing.json'; });
  await element.locator('.status').waitFor();
  assert.match(await element.locator('.status').textContent(), /Couldn't load the photos/);
  await page.close();
});

test('masonry-grid: items of different heights pack in reading order, and a new one joins in', async () => {
  const { page, element, problems } = await open('masonry-grid');
  let layout = await packed(page, 'masonry-grid article');
  assert.equal(layout.overlap, false);
  assert.ok(layout.columns >= 2 && layout.firstRowInOrder);
  assert.ok(layout.widestGap < 20, `largest gap ${layout.widestGap}px`);
  // Each item keeps its own height from the stylesheet (::slotted), not from script.
  assert.deepEqual(await page.$$eval('masonry-grid article', (items) => [...new Set(items.map((item) => `${getComputedStyle(item).alignSelf} ${item.style.alignSelf || 'no inline style'}`))]), ['start no inline style']);
  await element.evaluate((host) => {
    const note = document.createElement('article');
    note.innerHTML = '<h3>Added later</h3><p>One more line of text, then another, then another to make it tall.</p>';
    host.append(note);
  });
  await page.waitForTimeout(100);
  layout = await packed(page, 'masonry-grid article');
  assert.equal(layout.count, 7);
  assert.equal(layout.overlap, false);
  assert.equal(await page.$eval('masonry-grid article:last-of-type', (item) => getComputedStyle(item).alignSelf), 'start', 'one added later too');
  assert.deepEqual(problems, []);
  await page.close();
});

test('sidebar-layout and auto-grid follow the space they have, with no media queries', async () => {
  for (const [width, beside, columns] of [[1280, true, 4], [360, false, 1]]) {
    const page = await browser.newPage({ viewport: { width, height: 800 } });
    await page.goto(`${site.url}/components/sidebar-layout/`, { waitUntil: 'networkidle' });
    const [side, main] = await page.$$eval('[data-preview] sidebar-layout > div > div', (parts) => parts.map((part) => part.getBoundingClientRect().toJSON()));
    assert.equal(side.right <= main.left, beside, `${width}px: sidebar ${beside ? 'beside' : 'above'} the content`);
    if (!beside) assert.ok(side.bottom <= main.top);
    await page.goto(`${site.url}/components/auto-grid/`, { waitUntil: 'networkidle' });
    const lefts = await page.$$eval('[data-preview] auto-grid .demo-box', (cells) => new Set(cells.map((cell) => Math.round(cell.getBoundingClientRect().left))).size);
    assert.equal(lefts, columns, `${width}px: ${columns} columns`);
    await page.close();
  }
});

test('image-gallery: a photo whose srcset has an unsafe URL doesn\'t get one (Zubra 5.1\'s check)', async () => {
  const { page, element } = await open('image-gallery');
  // Since Zubra 5.17 the production runtime reports nothing; the attribute is simply left off.
  await element.evaluate((el) => {
    el.src = '';
    el.items = [{ src: '/a.jpg', alt: 'Safe', width: 4, height: 3, srcset: '/a-480.webp 480w, /a-960.webp 960w' }, { src: '/b.jpg', alt: 'Unsafe', width: 4, height: 3, srcset: '/b.webp 480w, javascript:alert(1) 960w' }];
  });
  await element.locator('.grid img').nth(1).waitFor({ state: 'attached' });
  const sets = await element.locator('.grid img').evaluateAll((list) => list.map((img) => img.getAttribute('srcset')));
  assert.deepEqual(sets, ['/a-480.webp 480w, /a-960.webp 960w', null]);
  await page.close();
});

// ---- L4: blocks (components made of components)

/** Records an element's events into window.__events as [type, detail]. */
const record = (element, types) => element.evaluate((el, types) => {
  window.__events = [];
  for (const type of types) el.addEventListener(type, (event) => window.__events.push([type, event.detail]));
}, types);
const events = (page) => page.evaluate(() => window.__events);

test('signin-block: submits what was typed, shows the password on request, and announces an error', async () => {
  const { page, element, problems } = await open('signin-block');
  await record(element, ['signin']);
  await element.getByLabel('Email').fill('maya@example.com');
  const password = element.locator('input[name=password]');
  await password.fill('correct horse');
  assert.equal(await element.getByLabel('Password', { exact: true }).getAttribute('name'), 'password', 'the label is the field\'s alone');
  await element.getByRole('button', { name: 'Show password' }).click();
  assert.equal(await password.getAttribute('type'), 'text');
  await element.getByRole('button', { name: 'Hide password' }).click();
  assert.equal(await password.getAttribute('type'), 'password');
  await element.getByRole('switch', { name: 'Keep me signed in' }).click();
  await element.getByRole('button', { name: 'Sign in' }).click();
  assert.deepEqual(await events(page), [['signin', { email: 'maya@example.com', password: 'correct horse', remember: false }]]);
  assert.match(page.url(), /\/components\/signin-block\/$/, 'no action: the page stays');
  await element.evaluate((el) => { el.error = 'That password doesn\'t match.'; el.errorField = 'password'; });
  assert.equal(await element.getByRole('alert').textContent(), 'That password doesn\'t match.');
  assert.equal(await password.getAttribute('aria-invalid'), 'true');
  assert.equal(await element.getByLabel('Email').getAttribute('aria-invalid'), 'false', 'only the field that was wrong');
  await password.fill('another try');
  assert.equal(await password.getAttribute('aria-invalid'), 'false', 'editing it clears the mark');
  await element.evaluate((el) => { el.busy = true; });
  assert.deepEqual(await element.locator('input, .signin-submit').evaluateAll((controls) => controls.map((control) => control.matches(':disabled'))), [true, true, true], 'busy: nothing can be changed or sent');
  assert.equal(await element.locator('form').getAttribute('aria-busy'), 'true');
  assert.equal(await element.locator('toggle-switch').getAttribute('name'), 'remember', 'a posted form includes it');
  assert.deepEqual(problems, []);
  await page.close();
});

test('settings-block: edits flow into value, Save sends it, and delete asks first', async () => {
  const { page, element, problems } = await open('settings-block');
  await record(element, ['save', 'delete']);
  await element.getByLabel('Name').fill('Maya C.');
  await element.getByRole('switch', { name: /Weekly summary/ }).click();
  await element.getByRole('button', { name: 'Dark' }).click();
  const value = await prop(element, 'value');
  assert.deepEqual(value, { name: 'Maya C.', email: 'maya@example.com', notifications: { replies: true, digest: true }, theme: 'dark' });
  await element.getByRole('button', { name: 'Save changes' }).click();
  assert.equal(await element.getByRole('status').textContent(), 'Saved.');
  await element.evaluate((el) => { el.busy = true; });
  assert.equal(await element.getByRole('button', { name: 'Saving…' }).isDisabled(), true);
  await element.evaluate((el) => { el.busy = false; el.status = 'Couldn\'t save: you\'re offline.'; });
  assert.equal(await element.getByRole('status').textContent(), 'Couldn\'t save: you\'re offline.', 'the host says what happened');
  await element.getByRole('button', { name: 'Delete account…' }).click();
  const dialog = element.locator('modal-dialog');
  assert.equal(await prop(dialog, 'open'), true);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  assert.equal(await prop(dialog, 'open'), false);
  await element.getByRole('button', { name: 'Delete account…' }).click();
  await dialog.getByRole('button', { name: 'Delete account', exact: true }).click();
  assert.deepEqual((await events(page)).map(([type]) => type), ['save', 'delete']);
  assert.deepEqual((await events(page))[0][1], value);
  assert.deepEqual(problems, []);
  await page.close();
});

test('pricing-block: yearly prices and savings, and choosing reports the plan and period', async () => {
  const { page, element, problems } = await open('pricing-block');
  await record(element, ['choose', 'periodchange']);
  const team = element.locator('article').nth(1);
  assert.equal(await team.locator('.pricing-amount').textContent(), '$12');
  assert.equal(await element.locator('article').first().locator('.pricing-amount').textContent(), '$0');
  await element.getByRole('button', { name: 'Yearly' }).click();
  assert.equal(await team.locator('.pricing-amount').textContent(), '$10', 'a month, billed yearly');
  assert.equal(await team.locator('.pricing-note').textContent(), '$120 billed yearly, save 17%');
  await team.getByRole('button', { name: 'Choose plan' }).click();
  assert.deepEqual(await events(page), [['periodchange', 'yearly'], ['choose', { plan: 'team', period: 'yearly' }]]);
  // A plan with an href is a link (a checkout page); a long name wraps instead of overflowing.
  await element.evaluate((el) => { el.plans = [{ id: 'x', name: 'Supercalifragilisticexpialidocious'.repeat(2), monthly: 5, href: '/checkout/x', features: ['A'.repeat(80)] }]; });
  assert.equal(await element.getByRole('link', { name: 'Choose plan' }).getAttribute('href'), '/checkout/x');
  const card = await element.locator('article').evaluate((article) => ({ scroll: article.scrollWidth, width: article.clientWidth }));
  assert.ok(card.scroll <= card.width, `nothing overflows the card (${card.scroll} > ${card.width})`);
  // Two blocks on a page: their ids don't collide.
  const ids = await page.evaluate(() => {
    const second = document.createElement('pricing-block');
    second.plans = [{ id: 'x', name: 'Other', monthly: 1 }];
    document.body.append(second);
    return second.updateComplete.then(() => [...document.querySelectorAll('pricing-block article')].map((article) => article.getAttribute('aria-labelledby')));
  });
  assert.equal(new Set(ids).size, ids.length, ids.join(', '));
  assert.deepEqual(problems, []);
  await page.close();
});

test('dashboard-shell: sections switch, the menu reports, and a narrow space folds the sidebar', async () => {
  const { page, element, problems } = await open('dashboard-shell');
  await record(element, ['currentchange', 'menuselect']);
  await element.getByRole('button', { name: 'Events' }).click();
  assert.equal(await element.locator('h1').textContent(), 'Events');
  assert.equal(await element.getByRole('button', { name: 'Events' }).getAttribute('aria-current'), 'page');
  await element.getByRole('button', { name: 'Maya Chen' }).click();
  await element.getByRole('menuitem', { name: 'Sign out' }).click();
  assert.deepEqual(await events(page), [['currentchange', 'events'], ['menuselect', 'signout']]);
  await page.setViewportSize({ width: 390, height: 800 });
  const nav = element.locator('nav');
  const menu = element.getByRole('button', { name: 'Menu' });
  assert.equal(await nav.isVisible(), false, 'folded away in a narrow space');
  await menu.click();
  assert.equal(await nav.isVisible(), true);
  await element.getByRole('button', { name: 'People' }).click();
  assert.equal(await nav.isVisible(), false, 'choosing a section folds it again');
  assert.equal(await element.locator('h1').textContent(), 'People');
  assert.equal(await menu.evaluate((button) => button === document.activeElement), true, 'focus goes back to Menu, not the page');
  await menu.click();
  await element.getByRole('button', { name: 'Events' }).focus();
  await page.keyboard.press('Escape');
  assert.equal(await nav.isVisible(), false, 'Escape folds it');
  assert.equal(await menu.getAttribute('aria-expanded'), 'false');
  assert.equal(await menu.evaluate((button) => button === document.activeElement), true);
  const box = await element.locator('.shell').evaluate((shell) => ({ scroll: shell.scrollWidth, width: shell.clientWidth }));
  assert.ok(box.scroll <= box.width, 'nothing overflows sideways');
  assert.deepEqual(problems, []);
  await page.close();
});

test('the plain elements are the ones under test (with ZUBRA_UI_EMIT=element)', { skip: !ELEMENTS.size }, async () => {
  for (const name of ELEMENTS) {
    const { page, element, problems } = await open(name === 'toggle-switch' ? 'signin-block' : name);
    // Wait for it: on a busy machine a module can still be loading at "network idle".
    const plain = await page.evaluate(async (name) => Object.getPrototypeOf(await customElements.whenDefined(name)) === HTMLElement, name);
    assert.ok(plain, `${name} is the plain element: a class straight on HTMLElement, not on @zubra/runtime's`);
    assert.deepEqual(problems, []);
    void element;
    await page.close();
  }
});

test('dashboard-shell: a long nav scrolls inside the shell, and no nav means no Menu button', async () => {
  const { page, element, problems } = await open('dashboard-shell');
  await element.evaluate((el) => { el.nav = Array.from({ length: 50 }, (_, i) => ({ id: `s${i}`, label: `Section ${i + 1}` })); });
  const sizes = await element.evaluate((el) => ({ shell: el.querySelector('.shell').offsetHeight, nav: el.querySelector('nav').scrollHeight }));
  assert.ok(sizes.shell < 600 && sizes.nav > sizes.shell, `the shell stays its height (${sizes.shell}px) and the nav scrolls`);
  await element.evaluate((el) => { el.nav = []; });
  await page.setViewportSize({ width: 390, height: 800 });
  assert.equal(await element.getByRole('button', { name: 'Menu' }).count(), 0);
  assert.deepEqual(problems, []);
  await page.close();
});

test('blocks keep their look when the page has its own .button, .actions and .brand rules', async () => {
  const { page, element } = await open('settings-block');
  await page.addStyleTag({ content: '.button, .destructive, .primary, .actions, .brand, .badge, .error { background: lime !important; }' });
  const colors = await element.evaluate((el) => [...el.querySelectorAll('button, [class]')].filter((node) => getComputedStyle(node).backgroundColor === 'rgb(0, 255, 0)').map((node) => node.className));
  assert.deepEqual(colors, [], 'no generic class names a host could match');
  await page.close();
});

// Motion: transitions take their timing from the theme's tokens, and every component that moves
// stops moving for a visitor who asked for less motion (checked in the source, then in a browser).
test('every component that animates uses the motion tokens and honours prefers-reduced-motion', async () => {
  const moving = [];
  for (const file of readdirSync(join(root, 'components')).filter((name) => name.endsWith('.zb'))) {
    const style = readFileSync(join(root, 'components', file), 'utf8').match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? '';
    if (!/transition|animation|@keyframes/.test(style)) continue;
    moving.push(file);
    assert.match(style, /@media \(prefers-reduced-motion: reduce\)/, `${file} stops under reduced motion`);
    for (const [rule] of style.matchAll(/transition:[^;}]*/g)) {
      assert.doesNotMatch(rule.replace(/var\([^()]*(\([^()]*\))?[^()]*\)/g, ''), /\d(m?s)\b/, `${file}: "${rule}" takes its duration from a token`);
    }
  }
  assert.ok(moving.length >= 8);
  const page = await browser.newPage({ reducedMotion: 'reduce' });
  await page.goto(`${site.url}/components/toggle-switch/`, { waitUntil: 'networkidle' });
  const duration = await page.locator('[data-preview="toggle-switch"] toggle-switch .track').first().evaluate((track) => getComputedStyle(track).transitionDuration);
  assert.equal(duration, '0s');
  await page.close();
});

// ---- the everyday controls: native elements inside, so forms, keyboard and validation are the browser's

/** Puts `markup` in a new <form> on the page (the component's module is already loaded there) and returns its locator. */
async function inForm(page, markup) {
  await page.evaluate((markup) => {
    const form = Object.assign(document.createElement('form'), { id: 'test-form', innerHTML: markup });
    form.addEventListener('submit', (event) => { event.preventDefault(); window.submitted = Object.fromEntries(new FormData(form, event.submitter)); });
    document.body.append(form);
  }, markup);
  await page.waitForTimeout(50);
  return page.locator('#test-form');
}
const submit = (page) => page.evaluate(() => { window.submitted = null; document.querySelector('#test-form').requestSubmit(); return window.submitted; });

test('choice-cards: a card has a detail line and a price row only when its item does', async () => {
  const { page, element, problems } = await open('choice-cards');
  await element.evaluate((el) => {
    el.items = [{ id: 'plain', title: 'Plain' }, { id: 'full', title: 'Full', detail: 'With everything', note: 'Popular', price: '$5' }];
  });
  await page.waitForTimeout(50);
  const parts = await element.evaluate((el) => [...el.querySelectorAll('[role="radio"]')].map((card) => [card.querySelector('strong').textContent, !!card.querySelector('.detail'), !!card.querySelector('.row')]));
  assert.deepEqual(parts, [['Plain', false, false], ['Full', true, true]]);
  // A title-only card is no taller than its title needs.
  const [plain, title] = await element.evaluate((el) => { const card = el.querySelector('[role="radio"]'); return [card.getBoundingClientRect().height, card.querySelector('strong').getBoundingClientRect().height]; });
  assert.ok(plain < title + 40, `a title-only card is ${plain}px for a ${title}px title`);
  assert.deepEqual(problems, []);
  await page.close();
});

test('action-button: submits its form, and while loading it is busy and does nothing', async () => {
  const { page, problems } = await open('action-button');
  const form = await inForm(page, '<input name="q" value="x"><action-button type="submit" name="intent" value="save">Save</action-button>');
  await form.getByRole('button', { name: 'Save' }).click();
  assert.deepEqual(await page.evaluate(() => window.submitted), { q: 'x', intent: 'save' });
  await page.evaluate(() => { window.submitted = null; window.clicks = 0; const b = document.querySelector('#test-form action-button'); b.addEventListener('click', () => window.clicks++); b.loading = true; });
  const button = form.getByRole('button', { name: 'Save' });
  assert.equal(await button.getAttribute('aria-busy'), 'true');
  await button.click({ force: true });
  assert.deepEqual(await page.evaluate(() => [window.submitted, window.clicks]), [null, 0]);
  assert.deepEqual(problems, []);
  await page.close();
});

test('action-button: with href it is a link with the same text; without, a button again', async () => {
  const { page, problems } = await open('action-button');
  await page.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<div id="links"><action-button href="/docs/" variant="outline">Read the docs</action-button></div>'));
  const box = page.locator('#links');
  const link = box.getByRole('link', { name: 'Read the docs' });
  assert.equal(await link.getAttribute('href'), '/docs/');
  assert.equal(await box.getByRole('button').count(), 0);
  // Disabled: no href, so it goes nowhere, and it says it's disabled.
  await page.evaluate(() => { document.querySelector('#links action-button').disabled = true; });
  assert.equal(await box.locator('a').getAttribute('href'), null);
  assert.equal(await box.locator('a').getAttribute('aria-disabled'), 'true');
  // Without href it's a button, keeping its text.
  await page.evaluate(() => { const b = document.querySelector('#links action-button'); b.disabled = false; b.href = ''; });
  assert.equal(await box.getByRole('button', { name: 'Read the docs' }).count(), 1);
  assert.equal(await box.locator('a').count(), 0);
  assert.deepEqual(problems, []);
  await page.close();
});

test('text-field: label, two-way value, the browser\'s validation shown after leaving, and form data', async () => {
  const { page, element, problems } = await open('text-field');
  const input = element.getByLabel('Email');
  await input.focus();
  await page.keyboard.press('Tab');
  const error = element.locator('.field-error');
  assert.notEqual((await error.textContent()).trim(), '', 'an empty required field says so once left');
  assert.equal(await input.getAttribute('aria-invalid'), 'true');
  assert.match(await input.getAttribute('aria-describedby'), new RegExp(await error.getAttribute('id')));
  await input.fill('not-an-email');
  assert.match(await error.textContent(), /@|email/i, 'and keeps checking as you type');
  await input.fill('sam@example.com');
  assert.equal((await error.textContent()).trim(), '');
  assert.equal(await prop(element, 'value'), 'sam@example.com');
  await element.evaluate((el) => (el.value = 'from@code.dev'));
  assert.equal(await input.inputValue(), 'from@code.dev');
  const form = await inForm(page, '<text-field label="Name" name="name" value="Ada"></text-field>');
  assert.deepEqual(await submit(page), { name: 'Ada' });
  void form;
  assert.deepEqual(problems, []);
  await page.close();
});

test('check-box, radio-group and select-field: native keyboard, two-way values and form data', async () => {
  const { page, problems } = await open('radio-group');
  await inForm(page, `<check-box label="Agree" name="agree"></check-box>
    <radio-group label="Size" name="size"></radio-group>
    <select-field label="Colour" name="colour" placeholder="Pick one" required></select-field>`);
  await page.evaluate(() => {
    document.querySelector('#test-form radio-group').options = [{ value: 's', label: 'Small' }, { value: 'm', label: 'Medium' }];
    document.querySelector('#test-form radio-group').value = 's';
    document.querySelector('#test-form select-field').options = [{ value: 'red', label: 'Red' }, { value: 'blue', label: 'Blue' }];
  });
  await page.addScriptTag({ type: 'module', content: "import '/preview/check-box.js'; import '/preview/select-field.js';" });
  await page.waitForFunction(() => customElements.get('check-box') && customElements.get('select-field'));
  await page.evaluate(() => {
    document.querySelector('#test-form select-field').options = [{ value: 'red', label: 'Red' }, { value: 'blue', label: 'Blue' }];
    window.events = [];
    for (const type of ['checkedchange', 'valuechange']) document.querySelector('#test-form').addEventListener(type, (event) => window.events.push(`${type}:${event.detail}`));
  });
  const form = page.locator('#test-form');
  assert.equal(await page.evaluate(() => document.querySelector('#test-form').checkValidity()), false, 'a required select with only its placeholder is invalid');
  await form.getByLabel('Agree').check();
  await form.getByLabel('Small').focus();
  await page.keyboard.press('ArrowDown');
  await form.getByLabel('Colour').selectOption('blue');
  assert.deepEqual(await submit(page), { agree: 'on', size: 'm', colour: 'blue' });
  assert.deepEqual(await page.evaluate(() => window.events), ['checkedchange:true', 'valuechange:m', 'valuechange:blue']);
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('#test-form check-box, #test-form radio-group, #test-form select-field')].map((el) => el.checked ?? el.value)), [true, 'm', 'blue']);
  await page.evaluate(() => (document.querySelector('#test-form check-box').indeterminate = true));
  assert.equal(await form.getByLabel('Agree').evaluate((box) => box.indeterminate), true);
  assert.deepEqual(problems, []);
  await page.close();
});

// zubra-ui#22: every value control, as toggle-switch above. Each is put in a form three times:
// disabled itself, inside a disabled fieldset, and free; given a value; then checked by what the
// form submits and whether anything inside it can still be used.
const DISABLE = {
  'color-swatches': { value: '#2563eb' },
  'star-rating': { value: 3 },
  'tag-input': { value: ['red'] },
  'money-input': { value: 12.5 },
  'date-range': { value: { start: '2026-12-01', end: '2026-12-03' } },
  'combo-box': { items: [{ value: 'apple', label: 'Apple' }, { value: 'pear', label: 'Pear' }], value: 'pear', label: 'Fruit' },
  'choice-cards': { items: [{ id: 'small', title: 'Small' }, { id: 'large', title: 'Large' }], value: 'large', label: 'Size' },
  'quantity-stepper': { value: 2, editable: true },
};
for (const [name, props] of Object.entries(DISABLE)) {
  test(`${name}: disabled, or inside a disabled fieldset, it can't be used and isn't submitted`, async () => {
    const { page, problems } = await open(name);
    await inForm(page, `<${name} name="own" disabled></${name}><fieldset disabled><${name} name="set"></${name}></fieldset><${name} name="free"></${name}>`);
    await page.evaluate(({ name, props }) => {
      for (const el of document.querySelectorAll(`#test-form ${name}`)) Object.assign(el, structuredClone(props));
    }, { name, props });
    await page.waitForTimeout(50);
    /** Whether each copy's own buttons and fields are all disabled. */
    const off = () => page.evaluate((name) => ['own', 'set', 'free'].map((n) => {
      const parts = [...document.querySelectorAll(`#test-form ${name}[name=${n}] :is(button, input)`)];
      return parts.length > 0 && parts.every((part) => part.matches(':disabled'));
    }), name);
    const sent = async () => Object.keys(await submit(page)).sort();
    assert.deepEqual(await off(), [true, true, false], 'only the free one can be used');
    assert.deepEqual(await sent(), ['free']);

    // Enabled again: all three are submitted.
    await page.evaluate((name) => {
      document.querySelector(`#test-form ${name}[name=own]`).removeAttribute('disabled');
      document.querySelector('#test-form fieldset').disabled = false;
    }, name);
    await page.waitForTimeout(50);
    assert.deepEqual(await off(), [false, false, false]);
    assert.deepEqual(await sent(), ['free', 'own', 'set']);

    // Disabled from code is the same as the attribute.
    await page.evaluate((name) => (document.querySelector(`#test-form ${name}[name=free]`).disabled = true), name);
    await page.waitForTimeout(50);
    assert.equal(await page.locator(`#test-form ${name}[name=free]`).getAttribute('disabled'), '');
    assert.deepEqual((await off())[2], true);
    assert.deepEqual(await sent(), ['own', 'set']);
    assert.deepEqual(problems, []);
    await page.close();
  });
}

test('segmented-control: disabled, no option can be picked', async () => {
  const { page, problems } = await open('segmented-control');
  await page.evaluate(() => {
    const el = Object.assign(document.createElement('segmented-control'), { id: 'off', label: 'View', options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }], value: 'a' });
    document.body.append(el);
    el.disabled = true;
    window.picked = [];
    el.addEventListener('valuechange', (event) => window.picked.push(event.detail));
  });
  const b = page.locator('#off button[data-value=b]');
  await b.click({ force: true });
  assert.equal(await b.isDisabled(), true);
  assert.deepEqual(await page.evaluate(() => [document.querySelector('#off').value, window.picked]), ['a', []]);
  await page.evaluate(() => (document.querySelector('#off').disabled = false));
  await b.click();
  assert.deepEqual(await page.evaluate(() => [document.querySelector('#off').value, window.picked]), ['b', ['b']]);
  assert.deepEqual(problems, []);
  await page.close();
});

test('toggle-switch: disabled, or inside a disabled fieldset, it can\'t be switched and isn\'t submitted', async () => {
  const { page, problems } = await open('toggle-switch');
  const form = await inForm(page, `<toggle-switch label="Own" name="own" disabled></toggle-switch>
    <fieldset disabled><toggle-switch label="Set" name="set"></toggle-switch></fieldset>
    <toggle-switch label="Free" name="free"></toggle-switch>`);
  await page.evaluate(() => {
    for (const el of document.querySelectorAll('#test-form toggle-switch')) el.checked = true;
    window.events = [];
    document.querySelector('#test-form').addEventListener('checkedchange', (event) => window.events.push(`${event.target.getAttribute('name')}:${event.detail}`));
  });
  const button = (name) => form.locator(`toggle-switch[name=${name}] [role=switch]`);
  assert.deepEqual(await Promise.all(['own', 'set', 'free'].map((name) => button(name).isDisabled())), [true, true, false]);
  // A press does nothing, and the form leaves both out.
  await button('own').click({ force: true });
  await button('set').click({ force: true });
  assert.deepEqual(await Promise.all(['own', 'set'].map((name) => button(name).getAttribute('aria-checked'))), ['true', 'true']);
  assert.deepEqual(await page.evaluate(() => window.events), []);
  assert.deepEqual(await submit(page), { free: 'on' });

  // Enabled again, each is an ordinary switch.
  await page.evaluate(() => {
    document.querySelector('#test-form toggle-switch[name=own]').removeAttribute('disabled');
    document.querySelector('#test-form fieldset').disabled = false;
  });
  assert.deepEqual(await Promise.all(['own', 'set'].map((name) => button(name).isDisabled())), [false, false]);
  assert.deepEqual(await submit(page), { own: 'on', set: 'on', free: 'on' });
  await button('own').click();
  assert.deepEqual(await page.evaluate(() => window.events), ['own:false']);
  assert.deepEqual(await submit(page), { set: 'on', free: 'on' });

  // Disabled from code is the same as the attribute: off, and left out of the form.
  await page.evaluate(() => (document.querySelector('#test-form toggle-switch[name=free]').disabled = true));
  await page.waitForFunction(() => document.querySelector('#test-form toggle-switch[name=free] [role=switch]').disabled);
  assert.equal(await form.locator('toggle-switch[name=free]').getAttribute('disabled'), '');
  assert.deepEqual(await submit(page), { set: 'on' });
  await page.evaluate(() => (document.querySelector('#test-form toggle-switch[name=free]').disabled = false));
  await page.waitForFunction(() => !document.querySelector('#test-form toggle-switch[name=free] [role=switch]').disabled);
  assert.deepEqual(await submit(page), { set: 'on', free: 'on' });
  assert.deepEqual(problems, []);
  await page.close();
});

test('alert-banner: the close button hides it and fires close, unless beforeclose is cancelled', async () => {
  const { page, element, problems } = await open('alert-banner');
  assert.equal(await element.getByRole('status').count(), 1, 'a warning is announced politely');
  await element.evaluate((el) => el.addEventListener('beforeclose', (event) => event.preventDefault(), { once: true }));
  await element.getByRole('button', { name: 'Dismiss' }).click();
  assert.equal(await element.getByRole('status').isVisible(), true, 'cancelled: still there');
  await element.evaluate((el) => el.addEventListener('close', () => (window.alertClosed = true)));
  await element.getByRole('button', { name: 'Dismiss' }).click();
  assert.equal(await element.getByRole('status').isVisible(), false);
  assert.equal(await page.evaluate(() => window.alertClosed), true);
  assert.deepEqual(problems, []);
  await page.close();
});

test('toast-region: a document event shows a toast above a modal, it closes itself, and the close button works', async () => {
  const { page, element, problems } = await open('toast-region');
  await element.evaluate((el) => (el.duration = 400));
  await page.evaluate(() => {
    const dialog = document.body.appendChild(document.createElement('dialog'));
    dialog.textContent = 'A modal';
    dialog.showModal();
    document.dispatchEvent(new CustomEvent('toast', { detail: { message: 'Saved', variant: 'success' } }));
    document.dispatchEvent(new CustomEvent('toast', { detail: { message: 'Kept', duration: 0 } }));
  });
  const toasts = element.locator('.toast-item:not([data-leaving])');
  assert.deepEqual(await toasts.allTextContents().then((texts) => texts.map((text) => text.replace('×', '').trim())), ['Saved', 'Kept']);
  assert.equal(await element.locator('section').evaluate((region) => region.matches(':popover-open')), true, 'in the top layer, above the modal');
  await page.waitForTimeout(700);
  assert.equal(await toasts.count(), 1, 'the timed one went');
  await page.keyboard.press('Escape');
  await element.getByRole('button', { name: 'Dismiss notification' }).click();
  assert.equal(await toasts.count(), 0);
  // The same message again replaces the one showing; Escape closes the newest.
  await page.evaluate(() => { for (const message of ['Saved', 'Saved', 'Copied']) document.dispatchEvent(new CustomEvent('toast', { detail: { message, duration: 0 } })); });
  assert.deepEqual((await toasts.allTextContents()).map((text) => text.replace('×', '').trim()), ['Saved', 'Copied']);
  await page.keyboard.press('Escape');
  assert.deepEqual((await toasts.allTextContents()).map((text) => text.replace('×', '').trim()), ['Saved']);
  assert.deepEqual(problems, []);
  await page.close();
});

test('user-avatar: initials when there is no picture, or the picture fails', async () => {
  const { page, element, problems } = await open('user-avatar');
  assert.equal(await element.getByRole('img', { name: 'Ada Lovelace' }).textContent(), 'AL');
  await element.evaluate((el) => (el.src = '/missing.png'));
  await page.waitForTimeout(200);
  assert.equal(await element.getByRole('img', { name: 'Ada Lovelace' }).textContent(), 'AL');
  assert.match(await element.textContent(), /online/, 'the status is said in words');
  void problems;
  await page.close();
});

test('content-card: one link, named by the heading, covering the card', async () => {
  const { page, element, problems } = await open('content-card');
  const links = element.getByRole('link');
  assert.equal(await links.count(), 1);
  assert.equal(await links.first().textContent(), 'Sourdough for beginners');
  const text = await element.locator('.card-text').boundingBox();
  assert.equal(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('a')?.getAttribute('href'), { x: text.x + 10, y: text.y + 5 }), '#sourdough', 'a click on the text opens it');
  assert.deepEqual(problems, []);
  await page.close();
});

test('backdrop-pattern: decorative only (hidden, never hit), and still under reduced motion', async () => {
  const { page, element, problems } = await open('backdrop-pattern');
  const layer = element.locator('.backdrop-layer');
  assert.equal(await layer.getAttribute('aria-hidden'), 'true');
  const box = await element.boundingBox();
  assert.equal(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.classList.contains('backdrop-layer'), { x: box.x + 4, y: box.y + 4 }), false, 'clicks go through it');
  assert.notEqual(await layer.evaluate((el) => getComputedStyle(el).animationName), 'none', 'the aurora drifts');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(await layer.evaluate((el) => getComputedStyle(el).animationDuration), '0s');
  assert.deepEqual(problems, []);
  await page.close();
});

test('switcher-layout: side by side when there is room, all stacked at once below the threshold', async () => {
  const { page, element, problems } = await open('switcher-layout');
  const tops = () => element.locator('.demo-box').evaluateAll((boxes) => boxes.map((box) => Math.round(box.getBoundingClientRect().top)));
  await element.evaluate((el) => (el.style.width = '40rem'));
  await page.waitForTimeout(100);
  assert.equal(new Set(await tops()).size, 1, 'one row');
  await element.evaluate((el) => (el.style.width = '20rem'));
  await page.waitForTimeout(100);
  assert.equal(new Set(await tops()).size, 3, 'three rows, not two and one');
  await element.evaluate((el) => { el.style.width = '40rem'; el.limit = 2; });
  await page.waitForTimeout(100);
  assert.equal(new Set(await tops()).size, 3, 'more children than the limit stack anyway');
  assert.deepEqual(problems, []);
  await page.close();
});

test('reel-layout: a focusable, labelled region; next and previous move one item and stop at the ends', async () => {
  const { page, element, problems } = await open('reel-layout');
  const reel = element.getByRole('region', { name: 'Upcoming events' });
  assert.equal(await reel.getAttribute('tabindex'), '0');
  assert.deepEqual(await reel.evaluate((row) => [...new Set([...row.children].map((item) => `${getComputedStyle(item).scrollSnapAlign} ${item.style.scrollSnapAlign || 'no inline style'}`))]), ['start no inline style'], 'each child snaps, from the stylesheet');
  await element.evaluate((el) => (el.style.width = '24rem'));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const previous = element.getByRole('button', { name: 'Previous' });
  const next = element.getByRole('button', { name: 'Next' });
  await page.waitForTimeout(100);
  assert.equal(await previous.isDisabled(), true, 'at the start');
  await next.click();
  await page.waitForTimeout(150);
  assert.ok((await reel.evaluate((el) => el.scrollLeft)) > 100, 'scrolled by an item');
  assert.equal(await previous.isDisabled(), false);
  await reel.evaluate((el) => el.scrollTo({ left: el.scrollWidth }));
  await page.waitForTimeout(150);
  assert.equal(await next.isDisabled(), true, 'at the end');
  assert.deepEqual(problems, []);
  await page.close();
});

// ---- navigation

test('breadcrumb-trail and page-nav: the current place is marked; page-nav shows gaps and moves', async () => {
  let { page, element, problems } = await open('breadcrumb-trail');
  // The whole trail shows where there is room for it (narrow, it is a back link: tested below).
  await element.evaluate((el) => { el.style.display = 'block'; el.style.width = '40rem'; });
  assert.equal(await element.locator('[aria-current=page]').textContent(), 'Sourdough');
  assert.equal(await element.getByRole('link').count(), 3, 'the current page is not a link');
  await page.close();
  ({ page, element, problems } = await open('page-nav'));
  assert.equal(await element.locator('[aria-current=page]').textContent(), '6');
  assert.deepEqual(await element.locator('li').evaluateAll((items) => items.map((item) => item.textContent.trim())), ['‹ Previous', '1', '…', '5', '6', '7', '…', '20', 'Next ›']);
  await element.evaluate((el) => el.addEventListener('pagechange', (event) => (window.paged = event.detail)));
  await element.getByRole('button', { name: 'Next ›' }).click();
  assert.equal(await page.evaluate(() => window.paged), 7);
  assert.equal(await element.locator('[aria-current=page]').textContent(), '7');
  assert.deepEqual(problems, []);
  await page.close();
});

test('breadcrumb-trail: in a narrow space it is one link back to the page above', async () => {
  const { page, element, problems } = await open('breadcrumb-trail');
  await element.evaluate((el) => { el.style.display = 'block'; el.style.width = '20rem'; });
  const shown = await element.locator('li').evaluateAll((items) => items.filter((item) => item.getClientRects().length > 0).map((item) => item.textContent.trim()));
  assert.deepEqual(shown, ['Breads'], 'only the way back');
  assert.equal(await element.locator('li.crumbs-up a').evaluate((a) => getComputedStyle(a, '::before').content), '"‹" / ""', 'with a drawn arrow, not read aloud');
  assert.equal(await element.getByRole('link', { name: 'Breads' }).innerHTML(), 'Breads', 'the link is the same markup as when wide');
  assert.equal(await element.getByRole('link', { name: 'Breads' }).getAttribute('href'), '#breads');
  assert.ok((await element.getByRole('link', { name: 'Breads' }).boundingBox()).height >= 44, 'a thumb-sized target');
  await element.evaluate((el) => { el.style.width = '40rem'; });
  assert.equal(await element.locator('li').evaluateAll((items) => items.filter((item) => item.getClientRects().length > 0).length), 4, 'wide again: the whole trail');
  assert.deepEqual(problems, []);
  await page.close();
});

test('empty-state: its heading takes the level it is given, 3 by default', async () => {
  const { page, element, problems } = await open('empty-state');
  assert.equal(await element.locator('h3').textContent(), 'No invoices yet');
  for (const [level, tag] of [[2, 'h2'], [4, 'h4'], [1, 'h1'], [3, 'h3']]) {
    await element.evaluate((el, level) => { el.level = level; }, level);
    await page.waitForFunction(([tag]) => document.querySelector('[data-preview="empty-state"] empty-state').shadowRoot?.querySelector(tag) ?? document.querySelector('[data-preview="empty-state"] empty-state ' + tag), [tag]);
    assert.equal(await element.locator('h1, h2, h3, h4').count(), 1, `level ${level}: one heading`);
    assert.equal(await element.locator(tag).textContent(), 'No invoices yet', `level ${level}`);
  }
  assert.deepEqual(problems, []);
  await page.close();
});

test('side-sheet and popover-panel: open, close with Escape, and give focus back', async () => {
  let { page, element, problems } = await open('side-sheet');
  const opener = page.locator('[data-preview="side-sheet"] [data-open]');
  await opener.click();
  assert.equal(await element.locator('dialog').evaluate((dialog) => dialog.open && dialog.matches(':modal')), true);
  await page.keyboard.press('Escape');
  // (A dialog's close event comes a moment after Escape.)
  await element.evaluate((el) => new Promise((done) => (el.open ? el.addEventListener('openchange', done, { once: true }) : done())));
  assert.equal(await prop(element, 'open'), false);
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.open), 'side-sheet', 'focus is back on the button that opened it');
  await page.close();
  ({ page, element, problems } = await open('popover-panel'));
  const trigger = element.getByRole('button', { name: 'Share' });
  await trigger.click();
  assert.equal(await element.locator('[popover]').evaluate((panel) => panel.matches(':popover-open')), true);
  // (The popover's toggle event comes a moment after it opens, and `open`, so aria-expanded, follow it.)
  await element.evaluate((el) => new Promise((done) => (el.open ? done() : el.addEventListener('openchange', done, { once: true }))));
  assert.equal(await trigger.getAttribute('aria-expanded'), 'true');
  await page.keyboard.press('Escape');
  // (The popover's toggle event comes a moment after it closes.)
  await element.evaluate((el) => new Promise((done) => (el.open ? el.addEventListener('openchange', done, { once: true }) : done())));
  assert.equal(await prop(element, 'open'), false);
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Share', 'focus is back on the button');
  assert.deepEqual(problems, []);
  await page.close();
});

test('command-palette: Ctrl+K opens it; typing filters, arrows move, Enter runs the item', async () => {
  const { page, element, problems } = await open('command-palette');
  await element.evaluate((el) => el.addEventListener('select', (event) => (window.chose = event.detail)));
  await page.keyboard.press('Control+k');
  const box = element.getByRole('combobox');
  await box.waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('role')), 'combobox');
  await page.keyboard.type('in');
  assert.deepEqual(await element.locator('.palette-label').allTextContents(), ['Invite a teammate', 'Billing', 'Settings'], 'filtered');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  const active = await box.getAttribute('aria-activedescendant');
  assert.equal((await element.locator(`[id="${active}"]`).textContent()).trim(), 'Settings');
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => window.chose), 'settings');
  assert.match(page.url(), /#settings$/);
  assert.equal(await prop(element, 'open'), false);
  assert.deepEqual(problems, []);
  await page.close();
});

test('nav-bar: the current link is marked, and a narrow bar folds its links behind Menu', async () => {
  const { page, element, problems } = await open('nav-bar');
  assert.equal(await element.locator('a[aria-current=page]').textContent(), 'Recipes');
  await element.evaluate((el) => (el.style.width = '20rem'));
  const menu = element.getByRole('button', { name: 'Menu' });
  assert.equal(await menu.isVisible(), true);
  assert.equal(await element.getByRole('link', { name: 'Classes' }).isVisible(), false);
  await menu.click();
  assert.equal(await menu.getAttribute('aria-expanded'), 'true');
  assert.equal(await element.getByRole('link', { name: 'Classes' }).isVisible(), true);
  assert.deepEqual(problems, []);
  await page.close();
});

// ---- data

test('data-table: sorts by a column, filters every column, and selects rows', async () => {
  const { page, element, problems } = await open('data-table');
  const first = () => element.locator('tbody tr').first().locator('td').nth(1).textContent();
  await element.getByRole('button', { name: 'Amount' }).click();
  assert.equal(await first(), 'INV-1045', 'smallest amount first');
  await element.getByRole('button', { name: 'Amount' }).click();
  assert.equal(await first(), 'INV-1044');
  assert.equal(await element.locator('th[aria-sort=descending]').count(), 1);
  await element.getByRole('searchbox').fill('paid');
  assert.equal(await element.locator('tbody tr').count(), 2);
  await element.evaluate((el) => el.addEventListener('selectedchange', (event) => (window.picked = event.detail)));
  await element.getByLabel('Select all shown rows').check();
  assert.deepEqual((await page.evaluate(() => window.picked)).sort(), [1, 4]);
  await element.getByRole('searchbox').fill('');
  assert.equal(await element.getByLabel('Select all shown rows').evaluate((box) => box.indeterminate), true, 'some of the shown rows');
  assert.match(await element.getByRole('status').textContent(), /2 selected · 5 rows/);
  assert.deepEqual(problems, []);
  await page.close();
});

test('progress-bar, stat-card and bar-chart say their values in words', async () => {
  let { page, element } = await open('progress-bar');
  assert.equal(await element.getByRole('progressbar').getAttribute('aria-valuenow'), '64');
  await element.evaluate((el) => (el.indeterminate = true));
  assert.equal(await element.getByRole('progressbar').getAttribute('aria-valuenow'), null);
  await page.close();
  ({ page, element } = await open('stat-card'));
  assert.match(await element.textContent(), /up 12\.4%/);
  await element.evaluate((el) => { el.change = -3; el.good = 'down'; });
  assert.equal(await element.locator('.stat-good').count(), 1, 'falling is good when good is "down"');
  await page.close();
  ({ page, element } = await open('bar-chart'));
  assert.deepEqual(await element.locator('li').evaluateAll((items) => items.map((item) => item.textContent.replace(/\s+/g, ' ').trim())), ['Search 42%', 'Direct 23%', 'Social 18%', 'Email 11%', 'Referral 6%']);
  const widths = await element.locator('.bars-fill').evaluateAll((bars) => bars.map((bar) => bar.style.width));
  assert.equal(widths[0], '100%');
  // sorted: highest first, without changing the items it was given.
  const given = await element.evaluate((el) => {
    el.items = [{ label: 'Low', value: 1 }, { label: 'High', value: 9 }, { label: 'Mid', value: 5 }];
    el.sorted = true;
    return el.items.map((item) => item.label);
  });
  await page.waitForTimeout(50);
  assert.deepEqual(await element.locator('.bars-label').allTextContents(), ['High', 'Mid', 'Low']);
  assert.deepEqual(given, ['Low', 'High', 'Mid'], 'its items keep their order');
  await page.close();
});

// ---- inputs

test('range-slider, code-input and date-field: native keyboard, two-way values and events', async () => {
  let { page, element, problems } = await open('range-slider');
  await element.getByRole('slider').focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await prop(element, 'value'), 450);
  assert.equal(await element.locator('output').textContent(), '450');
  await page.close();
  ({ page, element, problems } = await open('code-input'));
  await element.evaluate((el) => el.addEventListener('complete', (event) => (window.code = event.detail)));
  await element.getByLabel(/6-digit code/).focus();
  await page.keyboard.type('12a 34');
  assert.equal(await prop(element, 'value'), '1234', 'digits only');
  await page.keyboard.type('5678');
  assert.equal(await prop(element, 'value'), '123456', 'no more than six');
  assert.equal(await page.evaluate(() => window.code), '123456');
  assert.deepEqual(await element.locator('.code-box').allTextContents(), ['1', '2', '3', '4', '5', '6']);
  await page.close();
  ({ page, element, problems } = await open('date-field'));
  await element.getByLabel('Delivery date').fill('2026-12-24');
  assert.equal(await prop(element, 'value'), '2026-12-24');
  assert.deepEqual(problems, []);
  await page.close();
});

test('file-drop: lists chosen files, removes one (from the form too), and turns away ones too big', async () => {
  const { page, element, problems } = await open('file-drop');
  const input = element.locator('input[type=file]');
  await input.setInputFiles([
    { name: 'menu.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(2048) },
    { name: 'photo.png', mimeType: 'image/png', buffer: Buffer.alloc(4096) },
  ]);
  assert.deepEqual(await element.locator('.drop-name').allTextContents(), ['menu.pdf', 'photo.png']);
  await element.getByRole('button', { name: 'Remove menu.pdf' }).click();
  assert.deepEqual(await input.evaluate((field) => [...field.files].map((file) => file.name)), ['photo.png']);
  await element.evaluate((el) => (el.maxSize = 0.001));
  await input.setInputFiles([{ name: 'huge.png', mimeType: 'image/png', buffer: Buffer.alloc(4096) }]);
  assert.match(await element.getByRole('alert').textContent(), /over 0\.001 MB/);
  assert.equal(await element.locator('.drop-name').count(), 0);
  assert.deepEqual(problems, []);
  await page.close();
});

// ---- page sections

test('faq-list and newsletter-signup: one answer open at a time; a valid address subscribes', async () => {
  let { page, element, problems } = await open('faq-list');
  const questions = element.locator('summary');
  await questions.nth(0).click();
  await questions.nth(1).click();
  assert.deepEqual(await element.locator('details').evaluateAll((all) => all.map((item) => item.open)), [false, true, false]);
  await page.close();
  ({ page, element, problems } = await open('newsletter-signup'));
  await element.evaluate((el) => el.addEventListener('subscribe', (event) => (window.signed = event.detail)));
  await element.getByLabel('Email address').fill('not an email');
  await element.getByRole('button', { name: 'Subscribe' }).click();
  assert.equal(await page.evaluate(() => window.signed), undefined);
  await element.getByLabel('Email address').fill('sam@example.com');
  await element.getByRole('button', { name: 'Subscribe' }).click();
  assert.equal(await page.evaluate(() => window.signed), 'sam@example.com');
  assert.match(await element.getByRole('status').textContent(), /Thanks/);
  assert.deepEqual(problems, []);
  await page.close();
});

// ---- found by Tailgate (a farm-to-door app built on these components) --------------------------

test('step-indicator: readonly shows where something is with no buttons, and past the end is all done', async () => {
  const { page, element, problems } = await open('step-indicator');
  await element.evaluate((el) => { el.steps = ['Placed', 'Driver assigned', 'On the way', 'Delivered']; el.current = 2; el.readonly = true; });
  assert.equal(await element.getByRole('button').count(), 0, 'nothing to press: it only says where things are');
  assert.equal((await element.locator('li[aria-current="step"]').textContent()).trim(), 'On the way');
  assert.match(await element.locator('li').nth(0).textContent(), /Placed \(done\)/, 'done steps say so in words');
  await element.evaluate((el) => { el.current = 4; });
  assert.equal(await element.locator('li.done').count(), 4, 'past the last step, every step is done');
  assert.equal(await element.locator('[aria-current="step"]').count(), 0);
  // Narrow: read-only keeps its labels (they're the point); buttons fold to numbers.
  await element.evaluate((el) => { el.current = 2; });
  await page.setViewportSize({ width: 390, height: 800 });
  assert.ok(await element.locator('li').nth(2).locator('.label').isVisible(), 'read-only labels stay');
  // Not read-only: the same steps, as buttons back to the finished ones.
  await element.evaluate((el) => { el.readonly = false; });
  assert.equal(await element.getByRole('button').count(), 4);
  assert.equal(await element.locator('button .label').first().isVisible(), false, 'narrow buttons are numbers');
  assert.deepEqual(problems, []);
  await page.close();
});

test('step-indicator: a page that lays its navs out as flex rows doesn\'t change it', async () => {
  const { page, element, problems } = await open('step-indicator');
  // As wide as a page's order card, where Tailgate saw it shrink.
  await element.evaluate((el) => { el.style.cssText = 'display: block; width: 40rem'; el.steps = ['A', 'B', 'C']; el.current = 1; el.readonly = true; });
  const width = () => element.evaluate((el) => Math.round(el.querySelector('ol').getBoundingClientRect().width));
  const before = await width();
  await page.addStyleTag({ content: 'nav { display: flex; gap: 2rem; }' });
  assert.equal(await width(), before);
  assert.deepEqual(problems, []);
  await page.close();
});

test('color-swatches: each colour is announced by its name, not its hex value', async () => {
  const { page, element, problems } = await open('color-swatches');
  assert.ok(await element.getByRole('radio', { name: 'Green' }).count(), 'the default colours have names');
  await element.evaluate((el) => { el.colors = ['#9b2d20', '#1f5f8b']; el.names = ['Barn red', 'Creek blue']; el.value = '#9b2d20'; });
  await element.getByRole('radio', { name: 'Barn red' }).focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await prop(element, 'value'), '#1f5f8b');
  assert.equal(await element.getByRole('radio', { name: 'Creek blue' }).getAttribute('aria-checked'), 'true');
  // A colour with no name is announced by its value, as before.
  await element.evaluate((el) => { el.names = []; });
  assert.ok(await element.getByRole('radio', { name: '#9b2d20' }).count());
  assert.deepEqual(problems, []);
  await page.close();
});

test('user-avatar: the server writes the initials, so they show before JavaScript', async () => {
  const { render } = await import('@zubra/compiler');
  const { html } = await render(join(root, 'components/user-avatar.zb'), { props: { name: '  Dana   Whitlock ' } });
  assert.match(html, />DW<\/span>/);
  // Any whitespace between the names (a pasted tab or line break), not only spaces.
  assert.match((await render(join(root, 'components/user-avatar.zb'), { props: { name: 'Dana\tWhitlock' } })).html, />DW<\/span>/);
  assert.match((await render(join(root, 'components/user-avatar.zb'), { props: { name: 'Dana\nWhitlock' } })).html, />DW<\/span>/);
  const page = await browser.newPage({ javaScriptEnabled: false });
  await page.setContent(html);
  assert.equal(await page.getByRole('img', { name: 'Dana Whitlock' }).textContent(), 'DW');
  await page.close();
});

test('dashboard-shell: a long name shortens in the user menu instead of pushing it out of the shell', async () => {
  const { page, element, problems } = await open('dashboard-shell');
  await element.evaluate((el) => { el.user = 'Dana Whitlock-Montgomery of Bittinger Road'; });
  await page.setViewportSize({ width: 390, height: 800 });
  const sizes = await element.evaluate((el) => {
    const shell = el.querySelector('.shell').getBoundingClientRect();
    const trigger = el.querySelector('header dropdown-menu .trigger').getBoundingClientRect();
    return { shellRight: shell.right, triggerRight: trigger.right };
  });
  assert.ok(sizes.triggerRight <= sizes.shellRight + 0.5, JSON.stringify(sizes));
  assert.deepEqual(problems, []);
  await page.close();
});

test('quantity-stepper: editable takes a typed number, clamped to its limits', async () => {
  const { page, element, problems } = await open('quantity-stepper');
  await element.evaluate((el) => { el.editable = true; el.max = 100; el.value = 1; });
  const field = element.getByRole('spinbutton');
  await field.fill('40');
  await field.press('Tab');
  assert.equal(await prop(element, 'value'), 40);
  await field.fill('900');
  await field.press('Enter');
  assert.equal(await prop(element, 'value'), 100, 'clamped to max');
  assert.equal(await field.inputValue(), '100');
  await element.evaluate((el) => { el.min = 5; });
  await field.fill('-3');
  await field.press('Tab');
  assert.equal(await prop(element, 'value'), 5, 'clamped to min');
  assert.equal(await field.inputValue(), '5');
  await field.fill('100');
  await field.press('Tab');
  await field.fill('');
  await field.press('Tab');
  assert.equal(await prop(element, 'value'), 100, 'nothing typed keeps the value');
  await element.locator('.less').click();
  assert.equal(await field.inputValue(), '99', 'the buttons still step it');
  assert.deepEqual(problems, []);
  await page.close();
});

/** Collects an element's events as `name:detail` on window.heard. */
const hear = (element, names) => element.evaluate((el, names) => {
  window.heard = [];
  for (const name of names) el.addEventListener(name, (event) => window.heard.push(`${name}:${event.detail ?? ''}`));
}, names);
const heard = (page) => page.evaluate(() => window.heard);

test('copy-button: copies its value, says so to everyone, then goes back; a refusal is said too', async () => {
  const { page, element, problems } = await open('copy-button');
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await hear(element, ['copy']);
  await element.evaluate((el) => { el.value = 'npm i zubra'; el.timeout = 400; });
  const button = element.getByRole('button');
  assert.equal((await button.textContent()).trim(), 'Copy install command');
  await button.click();
  await element.locator('[role=status]').filter({ hasText: 'Copied' }).waitFor();
  assert.equal((await button.textContent()).trim(), 'Copied');
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'npm i zubra');
  assert.deepEqual(await heard(page), ['copy:npm i zubra']);
  await page.waitForFunction(() => document.querySelector('[data-preview="copy-button"] button').textContent.trim() === 'Copy install command');
  assert.equal((await element.locator('[role=status]').textContent()).trim(), '');
  await page.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error('no')); });
  await button.click();
  await element.locator('[role=status]').filter({ hasText: "Couldn't copy" }).waitFor();
  assert.deepEqual(await heard(page), ['copy:npm i zubra'], 'nothing was copied, so no event');
  assert.deepEqual(problems, []);
  await page.close();
});

test('divider-line: a separator with its text, across or down, or hidden when decorative', async () => {
  const { page, element, problems } = await open('divider-line');
  const line = element.locator('.divider');
  assert.equal(await line.getAttribute('role'), 'separator');
  assert.equal(await line.getAttribute('aria-orientation'), 'horizontal');
  assert.equal((await line.textContent()).trim(), 'or continue with email');
  const box = await line.boundingBox();
  assert.ok(box.width > 300, `the line fills its row (${box.width}px)`);
  await element.evaluate((el) => { el.label = ''; el.orientation = 'vertical'; });
  assert.equal(await line.getAttribute('aria-orientation'), 'vertical');
  assert.equal(await line.locator('span').count(), 0);
  await element.evaluate((el) => (el.decorative = true));
  assert.equal(await line.getAttribute('role'), 'none');
  assert.equal(await line.getAttribute('aria-orientation'), null);
  assert.deepEqual(problems, []);
  await page.close();
});

test('meter-bar: a meter with its range, its value in words, and the band by name', async () => {
  const { page, element, problems } = await open('meter-bar');
  const meter = element.getByRole('meter', { name: 'Storage used' });
  assert.deepEqual(await meter.evaluate((el) => [el.ariaValueMin, el.ariaValueMax, el.ariaValueNow, el.ariaValueText]), ['0', '500', '412', '412 GB, of 500 GB, Nearly full']);
  assert.match(await element.locator('.meter-value').textContent(), /412 GB · Nearly full/);
  assert.equal(await meter.evaluate((el) => el.className.includes('meter-far')), true, 'far from the optimum');
  await element.evaluate((el) => (el.value = 300));
  assert.equal(await meter.getAttribute('aria-valuetext'), '300 GB, of 500 GB, Filling up');
  assert.equal(await meter.evaluate((el) => el.className.includes('meter-near')), true);
  await element.evaluate((el) => (el.value = 9000));
  assert.equal(await meter.getAttribute('aria-valuenow'), '500', 'clamped to the range');
  await element.evaluate((el) => { el.low = null; el.high = null; el.value = 50; el.max = 100; el.unit = ''; });
  assert.equal(await meter.getAttribute('aria-valuetext'), '50', 'no bands, no band name');
  assert.deepEqual(problems, []);
  await page.close();
});

test('password-field: shows and hides, validates as the browser does, warns about Caps Lock, and submits', async () => {
  const { page, element, problems } = await open('password-field');
  const input = element.getByLabel('New password', { exact: true });
  assert.equal(await input.getAttribute('type'), 'password');
  assert.equal(await input.getAttribute('autocomplete'), 'new-password');
  await input.fill('short');
  await element.getByRole('button', { name: 'Show password' }).click();
  assert.equal(await input.getAttribute('type'), 'text');
  assert.equal(await input.inputValue(), 'short', 'what was typed is kept');
  await element.getByRole('button', { name: 'Hide password' }).click();
  assert.equal(await input.getAttribute('type'), 'password');
  await input.focus();
  await page.keyboard.type('x');
  await page.keyboard.press('Tab');
  const error = element.locator('.password-error');
  assert.notEqual((await error.textContent()).trim(), '', 'too short, said once the field is left');
  assert.equal(await input.getAttribute('aria-invalid'), 'true');
  assert.match(await input.getAttribute('aria-describedby'), new RegExp(await error.getAttribute('id')));
  await input.fill('a much longer sentence');
  assert.equal((await error.textContent()).trim(), '');
  assert.equal(await prop(element, 'value'), 'a much longer sentence');
  await input.evaluate((el) => el.dispatchEvent(Object.assign(new KeyboardEvent('keydown', { key: 'A', bubbles: true }), { getModifierState: (key) => key === 'CapsLock' })));
  assert.equal((await element.locator('.password-caps').textContent()).trim(), 'Caps Lock is on.');
  await input.blur();
  assert.equal((await element.locator('.password-caps').textContent()).trim(), '');
  await inForm(page, '<password-field name="secret" value="open sesame"></password-field>');
  assert.deepEqual(await submit(page), { secret: 'open sesame' });
  assert.deepEqual(problems, []);
  await page.close();
});

test('search-field: Enter, clear, Escape and a pause each run the search', async () => {
  const { page, element, problems } = await open('search-field');
  await hear(element, ['search']);
  const input = element.getByRole('searchbox', { name: 'Search recipes' });
  assert.equal(await element.getByRole('button', { name: 'Clear search' }).count(), 0, 'nothing to clear yet');
  await input.fill('tart');
  await page.keyboard.press('Enter');
  assert.deepEqual(await heard(page), ['search:tart']);
  assert.equal(await prop(element, 'value'), 'tart');
  await page.waitForTimeout(450);
  assert.deepEqual(await heard(page), ['search:tart'], 'Enter cancels the pending pause');
  await element.getByRole('button', { name: 'Clear search' }).click();
  assert.equal(await input.inputValue(), '');
  assert.match(await focused(page), /^input/, 'focus goes back to the field');
  assert.deepEqual(await heard(page), ['search:tart', 'search:']);
  await input.fill('lemon');
  await page.waitForFunction(() => window.heard.length === 3);
  assert.deepEqual((await heard(page)).at(-1), 'search:lemon', 'a pause runs it');
  await input.press('Escape');
  assert.equal(await prop(element, 'value'), '');
  assert.deepEqual((await heard(page)).at(-1), 'search:');
  await element.evaluate((el) => (el.hideLabel = true));
  assert.equal(await input.evaluate((el) => el.labels[0].textContent), 'Search recipes', 'a hidden label still names it');
  await inForm(page, '<search-field name="q" value="scones"></search-field>');
  assert.deepEqual(await submit(page), { q: 'scones' });
  assert.deepEqual(problems, []);
  await page.close();
});

test('alert-dialog: focus starts on the safe answer, only an answer or Escape leaves it, and each is reported once', async () => {
  const { page, element, problems } = await open('alert-dialog');
  await hear(element, ['confirm', 'cancel']);
  const opener = page.getByRole('button', { name: 'Delete project…' });
  await opener.click();
  const dialog = element.getByRole('alertdialog', { name: 'Delete this project?' });
  await dialog.waitFor();
  assert.match(await dialog.evaluate((el) => document.getElementById(el.getAttribute('aria-describedby')).textContent), /can't be undone/);
  assert.equal(await dialog.evaluate((el) => el.matches(':modal')), true);
  assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Keep it');
  await page.mouse.click(5, 5);
  assert.equal(await prop(element, 'open'), true, 'a click outside does nothing');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('alert-dialog').open);
  assert.deepEqual(await heard(page), ['cancel:']);
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.open), 'alert-dialog', 'focus is back on the button that opened it');
  await opener.click();
  await element.getByRole('button', { name: 'Delete project' }).click();
  assert.equal(await prop(element, 'open'), false);
  await opener.click();
  await element.getByRole('button', { name: 'Keep it' }).click();
  assert.deepEqual(await heard(page), ['cancel:', 'confirm:', 'cancel:']);
  assert.deepEqual(problems, []);
  await page.close();
});

test('tree-view: one tab stop; arrows move, open and close; typing finds; Enter selects', async () => {
  const { page, element, problems } = await open('tree-view');
  await hear(element, ['valuechange', 'expandedchange']);
  const tree = element.getByRole('tree', { name: 'Project files' });
  const labels = () => tree.getByRole('treeitem').evaluateAll((items) => items.map((item) => item.textContent.trim()));
  const at = () => page.evaluate(() => document.activeElement.textContent.trim());
  assert.deepEqual(await labels(), ['src', 'components', 'action-button.zb', 'modal-dialog.zb', 'tab-list.zb', 'pages', 'main.js', 'tests', 'package.json', 'README.md']);
  const button = tree.getByRole('treeitem', { name: 'action-button.zb' });
  assert.deepEqual(await button.evaluate((el) => [el.ariaLevel, el.ariaSetSize, el.ariaPosInSet, el.ariaSelected, el.ariaExpanded]), ['3', '3', '1', 'true', null]);
  assert.equal(await tree.getByRole('treeitem', { name: 'pages' }).getAttribute('aria-expanded'), 'false');
  assert.equal(await tree.locator('[tabindex="0"]').count(), 1, 'one tab stop');
  await button.focus();
  await page.keyboard.press('ArrowLeft');
  assert.equal(await at(), 'components', 'Left on a leaf goes to its parent');
  await page.keyboard.press('ArrowLeft');
  assert.deepEqual(await labels(), ['src', 'components', 'pages', 'main.js', 'tests', 'package.json', 'README.md'], 'Left on an open branch closes it');
  assert.equal(await at(), 'components', 'and focus stays');
  await page.keyboard.press('ArrowDown');
  assert.equal(await at(), 'pages');
  await page.keyboard.press('ArrowRight');
  assert.equal(await tree.getByRole('treeitem', { name: 'pages' }).getAttribute('aria-expanded'), 'true');
  await page.keyboard.press('ArrowRight');
  assert.equal(await at(), 'index.html', 'Right on an open branch steps in');
  await page.keyboard.press('Enter');
  assert.equal(await prop(element, 'value'), 'home');
  await page.keyboard.press('End');
  assert.equal(await at(), 'README.md');
  await page.keyboard.press('Home');
  assert.equal(await at(), 'src');
  await page.keyboard.press('t');
  assert.equal(await at(), 'tests', 'typing jumps');
  await tree.getByRole('treeitem', { name: 'tests' }).click();
  assert.deepEqual(await prop(element, 'expanded'), ['src', 'pages', 'tests'], 'a click on a branch selects and opens it');
  assert.deepEqual(await heard(page), ['expandedchange:src', 'expandedchange:src,pages', 'valuechange:home', 'valuechange:tests', 'expandedchange:src,pages,tests']);
  await element.evaluate((el) => (el.items = [{ id: 'a', label: 'Alpha', disabled: true }, { id: 'b', label: 'Beta' }]));
  await tree.getByRole('treeitem', { name: 'Alpha' }).click({ force: true });
  assert.equal(await prop(element, 'value'), 'tests', 'a disabled item is not selected');
  assert.deepEqual(problems, []);
  await page.close();
});

test('tool-bar: one tab stop, arrows move among the controls inside and skip disabled ones', async () => {
  const { page, element, problems } = await open('tool-bar');
  const bar = element.getByRole('toolbar', { name: 'Text formatting' });
  assert.equal(await bar.getAttribute('aria-orientation'), 'horizontal');
  const at = () => page.evaluate(() => document.activeElement.textContent.trim());
  await bar.getByRole('button', { name: 'Bold' }).focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await at(), 'Italic');
  await page.keyboard.press('End');
  assert.equal(await at(), 'Quote');
  await page.keyboard.press('ArrowLeft');
  assert.equal(await at(), 'Link', 'the disabled Image button is skipped');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  assert.equal(await at(), 'Bold', 'and it wraps');
  assert.equal(await bar.locator('button[tabindex="0"]').count(), 1, 'one tab stop');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Tab');
  assert.equal(await bar.evaluate((el) => el.contains(document.activeElement)), false, 'Tab leaves');
  await page.keyboard.press('Shift+Tab');
  assert.equal(await at(), 'Italic', 'and comes back to the one used last');
  await element.evaluate((el) => (el.orientation = 'vertical'));
  await page.keyboard.press('ArrowDown');
  assert.equal(await at(), 'Underline');
  assert.deepEqual(problems, []);
  await page.close();
});

test('context-menu: opens where asked, by pointer or keyboard, and gives focus back', async () => {
  const { page, element, problems } = await open('context-menu');
  await hear(element, ['itemselect']);
  const target = element.locator('.demo-box');
  const menu = element.getByRole('menu', { name: 'File actions' });
  const box = await target.boundingBox();
  await page.mouse.click(box.x + 30, box.y + 12, { button: 'right' });
  await menu.waitFor();
  const placed = await menu.boundingBox();
  assert.ok(Math.abs(placed.x - (box.x + 30)) < 2 && Math.abs(placed.y - (box.y + 12)) < 2, `at the pointer (${placed.x}, ${placed.y})`);
  assert.equal(await page.evaluate(() => document.activeElement.textContent.trim()), 'Open');
  // The release of the opening click, landing outside the menu, must not close it.
  await page.mouse.move(box.x + 2, box.y + 2);
  await page.evaluate(() => document.querySelector('context-menu .demo-box').dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 2 })));
  await page.waitForTimeout(250);
  assert.equal(await menu.isVisible(), true, 'still open after the click is released');
  assert.equal(await menu.getByRole('separator').count(), 1);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  assert.match(await page.evaluate(() => document.activeElement.textContent.trim()), /^Delete/, 'the disabled item and the separator are skipped');
  await page.keyboard.press('r');
  assert.match(await page.evaluate(() => document.activeElement.textContent.trim()), /^Rename/);
  await page.keyboard.press('Enter');
  assert.deepEqual(await heard(page), ['itemselect:rename']);
  await menu.waitFor({ state: 'hidden' });
  await target.focus();
  await target.dispatchEvent('contextmenu', { button: -1, clientX: 0, clientY: 0, bubbles: true, cancelable: true });
  await menu.waitFor();
  const keyed = await menu.boundingBox();
  assert.ok(keyed.x >= box.x && keyed.x < box.x + box.width, 'from the keyboard it opens on the focused element');
  await page.keyboard.press('Escape');
  await menu.waitFor({ state: 'hidden' });
  assert.equal(await target.evaluate((el) => el === document.activeElement), true, 'Escape gives focus back');
  await page.mouse.click(box.x + 30, box.y + 12, { button: 'right' });
  await menu.waitFor();
  await page.mouse.click(5, 5);
  await menu.waitFor({ state: 'hidden' });
  assert.equal(await menu.isVisible(), false, 'a press outside closes it');
  await element.evaluate((el) => (el.disabled = true));
  assert.equal(await target.evaluate((el) => el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))), true, "disabled, the browser's own menu is left alone");
  assert.deepEqual(problems, []);
  await page.close();
});

test('menu-bar: Left and Right along the bar and between open menus, Escape back to the bar', async () => {
  const { page, element, problems } = await open('menu-bar');
  await hear(element, ['itemselect']);
  const bar = element.getByRole('menubar', { name: 'Document' });
  const at = () => page.evaluate(() => document.activeElement.querySelector('.menubar-label')?.textContent ?? document.activeElement.textContent.trim());
  const expanded = () => bar.locator('.menubar-title').evaluateAll((titles) => titles.map((title) => title.ariaExpanded));
  assert.equal(await bar.locator('.menubar-title[tabindex="0"]').count(), 1, 'one tab stop');
  await bar.getByRole('menuitem', { name: 'File' }).focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await at(), 'Edit');
  await page.keyboard.press('ArrowDown');
  await element.getByRole('menu', { name: 'Edit' }).waitFor();
  assert.equal(await at(), 'Undo');
  assert.deepEqual(await expanded(), ['false', 'true', 'false']);
  await page.keyboard.press('ArrowDown');
  assert.equal(await at(), 'Cut', 'disabled Redo and the separator are skipped');
  await page.keyboard.press('ArrowRight');
  await element.getByRole('menu', { name: 'View' }).waitFor();
  assert.equal(await at(), 'Zoom in', 'Right opens the next menu');
  assert.deepEqual(await expanded(), ['false', 'false', 'true']);
  await element.getByRole('menu', { name: 'Edit' }).waitFor({ state: 'hidden' });
  await page.keyboard.press('ArrowRight');
  await element.getByRole('menu', { name: 'File' }).waitFor();
  assert.equal(await at(), 'New', 'and wraps');
  await page.keyboard.press('s');
  assert.equal(await at(), 'Save');
  await page.keyboard.press('Escape');
  await element.getByRole('menu', { name: 'File' }).waitFor({ state: 'hidden' });
  assert.equal(await at(), 'File', 'Escape returns to the title');
  assert.deepEqual(await expanded(), ['false', 'false', 'false']);
  await page.keyboard.press('ArrowUp');
  assert.equal(await at(), 'Print…', 'Up opens at the last item');
  await page.keyboard.press('Enter');
  assert.deepEqual(await heard(page), ['itemselect:print']);
  assert.equal(await at(), 'File');
  await bar.getByRole('menuitem', { name: 'Edit' }).click();
  await element.getByRole('menu', { name: 'Edit' }).waitFor();
  await bar.getByRole('menuitem', { name: 'View' }).hover();
  await element.getByRole('menu', { name: 'View' }).waitFor();
  assert.deepEqual(await expanded(), ['false', 'false', 'true'], 'with a menu open, pointing at another title opens it');
  await element.getByRole('menuitem', { name: 'Full screen' }).click();
  assert.deepEqual(await heard(page), ['itemselect:print', 'itemselect:full']);
  assert.deepEqual(problems, []);
  await page.close();
});

test('time-field: a native time input with limits, validation and a form value', async () => {
  const { page, element, problems } = await open('time-field');
  const input = element.getByLabel('Pickup time', { exact: true });
  assert.deepEqual(await input.evaluate((el) => [el.type, el.min, el.max, el.step, el.value, el.required]), ['time', '09:00', '17:30', '900', '14:30', true]);
  await input.fill('18:15');
  assert.equal(await prop(element, 'value'), '18:15');
  await input.blur();
  const error = element.locator('.time-error');
  assert.notEqual((await error.textContent()).trim(), '', 'after closing time, said once the field is left');
  assert.equal(await input.getAttribute('aria-invalid'), 'true');
  assert.match(await input.getAttribute('aria-describedby'), new RegExp(await error.getAttribute('id')));
  await input.fill('10:45');
  assert.equal((await error.textContent()).trim(), '');
  await element.evaluate((el) => (el.value = '09:15'));
  assert.equal(await input.inputValue(), '09:15');
  await inForm(page, '<time-field name="at" value="08:05"></time-field>');
  assert.deepEqual(await submit(page), { at: '08:05' });
  assert.deepEqual(problems, []);
  await page.close();
});

test('split-panel: the bar moves by keyboard and by dragging, inside its limits, and says where it is', async () => {
  const { page, element, problems } = await open('split-panel');
  const bar = element.getByRole('separator', { name: 'Resize the file list' });
  assert.deepEqual(await bar.evaluate((el) => [el.ariaValueNow, el.ariaValueMin, el.ariaValueMax, el.ariaValueText, el.ariaOrientation, el.tabIndex]), ['35', '20', '70', '35%', 'vertical', 0]);
  const share = async () => { const frame = await element.locator('.split').boundingBox(); const first = await element.locator('.split-pane').first().boundingBox(); return Math.round(((first.width + 5) / frame.width) * 100); };
  assert.ok(Math.abs((await share()) - 35) <= 1, `the first pane is about 35% (${await share()})`);
  await bar.focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await prop(element, 'position'), 40);
  await page.keyboard.press('End');
  assert.equal(await prop(element, 'position'), 70);
  await page.keyboard.press('ArrowRight');
  assert.equal(await prop(element, 'position'), 70, 'not past the limit');
  await page.keyboard.press('Home');
  assert.equal(await prop(element, 'position'), 20);
  const frame = await element.locator('.split').boundingBox();
  const at = await bar.boundingBox();
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  await page.mouse.down();
  await page.mouse.move(frame.x + frame.width * 0.5, at.y + 10, { steps: 4 });
  await page.mouse.up();
  assert.ok(Math.abs((await prop(element, 'position')) - 50) <= 1, `dragged to the middle (${await prop(element, 'position')})`);
  assert.ok(Math.abs((await share()) - 50) <= 1);
  await page.mouse.move(frame.x + frame.width * 0.9, at.y + 10);
  assert.ok(Math.abs((await prop(element, 'position')) - 50) <= 1, 'released: the pointer no longer moves it');
  await element.evaluate((el) => (el.orientation = 'vertical'));
  assert.equal(await bar.getAttribute('aria-orientation'), 'horizontal');
  await bar.focus();
  await page.keyboard.press('ArrowDown');
  assert.ok((await prop(element, 'position')) > 50);
  assert.deepEqual(problems, []);
  await page.close();
});

test('color-picker: the square, the sliders and the hex field agree, and it submits', async () => {
  const { page, element, problems } = await open('color-picker');
  const hex = element.getByLabel('Hex colour');
  const hue = element.getByRole('slider', { name: 'Hue' });
  assert.equal(await element.getByRole('group', { name: 'Brand colour' }).count(), 1);
  assert.equal(await hex.inputValue(), '#7c3aed');
  assert.equal(await hue.inputValue(), '262');
  assert.equal(await element.getByRole('slider', { name: 'Saturation' }).getAttribute('aria-valuetext'), '76%');
  await hex.fill('#f00');
  assert.equal(await prop(element, 'value'), '#ff0000', 'a short hex is taken');
  assert.equal(await hue.inputValue(), '0');
  await hex.fill('nope');
  assert.equal(await hex.getAttribute('aria-invalid'), 'true');
  assert.equal(await prop(element, 'value'), '#ff0000', 'and a bad one changes nothing');
  await hex.blur();
  assert.equal(await hex.inputValue(), '#ff0000', 'the field goes back to the colour');
  await hue.focus();
  await page.keyboard.press('End');
  await page.keyboard.press('Home');
  for (let i = 0; i < 120; i++) await page.keyboard.press('ArrowRight');
  assert.equal(await prop(element, 'value'), '#00ff00');
  const area = await element.locator('.picker-area').boundingBox();
  await page.mouse.move(area.x + 12, area.y + area.height - 12);
  await page.mouse.down();
  await page.mouse.move(area.x - 40, area.y + area.height + 40, { steps: 3 });
  await page.mouse.up();
  assert.equal(await prop(element, 'value'), '#000000', 'dragged past the bottom left corner: black');
  assert.equal(await hue.inputValue(), '120', 'and the hue is kept');
  await page.mouse.move(area.x + area.width - 12, area.y + area.height / 2);
  await page.mouse.down();
  await page.mouse.move(area.x + area.width + 50, area.y - 50, { steps: 3 });
  await page.mouse.up();
  assert.equal(await prop(element, 'value'), '#00ff00', 'dragged past the top right corner');
  await element.getByRole('slider', { name: 'Brightness' }).focus();
  await page.keyboard.press('Home');
  assert.equal(await prop(element, 'value'), '#000000');
  await element.evaluate((el) => (el.value = '#2563eb'));
  assert.equal(await hex.inputValue(), '#2563eb');
  assert.equal(await hue.inputValue(), '221');
  await inForm(page, '<color-picker name="own" disabled></color-picker><color-picker name="free" value="#123456"></color-picker>');
  assert.deepEqual(await submit(page), { free: '#123456' });
  assert.deepEqual(problems, []);
  await page.close();
});

test('slide-carousel: one slide in view, numbered; buttons, dots and code all move it', async () => {
  const { page, element, problems } = await open('slide-carousel');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.reload({ waitUntil: 'networkidle' });
  const region = element.getByRole('region', { name: 'What people built' });
  assert.equal(await region.getAttribute('aria-roledescription'), 'carousel');
  assert.deepEqual(await element.getByRole('group').evaluateAll((slides) => slides.map((slide) => `${slide.ariaRoleDescription}: ${slide.ariaLabel}`)), ['slide: Bake sale planner, 1 of 3', 'slide: Trail log, 2 of 3', 'slide: Shift board, 3 of 3']);
  const track = await element.locator('.carousel-track').boundingBox();
  const first = await element.getByRole('group').first().boundingBox();
  assert.ok(Math.abs(first.width - track.width) < 2, 'a slide fills the view');
  const dots = () => element.locator('.carousel-dot').evaluateAll((list) => list.map((dot) => dot.ariaCurrent));
  const inView = () => element.getByRole('group').evaluateAll((slides, left) => slides.findIndex((slide) => Math.abs(slide.getBoundingClientRect().left - left) < 3), track.x);
  assert.deepEqual(await dots(), ['true', 'false', 'false']);
  assert.equal(await element.getByRole('button', { name: 'Previous slide' }).isDisabled(), true);
  await element.getByRole('button', { name: 'Next slide' }).click();
  await page.waitForFunction(() => document.querySelector('slide-carousel').index === 1);
  assert.equal(await inView(), 1);
  assert.deepEqual(await dots(), ['false', 'true', 'false']);
  await element.getByRole('button', { name: 'Slide 3' }).click();
  await page.waitForFunction(() => document.querySelector('slide-carousel').index === 2);
  assert.equal(await element.getByRole('button', { name: 'Next slide' }).isDisabled(), true, 'no loop: the end is the end');
  await element.evaluate((el) => (el.index = 0));
  await page.waitForFunction((left) => Math.abs(document.querySelector('slide-carousel [role=group]').getBoundingClientRect().left - left) < 3, track.x);
  await element.evaluate((el) => { el.loop = true; });
  await element.getByRole('button', { name: 'Previous slide' }).click();
  await page.waitForFunction(() => document.querySelector('slide-carousel').index === 2);
  await element.locator('.carousel-track').evaluate((track) => track.insertAdjacentHTML('beforeend', '<div class="demo-slide">New</div>'));
  await page.waitForFunction(() => document.querySelectorAll('slide-carousel .carousel-dot').length === 4);
  assert.equal(await element.getByRole('group').last().getAttribute('aria-label'), '4 of 4', 'a slide added later is counted');
  assert.equal(await element.getByRole('button', { name: 'Pause' }).count(), 0, 'no autoplay, no pause button');
  assert.deepEqual(problems, []);
  await page.close();
});

test('slide-carousel: autoplay advances, pauses on request, and never runs under reduced motion', async () => {
  const { page, element, problems } = await open('slide-carousel');
  await page.mouse.move(2, 2);
  await element.evaluate((el) => (el.autoplay = 500));
  await page.waitForFunction(() => document.querySelector('slide-carousel').index === 1, null, { timeout: 5000 });
  assert.equal(await element.locator('.carousel-track').getAttribute('aria-live'), 'off', 'not announced while it moves by itself');
  await element.getByRole('button', { name: 'Pause' }).click();
  const at = await prop(element, 'index');
  await page.mouse.move(2, 2);
  await page.waitForTimeout(1300);
  assert.equal(await prop(element, 'index'), at, 'paused');
  assert.equal(await element.getByRole('button', { name: 'Play' }).getAttribute('aria-pressed'), 'true');
  assert.deepEqual(problems, []);
  await page.close();
  const reduced = await open('slide-carousel');
  await reduced.page.emulateMedia({ reducedMotion: 'reduce' });
  await reduced.page.reload({ waitUntil: 'networkidle' });
  await reduced.element.evaluate((el) => (el.autoplay = 300));
  await reduced.page.waitForTimeout(1000);
  assert.equal(await prop(reduced.element, 'index'), 0);
  await reduced.page.close();
});

test('sortable-list: reorder from the keyboard with announcements, cancel with Escape, and drag by the handle', async () => {
  const { page, element, problems } = await open('sortable-list');
  await element.evaluate((el) => { window.moves = []; el.addEventListener('reorder', (event) => window.moves.push(event.detail)); });
  const order = () => element.locator('.sortable-label').allTextContents();
  const status = () => element.locator('[role=status]').textContent();
  assert.equal(await element.getByRole('list', { name: 'This week, in order of priority' }).count(), 1);
  const handle = element.getByRole('button', { name: 'Move Call the venue' });
  await handle.focus();
  await page.keyboard.press('ArrowUp');
  assert.deepEqual(await order(), ['Send the March invoice', 'Review the pull request', 'Call the venue', 'Plan the sprint'], 'arrows do nothing until it is picked up');
  await page.keyboard.press('Space');
  assert.equal(await handle.getAttribute('aria-pressed'), 'true');
  assert.match(await status(), /Call the venue picked up\. Position 3 of 4/);
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  assert.deepEqual(await order(), ['Call the venue', 'Send the March invoice', 'Review the pull request', 'Plan the sprint']);
  assert.match(await status(), /Moved to position 1 of 4/);
  assert.match(await focused(page), /^button\[Move Call the venue\]/, 'focus moves with the item');
  await page.keyboard.press('ArrowUp');
  assert.match(await status(), /Moved to position 1 of 4/, 'the top is the top');
  await page.keyboard.press('Space');
  assert.match(await status(), /put down at position 1 of 4/);
  assert.deepEqual(await page.evaluate(() => window.moves), [{ id: 'call', from: 2, to: 0 }]);
  assert.deepEqual((await prop(element, 'items')).map((item) => item.id), ['call', 'invoice', 'review', 'plan']);
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Escape');
  assert.deepEqual((await prop(element, 'items')).map((item) => item.id), ['call', 'invoice', 'review', 'plan'], 'Escape puts it back');
  assert.match(await status(), /put back at position 1/);
  assert.equal((await page.evaluate(() => window.moves)).length, 1, 'and nothing is reported');
  const from = await element.getByRole('button', { name: 'Move Plan the sprint' }).boundingBox();
  const to = await element.locator('li').nth(1).boundingBox();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, to.y + to.height / 2, { steps: 6 });
  await page.mouse.up();
  assert.deepEqual((await prop(element, 'items')).map((item) => item.id), ['call', 'plan', 'invoice', 'review'], 'dragged up two places');
  assert.deepEqual((await page.evaluate(() => window.moves)).at(-1), { id: 'plan', from: 3, to: 1 });
  await element.evaluate((el) => (el.disabled = true));
  assert.equal(await element.getByRole('button', { name: 'Move Plan the sprint' }).isDisabled(), true);
  assert.deepEqual(problems, []);
  await page.close();
});

test('page-header: the heading is the page\'s h1; the actions sit beside it, and under it in a narrow space with the primary first', async () => {
  const { page, element, problems } = await open('page-header');
  assert.equal(await element.locator('h1').textContent(), 'Invoices');
  assert.equal(await element.locator('h2').count(), 0);
  const place = () => element.evaluate((el) => {
    const heading = el.querySelector('h1').getBoundingClientRect();
    const [secondary, primary] = [...el.querySelectorAll('action-button')].map((button) => button.getBoundingClientRect());
    return { beside: secondary.top < heading.bottom && secondary.left > heading.right, primaryFirst: primary.left < secondary.left, below: primary.top >= heading.bottom };
  });
  assert.deepEqual(await place(), { beside: true, primaryFirst: false, below: false }, 'wide: beside the heading, the primary last');
  await page.setViewportSize({ width: 390, height: 800 });
  assert.deepEqual(await place(), { beside: false, primaryFirst: true, below: true }, 'narrow: under the heading, the primary first');
  const box = await element.evaluate((el) => ({ scroll: el.scrollWidth, width: el.clientWidth }));
  assert.ok(box.scroll <= box.width, 'nothing overflows sideways');
  await element.evaluate((el) => { el.level = 2; });
  assert.equal(await element.locator('h2').textContent(), 'Invoices', 'level 2 is a header inside a page');
  assert.equal(await element.locator('h1').count(), 0);
  assert.deepEqual(problems, []);
  await page.close();
});

test('record-summary: name, status and facts, links where given, a dash for an empty fact, and a 2 by 2 grid when narrow', async () => {
  const { page, element, problems } = await open('record-summary');
  assert.equal(await element.locator('h1').textContent(), 'Better Days Towing');
  assert.equal((await element.locator('status-badge').textContent()).trim(), 'Active client');
  assert.deepEqual(await element.locator('dt').allTextContents(), ['Open deals', 'Active projects', 'Owed', 'Next call']);
  assert.equal(await element.getByRole('link', { name: '$1,600.00' }).getAttribute('href'), '#money');
  assert.equal((await element.locator('dd').nth(3).textContent()).trim(), '—', 'an empty fact keeps its place with a dash');
  assert.equal(await element.locator('dd').nth(3).getByRole('link').count(), 0, 'and is not a link');
  const columns = () => element.locator('dl').evaluate((dl) => getComputedStyle(dl).gridTemplateColumns.split(' ').length);
  assert.equal(await columns(), 4);
  await page.setViewportSize({ width: 390, height: 800 });
  assert.equal(await columns(), 2);
  await element.evaluate((el) => { el.facts = Array.from({ length: 6 }, (_, i) => ({ label: `Fact ${i}`, value: String(i) })); });
  assert.equal(await element.locator('dt').count(), 4, 'four facts at most');
  assert.deepEqual(problems, []);
  await page.close();
});

test('tab-list: tabs that are pages are links with the current one marked; tabs stay on one row and scroll, the chosen one in view', async () => {
  const { page, element, problems } = await open('tab-list');
  await page.setViewportSize({ width: 390, height: 800 });
  const pages = ['Overview', 'Deals and proposals', 'Projects', 'Money', 'Website', 'Portal and settings'];
  await element.evaluate((el, pages) => {
    el.tabs = pages.map((label, i) => ({ value: `t${i}`, label, href: `#t${i}` }));
    el.value = 't4';
  }, pages);
  assert.equal(await element.getByRole('tab').count(), 0, 'links, not tabs');
  assert.equal(await element.getByRole('navigation').getAttribute('aria-label'), 'Account');
  assert.deepEqual(await element.getByRole('link').allTextContents(), pages);
  assert.equal(await element.getByRole('link', { name: 'Website' }).getAttribute('aria-current'), 'page');
  assert.equal(await element.getByRole('link', { name: 'Money' }).getAttribute('aria-current'), null);
  const row = await element.locator('.tab-links').evaluate((ul) => {
    const tops = new Set([...ul.querySelectorAll('a')].map((a) => Math.round(a.getBoundingClientRect().top)));
    return { rows: tops.size, scrolls: ul.scrollWidth > ul.clientWidth };
  });
  assert.deepEqual(row, { rows: 1, scrolls: true }, 'one row that scrolls, never two');
  // Panel tabs are unchanged, and scroll the same way.
  await page.reload({ waitUntil: 'networkidle' });
  const fresh = page.locator('[data-preview="tab-list"] tab-list');
  await fresh.getByRole('tab', { name: 'Billing' }).click();
  assert.equal(await fresh.getByRole('tab', { name: 'Billing' }).getAttribute('aria-selected'), 'true');
  assert.equal(await fresh.locator('[role=tablist]').evaluate((list) => getComputedStyle(list).overflowX), 'auto');
  assert.deepEqual(problems, []);
  await page.close();
});

test('tab-list: page tabs load with the current one scrolled into view', async () => {
  const { page, problems } = await open('tab-list');
  await page.setViewportSize({ width: 390, height: 800 });
  const inView = await page.evaluate(async () => {
    const tabs = document.createElement('tab-list');
    tabs.tabs = ['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight'].map((label, i) => ({ value: String(i), label: `${label} things`, href: `#${i}` }));
    tabs.value = '7';
    document.querySelector('[data-preview="tab-list"]').append(tabs);
    await new Promise((resolve) => setTimeout(resolve, 100));
    const row = tabs.querySelector('.tab-links').getBoundingClientRect();
    const current = tabs.querySelector('[aria-current=page]').getBoundingClientRect();
    return current.left >= row.left - 1 && current.right <= row.right + 1;
  });
  assert.equal(inView, true);
  assert.deepEqual(problems, []);
  await page.close();
});

test('data-table: a column can link its cells; in a narrow space each row is a card of labelled values, never squeezed columns', async () => {
  const { page, element, problems } = await open('data-table');
  assert.equal(await element.getByRole('link', { name: 'INV-1044' }).getAttribute('href'), '#inv-1044');
  const layout = () => element.evaluate((el) => {
    const row = el.querySelector('tbody tr');
    const cells = [...row.querySelectorAll('td')];
    return { header: getComputedStyle(el.querySelector('thead')).display !== 'none', rowDisplay: getComputedStyle(row).display, label: getComputedStyle(cells[2], '::before').content };
  });
  assert.deepEqual(await layout(), { header: true, rowDisplay: 'table-row', label: 'none' }, 'wide: a table');
  await page.setViewportSize({ width: 390, height: 800 });
  assert.deepEqual(await layout(), { header: false, rowDisplay: 'grid', label: '"Customer"' }, 'narrow: cards, each value labelled by its column');
  const title = await element.locator('tbody tr').first().evaluate((row) => {
    const [first] = [...row.children].filter((cell) => getComputedStyle(cell).display !== 'none' && !cell.classList.contains('table-check')).sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
    return first.textContent.trim();
  });
  assert.equal(title, 'INV-1042', 'the title column heads the card');
  const box = await element.evaluate((el) => ({ scroll: el.scrollWidth, width: el.clientWidth }));
  assert.ok(box.scroll <= box.width, 'nothing scrolls sideways');
  await element.evaluate((el) => { el.cards = 'never'; });
  assert.equal((await layout()).rowDisplay, 'table-row', 'cards="never" keeps the table');
  await element.evaluate((el) => { el.columns = el.columns.map((column) => (column.key === 'status' ? { ...column, card: false } : column)); el.cards = 'always'; });
  await page.setViewportSize({ width: 1100, height: 800 });
  assert.equal((await layout()).rowDisplay, 'grid', 'cards="always" at any width');
  assert.equal(await element.locator('tbody tr').first().locator('td', { hasText: 'Paid' }).isVisible(), false, 'card: false leaves a column off');
  assert.deepEqual(problems, []);
  await page.close();
});

test('fields: disabled looks the same in every field (a muted fill and a dashed edge, text at full strength); read-only reads as a value', async () => {
  const cases = [
    ['text-field', '.field-control', true], ['select-field', 'select', false], ['time-field', 'input', true], ['date-field', 'input', true],
    ['password-field', '.password-row', false], ['search-field', '.search-row', false], ['money-input', '.box', true],
  ];
  for (const [name, edge, canReadOnly] of cases) {
    const { page, element, problems } = await open(name);
    await element.evaluate((el) => { el.disabled = true; });
    await page.waitForTimeout(400);
    const disabled = await element.locator(edge).first().evaluate((box) => { const cs = getComputedStyle(box); return { opacity: cs.opacity, edge: cs.borderTopStyle, cursor: cs.cursor }; });
    assert.deepEqual(disabled, { opacity: '1', edge: 'dashed', cursor: 'not-allowed' }, `${name}: disabled`);
    if (canReadOnly) {
      await element.evaluate((el) => { el.disabled = false; el.readonly = true; });
      await page.waitForTimeout(400); // past the border's transition
      const readOnly = await element.locator(edge).first().evaluate((box) => { const cs = getComputedStyle(box); return { edge: cs.borderTopColor, fill: cs.backgroundColor }; });
      assert.deepEqual(readOnly, { edge: 'rgba(0, 0, 0, 0)', fill: 'rgba(0, 0, 0, 0)' }, `${name}: read-only has no box`);
      assert.equal(await element.locator('input, textarea').first().evaluate((input) => input.readOnly), true, `${name}: and can't be changed`);
    }
    assert.deepEqual(problems, [], name);
    await page.close();
  }
});

test('live-pill: a link back with the whole label as its name; a status without an href; a long label shortens; the dot holds still on request', async () => {
  const { page, element, problems } = await open('live-pill');
  const link = element.getByRole('link');
  assert.equal(await link.getAttribute('href'), '#task');
  assert.equal(await link.getAttribute('aria-label'), 'Working on Service-area map · Towing website rebuild, 12 min');
  await page.setViewportSize({ width: 390, height: 800 });
  const fits = await element.evaluate((el) => { const pill = el.querySelector('.live'); const label = el.querySelector('.live-label'); return { pill: pill.getBoundingClientRect().right <= document.documentElement.clientWidth, cut: label.scrollWidth > label.clientWidth }; });
  assert.deepEqual(fits, { pill: true, cut: true }, 'shortened to fit, not overflowing');
  await element.evaluate((el) => { el.href = ''; });
  assert.equal(await element.getByRole('link').count(), 0);
  assert.match(await element.getByRole('status').textContent(), /Working on Service-area map · Towing website rebuild, · 12 min/);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(await element.locator('.live-dot').evaluate((dot) => getComputedStyle(dot).animationName), 'none');
  assert.deepEqual(problems, []);
  await page.close();
});

test('side-nav: the current page is marked and its group open; a group name links while its button only opens; counts are said in words', async () => {
  const { page, element, problems } = await open('side-nav');
  await record(element, ['toggle']);
  assert.equal(await element.getByRole('navigation', { name: 'Main' }).count(), 1);
  assert.equal(await element.getByRole('link', { name: 'Invoices', exact: true }).getAttribute('aria-current'), 'page');
  assert.equal(await element.getByRole('link', { name: 'Renewals' }).isVisible(), true, 'the current group starts open');
  assert.equal(await element.getByRole('link', { name: 'Tasks' }).isVisible(), false, 'the others start closed');
  assert.equal(await element.getByRole('link', { name: 'Overdue invoices' }).isVisible(), true, 'unless a group says open');
  assert.equal(await element.getByRole('link', { name: 'Work', exact: true }).getAttribute('href'), '#tasks', 'a group name is a link to its main page');
  await element.getByRole('button', { name: 'Open Work' }).click();
  assert.equal(await element.getByRole('link', { name: 'Tasks' }).isVisible(), true, 'its button opens it without leaving');
  assert.equal(await element.getByRole('button', { name: 'Close Work' }).getAttribute('aria-expanded'), 'true');
  await element.getByRole('button', { name: 'Growth' }).click();
  assert.equal(await element.getByRole('link', { name: 'Reviews' }).isVisible(), true, 'a group with no link is its own button');
  assert.deepEqual(await events(page), [['toggle', { id: 'work', open: true }], ['toggle', { id: 'growth', open: true }]]);
  assert.equal(await element.locator('a', { hasText: 'Pipeline' }).textContent(), 'Pipeline2 waiting');
  await element.evaluate((el) => { el.landmark = false; });
  assert.equal(await element.getByRole('navigation').count(), 0, 'inside another nav it is not a second landmark');
  assert.deepEqual(problems, []);
  await page.close();
});

test('dashboard-shell: a side-nav in the nav slot replaces the made list, and still folds behind Menu', async () => {
  const { page, element, problems } = await open('dashboard-shell');
  await page.addScriptTag({ type: 'module', url: `${site.url}/preview/side-nav.js` }).catch(() => {});
  await element.evaluate((el) => {
    const menu = document.createElement('side-nav');
    menu.slot = 'nav';
    menu.landmark = false;
    menu.groups = [{ id: 'home', label: 'Home', href: '#home' }, { id: 'money', label: 'Money', href: '#money', items: [{ id: 'invoices', label: 'Invoices', href: '#invoices' }] }];
    menu.current = 'invoices';
    el.append(menu);
  });
  await page.waitForTimeout(200);
  assert.equal(await element.getByRole('button', { name: 'Events' }).count(), 0, 'its own list gives way');
  assert.equal(await element.locator('nav side-nav').count(), 1, 'the side-nav sits in the sidebar');
  assert.equal(await element.getByRole('navigation').count(), 1, 'one navigation landmark, the shell\'s');
  await page.setViewportSize({ width: 390, height: 800 });
  assert.equal(await element.getByRole('button', { name: 'Menu' }).isVisible(), true);
  assert.deepEqual(problems, []);
  await page.close();
});
