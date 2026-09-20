const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('vh', {
  // ─────── общее / инициализация ───────
  init: () => ipcRenderer.invoke('init:get'),
  patchSettings: (patch) => ipcRenderer.invoke('settings:patch', patch),
  openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url),

  // ─────── окно питомца ───────
  dragWindow: (dx, dy) => ipcRenderer.invoke('window:drag', { dx, dy }),
  resetPosition: () => ipcRenderer.invoke('window:resetPosition'),
  setWindowSize: (width, height) => ipcRenderer.invoke('window:setSize', { width, height }),
  toggleAlwaysOnTop: (value) => ipcRenderer.invoke('window:toggleAlwaysOnTop', value),
  hideWindow: () => ipcRenderer.invoke('window:hide'),
  quit: () => ipcRenderer.invoke('window:quit'),
  setCurrentModel: (id) => ipcRenderer.invoke('model:setCurrent', id),

  // ─────── окно управления ───────
  openControl: (tab) => ipcRenderer.invoke('control:open', tab),
  closeControl: () => ipcRenderer.invoke('control:close'),

  // ─────── чат: текст и голос ───────
  chat: (userMessage, history) => ipcRenderer.invoke('llm:chat', { userMessage, history }),
  chatAudio: (base64, mimeType, history) => ipcRenderer.invoke('llm:chatAudio', { base64, mimeType, history }),
  chatImage: (base64, mimeType, history) => ipcRenderer.invoke('llm:chatImage', { base64, mimeType, history }),
  sendVoice: (blob) => ipcRenderer.invoke('voice:send', blob),

  // ─────── долгосрочная память / режим сна ───────
  getMemory: () => ipcRenderer.invoke('memory:getAll'),
  getMemoryContents: () => ipcRenderer.invoke('memory:getContents'),
  sleepNow: (history) => ipcRenderer.invoke('memory:sleepNow', history),
  clearMemory: () => ipcRenderer.invoke('memory:clear'),

  // ─────── долгосрочная память: путь / файл / импорт ───────
  getMemoryPath: () => ipcRenderer.invoke('memory:getPath'),
  openMemoryFolder: () => ipcRenderer.invoke('memory:openFolder'),
  openMemoryFile: () => ipcRenderer.invoke('memory:openFile'),
  copyMemoryPath: () => ipcRenderer.invoke('memory:copyPath'),
  importMemoryChoose: () => ipcRenderer.invoke('memory:importChoose'),
  importMemoryApply: (filePath, mode) => ipcRenderer.invoke('memory:importApply', { filePath, mode }),
  exportMemoryDump: () => ipcRenderer.invoke('memory:exportDump'),
  deleteMemoryEntry: (date, summary) => ipcRenderer.invoke('memory:deleteEntry', { date, summary }),

  // ─────── аватар: реакция (текст + live2d action), окно чата -> окно питомца ───────
  avatarReact: (payload) => ipcRenderer.invoke('avatar:react', payload),
  sendTouch: (zone) => ipcRenderer.invoke('avatar:touch', zone),
  onAvatarReact: (cb) => ipcRenderer.on('avatar:react', (_e, payload) => cb(payload)),

  // ─────── липсинк: уровень громкости TTS, окно чата -> окно питомца (каждый кадр) ───────
  sendMouthLevel: (level) => ipcRenderer.send('mouth:level', level),
  onMouthLevel: (cb) => ipcRenderer.on('mouth:level', (_e, level) => cb(level)),

  // ─────── локальный календарь ───────
  calendarList: (days) => ipcRenderer.invoke('calendar:list', days),
  calendarAdd: (event) => ipcRenderer.invoke('calendar:add', event),
  calendarRemove: (id) => ipcRenderer.invoke('calendar:remove', id),

  // ─────── Google Calendar (настоящий, облачный) ───────
  gcalStatus: () => ipcRenderer.invoke('gcal:status'),
  gcalConnect: () => ipcRenderer.invoke('gcal:connect'),
  gcalDisconnect: () => ipcRenderer.invoke('gcal:disconnect'),

  // ─────── пикап-режим (тренажёр знакомств, без памяти) ───────
  pickupStart: () => ipcRenderer.invoke('pickup:start'),
  pickupReroll: () => ipcRenderer.invoke('pickup:reroll'),
  pickupEnd: () => ipcRenderer.invoke('pickup:end'),
  pickupStatus: () => ipcRenderer.invoke('pickup:status'),
  pickupChat: (userMessage) => ipcRenderer.invoke('pickup:chat', { userMessage }),

  // ─────── события из main ───────
  onModelSet: (cb) => ipcRenderer.on('model:set', (_e, id) => cb(id)),

  // ─────── музыка (music_play tool) ───────
  onMusicPlay: (cb) => ipcRenderer.on('music:play', (_e, payload) => cb(payload)),
  onMusicStop: (cb) => ipcRenderer.on('music:stop', () => cb()),
  onSettingsSync: (cb) => ipcRenderer.on('settings:sync', (_e, s) => cb(s)),
  onFocusTab: (cb) => ipcRenderer.on('control:focusTab', (_e, tab) => cb(tab)),
  onSleepCollectHistory: (cb) => ipcRenderer.on('sleep:collectHistory', () => cb()),
  sendHistoryForSleep: (history) => ipcRenderer.send('sleep:historyResult', history),
  onChatIncoming: (cb) => ipcRenderer.on('chat:incoming', (_e, payload) => cb(payload))
});
