// The bundle: one JSON text that holds a whole workspace — files, the ID registry, the config, and
// every change set with its history. It is the only thing that travels between the page, a
// conversation and a repository, and whoever opens it uses the registry inside it.

import { openWorkspace } from './workspace.js';

export class BundleError extends Error {
  constructor(message) { super(message); this.name = 'BundleError'; }
}

export const BUNDLE_FORMAT = 'skill-bubble/bundle@1';

function toBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function fromBase64(text) {
  const s = atob(text);
  const bytes = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
  return bytes;
}

/** Serialize a workspace. `now` is an ISO timestamp, `tool` the version of the tool writing it. */
export function exportBundle(ws, { now, tool } = {}) {
  const files = {};
  for (const [path, value] of ws.files) files[path] = typeof value === 'string' ? { text: value } : { base64: toBase64(value) };
  return JSON.stringify({
    format: BUNDLE_FORMAT, exported: now ?? new Date().toISOString(), tool: tool ?? null,
    files, config: ws.config, registry: ws.registry,
    changeSets: ws.changeSets, history: ws.history, trash: ws.trash,
  }, null, 1);
}

/** Open a bundle as a workspace. Fields this version does not know are ignored. */
export function importBundle(text, { today } = {}) {
  let b;
  try { b = JSON.parse(text); } catch { throw new BundleError('this is not a bundle: it is not JSON'); }
  if (!b || b.format !== BUNDLE_FORMAT) throw new BundleError(`this is not a bundle this version can read (format: ${b && b.format})`);
  if (!b.files || typeof b.files !== 'object' || Array.isArray(b.files)) throw new BundleError('the bundle has no files');
  const files = new Map();
  for (const [path, f] of Object.entries(b.files)) {
    if (f && typeof f.text === 'string') files.set(path, f.text);
    else if (f && typeof f.base64 === 'string') {
      try { files.set(path, fromBase64(f.base64)); } catch { throw new BundleError(`the bundle's copy of ${path} is damaged`); }
    } else throw new BundleError(`the bundle's entry for ${path} has neither text nor bytes`);
  }
  const list = v => (Array.isArray(v) ? v : []);
  return openWorkspace({
    files, config: b.config || undefined, registry: b.registry || undefined, today,
    changeSets: list(b.changeSets), history: list(b.history), trash: list(b.trash),
  });
}
