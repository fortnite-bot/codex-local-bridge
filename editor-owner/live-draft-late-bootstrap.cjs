// This function is serialized into an explicitly selected local Developer
// Tools preload context. It has no module captures or remotely supplied code.
function installLateDraftBootstrap(
  outer,
  installRenderer,
  captureNativeContext,
  resourceOptions = {},
  validateResource
) {
  const marker = '__codexPhoneControlLateDraftBootstrap_v1';
  const protocol = 'codex-phone-control-draft-bootstrap/1';
  let frame, inner, origin, send;
  try {
    frame = outer.document.getElementById('active-frame');
    inner = frame?.contentWindow;
    origin = outer.location.origin;
    send = outer.__vscode_post_message__;
    if (
      !inner ||
      typeof origin !== 'string' ||
      !origin ||
      origin === 'null' ||
      inner.location.origin !== origin ||
      typeof send !== 'function' ||
      typeof installRenderer !== 'function' ||
      typeof inner.addEventListener !== 'function' ||
      typeof inner.removeEventListener !== 'function'
    )
      throw Error();
  } catch {
    throw Error('late_draft_preload_unavailable');
  }

  const resourceValidator = validateResource || inner.__codexPhoneControlValidateNativeResource_v1;
  let expectedResource;
  const expectedPair =
    Object.hasOwn(resourceOptions, 'resourceRoot') || Object.hasOwn(resourceOptions, 'entry');
  if (expectedPair) {
    try {
      if (
        typeof resourceValidator !== 'function' ||
        Object.keys(resourceOptions).some((key) => !['resourceRoot', 'entry'].includes(key))
      )
        throw Error();
      expectedResource = resourceValidator({
        resourceRoot: resourceOptions.resourceRoot,
        entry: resourceOptions.entry
      });
      if (typeof expectedResource?.identity !== 'string' || !expectedResource.identity)
        throw Error();
    } catch {
      throw Error('late_draft_resource_unavailable');
    }
  }

  const previous = Object.getOwnPropertyDescriptor(inner, marker);
  if (previous) {
    const installed = previous.value;
    if (
      installed?.protocol === protocol &&
      installed.outer === outer &&
      installed.frame === frame &&
      typeof installed.dispose === 'function'
    )
      return installed;
    throw Error('late_draft_bootstrap_conflict');
  }

  let state = 'waiting',
    renderer,
    disposed = false;
  const api = Object.freeze({
    postMessage(message) {
      // The preload's existing channel accepts the same envelope as the
      // native API. Keep that API, its state, and its single acquisition intact.
      return send.call(outer, 'onmessage', { message, transfer: [] });
    }
  });
  function removeListener() {
    try {
      inner.removeEventListener('message', receive, true);
    } catch {}
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    state = 'disposed';
    removeListener();
    try {
      renderer?.dispose();
    } catch {}
    renderer = undefined;
    try {
      if (Object.getOwnPropertyDescriptor(inner, marker)?.value === controller)
        delete inner[marker];
    } catch {}
  }
  function receive(event) {
    if (state !== 'waiting' || event.source !== outer || event.origin !== origin) return;
    const value = event.data;
    if (
      !value ||
      typeof value !== 'object' ||
      Array.isArray(value) ||
      Object.keys(value).some(
        (key) => !['type', 'token', 'epoch', 'resourceRoot', 'entry'].includes(key)
      ) ||
      value.type !== 'codex-phone-control-draft-bootstrap' ||
      typeof value.token !== 'string' ||
      !/^[a-f0-9]{64}$/.test(value.token) ||
      typeof value.epoch !== 'string' ||
      !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value.epoch)
    )
      return;
    let resource;
    const hasRoot = Object.hasOwn(value, 'resourceRoot'),
      hasEntry = Object.hasOwn(value, 'entry');
    if (hasRoot || hasEntry) {
      try {
        if (!hasRoot || !hasEntry || typeof resourceValidator !== 'function') return;
        resource = resourceValidator({ resourceRoot: value.resourceRoot, entry: value.entry });
        if (
          typeof resource?.identity !== 'string' ||
          !resource.identity ||
          (expectedResource && resource.identity !== expectedResource.identity)
        )
          return;
      } catch {
        return;
      }
    } else if (expectedResource) return;
    try {
      // A host message queued for an older frame must not bind a new frame or
      // mutate the old buffered editor after normal native navigation.
      if (
        outer.document.getElementById('active-frame') !== frame ||
        frame.contentWindow !== inner ||
        outer.location.origin !== origin ||
        inner.location.origin !== origin
      ) {
        dispose();
        return;
      }
      event.stopImmediatePropagation();
      removeListener();
      state = 'installing';
      renderer = installRenderer(inner, {
        token: value.token,
        epoch: value.epoch,
        api,
        captureNativeContext,
        ...(resource
          ? {
              resourceRoot: resource.resourceRoot,
              entry: resource.entry,
              validateNativeResource: resourceValidator
            }
          : {})
      });
      if (!renderer || typeof renderer.dispose !== 'function') throw Error();
      if (disposed) {
        try {
          renderer.dispose();
        } catch {}
        renderer = undefined;
        return;
      }
      api.postMessage({
        type: 'codex-phone-control-draft-ready',
        token: value.token,
        epoch: value.epoch
      });
      if (!disposed) state = 'ready';
    } catch {
      // An incomplete bootstrap grants no writable capability and never
      // retries an installation automatically in a potentially partial state.
      removeListener();
      try {
        renderer?.dispose();
      } catch {}
      renderer = undefined;
      if (!disposed) state = 'failed';
    }
  }
  const controller = Object.freeze({
    protocol,
    outer,
    frame,
    get state() {
      return state;
    },
    dispose
  });
  Object.defineProperty(inner, marker, { configurable: true, value: controller });
  try {
    inner.addEventListener('message', receive, true);
  } catch {
    dispose();
    throw Error('late_draft_listener_unavailable');
  }
  return controller;
}

module.exports = { installLateDraftBootstrap };
