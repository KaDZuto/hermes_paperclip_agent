// vrm-motion-engine.js — процедурный движок анимации для VRM-скелета (мечта:
// то же, что motion-engine.js для Cubism, но для костей).
//
// Движок гонит вращения КОСТЕЙ по временным кривым (фазы: подъезд → удержание → возврат),
// слоями. Композиция: для каждой кости по каждой оси побеждает ВЕРХНИЙ слой, у которого
// есть трек для этой (кость, ось) — как в Photoshop. Записи указываются в ГРАДУСАХ,
// внутри переводятся в радианы и применяются к кости как local-поворот относительно её
// базового (rest) кватерниона. Отдельный псевдо-трек bone:'__ROOT_Y__' двигает корень
// (корпус вверх/вниз — прыжки/подпрыгивания), значение в «метрах мира» (0.1 ≈ заметный
// подскок).
//
// Кости крутим НОРМАЛИЗОВАННЫЕ (vrm.humanoid.getNormalizedBoneNode) — именно от них
// родительский vrm.update() каждый кадр раскладывает позу на raw-кости модели.
//
// Оси В покое у человека: +X — вбок от тела (правая рука в +X), +Y — вверх, +Z — вперёд.
// ПРАВИЛО ПОДЪЁМА РУКИ: поворот right upperArm вокруг +Z на +90° поднимает руку вверх
// (над головой), левой — на -90°. Наклон вперёд (поклон/кивок): +X у hips/spine/chest/head.

