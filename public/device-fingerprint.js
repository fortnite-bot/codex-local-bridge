// These are client claims, never credentials or authorization evidence. The
// default performs no canvas/WebGL work, permission prompts or network calls.
const VERSION = 1;
const canonical = (value) =>
  value === null || typeof value !== 'object'
    ? JSON.stringify(value)
    : Array.isArray(value)
      ? '[' + value.map(canonical).join(',') + ']'
      : '{' +
        Object.keys(value)
          .sort()
          .map((key) => JSON.stringify(key) + ':' + canonical(value[key]))
          .join(',') +
        '}';
const text = (value, limit) => (typeof value === 'string' ? value.slice(0, limit) : null);
const number = (value, maximum) =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.min(value, maximum)
    : null;

export async function collectFingerprint({ research = false, environment = globalThis } = {}) {
  const errors = new Set();
  const failure = (label) => {
    if (errors.size < 16) errors.add(label);
  };
  const read = (label, get, fallback = null) => {
    try {
      return get();
    } catch {
      failure(label);
      return fallback;
    }
  };
  const navigator = read('navigator_unavailable', () => environment.navigator || {}, {});
  const screen = read('screen_unavailable', () => environment.screen || {}, {});
  const digest = async (label, value, bytes = false) => {
    try {
      const input = bytes ? value : new TextEncoder().encode(canonical(value));
      const hash = new Uint8Array(await environment.crypto.subtle.digest('SHA-256', input));
      return [...hash].map((byte) => byte.toString(16).padStart(2, '0')).join('');
    } catch {
      failure(label + '_digest_unavailable');
      return null;
    }
  };
  const coarseSignals = {
    userAgent: read('user_agent_unavailable', () => text(navigator.userAgent, 1024)),
    platform: read('platform_unavailable', () => text(navigator.platform, 128)),
    languages: read(
      'languages_unavailable',
      () =>
        Array.isArray(navigator.languages)
          ? navigator.languages
              .slice(0, 8)
              .map((value) => text(value, 32))
              .filter((value) => value !== null)
          : [],
      []
    ),
    timeZone: read('timezone_unavailable', () =>
      text(environment.Intl.DateTimeFormat().resolvedOptions().timeZone, 64)
    ),
    screen: {
      width: read('screen_width_unavailable', () => number(screen.width, 65536)),
      height: read('screen_height_unavailable', () => number(screen.height, 65536)),
      colorDepth: read('color_depth_unavailable', () => number(screen.colorDepth, 128))
    },
    devicePixelRatio: read('pixel_ratio_unavailable', () =>
      number(environment.devicePixelRatio, 16)
    ),
    maxTouchPoints: read('touch_points_unavailable', () => number(navigator.maxTouchPoints, 128)),
    hardwareConcurrency: read('concurrency_unavailable', () =>
      number(navigator.hardwareConcurrency, 1024)
    ),
    deviceMemory: read('memory_unavailable', () => number(navigator.deviceMemory, 1024))
  };
  let researchSignals = null;
  if (research === true) {
    let canvas = { available: false, digest: null };
    try {
      const element = environment.document.createElement('canvas');
      element.width = 320;
      element.height = 96;
      const context = element.getContext('2d');
      if (context) {
        context.fillStyle = '#e2e8d8';
        context.fillRect(0, 0, 320, 96);
        context.fillStyle = '#234a62';
        context.font = '18px sans-serif';
        context.textBaseline = 'top';
        context.fillText('Bridge research 0123456789 \u2603', 7, 9);
        context.globalCompositeOperation = 'multiply';
        context.fillStyle = '#de924c';
        context.fillRect(33, 39, 177, 29);
        canvas = {
          available: true,
          digest: await digest('canvas', context.getImageData(0, 0, 320, 96).data, true)
        };
      }
    } catch {
      failure('canvas_unavailable');
    }
    let webgl = { available: false, debugInfoAvailable: false, digest: null };
    let context;
    try {
      const element = environment.document.createElement('canvas');
      context = element.getContext('webgl') || element.getContext('experimental-webgl');
      if (context) {
        const debug = context.getExtension('WEBGL_debug_renderer_info');
        const claims = {
          vendor: text(
            context.getParameter(debug ? debug.UNMASKED_VENDOR_WEBGL : context.VENDOR),
            256
          ),
          renderer: text(
            context.getParameter(debug ? debug.UNMASKED_RENDERER_WEBGL : context.RENDERER),
            256
          )
        };
        webgl = {
          available: true,
          debugInfoAvailable: Boolean(debug),
          digest: await digest('webgl', claims)
        };
      }
    } catch {
      failure('webgl_unavailable');
    } finally {
      try {
        context?.getExtension('WEBGL_lose_context')?.loseContext();
      } catch {
        /* Optional cleanup. */
      }
    }
    researchSignals = { canvas, webgl };
  }
  const coarseDigest = await digest('coarse', { version: VERSION, coarseSignals });
  const researchDigest = researchSignals
    ? await digest('research', { version: VERSION, researchSignals })
    : null;
  return {
    version: VERSION,
    trust: 'untrusted-client-claims',
    coarseSignals,
    researchSignals,
    coarseDigest,
    researchDigest,
    digest: await digest('fingerprint', { version: VERSION, coarseDigest, researchDigest }),
    errors: [...errors]
  };
}
