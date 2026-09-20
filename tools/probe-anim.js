// tools/probe-anim.js
//
// Наблюдатель анимации: крутит кадры движка в скрытом окне ~2.5 c и меряет,
// какие кости реально движутся (макс. дельта мирового угла между сэмплами).
// Помогает понять источник «странных движений» юбки/волос/рук.
// Запуск: node_modules/.bin/electron tools/probe-anim.js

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
    const noise = /WebGL|GPU stall|CSP|sandbox|Deprecation|deprecated|SavePage|GL_|Security Warning/i.test(message);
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

  // флага нет, тикаем движок сами
  await evalIn(`() => {
    const e = window.__vh?.state?.vrmEngine;
    if (e) e._visible = true;
    window.__smokeDriver && clearInterval(window.__smokeDriver);
    window.__smokeDriver = setInterval(() => {
      const e = window.__vh?.state?.vrmEngine;
      if (e && e.vrm) e._tick(performance.now());
    }, 33);
    return true;
  }`).catch(() => {});

  const report = await petWin.webContents.executeJavaScript(`(async () => {
    const e = window.__vh.state.vrmEngine;
    const vrm = e.vrm;
    const sb = vrm.springBoneManager;
    const b0 = sb.__stepCalls || 0;
    for (let i = 0; i < 40; i++) vrm.update(0.033);
    const b1 = sb.__stepCalls || 0;
    const tickNow = e._lastNow || 0;
    const first = (() => { for (const j of sb.joints) return j; })();
    const t0 = first ? first._currentTail.clone() : null;
    vrm.update(0.033);
    const t1 = first ? first._currentTail.clone() : null;
    console.error('TAIL ' + JSON.stringify({ n: first && (first.bone || first._bone) ? (first.bone || first._bone).name : '?', d: t0 && t1 ? t0.distanceTo(t1) : -1, t0: t0 && [t0.x, t0.y, t0.z], t1: t1 && [t1.x, t1.y, t1.z] }));
    console.error('SBCFG ' + JSON.stringify({
      same: sb === vrm.springBoneManager,
      updType: typeof vrm.springBoneManager.update,
      wrapped: String(vrm.springBoneManager.update).indexOf('origUpdate') !== -1,
      joints: sb.joints ? (sb.joints.size || sb.joints.length) : null,
      step0: b0, step1: b1, lastNow: tickNow
    }));
    const THREE = window.THREE;
    const jointInfo = sb ? { joints: sb.joints ? sb.joints.length : -1, colliders: sb.colliders ? sb.colliders.length : -1 } : null;
    const cfg = [];
    if (sb && sb.joints) {
      for (const j of sb.joints) {
        const n = j.bone ? j.bone.name : (j._bone && j._bone.name);
        if (n && n.indexOf('Bust') !== -1 && cfg.length < 4) {
          cfg.push({ n, s: j.settings, colliders: Array.isArray(j.colliderGroups) ? j.colliderGroups.length : -1 });
        }
      }
    }
	if (cfg.length) console.log('BUSTCFG ' + JSON.stringify(cfg));

    const bones = [];
    const fixed = { head: 1, leftUpperArm: 1, rightUpperArm: 1, hips: 1, leftHand: 1, rightHand: 1 };
    vrm.scene.traverse((o) => {
      if (!o.isBone && !(o.isObject3D && o.type === 'Bone')) return;
      if (fixed[o.name]) return;
      if (/hair|bang|side|tail|swing|skirt|coat|dress|apron|ribbon|neck|ear|twintail/i.test(o.name)) {
        bones.push(o.name);
      }
    });
    const uniq = [...new Set(bones)].slice(0, 16);
    if (sb && sb.joints) {
      for (const j of sb.joints) {
        const n = j.bone ? j.bone.name : (j._bone && j._bone.name);
        if (n) uniq.push('SB:' + n);
      }
    }
    const names = [...new Set(uniq)];
    if (names.indexOf('head') === -1) names.unshift('head');
    const tails = [];
    if (sb && sb.joints) {
      let ti = 0;
      for (const j of sb.joints) {
        if (ti >= 4) break;
        const n = j.bone ? j.bone.name : (j._bone && j._bone.name);
        tails.push({ n, t: j._currentTail ? j._currentTail.clone() : null, s: j.settings });
        ti++;
      }
    }
    const readT = () => {
      const out = {};
      let ti = 0;
      for (const j of sb && sb.joints) { if (!j) break; if (ti >= 4) break; const n = j.bone ? j.bone.name : '?'; out['T:' + n] = { x: j._currentTail.x, y: j._currentTail.y, z: j._currentTail.z }; ti++; }
      return out;
    };
    const rot = (name, deg) => {
      const data = { head: { rotation: [0, -Math.sin(deg / 2), 0, Math.cos(deg / 2)] } };
      try { vrm.humanoid.setNormalizedPose(data); } catch (err) {}
    };
    const rootBase = e.root.rotation.y;
    const read = () => {
      vrm.scene.updateWorldMatrix(true, true);
      const rootW = new THREE.Quaternion();
      vrm.scene.getWorldQuaternion(rootW);
      const rootInv = rootW.invert();
      const out = {};
      for (const n of names) {
        const b = vrm.humanoid.getBoneNode(n) || vrm.scene.getObjectByName(n.replace(/^SB:/, ''));
        if (!b) continue;
        const w = new THREE.Quaternion();
        b.getWorldQuaternion(w);
        out[n] = rootInv.clone().multiply(w);
      }
      return out;
    };

    const maxD = {};
    const histo = {};
    let prev = read();
    for (let i = 0; i < 44; i++) {
      e.root.rotation.y = rootBase + (i < 4 ? 0.5 : i < 8 ? -0.3 : 0);
      const cur = read();
      const curT = readT();
      Object.assign(cur, curT);
      for (const n of Object.keys(cur)) {
        const q = prev[n];
        if (!q) continue;
        let ang;
        if (n.indexOf('T:') === 0) {
          const dx = q.x - cur[n].x, dy = q.y - cur[n].y, dz = q.z - cur[n].z;
          ang = 100 * Math.sqrt(dx * dx + dy * dy + dz * dz);
        } else {
          const delta = q.invert().multiply(cur[n]);
          ang = 2 * Math.acos(Math.min(1, Math.abs(delta.w))) * 180 / Math.PI;
        }
        if (!maxD[n]) { maxD[n] = 0; histo[n] = []; }
        if (ang > maxD[n]) maxD[n] = ang;
        histo[n].push(ang);
      }
      prev = cur;
      await new Promise((r) => setTimeout(r, 50));
    }
    const sorted = Object.entries(maxD)
      .map(([n, max]) => { const h = histo[n]; const first = h.slice(0, 12).reduce((a, b) => a + b, 0) / 12; const last = h.slice(-12).reduce((a, b) => a + b, 0) / 12; return { n, max: +max.toFixed(2), avg0: +first.toFixed(2), avgEnd: +last.toFixed(2) }; })
      .filter((x) => x.max > 1)
      .sort((a, b) => b.avgEnd - a.avgEnd)
      .slice(0, 24);
    const sbEnabled = sb ? sb.enabled : undefined;
    return { jointInfo, springEnabled: sbEnabled !== undefined ? sbEnabled : 'n/a', moving: sorted, cfg, stepCalls: sb.__stepCalls, sbcall: sb && sb.update ? String(sb.update).indexOf('origUpdate') !== -1 : false };
  })()`).catch((err) => `ERR: ${err && err.stack || err}`);

  if (typeof report === 'string') {
    console.log('RESULT eval failed:', report);
    app.exit(1);
    return;
  }
  console.log('RESULT springBone:', JSON.stringify(report.jointInfo), 'enabled=', report.springEnabled, 'stepCalls=', report.stepCalls, 'wrapped=', report.sbcall);
  for (const m of report.moving) console.log('MOVE', JSON.stringify(m));
  for (const c of report.cfg) console.log('BUSTCFG', JSON.stringify(c));
  app.exit(0);
});