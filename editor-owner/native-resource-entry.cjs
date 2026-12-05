// The resource root is supplied by the trusted official extension host through
// webview.asWebviewUri(extensionUri/webview), never by a phone request.
function validateNativeResourceEntry({ resourceRoot, entry } = {}) {
  const reject = () => {
    throw Error('native_resource_entry_unsupported');
  };
  function parse(value, root = false) {
    if (
      typeof value !== 'string' ||
      value.length < 1 ||
      value.length > 16384 ||
      /[\\\u0000-\u0020\u007f?#]/.test(value)
    )
      reject();
    const match = /^https:\/\/([^/]+)(\/.*)$/.exec(value);
    if (!match) reject();
    let uri;
    try {
      uri = new URL(value);
    } catch {
      reject();
    }
    if (
      uri.protocol !== 'https:' ||
      uri.username ||
      uri.password ||
      uri.port ||
      uri.search ||
      uri.hash
    )
      reject();
    let host;
    try {
      host = decodeURIComponent(uri.hostname).toLowerCase();
    } catch {
      reject();
    }
    if (host !== 'file+.vscode-resource.vscode-cdn.net') reject();
    const rawPath = match[2];
    const parts = rawPath.split('/');
    const decoded = [];
    for (let i = 1; i < parts.length; i++) {
      if (!parts[i]) {
        if (root && i === parts.length - 1) continue;
        reject();
      }
      let part;
      try {
        part = decodeURIComponent(parts[i]);
      } catch {
        reject();
      }
      if (
        !part ||
        part === '.' ||
        part === '..' ||
        /[\\/\u0000-\u001f\u007f?#]/.test(part) ||
        /%[0-9a-f]{2}/i.test(part)
      )
        reject();
      decoded.push(part);
    }
    if (decoded.length < 2) reject();
    return { uri, host, decoded };
  }
  const base = parse(resourceRoot, true),
    candidate = parse(entry);
  if (
    base.decoded.at(-1) !== 'webview' ||
    candidate.decoded.length <= base.decoded.length ||
    !base.decoded.every(
      (part, index) => part.toLowerCase() === candidate.decoded[index].toLowerCase()
    ) ||
    !/\.(?:mjs|js)$/i.test(candidate.decoded.at(-1))
  )
    reject();
  return Object.freeze({
    resourceRoot: resourceRoot.replace(/\/$/, ''),
    entry,
    identity:
      'https://' +
      candidate.host +
      '/' +
      candidate.decoded.map((part) => part.toLowerCase()).join('/')
  });
}

// A bounded tokenizer is used instead of matching script-like text inside
// comments, raw script bodies, template content or quoted tag attributes.
function selectNativeResourceEntry({ html, resourceRoot } = {}) {
  const reject = () => {
    throw Error('native_resource_html_unsupported');
  };
  if (typeof html !== 'string' || typeof resourceRoot !== 'string' || html.length > 4 * 1024 * 1024)
    reject();
  // Validate the host-derived root even when there are no candidate scripts.
  validateNativeResourceEntry({
    resourceRoot,
    entry: resourceRoot.replace(/\/$/, '') + '/__entry_check__.js'
  });
  function decode(value) {
    let failed = false;
    const text = value.replace(/&([^;\s&]+);/g, (full, name) => {
      const names = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>' };
      if (Object.hasOwn(names, name)) return names[name];
      const numeric = /^#(?:x([0-9a-f]+)|([0-9]+))$/i.exec(name);
      if (!numeric) {
        failed = true;
        return full;
      }
      const code = Number.parseInt(numeric[1] || numeric[2], numeric[1] ? 16 : 10);
      if (
        !Number.isSafeInteger(code) ||
        code < 1 ||
        code > 0x10ffff ||
        (code >= 0xd800 && code <= 0xdfff)
      ) {
        failed = true;
        return full;
      }
      return String.fromCodePoint(code);
    });
    if (failed || /&(?:#|[a-zA-Z])/.test(text)) reject();
    return text;
  }
  function tagAt(start) {
    let quote = null,
      end = start + 1;
    for (; end < html.length && end - start <= 32768; end++) {
      const c = html[end];
      if (quote) {
        if (c === quote) quote = null;
      } else if (c === '"' || c === "'") quote = c;
      else if (c === '>') break;
    }
    if (end >= html.length || end - start > 32768 || quote) reject();
    const text = html.slice(start + 1, end);
    const match = /^(\/)?([a-z][a-z0-9:-]*)(?=[\s/]|$)/i.exec(text);
    if (!match) return { end: end + 1 };
    const closing = Boolean(match[1]),
      name = match[2].toLowerCase(),
      attrs = Object.create(null);
    let cursor = match[0].length,
      count = 0;
    while (cursor < text.length) {
      const white = /^\s+/.exec(text.slice(cursor));
      if (white) cursor += white[0].length;
      if (cursor === text.length || text.slice(cursor) === '/') break;
      if (closing) reject();
      const key = /^[^\s=/>"'<`]+/.exec(text.slice(cursor));
      if (!key || ++count > 64) reject();
      const normalized = key[0].toLowerCase();
      if (Object.hasOwn(attrs, normalized)) reject();
      cursor += key[0].length;
      const space = /^\s*/.exec(text.slice(cursor));
      cursor += space[0].length;
      let value = '';
      if (text[cursor] === '=') {
        cursor++;
        cursor += /^\s*/.exec(text.slice(cursor))[0].length;
        if (text[cursor] === '"' || text[cursor] === "'") {
          const q = text[cursor++],
            stop = text.indexOf(q, cursor);
          if (stop < 0) reject();
          value = text.slice(cursor, stop);
          cursor = stop + 1;
        } else {
          const token = /^[^\s>"'<=`]+/.exec(text.slice(cursor));
          if (!token) reject();
          value = token[0];
          cursor += value.length;
        }
      }
      attrs[normalized] = decode(value);
    }
    return { end: end + 1, name, closing, attrs, selfClosing: /\/\s*$/.test(text) };
  }
  function resolveScript(reference, baseURI) {
    if (
      typeof reference !== 'string' ||
      !reference ||
      reference.length > 16384 ||
      /[\\\u0000-\u0020\u007f?#]/.test(reference)
    )
      reject();
    if (reference.startsWith('https://'))
      return validateNativeResourceEntry({ resourceRoot, entry: reference });
    if (!baseURI || reference.startsWith('/') || reference.includes(':')) reject();
    const parts = reference.split('/');
    if (parts[0] === '.') parts.shift();
    if (!parts.length) reject();
    for (const encoded of parts) {
      let part;
      try {
        part = decodeURIComponent(encoded);
      } catch {
        reject();
      }
      if (
        !part ||
        part === '.' ||
        part === '..' ||
        /[\\/\u0000-\u0020\u007f?#:]/.test(part) ||
        /%[0-9a-f]{2}/i.test(part)
      )
        reject();
    }
    return validateNativeResourceEntry({ resourceRoot, entry: new URL(reference, baseURI).href });
  }
  const modules = [],
    seen = new Set();
  let offset = 0,
    tags = 0,
    template = 0,
    foreign = 0,
    baseURI;
  while (offset < html.length) {
    const start = html.indexOf('<', offset);
    if (start < 0) break;
    if (html.startsWith('<!--', start)) {
      const end = html.indexOf('-->', start + 4);
      if (end < 0) reject();
      offset = end + 3;
      continue;
    }
    const tag = tagAt(start);
    offset = tag.end;
    if (++tags > 4096) reject();
    if (!tag.name) continue;
    if (tag.name === 'template') {
      if (tag.selfClosing) reject();
      template += tag.closing ? -1 : tag.selfClosing ? 0 : 1;
      if (template < 0) reject();
      continue;
    }
    if (['svg', 'math'].includes(tag.name)) {
      foreign += tag.closing ? -1 : tag.selfClosing ? 0 : 1;
      if (foreign < 0) reject();
      continue;
    }
    if (tag.closing) continue;
    if (tag.name === 'base') {
      if (!template && !foreign) {
        if (baseURI || typeof tag.attrs.href !== 'string' || !tag.attrs.href.endsWith('/'))
          reject();
        const expected = validateNativeResourceEntry({
          resourceRoot,
          entry: resourceRoot.replace(/\/$/, '') + '/__base_check__.js'
        });
        const actual = validateNativeResourceEntry({
          resourceRoot,
          entry: tag.attrs.href + '__base_check__.js'
        });
        if (actual.identity !== expected.identity) reject();
        baseURI = tag.attrs.href;
      }
      continue;
    }
    if (tag.name === 'plaintext') break;
    if (
      [
        'script',
        'style',
        'title',
        'textarea',
        'iframe',
        'noembed',
        'noframes',
        'xmp',
        'noscript'
      ].includes(tag.name)
    ) {
      if (tag.name === 'script' && tag.attrs.type?.trim().toLowerCase() === 'module' && foreign)
        reject();
      if (
        tag.name === 'script' &&
        tag.attrs.type?.trim().toLowerCase() === 'module' &&
        !template &&
        !foreign
      ) {
        if (!tag.attrs.src || tag.selfClosing || modules.length >= 32) reject();
        const selected = resolveScript(tag.attrs.src, baseURI);
        const key = decodeURIComponent(new URL(selected.entry).pathname).toLowerCase();
        if (seen.has(key)) reject();
        seen.add(key);
        modules.push(selected.entry);
      }
      const closing = new RegExp('</' + tag.name + '\\b', 'ig');
      closing.lastIndex = offset;
      const match = closing.exec(html);
      if (!match) reject();
      const end = tagAt(match.index);
      if (!end.closing || end.name !== tag.name) reject();
      offset = end.end;
    }
  }
  if (template || foreign || !modules.length) reject();
  return Object.freeze({
    ...validateNativeResourceEntry({ resourceRoot, entry: modules.at(-1) }),
    moduleCount: modules.length
  });
}
if (typeof module !== 'undefined' && module.exports)
  module.exports = { selectNativeResourceEntry, validateNativeResourceEntry };
else
  Object.defineProperty(window, '__codexPhoneControlValidateNativeResource_v1', {
    value: validateNativeResourceEntry,
    configurable: true
  });
