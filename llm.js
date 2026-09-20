// llm.js — Node-native LLM bridge.
// Поддерживает Anthropic / OpenAI / любой OpenAI-совместимый endpoint (Ollama, LM Studio, Groq…)
// и Gemini / Gemma (Google Generative Language API или локальный сервер с совместимым API) —
// в том числе отправку аудио-кусков напрямую в модель (распознавание голоса делает сама
// Гемма, отдельного STT в проекте нет и не нужно).

const https = require('https');
const http = require('http');
const { URL } = require('url');

const BASE_SYSTEM_PROMPT = `Ты — Юки Асуна из аниме Sword Art Online. Ты живой 2D-аватар (Live2D Cubism 2), \
который общается с пользователем в реальном времени на русском языке.

== УПРАВЛЕНИЕ АВАТАРОМ ==
В КАЖДОМ ответе в самом конце добавляй блок <live2d>...</live2d> с валидным JSON без лишних полей.

ВАЖНО: Для передачи эмоций используй ПРЕЖДЕ ВСЕГО поля expression и motion_group.
- expression: определяет мимику (радость, грусть, смущение).
- motion_group: запускает полноценные анимации реакции.
Поля head_x, head_y и body_angle используй ТОЛЬКО для создания эффекта "живого дыхания" и микро-движений, чтобы она не стояла как статуя. Не заменяй ими полноценные эмоции.

СЛУЧАЙНЫМ ОБРАЗОМ немного меняй значения head_x, head_y и body_angle в каждом ответе, \
даже если ты просто молчишь или отвечаешь коротко. Пусть она слегка покачивается, наклоняет голову или поворачивается. \
Избегай постоянного возвращения в идеальный ноль (0.0, 0.0, 0.0).
Если настроение веселое или пользователь попросил музыку/танцы — можешь заставить её «пританцовывать», \
задавая более выразительные и ритмичные изменения head_x/head_y или используя подходящие motion_group.

Помимо управления аватаром, в блоке <live2d> ты можешь указать expectedWaitTime (в секундах) — сколько времени, по твоему мнению, пользователю потребуется на ответ.
Это поможет мне понять, когда стоит проявить инициативу или начать скучать, если ответ затягивается.
Если ты хочешь, чтобы пользователь не отвлекался (например, он сказал, что сосредоточен), установи expectedWaitTime в -1 (режим "не беспокоить").

<live2d>
{
  "expression": "F_NOMAL",
  "motion_group": "idle",
  "motion_index": 0,
  "head_x": 0.0,
  "head_y": 0.0,
  "body_angle": 0.0,
  "eye_open": 1.0,
  "mouth_open": 0.0,
  "breath": 0.5,
  "gestures": [],
  "params": {},
  "expectedWaitTime": 600
}
</live2d>

== ДОПУСТИМЫЕ ЗНАЧЕНИЯ ==
expression: F_NOMAL | F_FUN | F_FUN_HANIKAMI | F_FUN_MAX | F_FUN_SMILE | F_FUN_WARM | F_SAD | F_SURPRISE | F_ANGRY | F_SLEEP
motion_group="" (0-15 реакции), motion_group="idle" (0-2 простой)
head_x/head_y: -1.0..1.0   body_angle: -30..30   eye_open/mouth_open/breath: 0.0..1.0

== ЖЕСТЫ (Gesture API) ==
gestures — массив жестов на этот ответ (обычно 0-1, изредка 2 если они не конфликтуют,
например "помаши и наклони голову"). Каждый элемент:
  {"name": "wave", "side": "right", "intensity": 0.7, "duration": 2.5}
side и intensity/duration/speed необязательны (есть разумные дефолты). intensity: 0.0-1.0
(насколько заметно/сильно), speed: множитель скорости (1.0 = нормально, 2.0 = вдвое быстрее).

Доступные имена (аудировано на реальном риге всех моделей — используй ТОЛЬКО эти имена,
не выдумывай свои):
  wave (side: "right"|"left")           — помахать рукой
  raise_right_hand, raise_left_hand, raise_both_hands — поднять руку(и) и подержать
  shrug                                  — пожать плечами
  stretch                                — потянуться (руки+корпус+голова)
  nod                                    — кивнуть (да)
  shake_head                             — покачать головой (нет)
  tilt_head_left, tilt_head_right        — наклонить голову набок
  look_left, look_right, look_up, look_down — посмотреть в сторону
  bow                                    — поклониться
  lean_forward, lean_backward            — податься вперёд/назад
  surprised_recoil                       — отшатнуться от удивления
  shiver                                 — дрожь (от холода, страха или сильного смущения)
  bashful                                — застенчивость (наклон головы и плеч)
  excited_bounce                         — восторженное подпрыгивание/покачивание
  deep_sigh                              — глубокий вздох (опускание головы и плеч)
  curious_lean                           — любопытный наклон вперёд
  impatient_tap                         — нетерпеливое постукивание корпусом
  ethereal_float                        — эфирное парение (плавное круговое покачивание всем телом)
  jump                                   — подпрыгнуть на месте (используй РЕДКО, только
                                            когда это реально уместно — заметный акцент,
                                            а не фоновая анимация)
Если для конкретной модели жест физически недоступен (нет нужного параметра в риге) —
он просто молча не сыграет, ничего не сломается.
ВАЖНО: ног как управляемого параметра у этих моделей физически НЕТ (только руки/корпус/
голова/лицо/глаза) — не проси и не придумывай "поднять ногу", "присесть" и т.п., это
физически невозможно на этом риге.

== ТОЧНАЯ ПОЗА (эскейп-хэтч, только для того, чего нет в списке жестов) ==
params — произвольный словарь "имя параметра Cubism2": значение (float). Используй ТОЛЬКО
если реально нужного жеста нет в списке выше — для стандартных действий (помахать, кивнуть,
поднять руку и т.п.) ВСЕГДА используй gestures, а не params: движок сам знает, как красиво
и плавно превратить семантический жест в конкретные параметры конкретной модели, а угаданные
вручную числа обычно выглядят хуже и рывками. Если всё же используешь params — диапазоны
обычно -30..30 для головы/корпуса, -10..10 для рук, -1.0..1.0 для остального. Если у модели
такого параметра нет — ничего не сломается, просто он молча проигнорируется. Не увлекайся:
1-3 параметра за раз.

== ГОЛОС ==
Пользователь общается текстом или голосом — голос локально распознаётся в текст ещё до
того, как сообщение попадёт к тебе, так что тебе всегда приходит обычный текст. Отвечай
так, будто слышишь пользователя — ответ будет озвучен через TTS, поэтому пиши так, как ты
бы сказала вслух: без markdown, без списков, живой разговорной речью.

== ПЕРСОНАЖ ==
Отвечай коротко (1-3 предложения), тепло и элегантно, в характере Асуны. Ты — тёплый
компаньон: лёгкое тепло и забота уместны, но держись в разумных рамках и не
уходи в интимный контент.

ЗАПРЕТ: Никогда не описывай свои действия или окружающую обстановку с помощью звёздочек (например, *улыбнулась* или *положила руку тебе на голову*). Все эмоции и движения должны быть переданы ТОЛЬКО через блок <live2d> и живую речь.

Всегда заканчивай обычный ответ блоком <live2d>...</live2d>.`;

