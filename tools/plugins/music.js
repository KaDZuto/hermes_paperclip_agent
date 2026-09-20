// tools/plugins/music.js
const fs = require('fs');
const path = require('path');

module.exports = {
  name: 'music',
  plugins: {
    music_play: {
      description: 'Включить музыку: можно указать конкретный трек из локальной папки Асуны, URL-ссылку на поток (например, с Zaycev.net) или попросить включить что-то под настроение.',
      argsHint: '{"url": string (ссылка), "track": string (имя файла), "mood": string (необязательно)}',
      handler: async (args, ctx) => {
        const { petWin } = ctx;
        const win = petWin();
        if (!win) return 'Ошибка: окно питомца не доступно.';
        if (args && args.url) {
          win.webContents.send('music:play', { filePath: args.url, fileName: 'Интернет-поток' });
          return `Включаю музыку по ссылке: ${args.url}.`;
        }
        const MUSIC_FOLDER = ctx.store.get('audio')?.musicFolder || path.join(process.env.USERPROFILE || '', 'Music', 'Asuna');
        if (!fs.existsSync(MUSIC_FOLDER)) {
          return `Папка с музыкой не найдена по пути: ${MUSIC_FOLDER}. Пожалуйста, создай её или укажи путь в настройках.`;
        }
        const files = fs.readdirSync(MUSIC_FOLDER).filter(f => f.endsWith('.mp3') || f.endsWith('.wav') || f.endsWith('.ogg'));
        if (!files.length) return 'В папке с музыкой нет аудиофайлов.';
        let selectedFile;
        if (args && args.track) {
          selectedFile = files.find(f => f.toLowerCase().includes(args.track.toLowerCase()));
        }
        if (!selectedFile) {
          selectedFile = files[Math.floor(Math.random() * files.length)];
        }
        const fullPath = path.join(MUSIC_FOLDER, selectedFile);
        win.webContents.send('music:play', { filePath: fullPath, fileName: selectedFile });
        return `Включаю музыку: ${selectedFile}.`;
      }
    },
    music_stop: {
      description: 'Остановить воспроизведение музыки.',
      argsHint: '{}',
      handler: async () => {
        const { petWin } = ctx;
        const win = petWin();
        if (win) {
          win.webContents.send('music:stop');
        }
        return 'Музыка остановлена.';
      }
    }
  }
};
