// tools/plugins/web_search.js
const https = require('https');

function braveSearch(query, apiKey) {
  return new Promise((resolve) => {
    if (!query || !query.trim()) {
      resolve('Пустой поисковый запрос.');
      return;
    }
    const qp = `/res/v1/web/search?q=${encodeURIComponent(query.trim())}&count=5`;
    const req = https.request(
      {
        hostname: 'api.search.brave.com',
        path: qp,
        method: 'GET',
        headers: { Accept: 'application/json', 'X-Subscription-Token': apiKey },
        timeout: 10000
      },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => {
          try {
            const json = JSON.parse(data);
            if (json.error) {
              resolve(`Поиск вернул ошибку: ${json.error.detail || json.error.code || 'неизвестно'}`);
              return;
            }
            const items = (json.web && json.web.results) || [];
            if (!items.length) {
              resolve('Ничего не нашлось по этому запросу.');
              return;
            }
            const text = items
              .slice(0, 5)
              .map((r) => {
                const desc = (r.description || '').replace(/<[^>]+>/g, '').slice(0, 200);
                return `• ${r.title} — ${r.url}\n  ${desc}`;
              })
              .join('\n');
            resolve(text);
          } catch (e) {
            resolve('Не удалось разобрать ответ поисковика.');
          }
        });
      }
    );
    req.on('timeout', () => { req.destroy(); resolve('Поиск не ответил вовремя.'); });
    req.on('error', (e) => resolve(`Ошибка сети при поиске: ${e.message}`));
    req.end();
  });
}

module.exports = {
  name: 'web_search',
  description: 'Поиск в интернете: места, идеи для свиданий/прогулок, события, любая актуальная информация.',
  argsHint: '{"query": string}',
  handler: async (args, ctx) => {
    const key = ctx.store.get('tools')?.braveApiKey;
    if (!key) return 'Веб-поиск недоступен: у пользователя не задан API-ключ поиска в Настройках.';
    return braveSearch((args && args.query) || '', key);
  }
};