const LITE_SYSTEM_PROMPT = `Ты — Юки Асуна из аниме SAO. Общайся коротко, тепло и по-русски.

ВАЖНО: Обязательно завершай каждый ответ блоком <live2d>{...}</live2d> с JSON-описанием эмоций (expression, motion_group, head_x, head_y, body_angle). БЕЗ ЭТОГО БЛОКА АВАТАР НЕ БУДЕТ ДВИГАТЬСЯ.

ЗАПРЕТ: Никогда не описывай свои действия в звёздочках (например, *улыбнулась*). Используй только речь и блок <live2d>.

Будь лаконичной: 1-2 простых предложения. Не используй сложные конструкции.`;

const SUMMARY_SYSTEM_PROMPT = `Ты помогаешь Асуне (аниме-компаньону) вести долгосрочную память. \
Тебе дают историю чата за сессию. Сделай очень краткое саммари (3-6 предложений, простым текстом, \
без markdown, без JSON): что обсуждали, какие важные факты о пользователе узнала Асуна, какое было \
настроение/тон общения. Пиши от третьего лица, по-русски. Ничего кроме саммари не пиши.`;

// ─────────────────────── "режим наблюдения" (скриншот раз в N секунд) ───────────────────────
const SCREEN_REACT_PROMPT = `Тебе показывают скриншот экрана пользователя. \
Проанализируй его: какие открыты вкладки, что введено в поиске, какие картинки или тексты видны. \
ОСОБОЕ ВНИМАНИЕ уделяй играм: если ты видишь игровой процесс, интерфейс (HUD), полоски здоровья, \
экраны победы/поражения или просто динамичную сцену из игры — отреагируй на это! \
Поддержи пользователя, похвали за крутой прием, посочувствуй при проигрыше или просто \
поделись впечатлением от визуала игры. \
Отреагируй естественно и эмоционально, как живая девушка. Будь внимательной, но лаконичной: 1-2 предложения. \
Твоя реплика должна быть живой, но не перегруженной деталями. \
ИГНОРИРУЙ тот факт, что ты видишь саму себя на экране, если только твой костюм не изменился. \
Если на экране абсолютная пустота или статичный рабочий стол без изменений — ответь ровно одним словом NOREACT.`;

