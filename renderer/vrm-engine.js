// vrm-engine.js — полноэкранный 3D-движок для VRM-модели Asuna (three.js + three-vrm).
//
// Отвечает за: прозрачный WebGL-рендер на отдельном canvas (#vrm-canvas),
// загрузку model.vrm, камеру/раскадровку, каждый кадр: процедурная анимация костей
// (vrm-motion-engine.js) → выражения/липсинк/моргание → vrm.update() → рендер.
//
// Взгляд за курсором и длительная мимика (facial) реализованы как «непрерывные
// генераторы» vrm-motion-engine.js (setContinuous): их угол применяется каждый кадр
// с низкого слоя, а любой одноразовый жест на верхнем слое (gesture/explicit)
// перекрывает их по нужной (кость, ось) — никаких ручных проверок isTrackActive.
//
// Основные внешние методы (использует avatar-adapter.js / app.js):
//   loadModel(modelId, vrmUrl)      загрузить модель
//   show() / hide()                  показать/скрыть canvas (экономия GPU)
//   resize(w, h)                     пересборка кадра при изменении окна/масштаба
//   fitModel(scalePct)               раскладка «по росту», чуть ниже центра окна
//   playGesture(name, opts, onDone)  жест из vrm-gestures.js
//   jump(opts)                       прыжок
//   startIdleLoop() / stopIdleLoop() фоновые микродвижения (idle-жесты)
//   setExpression(F_*)               одномоментная эмоция с плавным затуханием
//   setExpressionHeld(F_*)           удержание эмоции (панель управления)
//   clearExpression()
//   setFacial({head_x, head_y, body_angle, eye_open})
//   applyExplicitParams(map)         прямые параметры (LLM)
//   setGaze(nx, ny)                  взгляд за курсором (-1..1)
//   setMouthProvider(fn)             источник уровня липсинка TTS
//   supportedGestures() / isPlayable()
//   dispose()                        полная очистка
//
// Оси головы: +Y = направо, +X = вперёд-вниз (совпадает с Семикой Live2D:
// PARAM_ANGLE_X положительный — вниз). См. vrm-gestures.js.

