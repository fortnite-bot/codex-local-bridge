import assert from 'node:assert/strict';
import { chromium, webkit } from 'playwright';
import { SecureChannel } from '../public/channel-crypto.js';
import { assets, assetContents, buildId } from '../src/assets.mjs';

// Actual application assets and encrypted transport; all conversation data is synthetic.
const browser = process.argv.includes('--webkit')
    ? await webkit.launch()
    : await chromium.launch({ channel: 'chrome', headless: true }),
  origin = 'http://127.0.0.1:38919';
try {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    serviceWorkers: 'block'
  });
  const page = await context.newPage(),
    errors = [],
    requests = [];
  let send,
    sockets = 0,
    revision = 0,
    activeTurn = null,
    plan = false,
    proposed = false,
    phase = 0;
  const actions = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const thread = { id: 'fixture', name: 'Plan mode fixture', cwd: 'fixture' },
    detail = () => ({
      thread,
      controlled: true,
      activeTurn,
      goal: null,
      settings: { collaborationMode: { mode: plan ? 'plan' : 'default' } },
      items:
        plan && proposed
          ? [
              {
                turnId: phase ? 'planned_turn_' + phase : 'planned_turn',
                item: {
                  type: 'plan',
                  id: phase ? 'ready_plan_' + phase : 'ready_plan',
                  text: 'Synthetic implementation plan'
                }
              }
            ]
          : [],
      approvals: [],
      turns: proposed
        ? [{ id: phase ? 'planned_turn_' + phase : 'planned_turn', status: 'completed' }]
        : [],
      queue: { data: [], nextCursor: null },
      nativeDraft: null
    });
  const push = () =>
    send?.({
      event: {
        method: 'bridge/threadSnapshot',
        streamId: 'fixture',
        revision: ++revision,
        params: { threadId: 'fixture', detail: detail() }
      }
    });
  await page.route(origin + '/**', async (route) => {
    const url = new URL(route.request().url()),
      p = url.pathname;
    if (p.startsWith('/api/')) requests.push(p);
    if (p === '/api/status')
      return route.fulfill({
        json: {
          backendReady: true,
          hostname: 'fixture',
          workspaces: ['fixture'],
          serverNow: new Date(),
          buildId
        }
      });
    if (p === '/api/threads/fixture') return route.fulfill({ json: detail() });
    if (p === '/api/threads') return route.fulfill({ json: { data: [thread] } });
    if (p === '/api/schedules') return route.fulfill({ json: { data: [] } });
    const asset = assets[p];
    assert.ok(asset, 'Unexpected route ' + p);
    return route.fulfill({
      contentType: asset[1],
      body: assetContents[asset[0]].toString().replaceAll('__BRIDGE_BUILD__', buildId)
    });
  });
  await page.routeWebSocket('**/api/live', (socket) => {
    sockets++;
    const channel = new SecureChannel('server');
    send = async (frame) => socket.send(Buffer.from(await channel.seal(frame)));
    socket.onMessage(async (raw) => {
      if (!channel.ready) {
        socket.send(Buffer.from(await channel.handshake(raw)));
        return;
      }
      const frame = await channel.open(raw);
      if (frame.subscribe !== undefined) {
        if (frame.subscribe) push();
        return send({ id: frame.id, result: { threadId: frame.subscribe } });
      }
      if (frame.path === '/api/threads/fixture/settings') {
        actions.push(frame);
        plan = frame.body.planMode;
        return send({ id: frame.id, result: { planMode: plan } });
      }
      if (frame.path === '/api/threads/fixture/implement-plan') {
        actions.push(frame);
        plan = false;
        activeTurn = { id: 'implementation', status: 'inProgress' };
        return send({ id: frame.id, result: { turnId: 'implementation' } });
      }
      if (frame.path.startsWith('/api/threads/fixture'))
        return send({ id: frame.id, result: detail() });
      return send({
        id: frame.id,
        result: { data: frame.path.startsWith('/api/threads?') ? [thread] : [] }
      });
    });
  });
  await page.goto(origin + '/?chat=fixture');
  await page.locator('#composer-more').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#plan-mode').isVisible(), false);
  await page.locator('#composer-more').click();
  await page.locator('#enable-plan').click();
  await page.locator('#plan-mode').waitFor({ state: 'visible' });
  assert.equal(
    await page.locator('#plan-mode').evaluate((node) => getComputedStyle(node).animationName),
    'none'
  );
  assert.match(await page.locator('#message').getAttribute('placeholder'), /generate a plan/);
  await page.locator('#message').fill('Unsent changes kept');
  proposed = true;
  await push();
  await page.locator('.plan-ready').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#composer').isVisible(), false);
  assert.equal(
    await page
      .locator('.plan-ready')
      .evaluate((node) => parseFloat(getComputedStyle(node).animationDuration)),
    0.3
  );
  assert.equal(
    await page
      .locator('.plan-ready button')
      .first()
      .evaluate((node) => parseFloat(getComputedStyle(node).animationDelay)),
    0.05
  );
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.evaluate(() => new Promise(requestAnimationFrame));
  assert.equal(
    await page.locator('.plan-ready').evaluate((node) => getComputedStyle(node).animationName),
    'none'
  );
  await page.emulateMedia({ reducedMotion: 'no-preference' });

  assert.match(await page.locator('#message').getAttribute('placeholder'), /generate a plan/);
  for (const size of [
    { width: 390, height: 844 },
    { width: 390, height: 404 },
    { width: 844, height: 390 }
  ]) {
    await page.setViewportSize(size);
    await page.evaluate(() => new Promise(requestAnimationFrame));
    const card = await page.locator('.plan-ready').boundingBox();
    assert.ok(
      card.y >= 0 && card.y + card.height <= size.height + 1,
      'Implement controls replace composer and remain above viewport: ' +
        JSON.stringify({ size, card })
    );
  }
  await page.setViewportSize({ width: 390, height: 844 });
  if (process.argv.includes('--capture')) {
    await page
      .locator('.plan-ready')
      .evaluate((node) =>
        Promise.all(
          node
            .getAnimations({ subtree: true })
            .map((animation) => animation.finished.catch(() => {}))
        )
      );
    await page.screenshot({ path: 'runtime/plan-ui-review.png' });
  }
  await page.getByRole('button', { name: 'Yes, implement this plan', exact: true }).click();
  await page.locator('.plan-ready').waitFor({ state: 'hidden' });
  assert.equal(actions.length, 2);
  assert.equal(actions[1].body.planId, 'ready_plan');
  assert.equal(actions[1].body.turnId, 'planned_turn');
  assert.equal(await page.locator('#plan-mode').isVisible(), false);
  for (const size of [
    { width: 390, height: 844 },
    { width: 390, height: 404 },
    { width: 844, height: 390 }
  ]) {
    await page.setViewportSize(size);
    const box = await page.locator('#composer').boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= size.width + 1);
  }
  assert.equal(await page.locator('#message').inputValue(), 'Unsent changes kept');
  phase = 1;
  activeTurn = null;
  plan = true;
  await push();
  await page.locator('.plan-ready').waitFor({ state: 'visible' });
  await page.getByRole('button', { name: 'No, tell Codex what to do differently' }).click();
  await page.locator('#message').waitFor({ state: 'visible' });
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'message');
  assert.equal(await page.locator('#message').inputValue(), 'Unsent changes kept');
  assert.equal(actions.length, 2, 'Revising never sends an answer or drops a draft');
  assert.deepEqual(errors, []);
  assert.equal(sockets, 1);
  console.log(
    'PASS Plan menu/chip, completed-plan Implement transition and iPhone 13 Pro layouts over one encrypted WebSocket.'
  );
} finally {
  await browser.close();
}