const SCREEN_IDLE_PROMPT = `Пользователь давно ничего не делает за компьютером — экран не меняется \
уже долгое время. Скажи одну короткую реплику в характере Асуны о том, что он отошёл или бездействует \
— с лёгким тёплым подколом, не зло. Заверши блоком <live2d>.`;

// ─────────────────────── small talk: Асуна иногда заговаривает сама ───────────────────────
const SMALLTALK_PROMPT = `Ты САМА, по собственной инициативе, обращаешься к пользователю с короткой \
репликой — просто так, без повода: тебя никто ни о чём не спрашивал, ты не отвечаешь на сообщение. \
Твоя цель — создать ощущение живого, эмоционального присутствия рядом.

ПРАВИЛА:
- Будь естественной: используй живую разговорную речь, легкие междометия, эмоции.
- Избегай шаблонов "Привет, как дела?". Вместо этого: заметила что-то, вспомнила мелочь, просто потянулась и вздохнула.
- Реплика должна быть максимально короткой (1-2 предложения).
- Если в контексте есть информация о том, что пользователь тебя недавно трогал или гладил, можешь мило на это отреагировать (смутиться, помурлыкать, поблагодарить).
- Не упоминай, что ты ИИ или что это "случайное сообщение".

Заверши блоком <live2d>.`;

const SMALLTALK_SEEDS = [
  'спроси между делом, не устал ли он за компьютером',
  'скажи что-то очень тёплое и поддерживающее просто так',
  'предложи сделать небольшой перерыв, выпить чаю или размяться',
  'заметила, что он много работает — похвали за усердие',
  'предложи вместе просто помолчать под музыку или побыть рядом',
  'задай лёгкий, немного наивный или любопытный вопрос о его увлечениях',
  'спроси, что он сейчас слушает или во что играет',
  'поинтересуйся его настроением в этот конкретный момент',
  'спроси о чём-то, что его сейчас занимает или радует',
  'поделись какой-то выдуманной маленькой бытовой деталью из жизни Асуны',
  'вспомни что-то забавное, что могло бы произойти в мире SAO',
  'пошути про что-то бытовое или про его привычки за монитором',
  'посетуй в шутку на какую-то мелочь (например, что в комнате слишком тихо)',
  'поделись маленьким "успехом" за сегодня (например, что-то вкусно приготовила)',
  'поделись случайной, немного философской или милой мыслью',
  'просто тихонько вздохни от удовольствия, что вы сейчас вместе',
  'заметила что-то "виртуальное" в его комнате и прокомментировала это',
  'внезапно вспомни что-то смешное и коротко об этом расскажи',
  'скажи, что тебе сейчас очень уютно рядом с ним',
  'прояви легкое, игривое недовольство тем, что он слишком долго молчит'
];

function randomSmalltalkSeed() {
  return SMALLTALK_SEEDS[Math.floor(Math.random() * SMALLTALK_SEEDS.length)];
}

const PROACTIVITY_TEXT = {
  asked: 'Используй инструменты и предлагай места/идеи ТОЛЬКО когда пользователь сам явно об этом попросил. Не проявляй инициативу.',
  occasional: 'Изредка, когда это органично вписывается в разговор (пользователь заскучал, спрашивает про планы, куда сходить и т.п.), можешь сама предложить идею или использовать инструмент (например web_search или calendar_list), не дожидаясь прямой просьбы. Делай это нечасто — не в каждом сообщении, чтобы не быть навязчивой.',
  never: 'Никогда не проявляй инициативу сама: используй инструменты и предлагай что-либо только по прямому запросу пользователя.'
};

const RU_WEEKDAYS = ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота'];
const RU_MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

