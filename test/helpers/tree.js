// Small helpers over a node tree, shared by the tests.
export function walkAll(node, fn) {
  fn(node);
  for (const c of node.children || []) walkAll(c, fn);
}
export function collect(node) {
  const out = [];
  walkAll(node, n => out.push(n));
  return out;
}
export const byIdOf = node => Object.fromEntries(collect(node).map(n => [n.id, n]));
