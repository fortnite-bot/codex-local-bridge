# Reproduce the synthetic UI preview

From a source checkout after `npm ci`:

```powershell
npx playwright install webkit
node scripts/queue-browser-check.mjs --webkit --screenshot
```

Linux may also need Playwright system libraries (`npx playwright install --with-deps webkit`). The check renders the real application, exercises queue photo/edit/priority/dispatch controls, and saves `runtime/queue-fixture.png`. Expected result: a PASS line, one encrypted WebSocket, zero HTTP queue-control requests, and no browser JavaScript errors.

The fixture intercepts HTTP and WebSocket traffic. Its chats, workspace labels, photo and message content are synthetic; it does not open a user's database, connect to Codex, send prompts, install extensions or change Tailscale. It demonstrates browser behavior, not native integration or physical-device performance. The screenshot uses a 1040 × 740 CSS-pixel viewport; the control assertions run at iPhone 13 Pro dimensions.

The maintained preview is `docs/images/queue-fixture.png`, generated from this script and visually reviewed. It is an MIT-licensed project-generated screenshot with no third-party photo. Browser/font changes can change pixels. Before replacing it, inspect the full image for personal data, copy only that reviewed file, and update its exact digest in `scripts/check-release.mjs`. The release gate continues to reject all other screenshots and rejects unreviewed changes to this one. Do not copy a live account capture into this location.
