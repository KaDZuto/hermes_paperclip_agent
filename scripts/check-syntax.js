const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const skip = new Set(['node_modules', '.git', 'dist', 'release', 'build']);

function collect(dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    if (skip.has(name)) continue;
    const full = path.join(dir, name);
    const st = fs.statSync(full);
    if (st.isDirectory()) collect(full, out);
    else if (name.endsWith('.js')) out.push(full);
  }
  return out;
}

const files = collect(root);
let failed = 0;
for (const file of files) {
  const r = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (r.status !== 0) {
    failed++;
    process.stderr.write(`\n[syntax] FAIL ${path.relative(root, file)}\n`);
    process.stderr.write(r.stderr || '');
  }
}
if (failed) {
  console.error(`\nSyntax check failed: ${failed}/${files.length} file(s).`);
  process.exit(1);
}
console.log(`Syntax check passed: ${files.length} JavaScript file(s).`);