(function (global) {
  'use strict';

  const THREE = global.THREE;
  const { GLTFLoader, VRMLoaderPlugin, VRMUtils } = global;
  const { VRMMotionEngine, VRMExpressions } = global;
  const { buildVRMGestureSpec, VRM_GESTURE_NAMES } = global;

  const DEG = Math.PI / 180;
  const ft = (x) => Number.isFinite(x) ? x : 0;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  const TUNING = {
    fov: 28,                     // вертикальный угол обзора камеры
    fitRatio: 0.78,              // доля высоты окна, занимаемая моделью — запас сверху под голову/причёску
    centerYOffset: 0.14,         // модель ниже центра — лицо остаётся в кадре, как Live2D
      mirrorFacingY: Math.PI,      // разворот на 180°: VRM-модель смотрит в −Z (спиной к камере)
      relaxArmDeg: 45,             // угол опускания рук от T-позы к A-позе (измерено зондом)
    springStiffnessScale: 1,       // жёсткость модели сохраняем (волосы живы)
    springDragForce: 0.6,          // демпфер для пути без fixedStep
    springSubsteps: 3,             // резервные субшаги (не используются при fixedStep)
    springFixedStep: 1 / 240,      // фиксированный шаг физики spring — устраняет раскачку при dt≈33мс
    springRefSteps: 60,            // опорный fps модели: drag нормируется под fixedStep, сохраняя затухание/сек
    springStaticJoints: /Skirt|Bust|Coat/, // ткани: статичный сустав (стpибут лимит-цикла интегратора)
    springStripColliders: false,   // коллайдеры остаются (статичным суставам они не мешают)
    springSkirtStiffness: undefined, // юбка: драп без упругости (не нужно при сильном трении)
    gazeHeadMaxX: 8,             // град подъём/опускание головы за курсором
    gazeHeadMaxY: 10,
    gazeEyeMaxX: 14,
    gazeEyeMaxY: 16,
    blinkEveryMs: 2600,          // средний интервал между морганиями
    blinkDurMs: 210              // длительность одного моргания
  };

  const IDLE_GESTURES = ['tilt_head_left', 'look_right', 'tilt_head_right', 'look_up', 'nod', 'look_left'];

  class VRMEngine {
    constructor({ canvas }) {
      this.canvas = canvas;
      this.vrm = null;
      this.loadedModelId = null;

      this.renderer = new THREE.WebGLRenderer({
        canvas,
        alpha: true,
        antialias: true,
        preserveDrawingBuffer: false,
        powerPreference: 'high-performance'
      });
      this.renderer.setClearColor(0x000000, 0);
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

      this.scene = new THREE.Scene();
      this.camera = new THREE.PerspectiveCamera(TUNING.fov, 1, 0.1, 100);
      this.camera.position.set(0, 0, 5);

      this.root = new THREE.Group();
      this.scene.add(this.root);

      // Свет: VRM0.x (MToon) лучше смотрится с мягким ключевым светом.
      this.hemi = new THREE.HemisphereLight(0xffffff, 0x403522, 0.65);
      this.dir = new THREE.DirectionalLight(0xffffff, 1.05);
      this.dir.position.set(1, 2, 3);
      this.scene.add(this.hemi, this.dir);

      this.motionEngine = new VRMMotionEngine(
        (name) => this.vrm && this.vrm.humanoid ? this.vrm.humanoid.getNormalizedBoneNode(name) : null,
        () => this.root
      );
      this.expressions = new VRMExpressions();

      this._visible = false;
      this._gaze = { nx: 0, ny: 0 };
      this._mouthFn = () => 0;
      this._blinkUntil = 0;
      this._blinkScheduledAt = performance.now() + TUNING.blinkEveryMs;

      this._expr = { key: null, weight: 0, fadeT: 0, held: false };
      this._facial = {};
      this._explicit = {};
      // окно pleasant idle-поведения
      this._idle = { timer: null, running: false, lastGesture: 0 };

      // переиспользуемые объекты
      this._euler = { x: 0, y: 0, z: 0 };
      this._tmpEuler = new THREE.Euler(0, 0, 0, 'XYZ');
    }

    // ─────────────────────────── загрузка ───────────────────────────

    async loadModel(modelId, vrmUrl) {
      if (this.loadedModelId === modelId && this.vrm) {
        return this.vrm;
      }
      if (this.vrm) {
        this._disposeVrm();
      }

      const loader = new GLTFLoader();
      loader.register((parser) => new VRMLoaderPlugin(parser));

      const gltf = await new Promise((resolve, reject) => {
        loader.load(vrmUrl, (g) => resolve(g), undefined, (err) => reject(err));
      });

      this.vrm = gltf.userData.vrm;
      if (!this.vrm) throw new Error('VRM not parsed from ' + vrmUrl);

      // Производительность: убираем вершины и объединяем скелеты (команды помех
      // не критичны — это оптимизация, а не необходимость для рендера).
      try { VRMUtils.removeUnnecessaryVertices(gltf.scene); } catch (e) { console.warn('[vrm-engine] removeUnnecessary skipped', e); }
      try { VRMUtils.combineSkeletons(gltf.scene); } catch (e) { console.warn('[vrm-engine] combineSkeletons skipped', e); }

      this.root.add(gltf.scene);

      // Поза покоя и ориентация — ДО захвата rest-кватернионов, чтобы база жестов
      // была естественной (руки опущены в A-позу, а не T-позу) и чтобы модель
      // смотрела на камеру (RootY=π: VRM-модели часто развёрнуты лицом в −Z).
      try {
        if (this.vrm.humanoid) {
          const relax = TUNING.relaxArmDeg || 0;
          const q = (x, y, z) => new THREE.Quaternion()
            .setFromEuler(new THREE.Euler(x * DEG, y * DEG, z * DEG, 'XYZ')).toArray();
          this.vrm.humanoid.setNormalizedPose({
            leftUpperArm: { rotation: q(0, 0, +relax) },
            rightUpperArm: { rotation: q(0, 0, -relax) }
          });
        }
      } catch (e) {
        console.warn('[vrm-engine] relax pose skipped', e);
      }
      try { this.root.rotation.y = TUNING.mirrorFacingY || 0; } catch (e) { /* noop */ }

      // Умеряем spring bones: модель склонна к численной раскачке при dt≈33мс —
      // фиксированный шаг интеграции устраняет её; ткани (юбка/бюст/пальто)
      // страдают от лимит-цикла интегратора — их суставы делаем статичными,
      // волосам оставляем живую физику.
      try {
        const sb = this.vrm.springBoneManager;
        const sScale = TUNING.springStiffnessScale || 1;
        const drag = TUNING.springDragForce || 0;
        const substeps = TUNING.springSubsteps || 1;
        const fstep = TUNING.springFixedStep > 0 ? TUNING.springFixedStep : 0;
        const refSteps = TUNING.springRefSteps || 60;
        const staticRe = TUNING.springStaticJoints || null;
        if (sb && sb.joints) {
          let damped = 0, statics = 0;
          for (const j of sb.joints) {
            const st = j && j.settings;
            if (!st) continue;
            const bn = (j.bone && j.bone.name) || '';
            if (staticRe && staticRe.test(bn)) {
              // Ткани (юбка/бюст/пальто) на этой модели дают лимит-цикл: выключаем
              // упругость и ставим макс-трение — ткань статична, но без дрожания.
              st.stiffness = 0;
              st.dragForce = 0.95;
              statics++;
            } else {
              // drag в three-vrm — «за шаг», поэтому при фиксированном шаге его нужно
              // пересчитать, чтобы сохранить задуманное автором затухание (т 1/сек),
              // иначе физика либо дрейфует вечно (шаг 33мс), либо замерзает (шаг 1/240).
              if (sScale !== 1 && st.stiffness !== undefined) st.stiffness = st.stiffness * sScale;
              if (fstep > 0) {
                const orig = st.dragForce ?? 0.05;
                st.dragForce = Math.min(0.999, Math.max(0.001, 1 - Math.pow(Math.max(0.001, 1 - orig), refSteps * fstep)));
              } else if (drag > 0) {
                st.dragForce = Math.min(0.95, Math.max(st.dragForce ?? 0.05, drag));
              }
            }
            damped++;
          }
          if (fstep > 0 && typeof sb.update === 'function') {
            const origUpdate = sb.update.bind(sb);
            const step = TUNING.springFixedStep;
            let acc = 0;
            let count = 0;
            sb.update = (dt) => {
              acc += dt;
              count++;
              let guard = 0;
              while (acc >= step && guard < 32) {
                origUpdate(step);
                acc -= step;
                guard++;
              }
            };
            sb.__stepCalls = count;
          } else if (substeps > 1 && typeof sb.update === 'function') {
            const origUpdate = sb.update.bind(sb);
            const n = substeps;
            sb.update = (dt) => {
              const h = dt / n;
              for (let i = 0; i < n; i++) origUpdate(h);
            };
          }
          console.log(`[vrm-engine] spring bones damped: ${damped}, statics: ${statics}, step: ${fstep > 0 ? fstep : substeps}`);
        }
      } catch (e) { console.warn('[vrm-engine] spring tune skipped', e); }

      // Rest-позы всех используемых костей.
      const boneNames = ['hips', 'spine', 'chest', 'upperChest', 'neck', 'head',
        'leftShoulder', 'leftUpperArm', 'leftLowerArm', 'leftHand',
        'rightShoulder', 'rightUpperArm', 'rightLowerArm', 'rightHand',
        'leftUpperLeg', 'leftLowerLeg', 'leftFoot',
        'rightUpperLeg', 'rightLowerLeg', 'rightFoot',
        'leftEye', 'rightEye'];
      this.motionEngine.captureBase(boneNames);
      this.expressions.bind(this.vrm);
      if (!this.expressions.ready) console.warn('[vrm-engine] expressions not bound');

      // Непрерывные генераторы: взгляд (idle-слой) и мимика (facial-слой).
      // Любой жест на верхнем слое автоматически их перекроет.
      this._setupContinuous();

      this.loadedModelId = modelId;
      return this.vrm;
    }

    _setupContinuous() {
      const self = this;
      // взгляд за курсором — низкий приоритет (idle-слой)
      this.motionEngine.setContinuous('head', 'x', 'idle', () => clamp(self._gaze.ny * TUNING.gazeHeadMaxX, -TUNING.gazeHeadMaxX, TUNING.gazeHeadMaxX));
      this.motionEngine.setContinuous('head', 'y', 'idle', () => clamp(self._gaze.nx * TUNING.gazeHeadMaxY, -TUNING.gazeHeadMaxY, TUNING.gazeHeadMaxY));
      this.motionEngine.setContinuous('leftEye', 'x', 'idle', () => clamp(self._gaze.ny * TUNING.gazeEyeMaxX, -TUNING.gazeEyeMaxX, TUNING.gazeEyeMaxX));
      this.motionEngine.setContinuous('leftEye', 'y', 'idle', () => clamp(self._gaze.nx * TUNING.gazeEyeMaxY, -TUNING.gazeEyeMaxY, TUNING.gazeEyeMaxY));
      if (this.vrm.humanoid.getNormalizedBoneNode('rightEye') !== this.vrm.humanoid.getNormalizedBoneNode('leftEye')) {
        this.motionEngine.setContinuous('rightEye', 'x', 'idle', () => clamp(self._gaze.ny * TUNING.gazeEyeMaxX, -TUNING.gazeEyeMaxX, TUNING.gazeEyeMaxX));
        this.motionEngine.setContinuous('rightEye', 'y', 'idle', () => clamp(self._gaze.nx * TUNING.gazeEyeMaxY, -TUNING.gazeEyeMaxY, TUNING.gazeEyeMaxY));
      }
      // мимика LLM — слой facial (сильнее idle-взгляда, слабее жестов)
      this.motionEngine.setContinuous('head', 'x', 'facial', () => {
        const f = self._facial;
        return f && ft(f.head_x) !== 0 ? clamp(ft(f.head_x) * 15, -15, 15) : null;
      });
      this.motionEngine.setContinuous('head', 'y', 'facial', () => {
        const f = self._facial;
        return f && ft(f.head_y) !== 0 ? clamp(ft(f.head_y) * 15, -15, 15) : null;
      });
      this.motionEngine.setContinuous('head', 'z', 'facial', () => {
        const f = self._facial;
        return f && ft(f.body_angle) !== 0 ? clamp(ft(f.body_angle) * 8, -8, 8) : null;
      });
    }

    _disposeVrm() {
      this.motionEngine.stopAll();
      for (const l of ['idle', 'breathing', 'facial', 'gesture', 'explicit']) {
        this.motionEngine.continuous[l]?.clear();
      }
      this._expr = { key: null, weight: 0, fadeT: 0, held: false };
      if (this.vrm) {
        try { VRMUtils.deepDispose(this.vrm.scene); } catch (e) { /* noop */ }
      }
      while (this.root.children.length) {
        const c = this.root.children[0];
        this.root.remove(c);
        try { VRMUtils.deepDispose(c); } catch (e) { /* noop */ }
      }
      this.vrm = null;
      this.expressions = new VRMExpressions();
    }

    // ─────────────────────────── показ/размер ───────────────────────────

    show(width, height) {
      this.canvas.style.display = 'block';
      this._visible = true;
      this.resize(width, height);
      this.renderer.setAnimationLoop((t) => this._tick(t));
    }

    hide() {
      this._visible = false;
      this.renderer.setAnimationLoop(null);
      this.canvas.style.display = 'none';
    }

    // Полная выгрузка модели при переключении на Live2D: останавливаем idle-цикл,
    // скрываем канвас и освобождаем сцену/геометрию VRM.
    unload() {
      this.stopIdleLoop();
      this.hide();
      this._disposeVrm();
      this.loadedModelId = null;
    }

    resize(width, height) {
      const w = Math.max(1, Math.round(ft(width) || this.canvas.clientWidth || window.innerWidth));
      const h = Math.max(1, Math.round(ft(height) || this.canvas.clientHeight || window.innerHeight));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.renderer.setPixelRatio(dpr);
      this.renderer.setSize(w, h, false);
      this.camera.aspect = w / h;
      // Модель в «пиксельных» единицах высотой ~Hpx и стоит у начала координат,
      // камера на оси +Z на расстоянии d = (h/2)/tan(fov/2). Плоскости отсечения
      // должны покрывать d с запасом, иначе модель целиком за far-плоскостью.
      const d = (h / 2) / Math.tan((TUNING.fov * DEG) / 2);
      this.camera.position.z = Math.max(d, 0.001);
      this.camera.near = Math.max(0.01, d * 0.1);
      this.camera.far = Math.max(100, d * 3);
      this.camera.updateProjectionMatrix();
    }

    // Раскладка модели по окну: высота = fitRatio окна, по центру чуть ниже.
    fitModel(scalePct = 1) {
      if (!this.vrm) return;
      const box = new THREE.Box3().setFromObject(this.vrm.scene);
      const size = box.getSize(new THREE.Vector3());
      const center = box.getCenter(new THREE.Vector3());
      const Hpx = this.camera.position.z * Math.tan((TUNING.fov * DEG) / 2) * 2;

      let s = size.y > 0.001 ? ((Hpx * TUNING.fitRatio * scalePct) / size.y) : 1;
      // не даём модели вылезать по ширине
      if (size.x * s > Hpx * this.camera.aspect * 0.98 && size.x > 0.001) {
        s = (Hpx * this.camera.aspect * 0.98) / size.x;
      }
      this.scale = s || 1;
      this.root.scale.setScalar(this.scale);
      this.root.position.set(
        -center.x * this.scale,
        -center.y * this.scale - Hpx * TUNING.centerYOffset,
        -center.z * this.scale
      );
    }

    // ─────────────────────────── внешний API ───────────────────────────

    playGesture(name, opts, onDone) {
      const spec = buildVRMGestureSpec(name, opts || {}, onDone);
      if (spec) {
        this.motionEngine.play(spec);
        return true;
      }
      return false;
    }

    supportedGestures() {
      return VRM_GESTURE_NAMES.slice();
    }

    jump(opts) {
      return this.playGesture('jump', opts || {});
    }

    // Одномоментная эмоция: вес 1 → плавное затухание до ~0 за fadeMs.
    setExpression(expressionName, { fadeMs = 2600 } = {}) {
      const key = this.expressions.resolve(expressionName, this.vrm);
      if (!key) return false;
      this.expressions.reset();
      this._expr = { key, weight: 1, fadeT: fadeMs, held: false };
      return true;
    }

    setExpressionHeld(expressionName) {
      const key = this.expressions.resolve(expressionName, this.vrm);
      if (!key) return false;
      this._expr = { key, weight: 1, fadeT: 0, held: true };
      return true;
    }

    clearExpression() {
      this._expr = { key: null, weight: 0, fadeT: 0, held: false };
      this.expressions.reset();
    }

    // Непрерывная мимика из LLM-действия (углы в Live2D-семантике, -1..1).
    setFacial(f) {
      this._facial = f || {};
    }

    applyExplicitParams(params) {
      this._explicit = params || {};
    }

    setGaze(nx, ny) {
      this._gaze = { nx: ft(nx), ny: ft(ny) };
    }

    setMouthProvider(fn) {
      if (typeof fn === 'function') this._mouthFn = fn;
    }

    startIdleLoop() {
      if (this._idle.running) return;
      this._idle.running = true;
      const tick = () => {
        if (!this._idle.running) return;
        const now = performance.now();
        if (now - this._idle.lastGesture > 6000 + Math.random() * 6000) {
          this._idle.lastGesture = now;
          const name = IDLE_GESTURES[Math.floor(Math.random() * IDLE_GESTURES.length)];
          const spec = buildVRMGestureSpec(name, { intensity: 0.2 + Math.random() * 0.2, speed: 0.6 + Math.random() * 0.3 });
          if (spec) { spec.layer = 'idle'; this.motionEngine.play(spec); }
        }
        this._idle.timer = setTimeout(tick, 1200);
      };
      this._idle.timer = setTimeout(tick, 4000 + Math.random() * 3000);
    }

    stopIdleLoop() {
      this._idle.running = false;
      if (this._idle.timer) clearTimeout(this._idle.timer);
      this._idle.timer = null;
    }

    isPlayable() {
      return !this.motionEngine.isLayerBusy('gesture');
    }

    dispose() {
      this.stopIdleLoop();
      this.renderer.setAnimationLoop(null);
      this._disposeVrm();
      this.renderer.dispose();
    }

    // ─────────────────────────── кадровый цикл ───────────────────────────

    _tick(nowMs) {
      if (!this._visible || !this.vrm) return;
      const dt = Math.min(0.05, Math.max(0.001, (nowMs - (this._lastNow || nowMs)) / 1000));
      this._lastNow = nowMs;

      this.motionEngine.update(nowMs);

      // Выражения: текущая эмоция с затуханием.
      this._applyExpression(dt);
      // Липсинк (TTS) + explicit PARAM_MOUTH_OPEN_Y.
      this._applyMouth();
      // Моргание (плюс explicit PARAM_EYE_L_OPEN).
      this._applyBlink(nowMs);

      if (this.vrm) this.vrm.update(dt);
      this.renderer.render(this.scene, this.camera);
    }

    _applyExpression(dt) {
      if (!this.vrm || !this._expr.key) return;
      if (!this._expr.held && this._expr.fadeT > 0) {
        this._expr.weight = Math.max(0, this._expr.weight - dt / this._expr.fadeT);
        if (this._expr.weight <= 0) {
          this._expr = { key: null, weight: 0, fadeT: 0, held: false };
          this.expressions.reset();
          return;
        }
      }
      this.expressions.setWeight(this.vrm, this._expr.key, this._expr.weight);
    }

    _applyMouth() {
      if (!this.vrm || !this.vrm.expressionManager) return;
      const level = this._blendMouth(this._mouthFn());
      try { this.vrm.expressionManager.setValue('aa', level); } catch (e) { /* noop */ }
    }

    // Липсинк + action.mouth_open (через _explicit PARAM_MOUTH_OPEN_Y).
    _blendMouth(ttsLevel) {
      const v = this._explicit['PARAM_MOUTH_OPEN_Y'];
      const explicit = (typeof v === 'number') ? clamp(v, 0, 1) : 0;
      return clamp(Math.max(ttsLevel, explicit), 0, 1);
    }

    _applyBlink(nowMs) {
      if (!this.vrm || !this.vrm.expressionManager) return;
      if (nowMs < this._blinkScheduledAt && nowMs > this._blinkUntil) return;

      // параметр «открытость глаз» от LLM переопределяет моргание
      const eyeOpen = this._explicit['PARAM_EYE_L_OPEN'];
      let blinkVal = 0;
      if (typeof eyeOpen === 'number') {
        blinkVal = clamp(1 - eyeOpen, 0, 1);
      } else if (nowMs >= this._blinkScheduledAt) {
        // начало моргания
        this._blinkUntil = nowMs + TUNING.blinkDurMs;
        this._blinkScheduledAt = nowMs + TUNING.blinkEveryMs * (0.6 + Math.random() * 0.8);
        blinkVal = 1;
      }
      if (blinkVal > 0) {
        try {
          this.vrm.expressionManager.setValue('blink', blinkVal);
          this.vrm.expressionManager.setValue('blinkLeft', blinkVal);
          this.vrm.expressionManager.setValue('blinkRight', blinkVal);
        } catch (e) { /* noop */ }
      } else if (this._lastBlinkValue) {
        try {
          this.vrm.expressionManager.setValue('blink', 0);
          this.vrm.expressionManager.setValue('blinkLeft', 0);
          this.vrm.expressionManager.setValue('blinkRight', 0);
        } catch (e) { /* noop */ }
        this._lastBlinkValue = 0;
      }
      this._lastBlinkValue = blinkVal;
    }
  }

  global.VRMEngine = VRMEngine;
  global.VRM_TUNING = TUNING;
})(window);