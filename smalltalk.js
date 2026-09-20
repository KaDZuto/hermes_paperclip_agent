// smalltalk.js — "живость": Асуна изредка заговаривает сама, без всякого действия
// пользователя — случайная мысль, вопрос, шутка. Никаких инструментов, никакой
// конкретной задачи — просто человеческое присутствие.
//
// Логика: тикаем раз в минуту, следим за временем последней активности пользователя
// (реальное сообщение в чат — текстом или голосом) и временем последней реплики
// самой Асуны. Как только пользователь "помолчал" дольше случайно выбранного окна
// (зависит от частоты в настройках) — Асуна говорит один раз и перевыбирает окно
// заново, чтобы следующая реплика не была ни слишком скоро, ни через одинаковый
// промежуток (не выглядело механически).

const FREQUENCY_RANGES_MIN = {
  rare: [18, 35],
  medium: [6, 14],
  often: [2, 6]
};

const TICK_MS = 60 * 1000;

class SmallTalk {
  constructor({ store, llm, sendReaction, isVisible, getLastInteraction }) {
    this.store = store;
    this.llm = llm; // { callLLM, parseResponse, SMALLTALK_PROMPT, randomSmalltalkSeed }
    this.sendReaction = sendReaction; // ({ display, action }) => void
    this.isVisible = isVisible; // () => bool — не болтаем в пустоту, если окно питомца скрыто
    this.getLastInteraction = getLastInteraction; // () => { zone, time }
    this.timer = null;
    this.lastActivityAt = Date.now();
    this.lastSpokeAt = Date.now();
    this.targetGapMs = this._rollTargetGap();
    this.busy = false;
  }

  _rollTargetGap() {
    const cfg = this.store.get('smalltalk') || {};
    const [min, max] = FREQUENCY_RANGES_MIN[cfg.frequency] || FREQUENCY_RANGES_MIN.medium;
    const minutes = min + Math.random() * (max - min);
    return minutes * 60 * 1000;
  }

  setTargetGap(seconds) {
    if (typeof seconds !== 'number') return;
    // If -1, we treat it as "Do not disturb" by setting a very long gap
    this.targetGapMs = seconds === -1 ? 1000 * 60 * 60 * 24 : seconds * 1000;
  }

  // Вызывать при любом реальном взаимодействии (текст/голос отправлены) — откладывает
  // следующую спонтанную реплику, чтобы не перебивать живой разговор.
  notifyUserActivity() {
    this.lastActivityAt = Date.now();
  }

  start() {
    this.stop();
    this.lastActivityAt = Date.now();
    this.lastSpokeAt = Date.now();
    this.targetGapMs = this._rollTargetGap();
    this.timer = setInterval(() => this.tick().catch((e) => console.error('[smalltalk] tick error:', e.message)), TICK_MS);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async tick() {
    const cfg = this.store.get('smalltalk') || {};
    if (!cfg.enabled || this.busy) return;
    if (this.store.get('pickupMode')?.active) return; // отдельная роль/сцена — не мешаем своей самостоятельной болтовнёй
    if (!this.isVisible()) return;

    const llmCfg = this.store.get('llm');
    if (!llmCfg?.apiKey && llmCfg?.apiType !== 'openai-compatible') return; // локальным серверам ключ не всегда нужен

    const now = Date.now();
    const sinceActivity = now - this.lastActivityAt;
    const sinceSpoke = now - this.lastSpokeAt;

    // Режим "Не беспокоить" (если targetGapMs установлен в 24 часа)
    if (this.targetGapMs > 1000 * 60 * 60) return;
    if (sinceActivity < this.targetGapMs || sinceSpoke < this.targetGapMs) return;

    this.busy = true;
    try {
      let display, action;

      if (sinceActivity > 600000) {
        // ── СОСТОЯНИЕ: СКУКА (Boredom) ────────────────────────────────────────
        // Пользователь молчит больше 10 минут. Асуна проявляет инициативу,
        // используя поиск, чтобы найти что-то интересное.
        const prompt = `Пользователь молчит уже больше 10 минут. Ты заскучала. \
        Прояви инициативу: найди в интернете какие-нибудь хорошие или интересные новости \
        (например, в Челябинске или по темам, которые вам нравятся) и поделись ими. \
        Будь милой, но не навязчивой.`;

        const res = await this.llm.chat(prompt, []);
        display = res.display;
        action = res.action;
      } else if (Math.random() < 0.15) {
        // ── СОСТОЯНИЕ: ШУТКА / АНЕКДОТ ───────────────────────────────────────
        // С шансом 15% вместо обычной мысли Асуна решает рассказать шутку.
        const prompt = `Ты решила развлечь пользователя. Расскажи короткую, добрую или забавную шутку/анекдот. \
        Не используй шаблоны "Вот тебе шутка:". Просто расскажи её в своём характере.`;

        const res = await this.llm.chat(prompt, []);
        display = res.display;
        action = res.action;
      } else {
        // ── СОСТОЯНИЕ: ОБЫЧНЫЙ SMALLTALK ────────────────────────────────────
        const seed = this.llm.randomSmalltalkSeed();

        // Добавляем контекст последнего касания, если оно было недавно (до 5 минут назад)
        let interactionContext = '';
        if (this.getLastInteraction) {
          const last = this.getLastInteraction();
          if (last && last.zone && (Date.now() - last.time < 300000)) {
            const zones = {
              head: 'по голове',
              chest: 'по груди',
              body: 'по телу',
              foot: 'по ногам'
            };
            interactionContext = `\n\n(Контекст: пользователь недавно трогал тебя ${zones[last.zone] || last.zone})`;
          }
        }

        const prompt = `${this.llm.SMALLTALK_PROMPT}${interactionContext}\n\n(ориентир по настроению реплики, не показывай пользователю: ${seed})`;
        const res = await this.llm.chat(prompt, []);
        display = res.display;
        action = res.action;
      }

      if (display) {
        this.sendReaction({ display, action });
        this.lastSpokeAt = Date.now();
        this.targetGapMs = this._rollTargetGap();
      }
    } catch (e) {
      console.warn('[smalltalk] failed:', e.message);
    } finally {
      this.busy = false;
    }
  }
}

module.exports = { SmallTalk };