(function (global) {
  'use strict';

  const EASE = {
    linear: (t) => t,
    easeIn: (t) => t * t * t,
    easeOut: (t) => 1 - Math.pow(1 - t, 3),
    easeInOut: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)
  };

  const LAYER_ORDER = ['idle', 'breathing', 'facial', 'gesture', 'explicit'];

  const deg2rad = (d) => (d * Math.PI) / 180;

  const _v3 = (global.THREE ? new global.THREE.Vector3() : null);

  const quatAxis = (axis, rad) => {
    if (!_v3) return null;
    _v3.set(axis === 'x' ? 1 : 0, axis === 'y' ? 1 : 0, axis === 'z' ? 1 : 0);
    return { axis: _v3.clone().normalize(), rad };
  };

  class VRMMotionEngine {
    // getBone(name) -> Object3D|null (нормализованная кость)
    // getRoot() -> Object3D|null (корень, для __ROOT_Y__)
    constructor(getBone, getRoot) {
      this.getBone = getBone;
      this.getRoot = getRoot;
      this.layers = Object.fromEntries(LAYER_ORDER.map((l) => [l, new Map()]));
      this.continuous = Object.fromEntries(LAYER_ORDER.map((l) => [l, new Map()])); // (bone:axis) -> fn() -> deg|null
      this.baseQuats = new Map(); // bone name -> THREE.Quaternion (rest pose)
      this.knownBones = [];
      this.rootBaseY = 0;
    }

    // Непрерывный генератор угла: каждый кадр спрашиваем fn() и получаем текущий
    // целевой угол (град) для (bone, axis) на заданном слое. Так реализованы
    // взгляд за курсором и длительная мимика (facial) — они живое значение;
    // любой одноразовый трек на верхнем слое перекроет их (гибче, чем прямое
    // вращение bone: не конфликтует с жестами).
    setContinuous(boneName, axis, layer, fn) {
      const l = layer && this.continuous[layer] ? layer : 'idle';
      if (!fn) this.continuous[l].delete(`${boneName}:${axis}`);
      else this.continuous[l].set(`${boneName}:${axis}`, fn);
    }

    stopContinuous(boneName, axis) {
      for (const l of LAYER_ORDER) this.continuous[l].delete(`${boneName}:${axis}`);
    }

    // Занята ли (кость, ось) конкретным треком ВЫШЕ слоя layer (continuous считается
    // занятой на своём слое). Используется чтобы глаз/голову не драло одновременно.
    isTrackActive(boneName, axis) {
      for (let i = LAYER_ORDER.length - 1; i >= 0; i--) {
        const l = LAYER_ORDER[i];
        if (this.layers[l].has(`${boneName}:${axis}`)) return true;
      }
      return false;
    }

    // Снять rest-повороты с костей после загрузки модели.
    captureBase(boneNames) {
      this.baseQuats.clear();
      this.knownBones = [];
      for (const name of boneNames) {
        const bone = this.getBone(name);
        if (!bone) continue;
        this.baseQuats.set(name, bone.quaternion.clone());
        this.knownBones.push(name);
      }
      this.rootBaseY = this.getRoot ? this.getRoot().position.y : 0;
    }

    play(spec) {
      const layer = spec.layer && this.layers[spec.layer] ? spec.layer : 'gesture';
      const now = performance.now();
      spec._fired = false;
      spec._remaining = spec.tracks ? spec.tracks.length : 0;
      for (const t of spec.tracks || []) {
        const fromTheta = this._composedThetaOf(t.bone, t.axis);
        this.layers[layer].set(`${t.bone}:${t.axis}`, {
          bone: t.bone,
          axis: t.axis,
          phases: t.phases.map((p) => (p.to === global.VRM_MOTION_FROM ? { ...p, to: fromTheta } : p)),
          phaseIndex: 0,
          phaseStartedAt: now,
          phaseFromValue: fromTheta,
          onDoneSpec: spec
        });
      }
      return spec;
    }

    stopLayer(layer) {
      if (this.layers[layer]) this.layers[layer].clear();
    }

    stopAll() {
      for (const l of LAYER_ORDER) this.layers[l].clear();
    }

    isLayerBusy(layer) {
      return !!(this.layers[layer] && this.layers[layer].size > 0);
    }

    // Текущее композитное значение угла (кость, ось) без учёта новых треков.
    _composedThetaOf(boneName, axis) {
      let theta = 0;
      for (const layerName of LAYER_ORDER) {
        const track = this.layers[layerName].get(`${boneName}:${axis}`);
        if (track) theta = this._advance(track, performance.now(), this.layers[layerName], `${boneName}:${axis}`, true) ?? theta;
      }
      return theta;
    }

    _advance(track, nowMs, layerMap, key, dryRun) {
      const phase = track.phases[track.phaseIndex];
      if (!phase) return null;
      const delay = phase.delay || 0;
      const elapsed = nowMs - track.phaseStartedAt - delay;
      if (elapsed < 0) return track.phaseFromValue;
      const duration = Math.max(1, phase.duration || 300);
      const t = Math.min(1, elapsed / duration);
      const ease = EASE[phase.easing] || EASE.easeInOut;
      const value = track.phaseFromValue + (phase.to - track.phaseFromValue) * ease(t);
      if (t >= 1) {
        if (dryRun) return phase.to;
        if (phase.hold) return phase.to;
        track.phaseIndex++;
        track.phaseStartedAt = nowMs;
        track.phaseFromValue = phase.to;
        if (!track.phases[track.phaseIndex]) {
          layerMap.delete(key);
          const spec = track.onDoneSpec;
          if (spec) {
            spec._remaining -= 1;
            if (spec._remaining <= 0 && !spec._fired) {
              spec._fired = true;
              try { spec.onDone && spec.onDone(); } catch (e) { /* noop */ }
            }
          }
          return phase.to;
        }
        return track.phaseFromValue;
      }
      return value;
    }

    // Вызывать каждый кадр.
    update(nowMs) {
      const composed = new Map();
      for (const layerName of LAYER_ORDER) {
        // непрерывные генераторы (взгляд/мимика) на этом слое — применяются
        // сразу, чтобы треки нижних слоёв не перетёрли их (верхний побеждает)
        const contMap = this.continuous[layerName];
        for (const [key, fn] of contMap.entries()) {
          let theta;
          try { theta = fn(); } catch (e) { theta = null; }
          if (theta === null || theta === undefined) continue;
          const sep = key.lastIndexOf(':');
          if (sep < 0) continue;
          const boneName = key.slice(0, sep);
          const axis = key.slice(sep + 1);
          let entry = composed.get(boneName);
          if (!entry) { entry = { x: 0, y: 0, z: 0 }; composed.set(boneName, entry); }
          entry[axis] = theta;
        }
        // затем треки СЛОЯ — они сильнее continuous на этом же слое
        const layerMap = this.layers[layerName];
        for (const [key, track] of [...layerMap.entries()]) {
          const theta = this._advance(track, nowMs, layerMap, key, false);
          if (theta === null || theta === undefined) continue;
          let entry = composed.get(track.bone);
          if (!entry) { entry = { x: 0, y: 0, z: 0 }; composed.set(track.bone, entry); }
          entry[track.axis] = theta;
        }
      }

      // Сначала возвращаем все известные кости в rest-позу.
      for (const name of this.knownBones) {
        const bone = this.getBone(name);
        if (!bone) continue;
        const base = this.baseQuats.get(name);
        bone.quaternion.copy(base);
      }
      if (this.getRoot) this.getRoot().position.y = this.rootBaseY;

      // Затем накатываем смещения слоёв.
      for (const [boneName, e] of composed) {
        if (boneName === '__ROOT_Y__') {
          if (this.getRoot) this.getRoot().position.y = this.rootBaseY + e.y;
          continue;
        }
        const bone = this.getBone(boneName);
        if (!bone) continue;
        const base = this.baseQuats.get(boneName);
        if (!base) continue;
        let q;
        if (global.THREE) {
          q = base.clone();
          if (e.z !== 0) q.premultiply(setAxisZ(global.THREE, e.z));
          if (e.y !== 0) q.premultiply(setAxisY(global.THREE, e.y));
          if (e.x !== 0) q.premultiply(setAxisX(global.THREE, e.x));
        } else {
          q = base;
        }
        bone.quaternion.copy(q || base);
      }
    }
  }

  // Переиспользуемые кватернионы осей — создаём один раз на модель.
  let _axQ = null;
  const setAxisX = (THREE, deg) => (deg === 0 ? qZERO(THREE) : (settle(THREE, 'x', deg)));
  const setAxisY = (THREE, deg) => (deg === 0 ? qZERO(THREE) : (settle(THREE, 'y', deg)));
  const setAxisZ = (THREE, deg) => (deg === 0 ? qZERO(THREE) : (settle(THREE, 'z', deg)));

  function settle(THREE, axis, deg) {
    if (!_axQ) _axQ = { x: new THREE.Quaternion(), y: new THREE.Quaternion(), z: new THREE.Quaternion() };
    _axQ[axis].setFromAxisAngle(axisVec(THREE, axis), deg2rad(deg));
    return _axQ[axis];
  }
  const _axes = {};
  function axisVec(THREE, axis) {
    if (!_axes.x) {
      _axes.x = new THREE.Vector3(1, 0, 0);
      _axes.y = new THREE.Vector3(0, 1, 0);
      _axes.z = new THREE.Vector3(0, 0, 1);
    }
    return _axes[axis];
  }
  let _zeroQ = null;
  function qZERO(THREE) {
    if (!_zeroQ) _zeroQ = new THREE.Quaternion();
    return _zeroQ;
  }

global.VRMMotionEngine = VRMMotionEngine;
  global.VRM_MOTION_FROM = '__FROM__';
})(window);