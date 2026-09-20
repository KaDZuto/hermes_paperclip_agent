const fs = require('fs');
const path = require('path');

const DEFAULTS = {
  currentModel: 'asuna_01',
  scale: 1.0,
  alwaysOnTop: true,
  visibleOnAllWorkspaces: true,
  windowX: null,
  windowY: null,
  controlWindowOpen: false,
  llm: {
    apiType: 'anthropic',      // 'anthropic' | 'openai' | 'openai-compatible' | 'gemini'
    apiKey: '',
    model: '',
    baseUrl: ''
  },
  audio: {
    micDeviceId: '',
    ttsServerUrl: 'http://127.0.0.1:8009',
    ttsSpeaker: 'baya',
    autoSpeak: true,
    vadThreshold: 0.03,     // порог громкости 0..1 (RMS по частотному спектру), выше = менее чувствительно
    vadSilenceMs: 900,      // сколько тишины подряд считать концом фразы (было 1500 — многовато для живого диалога)
    vadMinSpeechMs: 250,    // игнорировать всплески короче этого (щелчки, стук по столу и т.п.)
    bargeIn: false          // разрешить перебивать Асуну голосом, пока она отвечает (см. control.js)
  },
  tools: {
    braveApiKey: '',           // ключ для web_search (Brave Search API, бесплатный тариф)
    proactivity: 'occasional'  // 'asked' | 'occasional' | 'never' — как часто Асуна сама предлагает идеи/инструменты
  },
  // "Режим наблюдения" за экраном. По умолчанию ВЫКЛЮЧЕН — это чувствительная функция
  // (периодический скриншот экрана), включается явно пользователем.
  screenwatch: {
    enabled: false,
    intervalSeconds: 15,
    idleMinutes: 5
  },
  // Локальная Ollama (для локальной Gemma) — автозапуск при старте приложения.
  ollama: {
    autoStart: true,
    host: 'http://127.0.0.1:11434',
    model: 'gemma3n',
    keepAliveMinutes: 30
  },
  // Живость: Асуна изредка заговаривает сама, без действия пользователя.
  smalltalk: {
    enabled: true,
    frequency: 'medium' // 'rare' | 'medium' | 'often'
  },
  // Google Calendar (настоящий, облачный). Требует, чтобы пользователь завёл
  // свои собственные OAuth-креденшлы (Desktop app) в Google Cloud Console —
  // см. подсказку в настройках. Пока не подключено — Асуна использует локальный
  // календарь (CalendarStore выше) как раньше.
  googleCalendar: {
    clientId: '',
    clientSecret: '',
    connected: false,
    calendarId: 'primary',
    tokens: null // { access_token, refresh_token, expiry } — заполняется после OAuth
  },
  // Пикап-режим (тренажёр знакомств) — спрятан в настройках. Активность флага
  // хранится (чтобы UI не терялась при переоткрытии окна), но сценарий и история
  // диалога — НЕТ, они живут только в оперативной памяти главного процесса и
  // обнуляются при выходе из режима/перезапуске приложения. Долгосрочная память
  // (MemoryStore) в этом режиме не используется вообще.
  pickupMode: {
    active: false
  },
  liteMode: {
    enabled: false
  },
  mcpServers: [
    {
      name: 'mcp-everything',
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-everything'],
      env: {}
    },
    {
      name: 'mcp-fetch',
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-fetch'],
      env: {}
    },
    {
      name: 'blender',
      command: 'uvx',
      args: ['blender-mcp'],
      env: {}
    }
  ],
  // Зарезервировано под будущего физического робота — сейчас ничего не подключено
  // и не активируется, просто заранее держим место в настройках/архитектуре.
  robot: {
    enabled: false,
    connectionUrl: ''
  },
  dockOpen: true,
  dockTab: 'chat'
};

class Store {
  constructor(userDataPath) {
    this.userDataPath = userDataPath;
    this.file = path.join(userDataPath, 'vectorheart-settings.json');
    this.data = this._load();
  }

