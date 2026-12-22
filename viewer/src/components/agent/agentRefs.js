import { defaultUrlTransform } from 'react-markdown';

const PROTOCOL = 'visivo:';

/** `visivo:<type>/<name>` as `{type, name}`, or null for any other link. */
export function parseRef(href) {
  if (typeof href !== 'string' || !href.startsWith(PROTOCOL)) return null;
  const rest = href.slice(PROTOCOL.length);
  const slash = rest.indexOf('/');
  if (slash < 1 || slash === rest.length - 1) return null;
  try {
    return { type: rest.slice(0, slash), name: decodeURIComponent(rest.slice(slash + 1)) };
  } catch {
    return null;
  }
}

/** Where a reference opens: a run's row on the runs page, an object's editor. */
export function refPath(ref) {
  if (ref.type === 'run') return `/workspace/runs?run=${encodeURIComponent(ref.name)}`;
  return `/workspace?edit=${encodeURIComponent(`${ref.type}:${ref.name}`)}`;
}

export const urlTransform = url =>
  typeof url === 'string' && url.startsWith(PROTOCOL) ? url : defaultUrlTransform(url);