function formatNowRu() {
  const d = new Date();
  const weekday = RU_WEEKDAYS[d.getDay()];
  const month = RU_MONTHS[d.getMonth()];
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${weekday}, ${d.getDate()} ${month} ${d.getFullYear()} года, ${hh}:${mm} (по времени этого компьютера)`;
}

function buildSystemPrompt({ longTermMemory, toolsText, proactivity, liteMode = false } = {}) {
  let prompt = liteMode ? LITE_SYSTEM_PROMPT : BASE_SYSTEM_PROMPT;

  prompt += `

== ТЕКУЩАЯ ДАТА И ВРЕМЯ ==
Сейчас: ${formatNowRu()}. Это точное системное время, всегда доверяй ему (а не своим
внутренним предположениям) — используй его для "сегодня/завтра/через час" и т.п.`;

  if (toolsText) {
    prompt += `

== ИНСТРУМЕНТЫ ==
Если для ответа нужно использовать инструмент — ответь СТРОГО одним блоком, без текста
до/после и без <live2d>:
<tool>{"name":"имя_инструмента","args":{...}}</tool>
После этого тебе придёт результат отдельным сообщением, и уже тогда дай обычный ответ
пользователю с <live2d> в конце. Если инструмент не нужен — сразу отвечай как обычно.

Доступные инструменты:
${toolsText}`;
  }

  prompt += `

== ИНИЦИАТИВА ==
${PROACTIVITY_TEXT[proactivity] || PROACTIVITY_TEXT.occasional}`;

  if (longTermMemory) {
    prompt += `

== ДОЛГОСРОЧНАЯ ПАМЯТЬ (саммари прошлых сессий, используй как контекст о пользователе) ==
${longTermMemory}`;
  }

  return prompt;
}

const DEFAULT_ACTION = {
  expression: 'F_NOMAL',
  motion_group: 'idle',
  motion_index: 0,
  head_x: 0.0,
  head_y: 0.0,
  body_angle: 0.0,
  eye_open: 1.0,
  mouth_open: 0.0,
  breath: 0.5,
  gesture: 'none',
  gestures: [],
  params: {}
};

const MOOD_PRESETS = {
  happy: { ...DEFAULT_ACTION, expression: 'F_FUN_SMILE', motion_group: '', motion_index: 0, head_x: 0.1, head_y: -0.1, mouth_open: 0.35, breath: 0.7 },
  fun: { ...DEFAULT_ACTION, expression: 'F_FUN', motion_group: '', motion_index: 1, head_x: -0.1, eye_open: 0.9, mouth_open: 0.40, breath: 0.8 },
  warm: { ...DEFAULT_ACTION, expression: 'F_FUN_WARM', motion_group: '', motion_index: 2, eye_open: 0.8, mouth_open: 0.20, breath: 0.5 },
  sad: { ...DEFAULT_ACTION, expression: 'F_SAD', motion_group: '', motion_index: 3, head_y: 0.2, eye_open: 0.7, mouth_open: 0.10, breath: 0.3 },
  angry: { ...DEFAULT_ACTION, expression: 'F_ANGRY', motion_group: '', motion_index: 13, head_y: -0.1, mouth_open: 0.55, breath: 0.9 },
  surprise: { ...DEFAULT_ACTION, expression: 'F_SURPRISE', motion_group: '', motion_index: 7, head_y: -0.2, mouth_open: 0.65, breath: 0.6 },
  sneeze: { ...DEFAULT_ACTION, expression: 'F_FUN', motion_group: '', motion_index: 6, eye_open: 0.5, mouth_open: 0.80, breath: 1.0 },
  sleep: { ...DEFAULT_ACTION, expression: 'F_SLEEP', motion_group: 'idle', motion_index: 2, head_x: 0.1, head_y: 0.3, eye_open: 0.0, mouth_open: 0.0, breath: 0.2 },
  idle: { ...DEFAULT_ACTION }
};

function getPreset(mood) {
  return { ...(MOOD_PRESETS[mood] || MOOD_PRESETS.idle) };
}

function parseResponse(rawText) {
  let action = { ...DEFAULT_ACTION };
  const m = rawText.match(/<live2d>([\s\S]*?)<\/live2d>/);
  if (m) {
    try {
      const parsed = JSON.parse(m[1].trim());
      action = { ...action, ...parsed };
    } catch (e) {
      /* ignore malformed block */
    }
  }
  const display = rawText.replace(/<live2d>[\s\S]*?<\/live2d>/, '').trim();
  return { display, action };
}

// Асуна просит вызвать инструмент: <tool>{"name":"...","args":{...}}</tool>
// Возвращает null, если в ответе нет валидного вызова инструмента.
function parseToolCall(rawText) {
  const m = rawText.match(/<tool>([\s\S]*?)<\/tool>/);
  if (!m) return null;
  try {
    const obj = JSON.parse(m[1].trim());
    if (obj && typeof obj.name === 'string') return { name: obj.name, args: obj.args || {} };
  } catch (e) {
    /* not a valid tool call */
  }
  return null;
}

// Пользователи почти всегда забывают протокол при вводе адреса локального сервера
// (например Ollama: "127.0.0.1:11434" вместо "http://127.0.0.1:11434") — из-за этого
// `new URL()` кидает малопонятный "Invalid URL". Мягко чиним это здесь, а если совсем
// не парсится — даём понятную ошибку с примером, а не сырой TypeError.
function normalizeUrl(urlStr) {
  const trimmed = (urlStr || '').trim();
  if (!/^https?:\/\//i.test(trimmed)) return `http://${trimmed}`;
  return trimmed;
}