  _load() {
    try {
      const raw = fs.readFileSync(this.file, 'utf-8');
      const parsed = JSON.parse(raw);
      return {
        ...structuredClone(DEFAULTS),
        ...parsed,
        llm: { ...DEFAULTS.llm, ...(parsed.llm || {}) },
        audio: { ...DEFAULTS.audio, ...(parsed.audio || {}) },
        tools: { ...DEFAULTS.tools, ...(parsed.tools || {}) },
        robot: { ...DEFAULTS.robot, ...(parsed.robot || {}) },
        screenwatch: { ...DEFAULTS.screenwatch, ...(parsed.screenwatch || {}) },
        ollama: { ...DEFAULTS.ollama, ...(parsed.ollama || {}) },
        smalltalk: { ...DEFAULTS.smalltalk, ...(parsed.smalltalk || {}) },
        googleCalendar: { ...DEFAULTS.googleCalendar, ...(parsed.googleCalendar || {}) },
        pickupMode: { ...DEFAULTS.pickupMode, ...(parsed.pickupMode || {}), active: false } // при запуске всегда сброшен
      };
    } catch (e) {
      return structuredClone(DEFAULTS);
    }
  }

  save() {
    try {
      fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2), 'utf-8');
    } catch (e) {
      console.error('Failed to persist settings:', e);
    }
  }

  get(key) {
    return this.data[key];
  }

  set(key, value) {
    this.data[key] = value;
    this.save();
  }

  patch(obj) {
    this.data = { ...this.data, ...obj };
    this.save();
  }

  all() {
    return this.data;
  }
}

// ─────────────────────── долгосрочная память ("режим сна") ───────────────────────
// Отдельный файл, не смешиваем с настройками: список саммари прошлых сессий,
// которые потом подмешиваются в системный промпт LLM.
class MemoryStore {
  constructor(userDataPath) {
    this.file = path.join(userDataPath, 'vectorheart-memory.json');
    // Статус загрузки файла — НЕ превращаем ошибку чтения в молчаливые entries: [].
    // UI через memory:getPath / memory:getContents видит настоящую причину:
    //  'ok' | 'missing' | 'empty-file' | 'empty-entries' | 'invalid-format' | 'parse-error'
    this.loadStatus = 'missing';
    this.loadError = null;
    this.data = this._load();
  }

  _load() {
    try {
      if (!fs.existsSync(this.file)) {
        this.loadStatus = 'missing';
        return { entries: [] };
      }
      const stat = fs.statSync(this.file);
      if (stat.size === 0) {
        this.loadStatus = 'empty-file';
        return { entries: [] };
      }
      const raw = fs.readFileSync(this.file, 'utf-8');
      const parsed = JSON.parse(raw);
      const entries = MemoryStore.extractEntries(parsed);
      if (entries === null) {
        this.loadStatus = 'invalid-format';
        this.loadError = 'ожидался объект {"entries": [...]} или массив записей';
        console.error(`[Memory] failed to load: ${this.file} — неверный формат записи`);
        return { entries: [] };
      }
      const normalized = entries.map(MemoryStore.normalizeEntry).filter(Boolean);
      this.loadStatus = normalized.length ? 'ok' : 'empty-entries';
      return { entries: normalized };
    } catch (e) {
      this.loadStatus = 'parse-error';
      this.loadError = e.message || String(e);
      console.error(`[Memory] failed to load: ${this.file} — ${this.loadError}`);
      return { entries: [] };
    }
  }

