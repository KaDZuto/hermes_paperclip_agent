// tools/probe-a-pose.js
//
// Эмпирический подбор «расслабленной» A-позы для VRM-модели: вращает руки
// (upperArm) от T-позы вниз через setNormalizedPose и меряет мировое положение
// кистей. Ничего не показывает на экране (скрытое окно).
// Запуск: node_modules/.bin/electron tools/probe-a-pose.js

const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const models = JSON.parse(fs.readFileSync(path.join(ROOT, 'resources', 'models_manifest.json'), 'utf8'));
const vrmModel = models.find((m) => m.id === 'asuna_vrm') || { id: 'asuna_vrm', type: 'vrm' };

let petWin = null;

app.commandLine.appendSwitch('enable-unsafe-swiftshader');
app.commandLine.appendSwitch('use-gl', 'swiftshader');
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('enable-webgl');

ipcMain.handle('init:get', () => ({ settings: {}, models, resourcesBase: path.join(ROOT, 'resources'), memoryCount: 0 }));
ipcMain.handle('model:setCurrent', (_e, id) => { petWin?.webContents.send('model:set', id); return id; });
ipcMain.handle('settings:patch', () => ({}));
ipcMain.handle('window:drag', () => 0);
ipcMain.handle('window:resetPosition', () => 0);
ipcMain.handle('window:setSize', () => 0);
ipcMain.handle('window:toggleAlwaysOnTop', () => 0);
ipcMain.handle('window:hide', () => 0);
ipcMain.handle('window:quit', () => 0);
ipcMain.handle('control:open', () => 0);
ipcMain.handle('llm:chat', () => ({ display: '(probe) ok' }));
ipcMain.handle('voice:send', () => 0);
ipcMain.handle('avatar:react', () => 0);
ipcMain.handle('avatar:touch', () => 0);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function evalIn(code) {
  return await petWin.webContents.executeJavaScript(`(${code})()`);
}
async function waitLoad(expr, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try { if (await evalIn(expr)) return true; } catch (e) {}
    await sleep(150);
  }
  return false;
}

app.whenReady().then(async () => {
  petWin = new BrowserWindow({
    width: 400, height: 520, show: false, skipTaskbar: true, focusable: false,
    transparent: true, frame: false, backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(ROOT, 'preload.js'), contextIsolation: true,
      nodeIntegration: false, backgroundThrottling: false
    }
  });
  petWin.webContents.on('console-message', (_e, level, message) => {
    const noise = /WebGL|GPU stall|CSP|sandbox|Deprecation|deprecated|SavePage|GL_/i.test(message);
    if (level >= 2 && !noise) console.log('[renderer:error]', message.slice(0, 200));
  });

  await petWin.loadFile(path.join(ROOT, 'renderer', 'index.html'));
  await sleep(1500);
  petWin.webContents.send('model:set', vrmModel.id);
  if (!await waitLoad(`() => !!window.__vh?.state?.vrmEngine?.vrm`, 20000)) {
    console.log('RESULT: модель не загрузилась');
    app.exit(1);
    return;
  }

  const rows = await petWin.webContents.executeJavaScript(`(async () => {
    const e = window.__vh.state.vrmEngine;
    const vrm = e.vrm;
    const THREE = window.THREE;
    const getWorld = (n) => {
      const b = vrm.humanoid.getBoneNode(n);
      b.updateWorldMatrix(true, false);
      const pos = new THREE.Vector3();
      b.matrixWorld.decompose(pos, new THREE.Quaternion(), new THREE.Vector3());
      return { x: pos.x, y: pos.y, z: pos.z };
    };
    const measure = (tag) => {
      const lh = getWorld('leftHand'), rh = getWorld('rightHand');
      const la = getWorld('leftUpperArm'), ra = getWorld('rightUpperArm');
      const hip = getWorld('hips');
      return { tag,
        lhY: +(lh.y - hip.y).toFixed(1), rhY: +(rh.y - hip.y).toFixed(1),
        lhX: +(lh.x - hip.x).toFixed(1), rhX: +(rh.x - hip.x).toFixed(1),
        lhZ: +(lh.z - hip.z).toFixed(1), rhZ: +(rh.z - hip.z).toFixed(1) };
    };
    const out = [measure('T-pose (базово)')];
    const quat = (x, y, z) => new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z, 'XYZ')).toArray();
    const cand = [
      ['z=+15', [0, 0, 15]],
      ['z=+25', [0, 0, 25]],
      ['z=+35', [0, 0, 35]],
      ['z=+45', [0, 0, 45]],
      ['z=+55', [0, 0, 55]],
      ['z=+65', [0, 0, 65]],
      ['z=+75', [0, 0, 75]]
    ];
    for (const [tag, [dx, dy, dz]] of cand) {
      const rL = quat(dx * Math.PI / 180, dy * Math.PI / 180, dz * Math.PI / 180);
      const rR = quat(dx * Math.PI / 180, dy * Math.PI / 180, -dz * Math.PI / 180);
      vrm.humanoid.setNormalizedPose({ leftUpperArm: { rotation: rL }, rightUpperArm: { rotation: rR } });
      vrm.humanoid.update();
      e.scene.updateWorldMatrix(true, true);
      out.push(measure(tag));
    }
    return out;
  })()`).catch((err) => `ERR: ${err && err.stack || err}`);

  if (typeof rows === 'string') {
    console.log('RESULT eval failed:', rows);
    app.exit(1);
    return;
  }
  console.log('RESULT table:');
  for (const r of rows) console.log(JSON.stringify(r));
  app.exit(0);
});