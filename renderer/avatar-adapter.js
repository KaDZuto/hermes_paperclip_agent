// avatar-adapter.js — единый интерфейс над движками модели (Live2D / VRM).
//
// app.js работает через единый набор методов, а этот адаптер разводит вызовы:
//   - type 'live2d' → прежняя машинерия PIXI/Cubism (state.live2dModel, state.motionEngine)
//   - type 'vrm'    → VRMEngine (renderer/vrm-engine.js)
//
// Живые/долгие значения (взгляд за курсором, мимика, параметры) для VRM приходят
// в "человекопонятных" координатах:
//   setFacial({ head_x, head_y, body_angle, eye_open })  в Live2D-семантике (-1..1)
//   setExplicitParams(map PARAM_* -> value)
//   setMouth(level)  — покрывает TTS-липсинк
// и продолжают работать даже во время жеста (слой facial/explicit ниже gesture),
// пока жест не перекроет конкретную (кость, ось).
//
// Один адаптер живёт весь сеанс и переживает смену модели/движка — подписан не на
// конкретную Live2D-модель, а на state, который app.js обновляет при загрузке.

(function (global) {
  'use strict';

  class AvatarAdapter {
    constructor({ state }) {
      this.state = state; // ссылка на state из app.js
    }

    isVRM() {
      return this.state.currentType === 'vrm';
    }

    // ─────────────────────────── размещение ───────────────────────────

    layout() {
      const st = this.state;
      const scalePct = st.settings.scale || 1;
      if (this.isVRM() && st.vrmEngine?.vrm) {
        st.vrmEngine.resize(undefined, undefined);
        st.vrmEngine.fitModel(scalePct);
      } else if (st.live2dModel && st.pixiApp) {
        const screenW = st.pixiApp.screen.width;
        const screenH = st.pixiApp.screen.height;
        st.live2dModel.position.set(screenW / 2, screenH / 2 + screenH * 0.06);
        const baseScale = (screenH * 0.86) / st.live2dModel.height;
        st.live2dModel.scale.set(baseScale * scalePct);
      }
    }

    // ─────────────────────────── действия ───────────────────────────

    // Жест. onDone вызывается по завершении всех треков (или по таймауту).
    playGesture(name, opts, onDone) {
      if (this.isVRM()) {
        return this.state.vrmEngine.playGesture(name, opts, onDone);
      }
      const spec = global.buildGestureSpec(name, opts, this.state.capabilities);
      if (!spec) return false;
      this.state.motionEngine.play({ ...spec, onDone });
      return true;
    }

    // Прыжок: в VRM — процедурный жест (нормализованные ноги/корень), в Live2D —
    // программный твин позиции спрайта (замыкание _playJumpLive2D ставит app.js).
    playJump(onDone) {
      if (this.isVRM()) {
        return this.state.vrmEngine.jump({ intensity: 1, speed: 1 }, onDone);
      }
      const fn = this.state._playJumpLive2D;
      return fn ? fn(onDone) : true;
    }

    // Значение живое; в VRM-режиме идёт через applyExplicitParams/слой explicit,
    // в Live2D — через motionEngine (чтобы не затиралось идл-анимацией).
    setMouth(level) {
      const st = this.state;
      if (this.isVRM()) {
        st.vrmEngine.applyExplicitParams({ PARAM_MOUTH_OPEN_Y: level });
      } else {
        st.coreParamSet('PARAM_MOUTH_OPEN_Y', level);
      }
    }

    // Долгая мимика аватара: head_x/head_y/body_angle/eye_open, -1..1.
    setFacial(f) {
      if (this.isVRM()) {
        this.state.vrmEngine.setFacial(f || {});
        return;
      }
      const st = this.state;
      const tracks = [];
      if (typeof f.head_x === 'number') tracks.push({ param: 'PARAM_ANGLE_X', phases: [{ to: f.head_x * 30, duration: 380, easing: 'easeInOut', hold: true }] });
      if (typeof f.head_y === 'number') tracks.push({ param: 'PARAM_ANGLE_Y', phases: [{ to: f.head_y * 30, duration: 380, easing: 'easeInOut', hold: true }] });
      if (typeof f.body_angle === 'number') tracks.push({ param: 'PARAM_ANGLE_Z', phases: [{ to: f.body_angle, duration: 380, easing: 'easeInOut', hold: true }] });
      if (typeof f.eye_open === 'number') {
        tracks.push({ param: 'PARAM_EYE_L_OPEN', phases: [{ to: f.eye_open, duration: 200, easing: 'easeInOut', hold: true }] });
        tracks.push({ param: 'PARAM_EYE_R_OPEN', phases: [{ to: f.eye_open, duration: 200, easing: 'easeInOut', hold: true }] });
      }
      if (tracks.length) st.motionEngine.play({ layer: 'facial', tracks });
    }

    // Прямые параметры от LLM (action.params). VRM понимает купированных:
    // PARAM_MOUTH_OPEN_Y, PARAM_EYE_L_OPEN/R_OPEN; остальное игнорируется.
    setExplicitParams(params) {
      if (!params || typeof params !== 'object') return;
      if (this.isVRM()) {
        this.state.vrmEngine.applyExplicitParams(params);
      } else {
        const st = this.state;
        const tracks = Object.entries(params)
          .filter(([p, v]) => p && typeof v === 'number')
          .map(([p, v]) => ({ param: p, phases: [{ to: v, duration: 250, easing: 'easeInOut', hold: true }] }));
        if (tracks.length) st.motionEngine.play({ layer: 'explicit', tracks });
      }
    }

    setExpression(name) {
      if (this.isVRM()) {
        return this.state.vrmEngine.setExpression(name);
      }
      const st = this.state;
      const idx = st.currentManifest.expressions.findIndex((e) => e.raw.replace('.exp.json', '') === name);
      if (idx >= 0) st.live2dModel?.expression?.(idx);
    }

    setExpressionHeld(name) {
      if (this.isVRM()) {
        return this.state.vrmEngine.setExpressionHeld(name);
      }
      return false;
    }

    clearExpression() {
      if (this.isVRM()) {
        this.state.vrmEngine.clearExpression();
        return true;
      }
      return false;
    }

    playSqueeze() {
      if (this.isVRM()) {
        this.state.vrmEngine.playGesture('shiver', { intensity: 0.5 });
        return;
      }
      const st = this.state;
      if (!st.live2dModel) return;
      st.playSqueezeEffect?.();
    }

    supportedGestures() {
      if (this.isVRM()) return this.state.vrmEngine.supportedGestures();
      return (global.GESTURE_NAMES || []).slice();
    }

    isGestureSupported(name) {
      if (this.isVRM()) {
        return this.state.vrmEngine.supportedGestures().includes(name);
      }
      return (global.GESTURE_NAMES || []).includes(name);
    }
  }

  global.AvatarAdapter = AvatarAdapter;
})(window);