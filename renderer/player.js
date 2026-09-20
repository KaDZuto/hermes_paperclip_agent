const state = {
  audio: null,
  analyser: null,
  currentTrack: null,
  isPlaying: false,
  startTime: 0,
  pausedAt: 0
};

const trackNameEl = document.getElementById('track-name');
const timerEl = document.getElementById('timer');
const statusEl = document.getElementById('status');
const visualizerEl = document.getElementById('visualizer');

// Create visualizer bars
const BAR_COUNT = 24;
for (let i = 0; i < BAR_COUNT; i++) {
  const bar = document.createElement('div');
  bar.className = 'bar';
  visualizerEl.appendChild(bar);
}
const bars = document.querySelectorAll('.bar');

function updateTimer() {
  if (!state.audio) return;
  const current = state.audio.currentTime;
  const mins = Math.floor(current / 60);
  const secs = Math.floor(current % 60);
  timerEl.textContent = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function updateVisualizer() {
  if (!state.analyser) return;
  const data = new Uint8Array(state.analyser.frequencyBinCount);
  state.analyser.getByteFrequencyData(data);

  for (let i = 0; i < BAR_COUNT; i++) {
    const val = data[Math.floor((i / BAR_COUNT) * data.length * 0.5)];
    const height = Math.max(2, (val / 255) * 100);
    bars[i].style.height = `${height}%`;
  }
  requestAnimationFrame(updateVisualizer);
}

function setupAudio(src, fileName) {
  if (state.audio) {
    state.audio.pause();
    state.audio.src = '';
  }

  state.audio = new Audio(src);
  state.currentTrack = fileName;
  trackNameEl.textContent = fileName;

  const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  const source = audioCtx.createMediaElementSource(state.audio);
  state.analyser = audioCtx.createAnalyser();
  state.analyser.fftSize = 256;
  source.connect(state.analyser);
  state.analyser.connect(audioCtx.destination);

  state.audio.play().catch(e => console.error('Playback error:', e));
  state.isPlaying = true;
  statusEl.textContent = 'Playing...';

  updateVisualizer();
  setInterval(updateTimer, 1000);
}

document.getElementById('btnPlay').onclick = () => {
  if (state.audio) {
    state.audio.play();
    state.isPlaying = true;
    statusEl.textContent = 'Playing...';
  }
};

document.getElementById('btnPause').onclick = () => {
  if (state.audio) {
    state.audio.pause();
    state.isPlaying = false;
    statusEl.textContent = 'Paused';
  }
};

document.getElementById('btnStop').onclick = () => {
  if (state.audio) {
    state.audio.pause();
    state.audio.currentTime = 0;
    state.isPlaying = false;
    statusEl.textContent = 'Stopped';
  }
};

// IPC communication
window.vh.onMusicCommand(({ type, payload }) => {
  if (type === 'PLAY') {
    setupAudio(payload.filePath, payload.fileName);
  } else if (type === 'STOP') {
    document.getElementById('btnStop').click();
  }
});