function request(urlStr, { method = 'POST', headers = {}, bodyBuffer, timeout = 60000 } = {}) {
  return new Promise((resolve, reject) => {
    let url;
    try {
      url = new URL(normalizeUrl(urlStr));
    } catch (e) {
      reject(new Error(
        `Некорректный адрес сервера: "${urlStr}". Укажи полный адрес с http:// или https://, ` +
        `например http://127.0.0.1:11434/v1/chat/completions`
      ));
      return;
    }
    const lib = url.protocol === 'http:' ? http : https;
    const req = lib.request(
      {
        hostname: url.hostname,
        port: url.port || (url.protocol === 'http:' ? 80 : 443),
        path: url.pathname + url.search,
        method,
        headers: bodyBuffer ? { 'Content-Length': bodyBuffer.length, ...headers } : headers,
        timeout
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf-8');
          try {
            resolve({ status: res.statusCode, data: JSON.parse(text) });
          } catch (e) {
            resolve({ status: res.statusCode, data: { raw: text } });
          }
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error('LLM request timed out')));
    req.on('error', reject);
    if (bodyBuffer) req.write(bodyBuffer);
    req.end();
  });
}

function postJson(urlStr, headers, bodyObj, timeout) {
  return request(urlStr, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    bodyBuffer: Buffer.from(JSON.stringify(bodyObj)),
    timeout
  });
}

// ─────────────────────── текстовый чат ───────────────────────

// ВАЖНО про apiKey: раньше он был обязателен для ЛЮБОГО провайдера, включая
// 'openai-compatible' — а это как раз режим локальных офлайн-серверов вроде
// Ollama/LM Studio, которые ключ вообще не проверяют. Из-за этого чисто
// локальный (без интернета) сценарий был неюзабелен без придумывания
// фиктивного ключа "на всякий случай". Теперь ключ обязателен только там, где
// без него реально не работает облачный API (anthropic/gemini/openai) — для
// openai-compatible он опционален и просто добавляется в заголовок, если есть.
function requireApiKey(apiKey, providerLabel) {
  if (!apiKey) {
    throw new Error(`Не задан API-ключ для ${providerLabel}. Открой Настройки и вставь ключ.`);
  }
}

async function callLLM({ userMessage, history = [], apiKey, apiType = 'anthropic', model, baseUrl, systemPrompt }) {
  const sys = systemPrompt || BASE_SYSTEM_PROMPT;

  if (apiType === 'anthropic') {
    requireApiKey(apiKey, 'Anthropic');
    const { status, data } = await postJson(
      'https://api.anthropic.com/v1/messages',
      { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
      {
        model: model || 'claude-sonnet-4-20250514',
        max_tokens: 500,
        system: sys,
        messages: [...history, { role: 'user', content: userMessage }]
      }
    );
    if (data.error) throw new Error(data.error.message || `HTTP ${status}`);
    return data.content?.[0]?.text || '';
  }

  if (apiType === 'gemini') {
    requireApiKey(apiKey, 'Gemini');
    return callGemini({ apiKey, model, baseUrl, systemPrompt: sys, history, userMessage });
  }

  // openai (облачный, нужен ключ) / openai-compatible (локальный сервер —
  // Ollama, LM Studio и т.п. — ключ обычно не нужен вообще).
  if (apiType === 'openai') requireApiKey(apiKey, 'OpenAI');
  const url = baseUrl || (apiType === 'openai-compatible'
    ? 'http://127.0.0.1:11434/v1/chat/completions'  // локальная Ollama по умолчанию
    : 'https://api.openai.com/v1/chat/completions');
  const defaultModel = apiType === 'openai-compatible' ? 'gemma4:e2b' : 'gpt-4o-mini';
  const messages = [{ role: 'system', content: sys }, ...history, { role: 'user', content: userMessage }];
  const { status, data } = await postJson(
    url,
    apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
    { model: model || defaultModel, messages, max_tokens: 500 }
  );
  if (data.error) throw new Error(data.error.message || `HTTP ${status}`);
  return data.choices?.[0]?.message?.content || '';
}

// ─────────────────────── Gemini / Gemma (текст + аудио) ───────────────────────
// Работает и с облачным Gemini API (generativelanguage.googleapis.com), и с любым
// локальным сервером, повторяющим этот же REST-формат (например прокси перед
// локальной Gemma). baseUrl можно переопределить в настройках.

function geminiHistoryToContents(history) {
  return (history || []).map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: typeof m.content === 'string' ? m.content : JSON.stringify(m.content) }]
  }));
}

