// screenwatch.js — "режим наблюдения": раз в N секунд смотрим на экран, и если
// картинка заметно поменялась — просим LLM коротко отреагировать (или промолчать,
// если не за что зацепиться). Если экран долго не меняется — Асуна один раз
// подкалывает пользователя, что он отошёл/бездействует, и больше не повторяется,
// пока опять не начнётся активность.
//
// Приватность: по умолчанию выключено (store.js -> DEFAULTS.screenwatch.enabled = false).
// Скриншоты никуда не отправляются и не сохраняются на диск — только маленькая
// превьюшка уходит в тот же LLM-провайдер, который уже настроен для чата, и то
// только когда включено явно пользователем.

const { desktopCapturer } = require('electron');

const CHANGE_THRESHOLD = 14;          // средняя разница по каналу R (0..255) на маленьком превью
const MIN_REACTION_GAP_MS = 90 * 1000; // не чаще одной реакции на изменения раз в 90 сек

class ScreenWatcher {
  constructor({ store, llm, sendReaction }) {
    this.store = store;
    this.llm = llm; // { callLLM, callLLMWithImage, parseResponse, SCREEN_REACT_PROMPT, SCREEN_IDLE_PROMPT }
    this.sendReaction = sendReaction; // ({ display, action }) => void
    this.timer = null;
    this.prevBitmap = null;
    this.idleTicks = 0;
    this.idleNotified = false;
    this.lastReactionAt = 0;
    this.busy = false;
  }

  start() {
    this.stop();
    const cfg = this.store.get('screenwatch') || {};
    const intervalMs = Math.max(5, Number(cfg.intervalSeconds) || 15) * 1000;
    this.timer = setInterval(() => this.tick().catch((e) => console.error('[screenwatch] tick error:', e.message)), intervalMs);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.prevBitmap = null;
    this.idleTicks = 0;
    this.idleNotified = false;
  }

  async tick() {
    const cfg = this.store.get('screenwatch') || {};
    if (!cfg.enabled || this.busy) return;
    if (this.store.get('pickupMode')?.active) return; // отдельная роль/сцена — комментарии про рабочий стол тут неуместны
    const llmCfg = this.store.get('llm');
    if (!llmCfg?.apiKey) return; // без ключа реагировать нечем

    this.busy = true;
    try {
      const sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: { width: 512, height: 288 }
      });
      if (!sources.length) return;
      const img = sources[0].thumbnail;
      if (img.isEmpty()) return;

      const diff = this.diffAgainstPrevious(img);
      const intervalMs = Math.max(5, Number(cfg.intervalSeconds) || 15) * 1000;
      const idleThresholdMs = Math.max(1, Number(cfg.idleMinutes) || 5) * 60 * 1000;

      if (diff > CHANGE_THRESHOLD) {
        this.idleTicks = 0;
        this.idleNotified = false;
        const now = Date.now();
        if (now - this.lastReactionAt > MIN_REACTION_GAP_MS) {
          this.lastReactionAt = now;
          await this.reactToChange(img, llmCfg);
        }
      } else {
        this.idleTicks++;
        if (this.idleTicks * intervalMs >= idleThresholdMs && !this.idleNotified) {
          this.idleNotified = true;
          await this.reactToIdle(llmCfg);
        }
      }
    } finally {
      this.busy = false;
    }
  }

  diffAgainstPrevious(img) {
    const bitmap = img.resize({ width: 64, height: 36 }).toBitmap();
    if (!this.prevBitmap || this.prevBitmap.length !== bitmap.length) {
      this.prevBitmap = bitmap;
      return 0;
    }
    let sum = 0;
    for (let i = 0; i < bitmap.length; i += 4) {
      sum += Math.abs(bitmap[i] - this.prevBitmap[i]);
    }
    this.prevBitmap = bitmap;
    return sum / (bitmap.length / 4);
  }

  async reactToChange(img, llmCfg) {
    try {
      const base64 = img.toPNG().toString('base64');
      const raw = await this.llm.callLLMWithImage({
        image: { base64, mimeType: 'image/png' },
        prompt: this.llm.SCREEN_REACT_PROMPT,
        apiKey: llmCfg.apiKey,
        apiType: llmCfg.apiType,
        model: llmCfg.model,
        baseUrl: llmCfg.baseUrl,
        systemPrompt: this.llm.SCREEN_REACT_PROMPT
      });
      const trimmed = (raw || '').trim();
      if (!trimmed || trimmed.toUpperCase().startsWith('NOREACT')) return;
      const { display, action } = this.llm.parseResponse(trimmed);
      if (display) this.sendReaction({ display, action });
    } catch (e) {
      console.warn('[screenwatch] reactToChange failed:', e.message);
    }
  }

  async reactToIdle(llmCfg) {
    try {
      const raw = await this.llm.callLLM({
        userMessage: this.llm.SCREEN_IDLE_PROMPT,
        history: [],
        apiKey: llmCfg.apiKey,
        apiType: llmCfg.apiType,
        model: llmCfg.model,
        baseUrl: llmCfg.baseUrl,
        systemPrompt: this.llm.SCREEN_IDLE_PROMPT
      });
      const { display, action } = this.llm.parseResponse(raw);
      if (display) this.sendReaction({ display, action });
    } catch (e) {
      console.warn('[screenwatch] reactToIdle failed:', e.message);
    }
  }
}

module.exports = { ScreenWatcher };
