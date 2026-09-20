// tools/plugins/calendar.js
const fs = require('fs');
const path = require('path');

module.exports = {
  name: 'calendar',
  plugins: {
    calendar_add: {
      description: 'Добавить событие или заметку в календарь пользователя (Google Calendar, если подключён, иначе локальный).',
      argsHint: '{"title": string, "date": "YYYY-MM-DD", "time": "HH:MM" (необязательно), "notes": string (необязательно)}',
      handler: async (args, ctx) => {
        const { calendarStore, googleCalendar } = ctx;
        const gcalActive = () => googleCalendar && googleCalendar.isConnected();
        if (gcalActive()) {
          try {
            const entry = await googleCalendar.addEvent(args || {});
            return `Добавлено в Google Calendar: "${entry.title}" на ${entry.date}${entry.time ? ' ' + entry.time : ''} (id: ${entry.id})`;
          } catch (e) {
            return `Не удалось добавить в Google Calendar (${e.message}), событие не сохранено.`;
          }
        }
        const entry = calendarStore.add(args || {});
        return `Добавлено в календарь: "${entry.title}" на ${entry.date}${entry.time ? ' ' + entry.time : ''} (id: ${entry.id})`;
      }
    },
    calendar_list: {
      description: 'Показать ближайшие события календаря пользователя (Google Calendar, если подключён, иначе локальный).',
      argsHint: '{"days": number (необязательно, по умолчанию 14)}',
      handler: async (args, ctx) => {
        const { calendarStore, googleCalendar } = ctx;
        const gcalActive = () => googleCalendar && googleCalendar.isConnected();
        const days = Number(args && args.days) || 14;
        let items;
        if (gcalActive()) {
          try {
            items = await googleCalendar.listEvents(days);
          } catch (e) {
            return `Не удалось получить события из Google Calendar: ${e.message}`;
          }
        } else {
          items = calendarStore.upcoming(days);
        }
        if (!items.length) return `В календаре нет событий на ближайшие ${days} дн.`;
        return items
          .map((e) => `- [${e.id}] ${e.date}${e.time ? ' ' + e.time : ''} — ${e.title}${e.notes ? ' (' + e.notes + ')' : ''}`)
          .join('\n');
      }
    },
    calendar_remove: {
      description: 'Удалить событие календаря по id (id можно узнать через calendar_list).',
      argsHint: '{"id": string}',
      handler: async (args, ctx) => {
        const { calendarStore, googleCalendar } = ctx;
        const gcalActive = () => googleCalendar && googleCalendar.isConnected();
        if (!args || !args.id) return 'Не передан id события.';
        if (gcalActive()) {
          try {
            await googleCalendar.removeEvent(args.id);
            return 'Событие удалено из Google Calendar.';
          } catch (e) {
            return `Не удалось удалить событие из Google Calendar: ${e.message}`;
          }
        }
        const ok = calendarStore.remove(args.id);
        return ok ? 'Событие удалено.' : 'Событие с таким id не найдено.';
      }
    }
  }
};