  save() {
    try {
      fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2), 'utf-8');
    } catch (e) {
      console.error('[Memory] failed to persist long-term memory:', e.message || e);
    }
  }

  // Позиция файла + статус загрузки. Единственный источник пути для UI (IPC memory:getPath).
  info() {
    let size = 0;
    let mtimeMs = 0;
    try {
      const stat = fs.statSync(this.file);
      size = stat.size;
      mtimeMs = stat.mtimeMs;
    } catch (e) {
      /* файл ещё не создан */
    }
    return {
      path: this.file,
      dir: path.dirname(this.file),
      exists: fs.existsSync(this.file),
      size,
      mtimeMs,
      lastModified: mtimeMs ? new Date(mtimeMs).toISOString() : null,
      loadStatus: this.loadStatus,
      loadError: this.loadError,
      entries: this.data.entries.length
    };
  }

  add(summary) {
    const entry = { date: new Date().toISOString(), summary };
    this.data.entries.push(entry);
    // храним только последние 40 сессий, чтобы промпт не разрастался бесконечно
    if (this.data.entries.length > 40) {
      this.data.entries = this.data.entries.slice(-40);
    }
    this.loadStatus = 'ok';
    this.loadError = null;
    this.save();
    return entry;
  }

  all() {
    return this.data.entries;
  }

  // последние N саммари в виде текстового блока для системного промпта
  recentAsText(n = 8) {
    const items = this.data.entries.slice(-n);
    if (!items.length) return '';
    return items
      .map((e) => `[${String(e.date || '').slice(0, 10)}] ${e.summary || e.content || ''}`)
      .join('\n');
  }

  clear() {
    this.data = { entries: [] };
    this.loadStatus = 'ok';
    this.loadError = null;
    this.save();
  }

  // Удаляет первую запись с совпадающими date и summary. Возвращает число удалённых (0 или 1).
  deleteEntry(date, summary) {
    const before = this.data.entries.length;
    this.data.entries = this.data.entries.filter((e) => !(e.date === date && e.summary === summary));
    const removed = before - this.data.entries.length;
    if (removed) {
      this.loadStatus = 'ok';
      this.loadError = null;
      this.save();
    }
    return removed;
  }

  // ─────────────── импорт старой памяти (Windows → Linux) ───────────────

  // Принимаем оба формата файла: {"entries": [...]} или голый массив записей.
  static extractEntries(parsed) {
    if (Array.isArray(parsed)) return parsed;
    if (parsed && typeof parsed === 'object' && Array.isArray(parsed.entries)) return parsed.entries;
    return null;
  }

  // Приводим запись к каноническому виду { ..., date, summary } по фактической
  // структуре проекта ({ date, summary }), понимая также content/text/timestamp/id.
  // Остальные поля записей старого файла сохраняются как есть. Мусор без текста — null.
  static normalizeEntry(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    let summary = raw.summary;
    if (summary == null) summary = raw.content;
    if (summary == null) summary = raw.text;
    if (summary == null) return null;
    if (typeof summary !== 'string') summary = String(summary);
    if (!summary.trim()) return null;

    let date = raw.date;
    if (date == null && raw.timestamp != null) date = raw.timestamp;
    const iso = MemoryStore._toIso(date);

    return { ...raw, summary: summary.trim(), date: iso };
  }

  static _toIso(value) {
    if (value == null) return new Date(0).toISOString();
    if (typeof value === 'number') {
      const d = new Date(value);
      return Number.isNaN(d.getTime()) ? new Date(0).toISOString() : d.toISOString();
    }
    if (typeof value === 'string') {
      const d = new Date(value);
      if (!Number.isNaN(d.getTime())) return d.toISOString();
      return value; // не распарсилось — оставляем строку как была
    }
    return new Date(0).toISOString();
  }

  // Читает и проверяет внешний JSON-файл памяти (старый файл с Windows и т.п.).
  // Возвращает { ok, entries, count, validCount, format } или { ok:false, error }.
  static parseImportFile(filePath) {
    let raw;
    try {
      raw = fs.readFileSync(filePath, 'utf-8');
    } catch (e) {
      return { ok: false, error: `Не удалось прочитать файл: ${e.message || e}` };
    }
    if (!raw.trim()) return { ok: false, error: 'Файл пуст — в нём нет записей.' };
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (e) {
      return { ok: false, error: `Файл не является корректным JSON: ${e.message || e}` };
    }
    const entries = MemoryStore.extractEntries(parsed);
    if (entries === null) {
      return { ok: false, error: 'Неизвестный формат файла: ожидался объект {"entries": [...]} или массив записей.' };
    }
    const normalized = entries.map(MemoryStore.normalizeEntry).filter(Boolean);
    return {
      ok: true,
      entries: normalized,
      count: entries.length,
      validCount: normalized.length,
      format: Array.isArray(parsed) ? 'array' : 'object'
    };
  }

  // Резервная копия текущего файла перед заменой. Возвращает путь к копии или false.
  static createBackup(file) {
    try {
      if (!fs.existsSync(file)) return false;
      const base = file.replace(/\.json$/i, '');
      const now = new Date();
      const dd = String(now.getDate()).padStart(2, '0');
      const mm = String(now.getMonth() + 1).padStart(2, '0');
      const stamp = `${now.getFullYear()}-${mm}-${dd}`;
      let candidate = `${base}.backup-${stamp}.json`;
      let n = 1;
      while (fs.existsSync(candidate)) {
        const hh = String(now.getHours()).padStart(2, '0');
        const mi = String(now.getMinutes()).padStart(2, '0');
        const ss = String(now.getSeconds()).padStart(2, '0');
        candidate = `${base}.backup-${stamp}-${hh}${mi}${ss}${n > 1 ? '-' + n : ''}.json`;
        n++;
      }
      fs.copyFileSync(file, candidate);
      return candidate;
    } catch (e) {
      console.error('[Memory] backup failed:', e.message || e);
      return false;
    }
  }

  // Объединяем без тупой конкатенации: запись считается дубликатом, если её текст
  // саммари уже есть в текущей памяти (совпадение без учёта регистра).
  mergeImported(entries) {
    const seen = new Set(this.data.entries.map((e) => MemoryStore._dedupeKey(e)));
    let added = 0;
    for (const e of entries) {
      const key = MemoryStore._dedupeKey(e);
      if (seen.has(key)) continue;
      this.data.entries.push(e);
      seen.add(key);
      added++;
    }
    this.loadStatus = 'ok';
    this.loadError = null;
    this.save();
    return { added, total: this.data.entries.length };
  }

  static _dedupeKey(e) {
    return String(e.summary || '').trim().toLowerCase();
  }
}

