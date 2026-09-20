// google_calendar.js — настоящий Google Calendar вместо локального JSON-файла.
//
// Как это работает (стандартный OAuth2 "installed app" / loopback-flow, тот же,
// что используют десктоп-приложения Google): пользователь один раз заводит СВОИ
// OAuth-креденшлы в Google Cloud Console (это бесплатно и занимает 5 минут — ссылка
// с инструкцией дана в настройках приложения), вписывает Client ID/Secret в
// Настройки → Google Calendar → "Подключить". Мы поднимаем временный HTTP-сервер
// на 127.0.0.1 на случайном порту, открываем системный браузер на страницу согласия
// Google, ловим код авторизации редиректом на этот же локальный сервер, меняем его
// на access/refresh токены и сохраняем в store. Дальше — обычные REST-вызовы
// Calendar API v3 с автообновлением access-токена по refresh-токену, когда он
// протухает.
//
// Зачем не через готовую библиотеку googleapis: она весит десятки МБ и тянет кучу
// транзитивных зависимостей ради буквально трёх REST-эндпоинтов — здесь их проще
// и надёжнее сделать руками через https.

const https = require('https');
const http = require('http');
const { URL } = require('url');

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const API_BASE = 'https://www.googleapis.com/calendar/v3';
const SCOPE = 'https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.readonly';

function postForm(urlStr, params) {
  return new Promise((resolve, reject) => {
    const body = Object.entries(params)
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
      .join('&');
    const url = new URL(urlStr);
    const req = https.request(
      {
        hostname: url.hostname,
        path: url.pathname,
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(body) },
        timeout: 15000
      },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => {
          try {
            const json = JSON.parse(data);
            if (res.statusCode >= 400) reject(new Error(json.error_description || json.error || `HTTP ${res.statusCode}`));
            else resolve(json);
          } catch (e) {
            reject(new Error(`Некорректный ответ от Google: ${data.slice(0, 200)}`));
          }
        });
      }
    );
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('Таймаут запроса к Google')); });
    req.write(body);
    req.end();
  });
}

function apiRequest(method, path, accessToken, bodyObj) {
  return new Promise((resolve, reject) => {
    const url = new URL(`${API_BASE}${path}`);
    const bodyBuf = bodyObj ? Buffer.from(JSON.stringify(bodyObj)) : null;
    const req = https.request(
      {
        hostname: url.hostname,
        path: url.pathname + url.search,
        method,
        headers: {
          Authorization: `Bearer ${accessToken}`,
          ...(bodyBuf ? { 'Content-Type': 'application/json', 'Content-Length': bodyBuf.length } : {})
        },
        timeout: 15000
      },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => {
          if (res.statusCode === 204) { resolve({}); return; }
          try {
            const json = data ? JSON.parse(data) : {};
            if (res.statusCode >= 400) reject(new Error(json.error?.message || `HTTP ${res.statusCode}`));
            else resolve(json);
          } catch (e) {
            reject(new Error(`Некорректный ответ Calendar API: ${data.slice(0, 200)}`));
          }
        });
      }
    );
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('Таймаут запроса к Calendar API')); });
    if (bodyBuf) req.write(bodyBuf);
    req.end();
  });
}

// Временный локальный сервер, который ловит редирект от Google после согласия
// пользователя. Слушает ровно один запрос и сам себя закрывает.
function waitForOAuthCode(port) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url, `http://127.0.0.1:${port}`);
      const code = url.searchParams.get('code');
      const error = url.searchParams.get('error');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        error
          ? '<html><body style="font-family:sans-serif;padding:40px"><h2>Не получилось подключить календарь</h2><p>Можно закрыть эту вкладку и вернуться в приложение.</p></body></html>'
          : '<html><body style="font-family:sans-serif;padding:40px"><h2>Google Calendar подключён ✓</h2><p>Можно закрыть эту вкладку и вернуться в приложение.</p></body></html>'
      );
      server.close();
      if (error) reject(new Error(`Google вернул ошибку: ${error}`));
      else if (code) resolve(code);
      else reject(new Error('Google не вернул код авторизации.'));
    });
    server.on('error', reject);
    server.listen(port, '127.0.0.1');

    // не ждём вечно — 5 минут на прохождение согласия в браузере
    setTimeout(() => { try { server.close(); } catch (e) {} reject(new Error('Истекло время ожидания авторизации.')); }, 5 * 60 * 1000);
  });
}

