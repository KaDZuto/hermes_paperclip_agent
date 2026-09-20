const esbuild = require('esbuild');
const path = require('path');

const root = path.join(__dirname, '..');

esbuild.buildSync({
  entryPoints: [path.join(root, 'renderer/vrm-bundle.entry.mjs')],
  bundle: true,
  format: 'iife',
  globalName: 'VRMBundle',
  outfile: path.join(root, 'renderer/vrm-bundle.js'),
  minify: false,
  sourcemap: false,
  target: ['chrome120'],
  define: { 'process.env.NODE_ENV': '"production"' },
  logLevel: 'info'
});

console.log('vrm-bundle.js built: renderer/vrm-bundle.js');