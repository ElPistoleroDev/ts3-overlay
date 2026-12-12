// Writes CHANGELOG.md from changelog.json (the same entries Settings -> About shows), so the version history can be
// read on GitHub. release.ps1 runs it before every release; run it by hand with: node scripts/changelog-md.js
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const entries = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));

// {hotkeyPlate} in a "how" line becomes the default hotkey from main.js's DEFAULTS, e.g. `Alt+Shift+P`
const mainSrc = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
const hotkey = (name) => (mainSrc.match(new RegExp(`\\b${name}:\\s*'([^']*)'`)) || [])[1] || name;
const how = (s) => String(s).replace(/\{([^}]+)\}/g, (_, k) => `\`${/^hotkey/.test(k) ? hotkey(k) : k}\``);

const KINDS = ['added', 'changed', 'fixed', 'removed'];
const item = (c) => {
  if (typeof c === 'string') return c;
  if (c.admin) return null; // (old admin-only notes)
  if (!c.title) return c.text;
  return `**${c.title}**: ${c.text}${c.how ? ` (${how(c.how)})` : ''}`;
};
const list = (items) => (items || []).map(item).filter(Boolean).map((t) => `- ${t}`);

const out = [
  '# Changelog',
  '',
  'Every version of TS3 Overlay, newest first. Beta versions (`-beta`) are released on GitHub as pre-releases.',
  'This file is generated from `changelog.json` by `scripts/changelog-md.js`; edit that file instead.',
  '',
];
for (const e of entries) {
  const groups = KINDS.map((k) => [k, list(e[k])]).filter(([, l]) => l.length);
  const plain = list(e.changes);
  if (!groups.length && !plain.length) continue;
  out.push(`## ${e.version} - ${e.date}`, '');
  for (const [k, l] of groups) out.push(`### ${k[0].toUpperCase()}${k.slice(1)}`, '', ...l, '');
  if (plain.length) out.push(...plain, '');
}
fs.writeFileSync(path.join(root, 'CHANGELOG.md'), out.join('\n'));
console.log(`CHANGELOG.md: ${entries.length} versions`);
