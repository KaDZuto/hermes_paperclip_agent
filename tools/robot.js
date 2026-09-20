// tools/robot.js
//
// ЗАГОТОВКА НА БУДУЩЕЕ. Ничего из этого файла сейчас не подключено к реестру
// инструментов (см. tools/index.js) и не влияет на работу приложения — это
// просто заранее подготовленное место для физического робота ("Асуна на
// вырост"), чтобы потом не переписывать архитектуру, а просто:
//
//   1. дописать реальные handler'ы ниже (например, HTTP/serial/ROS-мост к роботу);
//   2. включить robot.enabled в настройках (store.js -> DEFAULTS.robot);
//   3. зарегистрировать эти инструменты в tools/index.js одной строкой:
//        if (store.get('robot')?.enabled) Object.assign(registry, buildRobotTools(ctx));
//
// Формат каждого инструмента такой же, как в tools/index.js: { description, argsHint, handler }.

function buildRobotTools(ctx) {
  // ctx: { store } — сюда же можно будет передать реальное соединение с роботом
  // (например websocket/serial-клиент), когда он появится физически.
  return {
    robot_move: {
      description: '[РЕЗЕРВ, ПОКА НЕ РЕАЛИЗОВАНО] Переместить робота или выполнить жест.',
      argsHint: '{"action": "forward|back|left|right|wave|nod", "durationMs": number?}',
      handler: async () => {
        throw new Error('Робот ещё не подключён — модуль tools/robot.js пока не реализован.');
      }
    }
  };
}

module.exports = { buildRobotTools };