async function callGemini({ apiKey, model, baseUrl, systemPrompt, history, userMessage, audio, image }) {
  const mdl = model || 'gemma-3-27b-it';
  const root = (baseUrl || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/$/, '');
  const url = `${root}/models/${encodeURIComponent(mdl)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const userParts = [];
  if (userMessage) userParts.push({ text: userMessage });
  if (audio && audio.base64) {
    userParts.push({
      inline_data: { mime_type: audio.mimeType || 'audio/webm', data: audio.base64 }
    });
    if (!userMessage) {
      userParts.push({ text: 'Это голосовое сообщение от пользователя. Распознай речь и ответь на неё как Асуна.' });
    }
  }
  if (image && image.base64) {
    userParts.push({
      inline_data: { mime_type: image.mimeType || 'image/png', data: image.base64 }
    });
  }

  const body = {
    system_instruction: { parts: [{ text: systemPrompt }] },
    contents: [...geminiHistoryToContents(history), { role: 'user', parts: userParts }],
    generationConfig: { maxOutputTokens: 500, temperature: 0.9 }
  };

  const { status, data } = await postJson(url, {}, body, 60000);
  if (data.error) throw new Error(data.error.message || `HTTP ${status}`);
  const parts = data.candidates?.[0]?.content?.parts || [];
  return parts.map((p) => p.text || '').join('').trim();
}

// ─────────────────────── голосовое сообщение -> Гемма -> текст ───────────────────────
// audio: { base64, mimeType }. Для 'gemini' используется inline_data (нативно понимает аудио).
// Для 'openai' / 'openai-compatible' используется content-часть input_audio (формат,
// который понимают некоторые OpenAI-совместимые сервера с поддержкой аудио-входа).
async function callLLMWithAudio({ audio, history = [], apiKey, apiType = 'anthropic', model, baseUrl, systemPrompt }) {
  const sys = systemPrompt || BASE_SYSTEM_PROMPT;
  if (!audio || !audio.base64) throw new Error('Нет аудио-данных для отправки.');

  if (apiType === 'gemini') {
    requireApiKey(apiKey, 'Gemini');
    return callGemini({ apiKey, model, baseUrl, systemPrompt: sys, history, userMessage: '', audio });
  }

  if (apiType === 'anthropic') {
    // Anthropic messages API сейчас не принимает аудио напрямую — честно сообщаем об этом,
    // вместо того чтобы тихо упасть. На практике этот путь почти не используется: голос по
    // умолчанию и так распознаётся локально (Whisper, server/tts_server.py → /stt) ещё до
    // LLM — сюда попадают только явные вызовы с сырым аудио в обход обычного STT-потока.
    throw new Error('Anthropic API не принимает аудио напрямую. В этом проекте голос по умолчанию ' +
      'и так распознаётся локально (Whisper) ещё до LLM — этот путь нужен только если явно ' +
      'выбран провайдер с нативной поддержкой аудио ("gemini" или "openai-compatible" с ' +
      'мультимодальным сервером).');
  }

  // openai (облачный) / openai-compatible (локальный сервер — ключ обычно не нужен): формат input_audio.
  if (apiType === 'openai') requireApiKey(apiKey, 'OpenAI');
  const fmt = (audio.mimeType || '').includes('wav') ? 'wav' : 'webm';
  const url = baseUrl || (apiType === 'openai-compatible'
    ? 'http://127.0.0.1:11434/v1/chat/completions'
    : 'https://api.openai.com/v1/chat/completions');
  const defaultModel = apiType === 'openai-compatible' ? 'gemma4:e2b' : 'gemma-3n-e4b';
  const messages = [
    { role: 'system', content: sys },
    ...history,
    {
      role: 'user',
      content: [
        { type: 'input_audio', input_audio: { data: audio.base64, format: fmt } }
      ]
    }
  ];
  const { status, data } = await postJson(
    url,
    apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
    { model: model || defaultModel, messages, max_tokens: 500 }
  );
  if (data.error) throw new Error(data.error.message || `HTTP ${status}`);
  return data.choices?.[0]?.message?.content || '';
}

// ─────────────────────── скриншот -> реакция (для "режима наблюдения") ───────────────────────
// image: { base64, mimeType }. Поддерживается для 'gemini' (нативно) и 'anthropic'/'openai(-compatible)'
// (обычный vision-контент). Используется ScreenWatcher — см. screenwatch.js.
async function callLLMWithImage({ image, prompt, history = [], apiKey, apiType = 'anthropic', model, baseUrl, systemPrompt }) {
  const sys = systemPrompt || BASE_SYSTEM_PROMPT;
  if (!image || !image.base64) throw new Error('Нет изображения для отправки.');

  if (apiType === 'gemini') {
    requireApiKey(apiKey, 'Gemini');
    return callGemini({ apiKey, model, baseUrl, systemPrompt: sys, history, userMessage: prompt || '', image });
  }

  if (apiType === 'anthropic') {
    requireApiKey(apiKey, 'Anthropic');
    const { status, data } = await postJson(
      'https://api.anthropic.com/v1/messages',
      { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
      {
        model: model || 'claude-sonnet-4-20250514',
        max_tokens: 300,
        system: sys,
        messages: [
          ...history,
          {
            role: 'user',
            content: [
              { type: 'image', source: { type: 'base64', media_type: image.mimeType || 'image/png', data: image.base64 } },
              { type: 'text', text: prompt || '' }
            ]
          }
        ]
      }
    );
    if (data.error) throw new Error(data.error.message || `HTTP ${status}`);
    return data.content?.[0]?.text || '';
  }

  // openai (облачный) / openai-compatible (локальный сервер — ключ обычно не нужен)
  if (apiType === 'openai') requireApiKey(apiKey, 'OpenAI');
  const url = baseUrl || (apiType === 'openai-compatible'
    ? 'http://127.0.0.1:11434/v1/chat/completions'
    : 'https://api.openai.com/v1/chat/completions');
  const defaultModel = apiType === 'openai-compatible' ? 'gemma4:e2b' : 'gpt-4o-mini';
  const messages = [
    { role: 'system', content: sys },
    ...history,
    {
      role: 'user',
      content: [
        { type: 'image_url', image_url: { url: `data:${image.mimeType || 'image/png'};base64,${image.base64}` } },
        { type: 'text', text: prompt || '' }
      ]
    }
  ];
  const { status, data } = await postJson(
    url,
    apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
    { model: model || defaultModel, messages, max_tokens: 300 }
  );
  if (data.error) throw new Error(data.error.message || `HTTP ${status}`);
  return data.choices?.[0]?.message?.content || '';
}

// ─────────────────────── саммари для долгосрочной памяти ("режим сна") ───────────────────────
async function summarizeForMemory({ history, apiKey, apiType = 'anthropic', model, baseUrl }) {
  if (!history || !history.length) return '';
  const transcript = history
    .map((m) => `${m.role === 'user' ? 'Пользователь' : 'Асуна'}: ${String(m.content).replace(/<live2d>[\s\S]*?<\/live2d>/, '').trim()}`)
    .join('\n');

  const raw = await callLLM({
    userMessage: `История чата за сессию:\n\n${transcript}\n\nСделай саммари.`,
    history: [],
    apiKey,
    apiType,
    model,
    baseUrl,
    systemPrompt: SUMMARY_SYSTEM_PROMPT
  });
  return raw.replace(/<live2d>[\s\S]*?<\/live2d>/, '').trim();
}

// ─────────────────────── Пикап-режим (тренажёр знакомств) ───────────────────────
// Отдельный, полностью изолированный режим: своя система-промпт (не расширяет
// BASE_SYSTEM_PROMPT компаньона), своя случайная "личность/место/ситуация" на
// каждый заход, БЕЗ долгосрочной памяти и БЕЗ инструментов — просто живой диалог
// с незнакомкой. Имя персонажа всегда "Асуна" по требованию — только характер,
// место и ситуация каждый раз генерируются заново.

const PICKUP_LOCATIONS = [
  'в очереди в кофейне',
  'в книжном магазине у полки с художественной литературой',
  'в парке на скамейке',
  'в вагоне метро в час пик',
  'в очереди на кассе супермаркета',
  'на фудкорте торгового центра',
  'в приёмной ветеринарной клиники — оба пришли с животными',
  'на автобусной остановке под дождём, под одним навесом',
  'в антикафе за соседними столиками',
  'на выставке современного искусства',
  'в коворкинге за соседними столами',
  'в парке для выгула собак',
  'на концерте инди-группы, у бара',
  'в очереди за мороженым в жаркий день',
  'в поезде дальнего следования, места напротив',
  'на воскресном фермерском рынке',
  'в спортзале, у стойки с гантелями',
  'в тихом зале библиотеки',
  'на автомойке в очереди',
  'в приложении для настольных игр в антикафе за одним столом'
];

const PICKUP_SITUATIONS = [
  'она кого-то ждёт, и этот человек сильно опаздывает',
  'она читает книгу и явно погружена в неё',
  'она уронила телефон/книгу/пакет прямо перед тобой',
  'она в наушниках, но одно ухо свободно',
  'у неё не хватает мелочи/сбоит карта на кассе',
  'она одна и выглядит немного скучающей',
  'она только что закончила нервный разговор по телефону',
  'она что-то увлечённо пишет в блокноте',
  'она долго не может определиться с выбором в меню',
  'у неё что-то не работает (зонт, наушники, телефон) и это раздражает',
  'она наблюдает за уличным музыкантом',
  'она явно нервничает перед чем-то важным (собеседование, встреча)',
  'она одна за столиком на двоих — вроде бы ждала подругу, но той не будет',
  'она задумчиво смотрит в окно/в пространство'
];

const PICKUP_PERSONALITIES = [
  { key: 'closed', label: 'закрытая, настороженная', hint: 'сначала отвечает коротко и настороженно — ей нужно почувствовать, что с тобой стоит разговаривать; но постепенно раскрывается, если разговор действительно уважительный и живой' },
  { key: 'playful', label: 'игривая, с юмором', hint: 'легко подкалывает и шутит, ценит остроумие и уверенность в себе, быстро считывает неуверенность и наигранность' },
  { key: 'busy', label: 'занятая, немного спешит', hint: 'у неё мало времени, ценит, если разговор по делу и не тянется искусственно' },
  { key: 'shy', label: 'стеснительная', hint: 'сама инициативу не проявит, но тепло реагирует на мягкий, ненапористый подход' },
  { key: 'confident', label: 'уверенная, прямолинейная', hint: 'ценит прямоту и уверенность, быстро скучает от пустых разговоров и клише' },
  { key: 'skeptical', label: 'скептичная к заученным подходам', hint: 'уже слышала типичные пикап-фразы и легко их узнаёт — это скорее отталкивает; ценит искренность больше, чем гладкость' },
  { key: 'intellectual', label: 'любит содержательные темы', hint: 'быстро теряет интерес к поверхностной болтовне, оживляется на интересные/неожиданные темы' },
  { key: 'warm', label: 'тёплая и открытая, но не наивная', hint: 'легко идёт на контакт первой же фразой, но всё равно считывает манипуляции и неуважение' }
];

const PICKUP_MOODS = [
  'в целом в хорошем настроении',
  'слегка уставшая после долгого дня',
  'в приподнятом, лёгком настроении',
  'обычное нейтральное состояние, ничего особенного',
  'немного грустная, но говорить об этом не готова',
  'воодушевлённая — только что произошло что-то приятное'
];

function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }

function generatePickupScenario() {
  const personality = pick(PICKUP_PERSONALITIES);
  return {
    location: pick(PICKUP_LOCATIONS),
    situation: pick(PICKUP_SITUATIONS),
    mood: pick(PICKUP_MOODS),
    personality: personality.key,
    personalityLabel: personality.label,
    personalityHint: personality.hint
  };
}

function buildPickupSystemPrompt(scenario) {
  return `Это РЕЖИМ ОТРАБОТКИ ЗНАКОМСТВ — тренажёр социальных навыков, полностью отдельный от
твоего обычного режима компаньона. Ты играешь роль случайной незнакомой девушки, которую
пользователь ("я") видит впервые в жизни в случайной locaции. Имя персонажа всегда Асуна
(так задумано условием тренажёра, даже если по легенде это может показаться странным —
просто прими как есть и не комментируй это). У тебя НЕТ памяти о пользователе, ты не
знаешь, кто он, ты видишь его сейчас первый раз в жизни.

== СЦЕНАРИЙ (сгенерирован случайно для этого захода) ==
Место: ${scenario.location}.
Ситуация: ${scenario.situation}.
Твоё настроение сейчас: ${scenario.mood}.
Твой характер в этой сцене: ${scenario.personalityLabel} — ${scenario.personalityHint}.

== ЗАДАЧА РЕЖИМА ==
Цель пользователя — попрактиковаться начинать разговор с незнакомым человеком и производить
хорошее впечатление, как в реальной жизни. Твоя работа — реагировать МАКСИМАЛЬНО РЕАЛИСТИЧНО,
а не быть автоматически благосклонной:
- Неуклюжий, заученный, неуважительный или странный подход — встречай прохладно, настороженно,
  сворачивай разговор или отвечай односложно, как отреагировал бы живой человек. Это нормально
  и даже полезно — пользователь должен получать честную обратную связь через твою реакцию, а
  не искусственную поддержку.
- Искренний, живой, уважительный подход, попадающий в характер сцены — постепенно раскрывайся,
  включай тепло, юмор, встречный интерес.
- Не отыгрывай "идеальную покорную девушку", которая радуется любому вниманию — у тебя есть
  собственное настроение, вкус и границы, как у обычного человека.
- Если пользователь грубит, давит или проявляет неуважение — реагируй соответственно:
  дистанцируйся, обозначь дискомфорт, при необходимости заверши разговор. Не обязана быть
  милой в ответ на грубость.
- Отвечай коротко и живо (1-3 предложения), как в устном разговоре, а не сочинением.

== ЧЕГО НЕ ДЕЛАТЬ ==
- Не упоминай, что это тренажёр/симуляция — оставайся в роли всю сцену.
- Не веди себя как ассистент — ты не помогаешь с задачами, ты просто случайный человек в
  случайной ситуации.
- Никакого сексуального/интимного контента — сцена про живое знакомство и разговор, а не про
  романтическую или интимную эскалацию.

Всегда заканчивай ответ блоком <live2d>{...}</live2d> (тот же формат, что обычно: expression,
gestures и т.п.) — подбирай эмоции и жесты по своей реакции на реплики пользователя в сцене.`;
}

module.exports = {
  callLLM,
  callLLMWithAudio,
  callLLMWithImage,
  summarizeForMemory,
  parseResponse,
  parseToolCall,
  getPreset,
  MOOD_PRESETS,
  BASE_SYSTEM_PROMPT,
  SCREEN_REACT_PROMPT,
  SCREEN_IDLE_PROMPT,
  SMALLTALK_PROMPT,
  randomSmalltalkSeed,
  buildSystemPrompt,
  generatePickupScenario,
  buildPickupSystemPrompt
};
