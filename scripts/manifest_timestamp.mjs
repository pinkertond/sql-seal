#!/usr/bin/env node
import fs from 'fs';
import path from 'path';

function formatTimestamp(date = new Date()) {
  const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const m = months[date.getMonth()];
  const d = date.getDate();
  const y = date.getFullYear();
  let h = date.getHours();
  const ampm = h >= 12 ? 'pm' : 'am';
  h = h % 12;
  if (h === 0) h = 12;
  const mins = String(date.getMinutes()).padStart(2, '0');
  return `${m} ${d}, ${y} ${h}:${mins}${ampm}`;
}

function main() {
  const outPath = process.argv[2] || 'manifest.json';
  const pkg = JSON.parse(fs.readFileSync(path.resolve('package.json'), 'utf8'));
  const manifestPath = path.resolve('manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  const ts = formatTimestamp();
  const versionWithTs = `${pkg.version} (${ts})`;

  const updated = { ...manifest, version: versionWithTs };
  fs.writeFileSync(path.resolve(outPath), JSON.stringify(updated, null, 2) + '\n', 'utf8');
  console.log(`Wrote ${outPath} with version: ${versionWithTs}`);
}

main();
