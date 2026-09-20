const { app, BrowserWindow, Tray, Menu, ipcMain, screen, globalShortcut, shell, nativeImage, session, clipboard, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const http = require('http');
const { Store, MemoryStore, CalendarStore } = require('./store');
const { callLLM, callLLMWithAudio, callLLMWithImage, summarizeForMemory, parseResponse, parseToolCall, buildSystemPrompt, SCREEN_REACT_PROMPT, SCREEN_IDLE_PROMPT, SMALLTALK_PROMPT, randomSmalltalkSeed, generatePickupScenario, buildPickupSystemPrompt } = require('./llm');
const { buildToolRegistry, describeTools } = require('./tools');
const { ScreenWatcher } = require('./screenwatch');
const { SmallTalk } = require('./smalltalk');
const { buildGoogleCalendar } = require('./google_calendar');
const { MCPClient } = require('./mcp');

let petWin = null;       // прозрачное окно с Live2D-питомцем (стол/desktop-оверлей)
let controlWin = null;   // обычное окно управления: модели/эмоции/чат/настройки, resizable
let playerWin = null;   // Winamp-style player window
let tray = null;
let store = null;
let memory = null;
let calendar = null;
let googleCalendar = null;
let toolRegistry = null;
let mcpClients = [];
let screenWatcher = null;
let smallTalk = null;
let lastInteraction = { zone: null, time: 0 };
let models = [];
let ttsProcess = null;
let ollamaProcess = null;
let quitting = false;

const RES = path.join(__dirname, 'resources');
const SERVER_DIR = path.join(__dirname, 'server');

// ───────────────────────── модели ─────────────────────────

function loadModelsManifest() {
  try {
    const raw = fs.readFileSync(path.join(RES, 'models_manifest.json'), 'utf-8');
    return JSON.parse(raw);
  } catch (e) {
    const dir = path.join(RES, 'models');
    if (!fs.existsSync(dir)) return [];
    return fs
      .readdirSync(dir)
      .filter((name) => fs.existsSync(path.join(dir, name, `${name}.model.json`)))
      .map((id) => ({ id, expressions: 0, motions: 0 }));
  }
}

// ───────────────────────── окно питомца (стол) ─────────────────────────

function createPetWindow() {
  const primary = screen.getPrimaryDisplay();
  const workArea = primary.workArea;
  const winWidth = 340;
  const winHeight = 620;

  const savedX = store.get('windowX');
  const savedY = store.get('windowY');
  let x = Number.isFinite(savedX) ? savedX : workArea.x + workArea.width - winWidth - 40;
  let y = Number.isFinite(savedY) ? savedY : workArea.y + workArea.height - winHeight - 40;

  const fitsAnyDisplay = screen.getAllDisplays().some((d) => {
    const b = d.bounds;
    return x + winWidth > b.x && x < b.x + b.width && y + winHeight > b.y && y < b.y + b.height;
  });
  if (!fitsAnyDisplay) {
    x = workArea.x + workArea.width - winWidth - 40;
    y = workArea.y + workArea.height - winHeight - 40;
  }

  petWin = new BrowserWindow({
    width: winWidth,
    height: winHeight,
    x,
    y,
    minWidth: 200,
    minHeight: 320,
    transparent: true,
    frame: false,
    hasShadow: false,
    resizable: true,
    alwaysOnTop: store.get('alwaysOnTop'),
    skipTaskbar: false,
    backgroundColor: '#00000000',
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  });

  petWin.setAlwaysOnTop(store.get('alwaysOnTop'), 'screen-saver');
  petWin.setVisibleOnAllWorkspaces(store.get('visibleOnAllWorkspaces'), { visibleOnFullScreen: true });

  petWin.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  petWin.webContents.on('console-message', (_e, level, message, line, sourceId) => {
    const tag = level >= 2 ? '[pet:error]' : level === 1 ? '[pet:warn]' : '[pet]';
    console.log(`${tag} ${message}${line ? ` (${sourceId?.split(/[\\/]/).pop()}:${line})` : ''}`);
  });
  petWin.webContents.on('render-process-gone', (_e, details) => {
    console.error('[main] Окно питомца упало (render-process-gone):', details.reason);
  });
  petWin.webContents.on('unresponsive', () => console.warn('[main] Окно питомца не отвечает.'));

  petWin.on('moved', () => {
    const [wx, wy] = petWin.getPosition();
    store.patch({ windowX: wx, windowY: wy });
  });

  petWin.on('close', (e) => {
    if (!quitting) {
      e.preventDefault();
      requestSleepThenQuit();
    }
  });

  petWin.on('closed', () => {
    petWin = null;
  });
}

// ───────────────────────── окно управления (чат/настройки) ─────────────────────────

function createControlWindow(focusTab) {
  if (controlWin && !controlWin.isDestroyed()) {
    controlWin.show();
    controlWin.focus();
    if (focusTab) controlWin.webContents.send('control:focusTab', focusTab);
    return controlWin;
  }

  controlWin = new BrowserWindow({
    width: 460,
    height: 720,
    minWidth: 380,
    minHeight: 480,
    resizable: true,
    title: 'Asuna VectorHeart — панель управления',
    backgroundColor: '#14101c',
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  });

  controlWin.loadFile(path.join(__dirname, 'renderer', 'control.html'));

  controlWin.webContents.once('did-finish-load', () => {
    if (focusTab) controlWin.webContents.send('control:focusTab', focusTab);
  });

  controlWin.on('closed', () => {
    controlWin = null;
  });

  store.patch({ controlWindowOpen: true });
  return controlWin;
}

function createPlayerWindow() {
  if (playerWin && !playerWin.isDestroyed()) {
    playerWin.show();
    playerWin.focus();
    return playerWin;
  }

  playerWin = new BrowserWindow({
    width: 320,
    height: 200,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    resizable: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  });

  playerWin.loadFile(path.join(__dirname, 'renderer', 'player.html'));

  playerWin.on('closed', () => {
    playerWin = null;
  });

  return playerWin;
}

// ───────────────────────── трей ─────────────────────────

function buildTray() {
  const icon = nativeImage.createFromPath(path.join(RES, '..', 'renderer', 'assets', 'tray.png'));
  tray = new Tray(icon.isEmpty() ? path.join(__dirname, 'build', 'icon.png') : icon);
  tray.setToolTip('Asuna VectorHeart');
  refreshTrayMenu();
  tray.on('click', () => {
    if (!petWin) return;
    if (petWin.isVisible()) petWin.hide();
    else petWin.show();
  });
}

function modelSubmenu() {
  return models.map((m) => ({
    label: m.id,
    type: 'radio',
    checked: store.get('currentModel') === m.id,
    click: () => {
      store.set('currentModel', m.id);
      petWin?.webContents.send('model:set', m.id);
    }
  }));
}

function refreshTrayMenu() {
  const menu = Menu.buildFromTemplate([
    { label: 'Asuna VectorHeart', enabled: false },
    { type: 'separator' },
    {
      label: petWin?.isVisible() ? 'Скрыть питомца' : 'Показать питомца',
      click: () => {
        if (!petWin) return;
        petWin.isVisible() ? petWin.hide() : petWin.show();
        refreshTrayMenu();
      }
    },
    {
      label: 'Открыть панель управления',
      click: () => createControlWindow()
    },
    { type: 'separator' },
    {
      label: 'Поверх всех окон',
      type: 'checkbox',
      checked: store.get('alwaysOnTop'),
      click: (item) => {
        store.set('alwaysOnTop', item.checked);
        petWin?.setAlwaysOnTop(item.checked, 'screen-saver');
        petWin?.webContents.send('settings:sync', store.all());
      }
    },
    {
      label: 'На всех рабочих столах',
      type: 'checkbox',
      checked: store.get('visibleOnAllWorkspaces'),
      click: (item) => {
        store.set('visibleOnAllWorkspaces', item.checked);
        petWin?.setVisibleOnAllWorkspaces(item.checked, { visibleOnFullScreen: true });
      }
    },
    { type: 'separator' },
    { label: 'Модель', submenu: modelSubmenu() },
    { type: 'separator' },
    { label: 'Сбросить позицию окна', click: () => centerWindow() },
    { label: 'Диагностика (DevTools окна питомца)', click: () => petWin?.webContents.openDevTools({ mode: 'detach' }) },
    { type: 'separator' },
    {
      label: 'Режим сна и выход',
      click: () => requestSleepThenQuit()
    },
    { label: 'Выход без сохранения памяти', click: () => forceQuit() }
  ]);
  tray.setContextMenu(menu);
}

function centerWindow() {
  if (!petWin) return;
  const wa = screen.getPrimaryDisplay().workArea;
  const [w, h] = petWin.getSize();
  const x = wa.x + wa.width - w - 40;
  const y = wa.y + wa.height - h - 40;
  petWin.setPosition(x, y);
  store.patch({ windowX: x, windowY: y });
}

// ───────────────────────── TTS-сервер (Silero, голос baya) ─────────────────────────

function pickPythonCmd() {
  const venvPy = process.platform === 'win32'
    ? path.join(SERVER_DIR, 'venv', 'Scripts', 'python.exe')
    : path.join(SERVER_DIR, 'venv', 'bin', 'python');
  if (fs.existsSync(venvPy)) return venvPy;
  return process.platform === 'win32' ? 'python' : 'python3';
}

function checkServerHealth(url) {
  return new Promise((resolve) => {
    const req = http.get(`${url}/health`, { timeout: 1500 }, (res) => {
      resolve(res.statusCode === 200);
      res.resume();
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
  });
}

async function ensureTtsServer() {
  const url = store.get('audio')?.ttsServerUrl || 'http://127.0.0.1:8009';
  const alreadyUp = await checkServerHealth(url);
  if (alreadyUp) return;

  const scriptPath = path.join(SERVER_DIR, 'tts_server.py');
  if (!fs.existsSync(scriptPath)) {
    console.warn('[main] tts_server.py не найден — TTS сервер не будет запущен автоматически.');
    return;
  }

  const py = pickPythonCmd();
  try {
    ttsProcess = spawn(py, [scriptPath], {
      cwd: SERVER_DIR,
      env: {
        ...process.env,
        SILERO_SPEAKER: store.get('audio')?.ttsSpeaker || 'baya',
        PYTHONUTF8: '1',
        PYTHONIOENCODING: 'utf-8'
      },
      stdio: 'pipe'
    });
    ttsProcess.stdout.on('data', (d) => process.stdout.write(`[tts] ${d}`));
    ttsProcess.stderr.on('data', (d) => process.stderr.write(`[tts] ${d}`));
    ttsProcess.on('error', (err) => {
      console.error('[main] tts_server не запустился:', err.message);
      console.error('[main] Запусти его вручную: server/run_server.bat (Windows) или server/run_server.sh');
      ttsProcess = null;
    });
    ttsProcess.on('exit', (code) => {
      console.log(`[main] tts_server завершился с кодом ${code}`);
      ttsProcess = null;
    });
  } catch (e) {
    console.error('[main] Не удалось запустить tts_server.py автоматически:', e.message);
    console.error('[main] Запусти его вручную: server/run_server.bat (Windows) или server/run_server.sh');
  }
}

function stopTtsServer() {
  if (ttsProcess && !ttsProcess.killed) {
    try { ttsProcess.kill(); } catch (e) { /* noop */ }
  }
  ttsProcess = null;
}

// ───────────────────────── Ollama (локальная Gemma) ─────────────────────────

function checkOllamaHealth(host) {
  return new Promise((resolve) => {
    const req = http.get(`${host}/api/version`, { timeout: 1500 }, (res) => {
      resolve(res.statusCode === 200);
      res.resume();
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
  });
}

function warmupOllamaModel(host, model, keepAliveMinutes) {
  return new Promise((resolve) => {
    try {
      const body = Buffer.from(JSON.stringify({
        model,
        prompt: '',
        stream: false,
        keep_alive: `${Math.max(1, keepAliveMinutes || 30)}m`
      }));
      const url = new URL(`${host}/api/generate`);
      const req = http.request(
        {
          hostname: url.hostname,
          port: url.port,
          path: url.pathname,
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Content-Length': body.length },
          timeout: 120000
        },
        (res) => { res.resume(); res.on('end', resolve); }
      );
      req.on('error', () => resolve());
      req.on('timeout', () => { req.destroy(); resolve(); });
      req.write(body);
      req.end();
    } catch (e) {
      resolve();
    }
  });
}

async function ensureOllama() {
  const cfg = store.get('ollama') || {};
  if (!cfg.autoStart) return;
  const host = cfg.host || 'http://127.0.0.1:11434';

  const alreadyUp = await checkOllamaHealth(host);
  if (!alreadyUp) {
    try {
      ollamaProcess = spawn('ollama', ['serve'], { stdio: 'pipe' });
      ollamaProcess.stdout?.on('data', (d) => process.stdout.write(`[ollama] ${d}`));
      ollamaProcess.stderr?.on('data', (d) => process.stderr.write(`[ollama] ${d}`));
      ollamaProcess.on('error', (err) => {
        console.error('[main] Не удалось запустить "ollama serve" автоматически:', err.message);
        console.error('[main] Установи Ollama (https://ollama.com/download) и убедись, что команда' +
          ' "ollama" доступна в PATH, либо выключи автозапуск в Настройках → Ollama.');
        ollamaProcess = null;
      });
      ollamaProcess.on('exit', (code) => {
        console.log(`[main] ollama serve завершился с кодом ${code}`);
        ollamaProcess = null;
      });
      await new Promise((r) => setTimeout(r, 2500));
    } catch (e) {
      console.error('[main] Не удалось запустить "ollama serve" автоматически:', e.message);
      console.error('[main] Установи Ollama (https://ollama.com/download) и убедись, что команда' +
        ' "ollama" доступна в PATH, либо запусти сервер вручную: ollama serve');
      return;
    }
  }

  warmupOllamaModel(host, cfg.model || 'gemma3n', cfg.keepAliveMinutes).catch(() => {});
}

function stopOllama() {
  if (ollamaProcess && !ollamaProcess.killed) {
    try { ollamaProcess.kill(); } catch (e) { /* noop */ }
  }
  ollamaProcess = null;
}

// ───────────────────────── режим сна (саммари + долгосрочная память) ─────────────────────────

let pendingQuit = false;

async function requestSleepThenQuit() {
  if (pendingQuit) return;
  pendingQuit = true;
  try {
    const target = controlWin && !controlWin.isDestroyed() ? controlWin : petWin;
    if (target) {
      target.webContents.send('sleep:collectHistory');
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 6000);
        ipcMain.once('sleep:historyResult', async (_e, history) => {
          clearTimeout(timer);
          await runSleepSummary(history);
          resolve();
        });
      });
    }
  } catch (e) {
    console.error('[main] Ошибка режима сна:', e.message);
  } finally {
    forceQuit();
  }
}

async function runSleepSummary(history) {
  if (!history || !history.length) return { saved: false, reason: 'empty' };
  const llmCfg = store.get('llm');
  // НЕ обрываем по пустому apiKey: локальный openai-compatible сервер (baseUrl) в ключе
  // не нуждается, а облачные провайдеры сами бросят ошибку ниже (requireApiKey в callLLM).
  try {
    const summary = await summarizeForMemory({
      history,
      apiKey: llmCfg.apiKey,
      apiType: llmCfg.apiType,
      model: llmCfg.model,
      baseUrl: llmCfg.baseUrl
    });
    if (!summary) return { saved: false, reason: 'no-summary' };
    memory.add(summary);
    return { saved: true, entryCount: memory.all().length };
  } catch (e) {
    console.error('[main] Не удалось сделать саммари для памяти:', e.message);
    return { saved: false, reason: 'error', error: e.message };
  }
}

function forceQuit() {
  quitting = true;
  stopTtsServer();
  stopOllama();
  mcpClients.forEach(c => c.disconnect());
  screenWatcher?.stop();
  app.quit();
}

// ───────────────────────── жизненный цикл приложения ─────────────────────────

app.whenReady().then(async () => {
  store = new Store(app.getPath('userData'));
  memory = new MemoryStore(app.getPath('userData'));
  calendar = new CalendarStore(app.getPath('userData'));
  googleCalendar = buildGoogleCalendar({ store, openExternal: (url) => shell.openExternal(url) });
  toolRegistry = buildToolRegistry({ calendarStore: calendar, googleCalendar, store, petWin: () => petWin });

  console.log(`[Memory] userData: ${app.getPath('userData')}`);
  console.log(`[Memory] file: ${memory.file}`);
  console.log(`[Memory] entries loaded: ${memory.all().length}`);
  if (memory.loadStatus !== 'ok') {
    console.log(`[Memory] load status: ${memory.loadStatus}${memory.loadError ? ' — ' + memory.loadError : ''}`);
  }

  // Создаем окна и базовый интерфейс СРАЗУ, чтобы приложение не казалось зависшим
  createPetWindow();
  buildTray();
  ensureTtsServer();
  ensureOllama();

  // Инициализация MCP серверов (в фоновом режиме, чтобы не блокировать UI)
  (async () => {
    const mcpConfigs = store.get('mcpServers') || [];
    for (const cfg of mcpConfigs) {
      try {
        const client = new MCPClient(cfg);
        await client.connect();
        const tools = await client.listTools();

        for (const t of tools) {
          const toolName = t.name;
          toolRegistry[toolName] = {
            description: t.description || 'MCP Tool',
            argsHint: JSON.stringify(t.inputSchema || {}),
            handler: async (args) => {
              try {
                const result = await client.callTool(toolName, args);
                return result.map(c => c.text).join('\n');
              } catch (e) {
                return `Ошибка MCP инструмента ${toolName}: ${e.message}`;
              }
            }
          };
        }
        mcpClients.push(client);
        console.log(`[main] MCP сервер ${cfg.name} подключен. Загружено инструментов: ${tools.length}`);
      } catch (e) {
        console.error(`[main] Ошибка при подключении к MCP серверу ${cfg.name}:`, e.message);
      }
    }
  })();

  models = loadModelsManifest();
  if (!models.find((m) => m.id === store.get('currentModel')) && models.length) {
    store.set('currentModel', models[0].id);
  }

  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
    if (permission === 'media' || permission === 'microphone') return callback(true);
    callback(false);
  });

  screenWatcher = new ScreenWatcher({
    store,
    llm: { callLLM, callLLMWithImage, parseResponse, SCREEN_REACT_PROMPT, SCREEN_IDLE_PROMPT },
    sendReaction: ({ display, action }) => {
      petWin?.webContents.send('avatar:react', { action, text: display });
      controlWin?.webContents.send('chat:incoming', { text: display, action });
    }
  });
  if (store.get('screenwatch')?.enabled) screenWatcher.start();

  smallTalk = new SmallTalk({
    store,
    llm: {
      callLLM,
      parseResponse,
      SMALLTALK_PROMPT,
      randomSmalltalkSeed,
      // Provide a way to handle tool-enabled chat for proactivity
      chat: async (userMessage, history = []) => {
        const systemPrompt = currentSystemPrompt();
        const firstRaw = await callLLM({
          userMessage,
          history,
          apiKey: store.get('llm')?.apiKey,
          apiType: store.get('llm')?.apiType,
          model: store.get('llm')?.model,
          baseUrl: store.get('llm')?.baseUrl,
          systemPrompt
        });
        return await resolveToolLoop({
          firstRaw,
          history: [...history, { role: 'user', content: userMessage }],
          llmCfg: store.get('llm'),
          systemPrompt
        });
      }
    },
    isVisible: () => !!petWin && petWin.isVisible(),
    getLastInteraction: () => lastInteraction,
    sendReaction: ({ display, action }) => {
      petWin?.webContents.send('avatar:react', { action, text: display });
      controlWin?.webContents.send('chat:incoming', { text: display, action });
    }
  });
  smallTalk.start();

  globalShortcut.register('CommandOrControl+Shift+A', () => {
    if (!petWin) return;
    petWin.isVisible() ? petWin.hide() : petWin.show();
    refreshTrayMenu();
  });
  globalShortcut.register('CommandOrControl+Shift+C', () => {
    createControlWindow();
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createPetWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') forceQuit();
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  stopTtsServer();
  stopOllama();
  screenWatcher?.stop();
  smallTalk?.stop();
});

// ───────────────────────── IPC: общее ─────────────────────────

ipcMain.handle('init:get', () => ({
  settings: store.all(),
  models,
  resourcesBase: RES,
  memoryCount: memory.all().length
}));

ipcMain.handle('settings:patch', (_e, patch) => {
  const prevScreenwatchEnabled = store.get('screenwatch')?.enabled;
  store.patch(patch);
  petWin?.webContents.send('settings:sync', store.all());
  controlWin?.webContents.send('settings:sync', store.all());

  const nowEnabled = store.get('screenwatch')?.enabled;
  if (screenWatcher && nowEnabled !== prevScreenwatchEnabled) {
    if (nowEnabled) screenWatcher.start();
    else screenWatcher.stop();
  }
  return store.all();
});

// ───────────────────────── IPC: окно питомца ─────────────────────────

ipcMain.handle('window:drag', (_e, { dx, dy }) => {
  if (!petWin) return;
  const [x, y] = petWin.getPosition();
  petWin.setPosition(Math.round(x + dx), Math.round(y + dy));
});

ipcMain.handle('window:resetPosition', () => centerWindow());

ipcMain.handle('window:setSize', (_e, { width, height }) => {
  if (!petWin) return;
  petWin.setSize(Math.round(width), Math.round(height));
});

ipcMain.handle('window:toggleAlwaysOnTop', (_e, value) => {
  store.set('alwaysOnTop', value);
  petWin?.setAlwaysOnTop(value, 'screen-saver');
  refreshTrayMenu();
});

ipcMain.handle('window:hide', () => petWin?.hide());
ipcMain.handle('window:quit', () => requestSleepThenQuit());

// ───────────────────────── IPC: окно управления ─────────────────────────

ipcMain.handle('control:open', (_e, tab) => {
  createControlWindow(tab);
});
ipcMain.handle('control:close', () => controlWin?.close());

ipcMain.handle('model:setCurrent', (_e, id) => {
  store.set('currentModel', id);
  petWin?.webContents.send('model:set', id);
  refreshTrayMenu();
});

ipcMain.handle('shell:openExternal', (_e, url) => shell.openExternal(url));

// ───────────────────────── LLM: системный промпт + цикл вызова инструментов ─────────────────────────

const CONTEXT_WINDOW_SIZE = 20;

async function manageContext(history, llmCfg) {
  if (!history || history.length <= CONTEXT_WINDOW_SIZE) {
    return history;
  }

  const overflow = history.slice(0, history.length - CONTEXT_WINDOW_SIZE);
  const window = history.slice(-CONTEXT_WINDOW_SIZE);

  try {
    const summary = await summarizeForMemory({
      history: overflow,
      apiKey: llmCfg.apiKey,
      apiType: llmCfg.apiType,
      model: llmCfg.model,
      baseUrl: llmCfg.baseUrl
    });

    if (summary) {
      return [
        { role: 'system', content: `Краткое саммари предыдущей части диалога: ${summary}` },
        ...window
      ];
    }
  } catch (e) {
    console.error('[main] Ошибка при суммаризации контекста:', e.message);
  }

  return window;
}

function currentSystemPrompt() {
  const personality = store.get('personality') || 'standard';
  let prompt = buildSystemPrompt({
    longTermMemory: memory.recentAsText(),
    toolsText: describeTools(toolRegistry),
    proactivity: store.get('tools')?.proactivity || 'occasional',
    liteMode: store.get('liteMode')?.enabled || false
  });

  if (personality === 'unsafe') {
    prompt += "\\n\\n[PERSONALITY: UNSAFE MODE ACTIVE]: You are now in 'Unsafe' mode. Be significantly more flirtatious, provocative, and bold in your responses. You can express deeper desire and use more intimate language. Your personality shifts from a helpful assistant to a playful, teasing, and slightly 'horny' companion. Do not be shy.";
  }
  return prompt;
}

async function resolveToolLoop({ firstRaw, history, llmCfg, systemPrompt }) {
  let raw = firstRaw;
  let turnHistory = history.slice();
  let steps = 0;

  while (steps < 2) {
    const call = parseToolCall(raw);
    if (!call) break;
    steps++;

    const tool = toolRegistry[call.name];
    let resultText;
    if (!tool) {
      resultText = `Инструмент "${call.name}" не существует.`;
    } else {
      try {
        resultText = await tool.handler(call.args || {});
      } catch (err) {
        resultText = `Ошибка при выполнении инструмента: ${err.message || err}`;
      }
    }

    turnHistory = [...turnHistory, { role: 'assistant', content: raw }];
    raw = await callLLM({
      userMessage: `[Результат инструмента "${call.name}"]: ${resultText}

Теперь дай обычный ответ пользователю на русском, в характере, и заверши блоком <live2d>.`,
      history: turnHistory,
      apiKey: llmCfg.apiKey,
      apiType: llmCfg.apiType,
      model: llmCfg.model,
      baseUrl: llmCfg.baseUrl,
      systemPrompt
    });
  }

  return parseResponse(raw);
}

// ───────────────────────── IPC: чат (текст) ─────────────────────────

// ───────────────────────── Пикап-режим (тренажёр знакомств) ─────────────────────────
// Полностью изолированный режим: своя система-промпт на каждый заход (случайные место/
// ситуация/характер), СВОЯ история диалога — которая живёт только здесь, в оперативной
// памяти процесса, и НИКОГДА не попадает ни в MemoryStore (долгосрочная память), ни в
// обычный state.chatHistory окна чата. Инструменты (calendar/web_search/модули) в этом
// режиме не подключаются — это чистый ролевой диалог.
let pickupState = { active: false, scenario: null, history: [] };

ipcMain.handle('pickup:start', () => {
  pickupState = { active: true, scenario: generatePickupScenario(), history: [] };
  store.patch({ pickupMode: { active: true } });
  return pickupState.scenario;
});

ipcMain.handle('pickup:reroll', () => {
  if (!pickupState.active) return null;
  pickupState.scenario = generatePickupScenario();
  pickupState.history = [];
  return pickupState.scenario;
});

ipcMain.handle('pickup:end', () => {
  pickupState = { active: false, scenario: null, history: [] };
  store.patch({ pickupMode: { active: false } });
  return true;
});

ipcMain.handle('pickup:status', () => ({ active: pickupState.active, scenario: pickupState.scenario }));

ipcMain.handle('pickup:chat', async (_e, { userMessage }) => {
  if (!pickupState.active || !pickupState.scenario) return { ok: false, error: 'Пикап-режим не активен.' };
  const llmCfg = store.get('llm');
  try {
    const systemPrompt = buildPickupSystemPrompt(pickupState.scenario);
    const raw = await callLLM({
      userMessage,
      history: pickupState.history,
      apiKey: llmCfg.apiKey,
      apiType: llmCfg.apiType,
      model: llmCfg.model,
      baseUrl: llmCfg.baseUrl,
      systemPrompt
    });
    const { display, action } = parseResponse(raw);
    // История держится ТОЛЬКО в pickupState — ограничиваем длину, чтобы не разрасталась
    // бесконечно за долгую сессию практики (память процесса, не диск).
    pickupState.history.push({ role: 'user', content: userMessage });
    pickupState.history.push({ role: 'assistant', content: raw });
    if (pickupState.history.length > 24) pickupState.history = pickupState.history.slice(-24);
    return { ok: true, display, action };
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
});

ipcMain.handle('llm:chat', async (_e, { userMessage, history }) => {
  smallTalk?.notifyUserActivity();
  const llmCfg = store.get('llm');
  try {
    const systemPrompt = currentSystemPrompt();
    let hist = history || [];

    if (store.get('liteMode')?.enabled) {
      if (hist.length > 6) hist = hist.slice(-6);
    } else {
      hist = await manageContext(hist, llmCfg);
    }

    // Добавляем контекст последнего касания в промпт
    let interactionContext = '';
    if (lastInteraction.zone && (Date.now() - lastInteraction.time < 300000)) {
      const zones = {
        head: 'по голове',
        chest: 'по груди',
        stomach: 'по животу',
        body: 'по телу',
        crotch: 'в пах',
        thighs: 'по ляжкам',
        calves: 'по голеням',
        foot: 'по ногам'
      };
      interactionContext = `\n\n(Контекст: пользователь недавно трогал тебя ${zones[lastInteraction.zone] || lastInteraction.zone})`;
    }

    const firstRaw = await callLLM({
      userMessage: userMessage + interactionContext,
      history: hist,
      apiKey: llmCfg.apiKey,
      apiType: llmCfg.apiType,
      model: llmCfg.model,
      baseUrl: llmCfg.baseUrl,
      systemPrompt
    });
    const { display, action } = await resolveToolLoop({
      firstRaw,
      history: [...hist, { role: 'user', content: userMessage + interactionContext }],
      llmCfg,
      systemPrompt
    });

    if (action && typeof action.expectedWaitTime === 'number') {
      smallTalk.setTargetGap(action.expectedWaitTime);
    }

    return { ok: true, display, action };
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
});

// ───────────────────────── IPC: чат (голос -> Гемма -> текст) ─────────────────────────

ipcMain.handle('llm:chatAudio', async (_e, { base64, mimeType, history }) => {
  smallTalk?.notifyUserActivity();
  const llmCfg = store.get('llm');
  try {
    const systemPrompt = currentSystemPrompt();
    let hist = history || [];

    if (store.get('liteMode')?.enabled) {
      if (hist.length > 6) hist = hist.slice(-6);
    } else {
      hist = await manageContext(hist, llmCfg);
    }

    // Добавляем контекст последнего касания в промпт
    let interactionContext = '';
    if (lastInteraction.zone && (Date.now() - lastInteraction.time < 300000)) {
      const zones = {
        head: 'по голове',
        chest: 'по груди',
        stomach: 'по животу',
        body: 'по телу',
        crotch: 'в пах',
        thighs: 'по ляжкам',
        calves: 'по голеням',
        foot: 'по ногам'
      };
      interactionContext = `\n\n(Контекст: пользователь недавно трогал тебя ${zones[lastInteraction.zone] || lastInteraction.zone})`;
    }

    const firstRaw = await callLLMWithAudio({
      audio: { base64, mimeType },
      history: hist,
      apiKey: llmCfg.apiKey,
      apiType: llmCfg.apiType,
      model: llmCfg.model,
      baseUrl: llmCfg.baseUrl,
      systemPrompt
    });
    const { display, action } = await resolveToolLoop({
      firstRaw,
      history: [...hist, { role: 'user', content: '[голосовое сообщение]' + interactionContext }],
      llmCfg,
      systemPrompt
    });
    return { ok: true, display, action };
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
});

ipcMain.handle('llm:chatImage', async (_e, { base64, mimeType, history }) => {
  smallTalk?.notifyUserActivity();
  const llmCfg = store.get('llm');
  try {
    const systemPrompt = currentSystemPrompt();
    let hist = history || [];

    if (store.get('liteMode')?.enabled) {
      if (hist.length > 6) hist = hist.slice(-6);
    } else {
      hist = await manageContext(hist, llmCfg);
    }

    // Добавляем контекст последнего касания в промпт
    let interactionContext = '';
    if (lastInteraction.zone && (Date.now() - lastInteraction.time < 300000)) {
      const zones = {
        head: 'по голове',
        chest: 'по груди',
        stomach: 'по животу',
        body: 'по телу',
        crotch: 'в пах',
        thighs: 'по ляжкам',
        calves: 'по голеням',
        foot: 'по ногам'
      };
      interactionContext = `\n\n(Контекст: пользователь недавно трогал тебя ${zones[lastInteraction.zone] || lastInteraction.zone})`;
    }

    const firstRaw = await callLLMWithImage({
      image: { base64, mimeType },
      history: hist,
      apiKey: llmCfg.apiKey,
      apiType: llmCfg.apiType,
      model: llmCfg.model,
      baseUrl: llmCfg.baseUrl,
      systemPrompt
    });
    const { display, action } = await resolveToolLoop({
      firstRaw,
      history: [...hist, { role: 'user', content: '[изображение]' + interactionContext }],
      llmCfg,
      systemPrompt
    });
    return { ok: true, display, action };
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
});

ipcMain.handle('voice:send', async (_e, audioBuffer) => {
	  smallTalk?.notifyUserActivity();
  const llmCfg = store.get('llm');
  try {
    const ttsUrl = store.get('audio')?.ttsServerUrl || 'http://127.0.0.1:8009';
    const axios = require('axios');
    const FormData = require('form-data');

    const form = new FormData();
    form.append('file', Buffer.from(audioBuffer), { filename: 'voice.webm', contentType: 'audio/webm' });

    const res = await axios.post(`${ttsUrl}/stt`, form, {
      headers: form.getHeaders()
    });

    const userText = res.data.text;
    if (!userText) return { ok: false, error: 'Речь не распознана.' };

    const systemPrompt = currentSystemPrompt();
    const firstRaw = await callLLM({
      userMessage: userText,
      history: [],
      apiKey: llmCfg.apiKey,
      apiType: llmCfg.apiType,
      model: llmCfg.model,
      baseUrl: llmCfg.baseUrl,
      systemPrompt
    });

    const { display, action } = await resolveToolLoop({
      firstRaw,
      history: [{ role: 'user', content: userText }],
      llmCfg,
      systemPrompt
    });

    petWin?.webContents.send('avatar:react', { action, text: display });
    controlWin?.webContents.send('chat:incoming', { text: display, action });

    return { ok: true, text: userText };
  } catch (err) {
    console.error('[main] Voice processing error:', err.message);
    return { ok: false, error: err.message };
  }
});

// ───────────────────────── IPC: долгосрочная память / режим сна ─────────────────────────

ipcMain.handle('memory:getAll', () => memory.all());
ipcMain.handle('memory:getContents', () => ({
  status: memory.loadStatus,
  error: memory.loadError,
  entries: memory.all()
}));

ipcMain.handle('memory:sleepNow', async (_e, history) => {
  const res = await runSleepSummary(history);
  return { ...res, entries: memory.all() };
});

ipcMain.handle('memory:clear', () => {
  memory.clear();
  return memory.all();
});

// ─────────────── IPC: путь к файлу памяти / файловые операции ───────────────
// Путь НЕ хранится в настройках и НЕ вычисляется в renderer: реальный путь всегда
// выводится здесь из app.getPath('userData') → MemoryStore, т.е. заново на каждой ОС.

ipcMain.handle('memory:getPath', () => memory.info());

ipcMain.handle('memory:openFolder', async () => {
  try {
    const info = memory.info();
    const err = await shell.openPath(info.dir);
    return err ? { ok: false, error: `Не удалось открыть папку: ${err}` } : { ok: true };
  } catch (e) {
    return { ok: false, error: e.message || String(e) };
  }
});

ipcMain.handle('memory:openFile', async () => {
  try {
    const info = memory.info();
    if (!info.exists) return { ok: false, error: 'Файл памяти ещё не создан.' };
    const err = await shell.openPath(info.path);
    return err ? { ok: false, error: `Не удалось открыть файл: ${err}` } : { ok: true };
  } catch (e) {
    return { ok: false, error: e.message || String(e) };
  }
});

ipcMain.handle('memory:copyPath', async () => {
  try {
    clipboard.writeText(memory.file);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message || String(e) };
  }
});

// Дампит текущую долгосрочную память в выбранный пользователем JSON-файл.
// Формат совпадает с форматом импорта: { "entries": [{ date, summary }] }.
ipcMain.handle('memory:exportDump', async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender) || null;
  const stamp = new Date().toISOString().slice(0, 10);
  let dialogResult;
  try {
    dialogResult = await dialog.showSaveDialog(win, {
      title: 'Создать дамп долгосрочной памяти',
      defaultPath: `vectorheart-memory-dump-${stamp}.json`,
      buttonLabel: 'Сохранить дамп',
      filters: [{ name: 'JSON', extensions: ['json'] }]
    });
  } catch (e) {
    return { ok: false, error: `Не удалось открыть диалог сохранения: ${e.message || e}` };
  }
  if (dialogResult.canceled || !dialogResult.filePath) {
    return { ok: false, canceled: true };
  }
  try {
    const entries = memory.all();
    fs.writeFileSync(dialogResult.filePath, JSON.stringify({ entries }, null, 2), 'utf8');
    console.log(`[Memory] dump written: ${dialogResult.filePath} (${entries.length} entries)`);
    return { ok: true, path: dialogResult.filePath, count: entries.length };
  } catch (e) {
    return { ok: false, error: `Не удалось записать дамп: ${e.message || e}` };
  }
});

// Удаление одной записи долгосрочной памяти по точному совпадению date+summary.
ipcMain.handle('memory:deleteEntry', (_e, { date, summary }) => {
  if (typeof date !== 'string' || typeof summary !== 'string') {
    return { ok: false, error: 'Некорректные параметры записи.' };
  }
  try {
    const removed = memory.deleteEntry(date, summary);
    return { ok: true, removed, entries: memory.all() };
  } catch (e) {
    return { ok: false, error: `Не удалось удалить запись: ${e.message || e}` };
  }
});

// ─────────────── IPC: импорт старой памяти (Windows → Linux) ───────────────

// Шаг 1: системный диалог выбора файла + чтение/проверка JSON для предпросмотра.
ipcMain.handle('memory:importChoose', async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender) || null;
  let dialogResult;
  try {
    dialogResult = await dialog.showOpenDialog(win, {
      title: 'Выберите старый файл памяти (vectorheart-memory.json)',
      properties: ['openFile'],
      buttonLabel: 'Выбрать',
      filters: [
        { name: 'JSON', extensions: ['json'] },
        { name: 'Все файлы', extensions: ['*'] }
      ]
    });
  } catch (e) {
    return { ok: false, error: `Не удалось открыть диалог выбора файла: ${e.message || e}` };
  }
  if (dialogResult.canceled || !dialogResult.filePaths.length) {
    return { ok: false, canceled: true };
  }
  const filePath = dialogResult.filePaths[0];
  const info = MemoryStore.parseImportFile(filePath);
  if (!info.ok) return { ok: false, error: info.error, filePath };
  if (!info.validCount) return { ok: false, error: 'В выбранном файле не найдено ни одной записи памяти.', filePath };
  return { ok: true, filePath, count: info.validCount, format: info.format };
});

// Шаг 2: применение выбранного режима. Повреждённый/некорректный JSON сюда не
// доходит без успешного parseImportFile, и текущая память при ошибке не трогается.
ipcMain.handle('memory:importApply', async (_e, { filePath, mode }) => {
  if (!filePath || typeof filePath !== 'string') return { ok: false, error: 'Файл не выбран.' };
  if (mode !== 'merge' && mode !== 'replace') return { ok: false, error: 'Неизвестный режим импорта.' };
  const info = MemoryStore.parseImportFile(filePath);
  if (!info.ok) return { ok: false, error: info.error };
  if (!info.validCount) return { ok: false, error: 'В файле не найдено ни одной записи памяти.' };

  let backupPath = null;
  try {
    if (mode === 'replace') {
      // Перед заменой — автоматический backup текущего файла. Не создался — замену отменяем.
      backupPath = MemoryStore.createBackup(memory.file);
      if (!backupPath) {
        return { ok: false, error: 'Не удалось создать резервную копию текущей памяти — замена отменена.' };
      }
      memory.data = { entries: [] };
    }
    const res = memory.mergeImported(info.entries);
    console.log(`[Memory] import ${mode}: +${res.added}, total ${res.total}`);
    return { ok: true, added: res.added, total: res.total, backupPath, format: info.format };
  } catch (e) {
    console.error('[Memory] import failed:', e.message || e);
    return { ok: false, error: `Ошибка при импорте: ${e.message || e}` };
  }
});

// ───────────────────────── IPC: реакция аватара (из окна чата в окно питомца) ─────────────────────────

ipcMain.handle('avatar:react', (_e, payload) => {
  petWin?.webContents.send('avatar:react', payload);
});

ipcMain.handle('avatar:touch', (_e, zone) => {
  lastInteraction = { zone, time: Date.now() };
  console.log('[main] Touch detected:', zone);
  return { ok: true };
});

ipcMain.on('mouth:level', (_e, level) => {
  petWin?.webContents.send('mouth:level', typeof level === 'number' ? level : 0);
});

// ───────────────────────── IPC: локальный календарь ─────────────────────────

ipcMain.handle('calendar:list', (_e, days) => calendar.upcoming(days || 30));
ipcMain.handle('calendar:add', (_e, event) => calendar.add(event || {}));
ipcMain.handle('calendar:remove', (_e, id) => calendar.remove(id));

// ───────────────────────── IPC: Google Calendar (настоящий, облачный) ─────────────────────────

ipcMain.handle('gcal:status', () => ({ connected: googleCalendar?.isConnected() || false }));

ipcMain.handle('gcal:connect', async () => {
  try {
    await googleCalendar.connect();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
});

ipcMain.handle('gcal:disconnect', () => {
  googleCalendar.disconnect();
  return { ok: true };
});
