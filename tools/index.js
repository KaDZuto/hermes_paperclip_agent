// tools/index.js
//
// Модульная система инструментов для Асуны.
// Теперь реестр инструментов собирается динамически из папки tools/plugins.
//
// Чтобы добавить новый инструмент:
//   1. Создайте файл в tools/plugins/ (например, a_new_tool.js).
//   2. Экспортируйте объект с { name, description, argsHint, handler }
//      (для одного инструмента) или { name, plugins: { ... } } (для группы инструментов).
//
// LLM узнает о них через describeTools() в системном промпте.

const fs = require('fs');
const path = require('path');

function buildToolRegistry(ctx) {
  const registry = {};
  const pluginsDir = path.join(__dirname, 'plugins');

  if (fs.existsSync(pluginsDir)) {
    const files = fs.readdirSync(pluginsDir).filter(f => f.endsWith('.js'));

    for (const file of files) {
      try {
        const plugin = require(path.join(pluginsDir, file));

        if (plugin.plugins) {
          // Групповой плагин (например, calendar.js)
          for (const [toolName, tool] of Object.entries(plugin.plugins)) {
            registry[toolName] = {
              ...tool,
              // Чтобы совместимость с старым кодом сохранилась, если кто-то ожидает имя из объекта
              name: plugin.name || toolName
            };
          }
        } else if (plugin.handler) {
          // Одиночный инструмент (например, web_search.js)
          const toolName = plugin.name || path.basename(file, '.js');
          registry[toolName] = {
            description: plugin.description,
            argsHint: plugin.argsHint,
            handler: plugin.handler
          };
        }
      } catch (e) {
        console.error(`[tools] Ошибка при загрузке плагина ${file}:`, e);
      }
    }
  }

  // Резервный модуль робота (если включен в настройках)
  if (ctx.store.get('robot')?.enabled) {
    try {
      const { buildRobotTools } = require('./robot');
      Object.assign(registry, buildRobotTools(ctx));
    } catch (e) {
      console.error('[tools] Ошибка загрузки robot.js:', e);
    }
  }

  return registry;
}

function describeTools(registry) {
  return Object.entries(registry)
    .map(([name, t]) => `- ${name}: ${t.description}\n  Аргументы: ${t.argsHint}`)
    .join('\n');
}

module.exports = { buildToolRegistry, describeTools };
