// The bundle: one JSON text that holds a whole workspace — files, the ID registry, the config, and
// every change set with its history. It is the only thing that travels between the page, a
// conversation and a repository, and whoever opens it uses the registry inside it.

import { openWorkspace } from './workspace.js';
import { reviveChangeSet } from './changeset.js';

export class BundleError extends Error {
  constructor(message) { super(message); this.name = 'BundleError'; }
}

export const BUNDLE_FORMAT = 'skill-bubble/bundle@1';

const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const isRegistry = r => isObject(r) && isObject(r.nodes) && Object.values(r.nodes).every(isObject);
/** A relative path with no empty, "." or ".." segment: it cannot leave the folder it is written into. */
const isSafePath = p => typeof p === 'string' && p !== '' && !p.startsWith('/') && !/^[A-Za-z]:/.test(p) &&
  p.split(/[\\/]/).every(seg => seg !== '' && seg !== '.' && seg !== '..');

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

const MAX_BYTES = 20_000_000;
const isText = v => typeof v === 'string' && v.length > 0;
/** A file map as a history entry holds it: path → text, or null for a file that was not there. */
const isFileMap = v => isObject(v) && Object.entries(v).every(([path, text]) => isSafePath(path) && (typeof text === 'string' || text === null));
/** A landing as the page and the tools read it; anything else in a bundle's history is not one. */
const isEntry = e => isText(e.id) && isText(e.changeSet) && Array.isArray(e.applied) && e.applied.every(isText) && isFileMap(e.before) && isFileMap(e.after);
const isTrash = t => isText(t.sid) && isText(t.path) && isText(t.text);

/**
 * Open a bundle as a workspace. Fields this version does not know are ignored; history entries and
 * trash items of the wrong shape are dropped; a landing is credited to AI only if the file says "ai".
 */
export function importBundle(text, { today, maxBytes = MAX_BYTES } = {}) {
  if (typeof text !== 'string') throw new BundleError('this is not a bundle: it is not text');
  if (text.length > maxBytes) throw new BundleError(`this file is too large to be a bundle (${text.length} characters; the limit is ${maxBytes})`);
  let b;
  try { b = JSON.parse(text); } catch { throw new BundleError('this is not a bundle: it is not JSON'); }
  if (!b || b.format !== BUNDLE_FORMAT) throw new BundleError(`this is not a bundle this version can read (format: ${b && b.format})`);
  if (!b.files || typeof b.files !== 'object' || Array.isArray(b.files)) throw new BundleError('the bundle has no files');
  const files = new Map();
  for (const [path, f] of Object.entries(b.files)) {
    if (!isSafePath(path)) throw new BundleError(`the bundle names a file outside the workspace: ${JSON.stringify(path)}`);
    if (f && typeof f.text === 'string') files.set(path, f.text);
    else if (f && typeof f.base64 === 'string') {
      try { files.set(path, fromBase64(f.base64)); } catch { throw new BundleError(`the bundle's copy of ${path} is damaged`); }
    } else throw new BundleError(`the bundle's entry for ${path} has neither text nor bytes`);
  }
  if (b.registry != null && !isRegistry(b.registry)) throw new BundleError('the bundle\'s ID registry is damaged');
  const list = v => (Array.isArray(v) ? v : []).filter(isObject);
  try {
    return openWorkspace({
      files, config: b.config || undefined, registry: b.registry || undefined, today,
      changeSets: list(b.changeSets).map(reviveChangeSet),
      history: list(b.history).filter(isEntry).map(e => ({ ...e, source: e.source === 'ai' ? 'ai' : 'human' })),
      trash: list(b.trash).filter(isTrash),
    });
  } catch (e) {
    if (e && e.name === 'ConfigError') throw new BundleError(`the bundle's config is damaged: ${e.message}`);
    throw e;
  }
}
