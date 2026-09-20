// tools/vrm-smoke-test.js
//
// Автономный smoke-тест VRM-интеграции: запускает index.html в СКРЫТОМ окне
// (ничего не показывается на экране, клики не перехватываются), грузит
// VRM-модель и проверяет ключевые пути. Обходит main.js.
// Запуск: node_modules/.bin/electron tools/vrm-smoke-test.js
// Отчёт: PASS/FAIL по каждому шагу. Выходной код 0 = зелёный.

const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const MANIFEST = path.join(ROOT, 'resources', 'models_manifest.json');

const models = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
const vrmModel = models.find((m) => m.id === 'asuna_vrm') || { id: 'asuna_vrm', type: 'vrm' };
const live2dModel = models.find((m) => m.type !== 'vrm') || { id: 'asuna_01' };

const results = [];
function record(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`[smoke] ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}

let petWin = null;
const consoleLog = [];

app.commandLine.appendSwitch('enable-unsafe-swiftshader');
app.commandLine.appendSwitch('use-gl', 'swiftshader');
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('enable-webgl');

ipcMain.handle('init:get', () => ({
  settings: {},
  models,
  resourcesBase: path.join(ROOT, 'resources'),
  memoryCount: 0
}));
ipcMain.handle('model:setCurrent', (_e, id) => {
  petWin?.webContents.send('model:set', id);
  return id;
});
ipcMain.handle('settings:patch', (_e, patch) => patch);
ipcMain.handle('window:drag', () => 0);
ipcMain.handle('window:resetPosition', () => 0);
ipcMain.handle('window:setSize', () => 0);
ipcMain.handle('window:toggleAlwaysOnTop', () => 0);
ipcMain.handle('window:hide', () => 0);
ipcMain.handle('window:quit', () => 0);
ipcMain.handle('control:open', () => 0);
ipcMain.handle('llm:chat', () => ({ display: '(smoke) ok' }));
ipcMain.handle('voice:send', () => 0);
ipcMain.handle('avatar:react', () => 0);
ipcMain.handle('avatar:touch', () => 0);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function evalIn(code) {
  const r = await petWin.webContents.executeJavaScript(`(${code})()`);
  return r;
}

async function waitFor(predCode, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if (await evalIn(predCode)) return true;
    } catch (e) { /* пробуем дальше */ }
    await sleep(150);
  }
  record(label, false, `таймаут ${timeoutMs} мс`);
  return false;
}

async function guarded(name, code) {
  try {
    const r = await evalIn(code);
    if (r && r.ok === false) record(name, false, r.detail);
    else return r;
  } catch (e) {
    record(name, false, String(e && e.message || e));
  }
  return null;
}

app.whenReady().then(async () => {
  petWin = new BrowserWindow({
    width: 400,
    height: 520,
    show: false,
    skipTaskbar: true,
    focusable: false,
    transparent: true,
    frame: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(ROOT, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  });

  petWin.webContents.on('console-message', (_e, level, message, line, sourceId) => {
    const src = sourceId?.split(/[\\/]/).pop() || '';
    const noise = /WebGL|GL (Driver|_CLOSE_PATH_NV)|CONTEXT_LOST|loseContext|GPU stall|CSP|sandbox|Deprecation|deprecated|SavePage/i.test(message);
    if (level >= 2 && !noise) record(`console:error:${src}:${line}`, false, message.slice(0, 200));
    consoleLog.push({ level, message });
  });
  petWin.webContents.on('render-process-gone', (_e, d) => {
    record('renderer жив', d.reason === 'clean-exit', d.reason);
  });

  await petWin.loadFile(path.join(ROOT, 'renderer', 'index.html'));
  await sleep(1500);

  const globals = await guarded('глобалы определены', `() => ({
    THREE: typeof window.THREE,
    GLTFLoader: typeof window.GLTFLoader,
    VRMEngine: typeof window.VRMEngine,
    AvatarAdapter: typeof window.AvatarAdapter,
    VRM_GESTURES: Array.isArray(window.VRM_GESTURE_NAMES) ? window.VRM_GESTURE_NAMES.length : -1,
    adapter: !!window.__vh?.state?.adapter
  })`);
  if (globals) {
    record('THREE', true, globals.THREE);
    record('GLTFLoader', globals.GLTFLoader === 'function', String(globals.GLTFLoader));
    record('VRMEngine', globals.VRMEngine === 'function', String(globals.VRMEngine));
    record('AvatarAdapter', globals.AvatarAdapter === 'function', String(globals.AvatarAdapter));
    record('VRM_GESTURE_NAMES', globals.VRM_GESTURES >= 28, `${globals.VRM_GESTURES} жестов`);
    record('adapter в state', globals.adapter === true, '');
  }

  petWin.webContents.send('model:set', vrmModel.id);
  await waitFor(`() => window.__vh?.state?.currentType === 'vrm'`, 8000, 'currentType -> vrm');
  await waitFor(`() => !!window.__vh?.state?.vrmEngine?.vrm`, 15000, 'VRM-модель загружена');

  const vState = await guarded('VRM в состоянии движка', `() => ({
    type: window.__vh.state.currentType,
    modelId: window.__vh.state.vrmEngine?.loadedModelId,
    hasVrm: !!window.__vh.state.vrmEngine?.vrm,
    exprCount: (window.__vh.state.vrmEngine?.expressions?.expressionKeys || []).length,
    vrmVisible: document.getElementById('vrm-canvas').style.display !== 'none',
    live2dHidden: document.getElementById('live2d-canvas').style.display === 'none'
  })`);
  if (vState) {
    record('currentType=vrm', vState.hasVrm && vState.type === 'vrm', `${vState.modelId}`);
    record('vrm-canvas показан', vState.vrmVisible, '');
    record('live2d-canvas спрятан', vState.live2dHidden, '');
    record('expressions привязаны (14)', vState.exprCount >= 14, `${vState.exprCount} кейсов`);
  }

  await sleep(500);
  // Скрытое окно не шлёт requestAnimationFrame — крутим кадры движка сами.
  await evalIn(`() => {
    window.__smokeDriver && clearInterval(window.__smokeDriver);
    window.__smokeDriver = setInterval(() => {
      const e = window.__vh?.state?.vrmEngine;
      if (e && e._visible && e.vrm) e._tick(performance.now());
    }, 33);
    return true;
  }`).catch(() => {});
  await sleep(500);
  const gpu = await guarded('геометрия отправлена в GPU', `() => {
    const e = window.__vh.state.vrmEngine;
    if (!e?.renderer || !e.vrm) return { ok: false, detail: 'движок/модель нет' };
    const info = e.renderer.info.render;
    const before = { calls: info.calls, triangles: info.triangles };
    e._tick(performance.now());
    const after = { calls: info.calls, triangles: info.triangles };
    let retriang = -1;
    let relook = 'в оригинальном кадре';
    if (after.triangles === 0) {
      e.camera.lookAt(0, 0, 0);
      e._tick(performance.now() + 33);
      retriang = info.triangles;
      relook = \`после lookAt(0,0,0): triangles=\${retriang}\`;
    }
    const meshes = [];
    e.vrm.scene.traverse((o) => { if (o.isMesh) meshes.push({ n: o.name, vis: o.visible, idx: !!o.geometry.index, tris: o.geometry.index ? o.geometry.index.count : 0 }); });
    return {
      ok: after.triangles > 0 || retriang > 0,
      detail: \`before=\${JSON.stringify(before)} after=\${JSON.stringify(after)}; \${relook}; meshes=\${JSON.stringify(meshes)}\`
    };
  }`);
  if (gpu) record('геометрия отправлена в GPU', gpu.ok, gpu.detail);

  const emo = await guarded('F_HAPPY -> выражение VRM', `() => {
    window.__vh.applyAction({ expression: 'F_HAPPY' });
    return true;
  }`);
  await sleep(300);
  const emoW = await guarded('вес выражения > 0.3', `() => {
    const e = window.__vh.state.vrmEngine;
    if (!e?.vrm || !e.expressions.ready) return { ok: false, detail: 'expressions не готовы' };
    const key = e.expressions.resolve('F_HAPPY', e.vrm);
    if (!key) return { ok: false, detail: 'F_HAPPY не смаплен' };
    const w = e.vrm.expressionManager.getValue(key) || 0;
    return { ok: !!(w > 0.3), detail: \`\${key}=\${w.toFixed(2)}\` };
  }`);
  if (emoW) record('вес выражения > 0.3', emoW.ok, emoW.detail + (emo ? '' : ' (без вызова)'));

  await sleep(50);
  const gest = await guarded('жест small_jump запущен', `() => {
    window.__vh.applyAction({ gesture: 'small_jump' });
    return true;
  }`);
  await sleep(250);
  const gestW = await guarded('играет gesture-слой', `() => {
    const me = window.__vh.state.vrmEngine?.motionEngine;
    if (!me) return { ok: false, detail: 'motionEngine нет' };
    return { ok: me.isLayerBusy('gesture'), detail: '' };
  }`);
  if (gestW) record('играет gesture-слой', gestW.ok, gestW.detail + (gest ? '' : ' (без вызова)'));

  await sleep(400);
  const lipsync = await guarded('липсинк PARAM_MOUTH_OPEN_Y -> aa', `() => {
    const e = window.__vh.state.vrmEngine;
    if (!e?.vrm) return { ok: false, detail: 'vrm нет' };
    e.applyExplicitParams({ PARAM_MOUTH_OPEN_Y: 0.8 });
    return true;
  }`);
  await sleep(200);
  const lipW = await guarded('вес aa > 0.5', `() => {
    const e = window.__vh.state.vrmEngine;
    const w = e.vrm.expressionManager.getValue('aa');
    return { ok: !!(w >= 0.5), detail: \`aa=\${w.toFixed(2)}\` };
  }`);
  if (lipW) record('вес aa > 0.5', lipW.ok, lipW.detail);

  const back = await guarded('возврат на Live2D', `() => {
    window.vh.setCurrentModel('${live2dModel.id}');
    return true;
  }`);
  await sleep(250);
  await waitFor(`() => window.__vh?.state?.currentType === 'live2d'`, 8000, 'currentType -> live2d');
  const backState = await guarded('Live2D-возврат: vrm снят', `() => ({
    vrmNull: !window.__vh.state.vrmEngine?.vrm,
    vrmHidden: document.getElementById('vrm-canvas').style.display === 'none'
  })`);
  if (backState) {
    record('VRM выгружен (vrm=null)', backState.vrmNull, '');
    record('vrm-canvas спрятан', backState.vrmHidden, '');
  }

  const failed = results.filter((r) => !r.ok);
  const hardFail = failed.filter((r) => !r.name.startsWith('console:error'));
  const softFail = failed.filter((r) => r.name.startsWith('console:error'));
  console.log(`\n[smoke] Итого: ${results.length - failed.length}/${results.length} PASS, ` +
    `${softFail.length} консоль-ошибок, ${hardFail.length} функциональных FAIL, ` +
    `console:error записей: ${consoleLog.filter((l) => l.level >= 2).length}`);
  app.exit(hardFail.length > 0 ? 1 : 0);
});