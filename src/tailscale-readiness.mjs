const state = (code, action, extra = {}) => ({ code, action, ...extra });
export function tailscaleReadiness({
  available = true,
  status,
  serve,
  origin,
  webPort = 4863,
  httpsPort = 8443
} = {}) {
  if (!available) return state('missing', 'Install Tailscale on this PC and phone, then recheck.');
  if (!status || typeof status !== 'object')
    return state('unavailable', 'Tailscale status could not be read. Open Tailscale and recheck.');
  if (['NeedsLogin', 'NeedsMachineAuth', 'NoState'].includes(status.BackendState))
    return state(
      'signed_out',
      'Open Tailscale, complete sign-in or device approval, then recheck.'
    );
  if (status.BackendState !== 'Running' || status.Self?.Online === false)
    return state('offline', 'Connect this PC in Tailscale and recheck.');
  const dns = status.Self?.DNSName?.replace(/\.$/, '').toLowerCase();
  if (
    typeof dns !== 'string' ||
    dns.length > 253 ||
    !/^([a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+ts\.net$/.test(dns)
  )
    return state('dns_unavailable', 'Wait for the private Tailscale DNS name, then recheck.');
  let selected;
  try {
    selected = new URL(origin || 'https://' + dns + ':' + httpsPort);
    if (
      selected.protocol !== 'https:' ||
      selected.hostname !== dns ||
      selected.origin !== (origin || selected.origin) ||
      selected.username ||
      selected.password
    )
      throw Error();
  } catch {
    return state(
      'origin_mismatch',
      'The saved private route belongs to a different Tailscale address. Review it before changing routes.'
    );
  }
  const port = Number(selected.port || 443),
    host = selected.hostname + ':' + port,
    target = 'http://127.0.0.1:' + webPort;
  if (!Number.isInteger(port) || (port !== 443 && port < 1024) || port > 65535)
    return state('port_invalid', 'Choose a private HTTPS port from 1024 to 65535.');
  if (!serve || typeof serve !== 'object')
    return state(
      'route_unavailable',
      'Existing Tailscale routes could not be inspected. Recheck before configuring.'
    );
  if (serve.AllowFunnel?.[host] === true)
    return state(
      'public_route',
      'This port has public Funnel access. Choose a different private port; setup will not change that route.'
    );
  const tcp = serve.TCP?.[port],
    handlers = serve.Web?.[host]?.Handlers;
  if ((tcp && !tcp.HTTPS) || (handlers?.['/'] && handlers['/'].Proxy !== target))
    return state(
      'route_conflict',
      'That HTTPS port serves another application. Choose another port.',
      { port }
    );
  if (
    tcp?.HTTPS === true &&
    handlers?.['/']?.Proxy === target &&
    Object.keys(handlers).length === 1
  )
    return state('ready', 'The private route is ready. Connect the phone to the same tailnet.', {
      origin: selected.origin,
      host,
      port,
      target
    });
  // Refuse to reconfigure a port containing any other handler or unknown TCP mode.
  if (tcp || (handlers && Object.keys(handlers).length))
    return state(
      'route_conflict',
      'This port already has a route. Choose an unused private port.',
      { port }
    );
  return state('needs_route', 'Create a private HTTPS route for Bridge on this unused port.', {
    origin: selected.origin,
    host,
    port,
    target
  });
}
export function ownedRouteStillMatches(owned, serve) {
  return Boolean(
    owned?.created === true &&
    typeof owned.host === 'string' &&
    typeof owned.target === 'string' &&
    /^[a-z0-9.-]+\.ts\.net:(\d{1,5})$/.test(owned.host) &&
    serve?.TCP?.[Number(owned.host.slice(owned.host.lastIndexOf(':') + 1))]?.HTTPS === true &&
    serve?.Web?.[owned.host]?.Handlers?.['/']?.Proxy === owned.target &&
    Object.keys(serve.Web[owned.host].Handlers).length === 1 &&
    !serve.AllowFunnel?.[owned.host]
  );
}
