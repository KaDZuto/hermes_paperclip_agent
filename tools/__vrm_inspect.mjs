import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';
import { fileURLToPath, pathToFileURL } from 'url';
import path from 'path';
import fs from 'fs';

const here = path.dirname(fileURLToPath(import.meta.url));
const vrmPath = path.resolve(here, '..', 'Asuna.vrm');

global.self = global;
global.window = global;

const loader = new GLTFLoader();
loader.register((parser) => new VRMLoaderPlugin(parser, { autoUpdateHumanBones: false }));

const buf = fs.readFileSync(vrmPath);
const gltf = await new Promise((resolve, reject) =>
  loader.parse(buf.buffer, pathToFileURL(vrmPath).href, resolve, reject)
);
const vrm = gltf.userData.vrm;

console.log('=== meta ===');
const meta = vrm.meta || {};
const summary = meta?.meta || {};
const name = summary?.name || (typeof meta === 'function' ? meta.getJSON() : '') || 'unknown';
console.log('name (v0 meta):', JSON.stringify((vrm.userData && vrm.userData.meta) || meta.name || typeof meta === 'object' && meta.specVersion));
try { console.log('meta getJSON:', JSON.stringify(meta.getJSON ? meta.getJSON() : null).slice(0, 300)); } catch (e) {}

console.log('=== humanoid bones ===');
const hum = vrm.humanoid;
const bones = {};
for (const name of ['hips','spine','chest','upperChest','neck','head','leftShoulder','leftUpperArm','leftLowerArm','leftHand','rightShoulder','rightUpperArm','rightLowerArm','rightHand','leftUpperLeg','leftLowerLeg','leftFoot','rightUpperLeg','rightLowerLeg','rightFoot','leftHandIndexProximal','rightHandIndexProximal']) {
  const n = hum && hum.getNormalizedBoneNode ? hum.getNormalizedBoneNode(name) : null;
  if (n) {
    bones[name] = {
      pos: n.position.toArray().map(v => +v.toFixed(3)),
      rot: n.quaternion.toArray().map(v => +v.toFixed(3))
    };
  }
}
console.log(JSON.stringify(bones, null, 1));

console.log('=== expressions ===');
const em = vrm.expressionManager;
if (em) {
  const map = em.expressionMap || {};
  console.log('expression names:', Object.keys(map).join(', '));
  console.log('expression count:', Object.keys(map).length);
}

console.log('=== spring bones ===');
try {
  const sm = vrm.springBoneManager;
  if (sm) console.log('springBone joints count:', sm._joints ? sm._joints.length : 'n/a');
} catch (e) { console.log('springBone inspect err', e.message); }