// ─────────────────────── локальный календарь ───────────────────────
// Без аккаунтов и облака: просто JSON-файл в userData. Асуна читает и пишет
// в него через инструмент calendar_* (см. tools/index.js).
class CalendarStore {
  constructor(userDataPath) {
    this.file = path.join(userDataPath, 'vectorheart-calendar.json');
    this.data = this._load();
  }

  _load() {
    try {
      const raw = fs.readFileSync(this.file, 'utf-8');
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed.events) ? parsed : { events: [] };
    } catch (e) {
      return { events: [] };
    }
  }

  save() {
    try {
      fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2), 'utf-8');
    } catch (e) {
      console.error('Failed to persist calendar:', e);
    }
  }

  _sort() {
    this.data.events.sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')));
  }

  add({ title, date, time, notes }) {
    const id = 'ev_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const entry = {
      id,
      title: (title || 'Без названия').slice(0, 200),
      date: date || new Date().toISOString().slice(0, 10),
      time: time || '',
      notes: (notes || '').slice(0, 1000),
      createdAt: new Date().toISOString()
    };
    this.data.events.push(entry);
    this._sort();
    this.save();
    return entry;
  }

  update(id, patch) {
    const ev = this.data.events.find((e) => e.id === id);
    if (!ev) return null;
    Object.assign(ev, patch);
    this._sort();
    this.save();
    return ev;
  }

  remove(id) {
    const before = this.data.events.length;
    this.data.events = this.data.events.filter((e) => e.id !== id);
    this.save();
    return this.data.events.length < before;
  }

  all() {
    return this.data.events;
  }

  // события в диапазоне [сегодня .. +days]
  upcoming(days = 14) {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const until = new Date(startOfToday.getTime() + days * 86400000);
    return this.data.events
      .filter((e) => {
        const d = new Date(`${e.date}T${e.time || '00:00'}`);
        return d >= startOfToday && d <= until;
      })
      .sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')));
  }
}

module.exports = { Store, MemoryStore, CalendarStore, DEFAULTS };
