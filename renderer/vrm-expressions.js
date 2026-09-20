// vrm-expressions.js — маппинг F_*-эмоций (и пресетов) на выражения VRM-модели.
//
// Live2D-модели Asuna используют свои имена эмоций (F_FUN / F_SAD / ...). У
// VRM-модели — свой набор пресетов (happy / sad / angry / Surprised / blink / ...),
// причём имя "Surprised" в asuna_vrm записано с большой буквы. Этот модуль
// хранит словарь соответствий (models/asuna_vrm/expressions_map.json), умеет
// разрешать имя в КАНОНИЧЕСКИЙ ключ выражения модели (case-insensitive) и
// применять вес выражения. Все величины — в диапазоне 0..1.

(function (global) {
  'use strict';

  const CASE_INSENSITIVE = true;

  class VRMExpressions {
    constructor() {
      this.mapPath = '../resources/models/asuna_vrm/expressions_map.json';
      this.emotionMap = {}; // F_* / preset -> vrm-expression name
      this.expressionKeys = []; // канонические имена выражений модели
      this.lookup = new Map(); // lowercase-name -> каноническая запись {key, get}
      this.ready = false;
    }

    // Загрузка словаря эмоций (не зависит от VRM, можно вызвать при старте).
    async loadMap() {
      try {
        const res = await fetch(this.mapPath);
        const json = await res.json();
        this.emotionMap = (json && json.map) || {};
      } catch (e) {
        console.warn('[vrm-expressions] map load failed:', e);
        this.emotionMap = {};
      }
    }

    // Привязка к конкретной VRM-модели: снимаем реальные имена её выражений.
    bind(vrm) {
      this.expressionKeys = [];
      this.lookup.clear();
      const manager = vrm && vrm.expressionManager;
      const map = manager && manager.expressionMap;
      if (!map) return;
      for (const [name] of Object.entries(map)) {
        const key = CASE_INSENSITIVE ? String(name).toLowerCase() : String(name);
        if (!this.lookup.has(key)) this.lookup.set(key, String(name));
        this.expressionKeys.push(String(name));
      }
      this.ready = true;
      console.log('[vrm-expressions] bound, expressions:', this.expressionKeys.length);
    }

    // Разрешение эмоции (F_* или пресета) в каноническое имя выражения,
    // либо null, если такого выражения в модели нет.
    resolve(emotion, vrm) {
      const raw = String(emotion || '').trim();
      if (!raw) return null;
      const mapped = this.emotionMap[raw] || this.emotionMap[raw.toLowerCase()];
      const target = mapped || raw;
      const key = CASE_INSENSITIVE ? target.toLowerCase() : target;
      return this.lookup.get(key) || null;
    }

    canApply(vrm) {
      return !!(vrm && vrm.expressionManager && this.ready);
    }

    // Установить вес выражения (0..1). Короткая форма для канонического имени.
    setWeight(vrm, key, weight) {
      try {
        vrm.expressionManager.setValue(key, Math.max(0, Math.min(1, weight)));
      } catch (e) {
        console.warn('[vrm-expressions] setValue failed for', key, e);
      }
    }

    // Применить эмоцию по F_*-имени с весом. Возвращает ключ выражения или null.
    apply(vrm, emotion, weight = 1) {
      if (!this.canApply(vrm)) return null;
      const key = this.resolve(emotion, vrm);
      if (!key) return null;
      this.setWeight(vrm, key, weight);
      return key;
    }

    // Обнулить ВСЕ выражения (моргание/рот считаются отдельно и не трогаются).
    reset(vrm) {
      try {
        vrm.expressionManager.resetValues();
      } catch (e) { /* noop */ }
    }
  }

  global.VRMExpressions = VRMExpressions;
})(window);