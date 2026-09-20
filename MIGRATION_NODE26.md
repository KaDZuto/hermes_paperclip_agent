# Node.js 26 / Electron migration

This version is prepared for an external Node.js 26 toolchain.

- Node: 26.8.1 (`.nvmrc`, `.node-version`, `package.json.engines`)
- Electron: 44.4.0
- electron-builder: 26.15.3
- `npm run check` performs a JavaScript syntax check outside `node_modules`.
- Fixed the syntax error in `renderer/gestures.js` caused by an extra closing brace.

The execution environment used to prepare this archive has no npm registry access, so a full networked dependency installation was not possible here. On the target machine run:

```bash
npm install
npm run check
npm start
```

For a production package:

```bash
npm run dist
```
