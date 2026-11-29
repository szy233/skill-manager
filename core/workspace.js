// A workspace: one or more skills, parsed, with stable IDs. It is a value — nothing in the kernel
// changes a workspace in place; every operation returns a new one.

import { normalizeConfig, defaultConfig } from './config.js';
import { normalizeFiles, buildGraph, measureBudgets } from './graph.js';
import { resolveRefs } from './refs.js';
import { emptyRegistry, bind, remap } from './anchors.js';

const todayIso = () => new Date().toISOString().slice(0, 10);

/**
 * Open a set of files as a workspace. Only the named properties are read, so an existing workspace
 * spread with new files — { ...ws, files } — is a valid argument. Nothing passed in is modified.
 */
export function openWorkspace({ files, config, registry, changeSets = [], history = [], trash = [], today = todayIso(), pins = [] }) {
  const normalFiles = normalizeFiles(files);
  const cfg = normalizeConfig(config || defaultConfig(normalFiles));
  const { tree } = buildGraph(normalFiles, cfg);
  const refStats = resolveRefs(tree, cfg);
  const reg = structuredClone(registry || emptyRegistry());
  const { pidToSid, report } = bind(tree, reg, { today, pins });
  const byId = remap(tree, pidToSid, Object.keys(reg.nodes));
  reg.nodes = Object.fromEntries(Object.entries(reg.nodes).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  return {
    files: normalFiles, config: cfg, registry: reg, tree, byId,
    budgets: measureBudgets(normalFiles, cfg), bindReport: report, refStats,
    changeSets, history, trash,
  };
}

/** The node an ID names, or null. `X@text` is accepted for `X` (an older page gave some units that suffix). */
export function resolveId(ws, id) {
  if (typeof id !== 'string') return null;
  return ws.byId.get(id) || (id.endsWith('@text') ? ws.byId.get(id.slice(0, -'@text'.length)) : null) || null;
}
