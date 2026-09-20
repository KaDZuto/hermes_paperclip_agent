// vrm-gestures.js — библиотека жестов для полного VRM-скелета (процедурные, без .vrma).
// То же место, что gestures.js для Cubism-параметров, но в терминах костей.
// Значения углов — в градусах; движок vrm-motion-engine.js сам конвертирует в радианы.
//
// Принятые оси (см. vrm-motion-engine.js):
//   +X hips/spine/chest/head = наклон ВПЕРЁД (поклон/кивок), -X = назад;
//   +Y head = поворот вправо (к экрану), -Y = влево;
//   +Z rightUpperArm = подъём правой руки вверх, -Z leftUpperArm = подъём левой;
//   +Z head = наклон головы (roll);
//   __ROOT_Y__ = подскок корпуса (в «метрах мира»).
//
// Каждая запись: build({ intensity?, speed?, side? }) -> spec для VRMMotionEngine.play().

(function (global) {
  'use strict';

  const FROM = global.VRM_MOTION_FROM;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  // holdReturn для кости: доехать до target, подержать, вернуться к стартовому значению.
  function holdReturn(bone, axis, target, { approach = 380, holdMs = 450, release = 420, easing = 'easeInOut', delay = 0 } = {}) {
    return {
      bone,
      axis,
      phases: [
        { to: target, duration: approach, easing, delay },
        { to: target, duration: holdMs, easing: 'linear' },
        { to: FROM, duration: release, easing }
      ]
    };
  }

  const GESTURES = {
    wave: {
      build: ({ side = 'right', intensity = 0.7, speed = 1 } = {}) => {
        const arm = side === 'left' ? 'leftUpperArm' : 'rightUpperArm';
        const dir = side === 'left' ? -1 : 1; // -Z поднимает левую руку, +Z — правую
        const amp = clamp(intensity, 0.2, 1);
        const lift = 95 * amp * dir;
        const swing = 30 * amp * dir;
        const d = 220 / speed;
        return {
          layer: 'gesture',
          tracks: [{
            bone: arm, axis: 'z',
            phases: [
              { to: lift, duration: 320 / speed, easing: 'easeOut' },
              { to: lift * 0.7, duration: d, easing: 'easeInOut' },
              { to: lift, duration: d, easing: 'easeInOut' },
              { to: lift * 0.7, duration: d, easing: 'easeInOut' },
              { to: lift * 0.75, duration: d, easing: 'easeInOut' },
              { to: lift, duration: d, easing: 'easeInOut' },
              { to: FROM, duration: 380 / speed, easing: 'easeInOut' }
            ]
          }]
        };
      }
    },

    raise_right_hand: {
      build: ({ intensity = 0.8, speed = 1 } = {}) => ({
        layer: 'gesture',
        tracks: [holdReturn('rightUpperArm', 'z', 110 * clamp(intensity, 0.2, 1), { approach: 360 / speed, holdMs: 620 })]
      })
    },
    raise_left_hand: {
      build: ({ intensity = 0.8, speed = 1 } = {}) => ({
        layer: 'gesture',
        tracks: [holdReturn('leftUpperArm', 'z', -110 * clamp(intensity, 0.2, 1), { approach: 360 / speed, holdMs: 620 })]
      })
    },
    raise_both_hands: {
      build: ({ intensity = 0.8, speed = 1 } = {}) => {
        const t = clamp(intensity, 0.2, 1);
        return {
          layer: 'gesture',
          tracks: [
            holdReturn('rightUpperArm', 'z', 105 * t, { approach: 380 / speed, holdMs: 650 }),
            holdReturn('leftUpperArm', 'z', -105 * t, { approach: 380 / speed, holdMs: 650, delay: 40 })
          ]
        };
      }
    },

    shrug: {
      build: ({ intensity = 0.6, speed = 1 } = {}) => {
        const amp = clamp(intensity, 0.2, 1);
        const d = 320 / speed;
        return {
          layer: 'gesture',
          tracks: [
            holdReturn('rightShoulder', 'z', 18 * amp, { approach: d, holdMs: 420 }),
            holdReturn('leftShoulder', 'z', -18 * amp, { approach: d, holdMs: 420 }),
            holdReturn('rightUpperArm', 'z', 20 * amp, { approach: d, holdMs: 420 }),
            holdReturn('leftUpperArm', 'z', -20 * amp, { approach: d, holdMs: 420 })
          ]
        };
      }
    },

    stretch: {
      build: ({ intensity = 0.8, speed = 0.7 } = {}) => {
        const amp = clamp(intensity, 0.3, 1);
        const d = 420 / speed;
        return {
          layer: 'gesture',
          tracks: [
            holdReturn('rightUpperArm', 'z', 100 * amp, { approach: d, holdMs: 760, release: d * 1.1 }),
            holdReturn('leftUpperArm', 'z', -100 * amp, { approach: d, holdMs: 760, release: d * 1.1, delay: 50 }),
            holdReturn('spine', 'x', -12 * amp, { approach: d, holdMs: 760, release: d * 1.1 }),
            holdReturn('chest', 'x', -8 * amp, { approach: d, holdMs: 760, release: d * 1.1, delay: 80 }),
            holdReturn('head', 'y', 0, { approach: 1, holdMs: 0, release: 1 })
          ]
        };
      }
    },

    // ── голова ────────────────────────────────────────────────────────────
    nod: {
      build: ({ intensity = 1, speed = 1 } = {}) => {
        const amp = clamp(intensity, 0.2, 1);
        const d = 210 / speed;
        return {
          layer: 'gesture',
          tracks: [{
            bone: 'head', axis: 'x',
            phases: [
              { to: 12 * amp, duration: d, easing: 'easeOut' },
              { to: -6 * amp, duration: d * 0.9, easing: 'easeInOut' },
              { to: 8 * amp, duration: d * 0.9, easing: 'easeInOut' },
              { to: FROM, duration: d * 1.2, easing: 'easeInOut' }
            ]
          }]
        };
      }
    },

    shake_head: {
      build: ({ intensity = 1, speed = 1 } = {}) => {
        const amp = clamp(intensity, 0.2, 1);
        const d = 180 / speed;
        return {
          layer: 'gesture',
          tracks: [{
            bone: 'head', axis: 'y',
            phases: [
              { to: 18 * amp, duration: d, easing: 'easeOut' },
              { to: -18 * amp, duration: d * 1.05, easing: 'easeInOut' },
              { to: 12 * amp, duration: d, easing: 'easeInOut' },
              { to: FROM, duration: d * 1.1, easing: 'easeInOut' }
            ]
          }]
        };
      }
    },

    tilt_head_left: {
      build: ({ intensity = 0.7, speed = 1 } = {}) => ({
        layer: 'gesture',
        tracks: [holdReturn('head', 'z', -18 * clamp(intensity, 0.2, 1), { approach: 380 / speed, holdMs: 600 })]
      })
    },
    tilt_head_right: {
      build: ({ intensity = 0.7, speed = 1 } = {}) => ({
        layer: 'gesture',
        tracks: [holdReturn('head', 'z', 18 * clamp(intensity, 0.2, 1), { approach: 380 / speed, holdMs: 600 })]
      })
    },

    look_left: {
      build: ({ intensity = 0.8, speed = 1 } = {}) => ({
        layer: 'gesture',
        tracks: [
          holdReturn('leftEye', 'y', -14 * clamp(intensity, 0.2, 1), { approach: 220 / speed, holdMs: 620 }),
          holdReturn('rightEye', 'y', -14 * clamp(intensity, 0.2, 1), { approach: 220 / speed, holdMs: 620 }),
          holdReturn('head', 'y', -8 * clamp(intensity, 0.2, 1), { approach: 260 / speed, holdMs: 620 })
        ]
      })
    },
    look_right: {
      build: ({ intensity = 0.8, speed = 1 } = {}) => ({
        layer: 'gesture',
        tracks: [
          holdReturn('leftEye', 'y', 14 * clamp(intensity, 0.2, 1), { approach: 220 / speed, holdMs: 620 }),
          holdReturn('rightEye', 'y', 14 * clamp(intensity, 0.2, 1), { approach: 220 / speed, holdMs: 620 }),
          holdReturn('head', 'y', 8 * clamp(intensity, 0.2, 1), { approach: 260 / speed, holdMs: 620 })
        ]
      })
    },
    look_up: {
      build: ({ intensity = 0.7, speed = 1 } = {}) => ({
        layer: 'gesture',
        tracks: [
          holdReturn('leftEye', 'x', -10 * clamp(intensity, 0.2, 1), { approach: 220 / speed, holdMs: 600 }),
          holdReturn('rightEye', 'x', -10 * clamp(intensity, 0.2, 1), { approach: 220 / speed, holdMs: 600 }),
          holdReturn('head', 'x', -8 * clamp(intensity, 0.2, 1), { approach: 260 / speed, holdMs: 600 })
        ]
      })
    },
    look_down: {
      build: ({ intensity = 0.7, speed = 1 } = {}) => ({
        layer: 'gesture',
        tracks: [
          holdReturn('leftEye', 'x', 10 * clamp(intensity, 0.2, 1), { approach: 220 / speed, holdMs: 600 }),
          holdReturn('rightEye', 'x', 10 * clamp(intensity, 0.2, 1), { approach: 220 / speed, holdMs: 600 }),
          holdReturn('head', 'x', 8 * clamp(intensity, 0.2, 1), { approach: 260 / speed, holdMs: 600 })
        ]
      })
    },

    // ── корпус ────────────────────────────────────────────────────────────
    bow: {
      build: ({ intensity = 0.8, speed = 0.9 } = {}) => {
        const amp = clamp(intensity, 0.3, 1);
        const d = 420 / speed;
        return {
          layer: 'gesture',
          tracks: [
            holdReturn('hips', 'x', 25 * amp, { approach: d, holdMs: 420, release: d * 1.2, delay: 40 }),
            holdReturn('spine', 'x', 25 * amp, { approach: d, holdMs: 420, release: d * 1.2 }),
            holdReturn('chest', 'x', 20 * amp, { approach: d, holdMs: 420, release: d * 1.2, delay: 40 }),
            holdReturn('head', 'x', 18 * amp, { approach: d, holdMs: 420, release: d * 1.2, delay: 60 }),
            holdReturn('rightUpperArm', 'z', 10 * amp, { approach: d, holdMs: 420, release: d * 1.2, delay: 60 }),
            holdReturn('leftUpperArm', 'z', -10 * amp, { approach: d, holdMs: 420, release: d * 1.2, delay: 60 })
          ]
        };
      }
    },

    lean_forward: {
      build: ({ intensity = 0.6, speed = 1 } = {}) => ({
        layer: 'gesture',
        tracks: [holdReturn('spine', 'x', 14 * clamp(intensity, 0.2, 1), { approach: 350 / speed, holdMs: 520 })]
      })
    },
    lean_backward: {
      build: ({ intensity = 0.6, speed = 1 } = {}) => ({
        layer: 'gesture',
        tracks: [holdReturn('spine', 'x', -14 * clamp(intensity, 0.2, 1), { approach: 350 / speed, holdMs: 520 })]
      })
    },

    surprised_recoil: {
      build: ({ intensity = 0.9, speed = 1.3 } = {}) => {
        const amp = clamp(intensity, 0.3, 1);
        const d = 150 / speed;
        return {
          layer: 'gesture',
          tracks: [
            { bone: 'spine', axis: 'x', phases: [{ to: -8 * amp, duration: d, easing: 'easeOut' }, { to: FROM, duration: d * 3, easing: 'easeInOut' }] },
            { bone: 'chest', axis: 'x', phases: [{ to: -10 * amp, duration: d, easing: 'easeOut' }, { to: FROM, duration: d * 3, easing: 'easeInOut' }] },
            { bone: 'head', axis: 'x', phases: [{ to: -12 * amp, duration: d, easing: 'easeOut' }, { to: FROM, duration: d * 3, easing: 'easeInOut' }] },
            { bone: 'rightUpperArm', axis: 'z', phases: [{ to: 30 * amp, duration: d, easing: 'easeOut' }, { to: FROM, duration: d * 3, easing: 'easeInOut' }] },
            { bone: 'leftUpperArm', axis: 'z', phases: [{ to: -30 * amp, duration: d, easing: 'easeOut' }, { to: FROM, duration: d * 3, easing: 'easeInOut' }] }
          ]
        };
      }
    },

    shiver: {
      build: ({ intensity = 0.5, speed = 1 } = {}) => {
        const amp = clamp(intensity, 0.1, 1);
        const d = 90 / speed;
        const phases = (bones, map) => {};
        const mk = (bones) => {
          return bones.map((bone) => ({
            bone, axis: 'x',
            phases: [
              { to: 3 * amp, duration: d, easing: 'linear' }, { to: -3 * amp, duration: d, easing: 'linear' },
              { to: 3 * amp, duration: d, easing: 'linear' }, { to: -3 * amp, duration: d, easing: 'linear' },
              { to: FROM, duration: d * 1.3, easing: 'easeInOut' }
            ]
          }));
        };
        return {
          layer: 'gesture',
          tracks: mk(['head', 'chest', 'spine'])
        };
      }
    },

    bashful: {
      build: ({ intensity = 0.7, speed = 1 } = {}) => {
        const amp = clamp(intensity, 0.3, 1);
        const d = 400 / speed;
        return {
          layer: 'gesture',
          tracks: [
            holdReturn('head', 'z', -14 * amp, { approach: d, holdMs: 800 }),
            holdReturn('head', 'x', -6 * amp, { approach: d, holdMs: 800 }),
            holdReturn('chest', 'x', -8 * amp, { approach: d, holdMs: 800 }),
            holdReturn('rightShoulder', 'z', 10 * amp, { approach: d, holdMs: 800, delay: 50 }),
            holdReturn('leftShoulder', 'z', -10 * amp, { approach: d, holdMs: 800, delay: 60 })
          ]
        };
      }
    },

    excited_bounce: {
      build: ({ intensity = 0.8, speed = 1 } = {}) => {
        const amp = clamp(intensity, 0.3, 1);
        const d = 150 / speed;
        const rootPhases = [];
        const bounce = 0.09 * amp;
        for (let i = 0; i < 3; i++) {
          rootPhases.push({ to: bounce, duration: d, easing: 'easeOut' });
          rootPhases.push({ to: 0, duration: d, easing: 'easeInOut' });
        }
        return {
          layer: 'gesture',
          tracks: [
            { bone: '__ROOT_Y__', axis: 'y', phases: rootPhases },
            { bone: 'chest', axis: 'x', phases: [{ to: -6 * amp, duration: d, easing: 'easeOut' }, { to: FROM, duration: d * 6, easing: 'easeInOut' }] },
            { bone: 'rightUpperArm', axis: 'z', phases: [{ to: 55 * amp, duration: d, easing: 'easeOut' }, { to: FROM, duration: d * 6, easing: 'easeInOut' }] },
            { bone: 'leftUpperArm', axis: 'z', phases: [{ to: -55 * amp, duration: d, easing: 'easeOut' }, { to: FROM, duration: d * 6, easing: 'easeInOut' }] }
          ]
        };
      }
    },

    deep_sigh: {
      build: ({ intensity = 0.7, speed = 0.8 } = {}) => {
        const amp = clamp(intensity, 0.3, 1);
        const d = 620 / speed;
        return {
          layer: 'gesture',
          tracks: [
            holdReturn('head', 'x', -10 * amp, { approach: d, holdMs: 460, release: d * 1.2 }),
            holdReturn('chest', 'x', 12 * amp, { approach: d, holdMs: 460, release: d * 1.2 }),
            holdReturn('rightShoulder', 'z', -8 * amp, { approach: d, holdMs: 460, release: d * 1.2 }),
            holdReturn('leftShoulder', 'z', 8 * amp, { approach: d, holdMs: 460, release: d * 1.2 })
          ]
        };
      }
    },

    curious_lean: {
      build: ({ intensity = 0.6, speed = 0.8 } = {}) => {
        const amp = clamp(intensity, 0.3, 1);
        const d = 500 / speed;
        return {
          layer: 'gesture',
          tracks: [
            holdReturn('spine', 'x', 16 * amp, { approach: d, holdMs: 900, release: d }),
            holdReturn('head', 'y', 12 * amp, { approach: d, holdMs: 900, release: d, delay: 80 }),
            holdReturn('head', 'x', -4 * amp, { approach: d, holdMs: 900, release: d, delay: 120 }),
            holdReturn('leftEye', 'x', 6 * amp, { approach: d, holdMs: 900, release: d, delay: 160 })
          ]
        };
      }
    },

    impatient_tap: {
      build: ({ intensity = 0.5, speed = 1 } = {}) => {
        const amp = clamp(intensity, 0.2, 1);
        const d = 190 / speed;
        const rootPhases = [];
        for (let i = 0; i < 2; i++) {
          rootPhases.push({ to: 0.06 * amp, duration: d, easing: 'easeOut' });
          rootPhases.push({ to: 0, duration: d, easing: 'easeInOut' });
        }
        return {
          layer: 'gesture',
          tracks: [
            { bone: '__ROOT_Y__', axis: 'y', phases: rootPhases },
            { bone: 'head', axis: 'x', phases: [
              { to: 3 * amp, duration: d, easing: 'linear' }, { to: -3 * amp, duration: d, easing: 'linear' },
              { to: 3 * amp, duration: d, easing: 'linear' }, { to: FROM, duration: d * 1.2, easing: 'easeInOut' }
            ] }
          ]
        };
      }
    },

    ethereal_float: {
      build: ({ intensity = 0.5, speed = 0.5 } = {}) => {
        const amp = clamp(intensity, 0.2, 1);
        const d = 900 / speed;
        return {
          layer: 'gesture',
          tracks: [
            { bone: '__ROOT_Y__', axis: 'y', phases: [
              { to: 0.08 * amp, duration: d, easing: 'easeInOut' },
              { to: 0, duration: d, easing: 'easeInOut' },
              { to: 0.08 * amp, duration: d, easing: 'easeInOut' },
              { to: 0, duration: d * 1.3, easing: 'easeInOut' }
            ] },
            { bone: 'hips', axis: 'z', phases: [
              { to: 6 * amp, duration: d, easing: 'easeInOut' },
              { to: -6 * amp, duration: d, easing: 'easeInOut' },
              { to: 0, duration: d, easing: 'easeInOut' }
            ] },
            { bone: 'head', axis: 'y', phases: [
              { to: 5 * amp, duration: d, easing: 'easeInOut' },
              { to: -5 * amp, duration: d, easing: 'easeInOut' },
              { to: 0, duration: d, easing: 'easeInOut' }
            ] },
            { bone: 'rightUpperArm', axis: 'z', phases: [
              { to: 22 * amp, duration: d, easing: 'easeInOut' },
              { to: -4 * amp, duration: d, easing: 'easeInOut' },
              { to: 0, duration: d * 1.2, easing: 'easeInOut' }
            ] },
            { bone: 'leftUpperArm', axis: 'z', phases: [
              { to: -22 * amp, duration: d, easing: 'easeInOut' },
              { to: 4 * amp, duration: d, easing: 'easeInOut' },
              { to: 0, duration: d * 1.2, easing: 'easeInOut' }
            ] }
          ]
        };
      }
    },

    // ── прыжки (корпус + ноги) ────────────────────────────────────────────
    jump: {
      build: ({ intensity = 1, speed = 1 } = {}) => {
        const amp = clamp(intensity, 0.3, 1);
        const up = 180 / speed, down = 240 / speed;
        return {
          layer: 'gesture',
          tracks: [
            { bone: '__ROOT_Y__', axis: 'y', phases: [
              { to: 0.24 * amp, duration: up, easing: 'easeOut' },
              { to: 0, duration: down, easing: 'easeIn' }
            ] },
            { bone: 'rightUpperLeg', axis: 'x', phases: [ { to: 30 * amp, duration: up, easing: 'easeOut' }, { to: FROM, duration: down, easing: 'easeInOut' } ] },
            { bone: 'leftUpperLeg', axis: 'x', phases: [ { to: 30 * amp, duration: up, easing: 'easeOut' }, { to: FROM, duration: down, easing: 'easeInOut' } ] },
            { bone: 'rightLowerLeg', axis: 'x', phases: [ { to: 40 * amp, duration: up, easing: 'easeOut' }, { to: FROM, duration: down, easing: 'easeInOut' } ] },
            { bone: 'leftLowerLeg', axis: 'x', phases: [ { to: 40 * amp, duration: up, easing: 'easeOut' }, { to: FROM, duration: down, easing: 'easeInOut' } ] },
            { bone: 'rightUpperArm', axis: 'z', phases: [ { to: 40 * amp, duration: up, easing: 'easeOut' }, { to: FROM, duration: down, easing: 'easeInOut' } ] },
            { bone: 'leftUpperArm', axis: 'z', phases: [ { to: -40 * amp, duration: up, easing: 'easeOut' }, { to: FROM, duration: down, easing: 'easeInOut' } ] }
          ]
        };
      }
    },

    small_jump: {
      build: ({ intensity = 0.7, speed = 1.2 } = {}) => {
        const amp = clamp(intensity, 0.2, 1);
        const up = 130 / speed, down = 190 / speed;
        return {
          layer: 'gesture',
          tracks: [
            { bone: '__ROOT_Y__', axis: 'y', phases: [
              { to: 0.12 * amp, duration: up, easing: 'easeOut' },
              { to: 0, duration: down, easing: 'easeIn' }
            ] },
            { bone: 'chest', axis: 'x', phases: [ { to: -6 * amp, duration: up, easing: 'easeOut' }, { to: FROM, duration: down, easing: 'easeInOut' } ] }
          ]
        };
      }
    },

    dance: {
      build: ({ intensity = 1, speed = 1 } = {}) => {
        const amp = clamp(intensity, 0.3, 1);
        const b = 300 / speed; // длительность "такта"
        const y = (arg) => ({ to: arg, duration: b, easing: 'easeInOut' });
        return {
          layer: 'gesture',
          tracks: [
            // hips: sway влево-вправо
            { bone: 'hips', axis: 'z', phases: [y(7 * amp), y(-7 * amp), y(7 * amp), y(0), y(8 * amp), y(-8 * amp), y(5 * amp), y(0)] },
            // корпус: лёгкое скручивание
            { bone: 'spine', axis: 'y', phases: [y(6 * amp), y(-6 * amp), y(4 * amp), y(0), y(7 * amp), y(-7 * amp), y(5 * amp), y(0)] },
            // голова: кивок-покачивание
            { bone: 'head', axis: 'x', phases: [y(-5 * amp), y(5 * amp), y(-3 * amp), y(0), y(-6 * amp), y(6 * amp), y(-4 * amp), y(0)] },
            { bone: 'head', axis: 'y', phases: [y(6 * amp), y(-6 * amp), y(4 * amp), y(0), y(7 * amp), y(-7 * amp), y(5 * amp), y(0)] },
            // руки машут в такт (правая вверх / левая вверх попеременно)
            { bone: 'rightUpperArm', axis: 'z', phases: [y(70 * amp), y(20 * amp), y(70 * amp), y(0), y(60 * amp), y(-20 * amp), y(40 * amp), y(0)] },
            { bone: 'leftUpperArm', axis: 'z', phases: [y(-20 * amp), y(-70 * amp), y(-30 * amp), y(0), y(-60 * amp), y(20 * amp), y(-70 * amp), y(0)] },
            // небольшие подскоки
            { bone: '__ROOT_Y__', axis: 'y', phases: [y(0.05 * amp), y(0), y(0.05 * amp), y(0), y(0.06 * amp), y(0), y(0.04 * amp), y(0)] }
          ]
        };
      }
    }
  };

  function buildGestureSpec(name, opts, onDone) {
    const g = GESTURES[name];
    if (!g) return null;
    const spec = g.build(opts || {});
    spec.onDone = onDone;
    return spec;
  }

  global.VRM_GESTURES = GESTURES;
  global.buildVRMGestureSpec = buildGestureSpec;
  global.VRM_GESTURE_NAMES = Object.keys(GESTURES);
})(window);