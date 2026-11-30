// Which GitHub Releases are missing. A version is released when CHANGELOG.md has a section for it
// and package.json on main carried it: the tag goes on the first commit that carried it, and the
// notes are that section. Versions that already have a release are left alone, so running this
// again changes nothing.
//
//   node tools/release-plan.mjs        prints one JSON line per missing release: {tag, version, commit, notes}
//
// Used by .github/workflows/release.yml.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const HEADING = /^## (\d+\.\d+\.\d+)\b.*$/;

export function notesFor(changelog, version) {
  const lines = changelog.split('\n');
  const start = lines.findIndex(l => HEADING.exec(l)?.[1] === version);
  if (start < 0) return null;
  let end = lines.findIndex((l, i) => i > start && /^## /.test(l));
  if (end < 0) end = lines.length;
  return lines.slice(start + 1, end).join('\n').trim();
}

// history: oldest first, [{commit, version}] for each commit that touched package.json.
export function releasePlan({ history, changelog, tags }) {
  const have = new Set(tags);
  const first = new Map();
  for (const { commit, version } of history) if (!first.has(version)) first.set(version, commit);
  const plan = [];
  for (const [version, commit] of first) {
    const tag = `v${version}`;
    if (have.has(tag)) continue;
    const notes = notesFor(changelog, version);
    if (notes === null) continue;
    plan.push({ tag, version, commit, notes });
  }
  return plan;
}

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8' }).trim();
}

if (resolve(process.argv[1] ?? '') === resolve(import.meta.filename)) {
  const commits = git('log', '--first-parent', '--reverse', '--format=%H', 'HEAD', '--', 'package.json').split('\n').filter(Boolean);
  const history = commits.map(commit => ({ commit, version: JSON.parse(git('show', `${commit}:package.json`)).version }));
  const changelog = readFileSync('CHANGELOG.md', 'utf8');
  // RELEASED: the tags that already have a GitHub Release, one per line (the workflow asks gh).
  // A tag pushed without its release still gets the release.
  const tags = (process.env.RELEASED ?? git('tag', '--list')).split('\n').map(s => s.trim()).filter(Boolean);
  for (const r of releasePlan({ history, changelog, tags })) console.log(JSON.stringify(r));
}
