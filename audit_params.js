// audit_params.js — аудит параметров всех моделей в resources/models/.
//
// Извлекает полный набор объявленных PARAM_* из .mtn-файлов каждой модели
// (каждый .mtn всегда объявляет ВСЕ параметры рига, даже если значение 0 —
// поэтому это надёжный способ узнать реальный набор параметров модели без
// парсинга бинарного .moc), считает общие для всех моделей параметры и
// сохраняет результат в resources/models/_capability_audit.json.
//
// Запуск: node audit_params.js
// Стоит перезапускать при добавлении новых моделей — gestures.js полагается
// на то, что параметры жестов (PARAM_ARM_L/R, PARAM_ANGLE_*, и т.п.) есть у
// всех моделей; если появится модель с урезанным ригом, capability-detection
// в app.js (buildCapabilities) всё равно подстрахует на рантайме — но этот
// скрипт полезен, чтобы заранее понять картину и откалибровать диапазоны
// новых жестов под реальные данные, а не гадать вслепую.

const fs = require('fs');
const path = require('path');

const modelsDir = path.join(__dirname, 'resources', 'models');
const modelIds = fs.readdirSync(modelsDir).filter((d) => fs.statSync(path.join(modelsDir, d)).isDirectory());

const perModel = {};
const allParamCounts = {};

for (const id of modelIds) {
  const mtnDir = path.join(modelsDir, id, 'mtn');
  if (!fs.existsSync(mtnDir)) { perModel[id] = { error: 'no mtn dir', params: [] }; continue; }
  const files = fs.readdirSync(mtnDir).filter((f) => f.endsWith('.mtn'));
  const params = new Set();
  for (const f of files) {
    const text = fs.readFileSync(path.join(mtnDir, f), 'utf-8');
    const re = /^(PARAM_[A-Z0-9_]+)=/gm;
    let m;
    while ((m = re.exec(text))) params.add(m[1]);
  }
  const list = [...params].sort();
  perModel[id] = { fileCount: files.length, paramCount: list.length, params: list };
  for (const p of list) allParamCounts[p] = (allParamCounts[p] || 0) + 1;
}

const n = modelIds.length;
const common = Object.entries(allParamCounts).filter(([, c]) => c === n).map(([p]) => p).sort();
const partial = Object.entries(allParamCounts).filter(([, c]) => c > 0 && c < n).sort((a, b) => b[1] - a[1]);

console.log(`Моделей: ${n}`);
console.log(`\n=== Параметры, есть у ВСЕХ ${n} моделей (${common.length}) ===`);
console.log(common.join('\n'));
console.log(`\n=== Параметры, есть НЕ у всех (${partial.length}) ===`);
for (const [p, c] of partial) console.log(`${p}: ${c}/${n} моделей`);

const missingCommonPer = {};
for (const [p, c] of partial) {
  if (c < n) {
    const missing = modelIds.filter((id) => !perModel[id].params.includes(p));
    missingCommonPer[p] = missing;
  }
}
console.log('\n=== У каких моделей отсутствует каждый частичный параметр ===');
for (const [p, missing] of Object.entries(missingCommonPer)) {
  console.log(`${p}: нет у [${missing.join(', ')}]`);
}

fs.writeFileSync(
  path.join(__dirname, 'resources', 'models', '_capability_audit.json'),
  JSON.stringify({ modelCount: n, commonParams: common, partialParams: Object.fromEntries(partial), perModel }, null, 2)
);
console.log('\nСохранено: resources/models/_capability_audit.json');