// ctx: { store, openExternal } — openExternal обычно shell.openExternal из Electron
function buildGoogleCalendar(ctx) {
  const { store, openExternal } = ctx;

  function cfg() {
    return store.get('googleCalendar') || {};
  }

  async function connect() {
    const c = cfg();
    if (!c.clientId || !c.clientSecret) {
      throw new Error('Сначала укажи Client ID и Client Secret в настройках Google Calendar.');
    }
    const port = 51823 + Math.floor(Math.random() * 200);
    const redirectUri = `http://127.0.0.1:${port}/oauth2callback`;

    const authUrl = new URL(AUTH_URL);
    authUrl.searchParams.set('client_id', c.clientId);
    authUrl.searchParams.set('redirect_uri', redirectUri);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('scope', SCOPE);
    authUrl.searchParams.set('access_type', 'offline');
    authUrl.searchParams.set('prompt', 'consent');

    const codePromise = waitForOAuthCode(port);
    await openExternal(authUrl.toString());
    const code = await codePromise;

    const tokenResp = await postForm(TOKEN_URL, {
      code,
      client_id: c.clientId,
      client_secret: c.clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code'
    });

    const tokens = {
      access_token: tokenResp.access_token,
      refresh_token: tokenResp.refresh_token,
      expiry: Date.now() + (tokenResp.expires_in || 3600) * 1000
    };
    store.patch({ googleCalendar: { ...c, connected: true, tokens } });
    return true;
  }

  function disconnect() {
    const c = cfg();
    store.patch({ googleCalendar: { ...c, connected: false, tokens: null } });
  }

  async function ensureAccessToken() {
    const c = cfg();
    if (!c.connected || !c.tokens) throw new Error('Google Calendar не подключён.');
    if (c.tokens.expiry && Date.now() < c.tokens.expiry - 60000) return c.tokens.access_token;

    // access-токен протух — обновляем по refresh_token
    const tokenResp = await postForm(TOKEN_URL, {
      client_id: c.clientId,
      client_secret: c.clientSecret,
      refresh_token: c.tokens.refresh_token,
      grant_type: 'refresh_token'
    });
    const tokens = {
      ...c.tokens,
      access_token: tokenResp.access_token,
      expiry: Date.now() + (tokenResp.expires_in || 3600) * 1000
    };
    store.patch({ googleCalendar: { ...c, tokens } });
    return tokens.access_token;
  }

  function isConnected() {
    return !!cfg().connected;
  }

  async function listEvents(days = 14) {
    const token = await ensureAccessToken();
    const calId = encodeURIComponent(cfg().calendarId || 'primary');
    const timeMin = new Date().toISOString();
    const timeMax = new Date(Date.now() + Math.max(1, days) * 86400000).toISOString();
    const qs = `?timeMin=${encodeURIComponent(timeMin)}&timeMax=${encodeURIComponent(timeMax)}&singleEvents=true&orderBy=startTime&maxResults=50`;
    const json = await apiRequest('GET', `/calendars/${calId}/events${qs}`, token);
    return (json.items || []).map((e) => ({
      id: e.id,
      title: e.summary || 'Без названия',
      date: (e.start?.date || e.start?.dateTime || '').slice(0, 10),
      time: e.start?.dateTime ? e.start.dateTime.slice(11, 16) : '',
      notes: e.description || ''
    }));
  }

  async function addEvent({ title, date, time, notes }) {
    const token = await ensureAccessToken();
    const calId = encodeURIComponent(cfg().calendarId || 'primary');
    const start = time ? { dateTime: `${date}T${time}:00` } : { date };
    const end = time
      ? { dateTime: new Date(new Date(`${date}T${time}:00`).getTime() + 3600000).toISOString().slice(0, 19) }
      : { date };
    const body = { summary: title || 'Без названия', description: notes || '', start, end };
    const json = await apiRequest('POST', `/calendars/${calId}/events`, token, body);
    return { id: json.id, title: json.summary, date, time: time || '', notes: notes || '' };
  }

  async function removeEvent(id) {
    const token = await ensureAccessToken();
    const calId = encodeURIComponent(cfg().calendarId || 'primary');
    await apiRequest('DELETE', `/calendars/${calId}/events/${encodeURIComponent(id)}`, token);
    return true;
  }

  return { connect, disconnect, isConnected, listEvents, addEvent, removeEvent };
}

module.exports = { buildGoogleCalendar };
