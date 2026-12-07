// Локальний мок API для розробки фронтенду: той самий код Apps Script у пам'яті,
// «сайт обленерго» підмінено згенерованим графіком навколо поточного часу.
//   npm run mock-api   ->  http://localhost:8787   token: dev-token
// GET /?bump=1 — змінити графік на сьогодні (перевірити «Історію»).
const http = require('node:http');
const { loadGas, graphResponse } = require('./test/gas-mock');

const PORT = Number(process.env.PORT || 8787);
const TOKEN = 'dev-token';

const kyiv = (d = new Date()) => {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Kyiv', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(d)
      .map((x) => [x.type, x.value])
  );
  return { date: `${p.year}-${p.month}-${p.day}`, slot: Number(p.hour) * 2 + (Number(p.minute) >= 30 ? 1 : 0) };
};
const addDays = (date, n) => {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
/** Блоки [початок, кінець) у слотах; сірий слот до й після кожного. */
const day = (blocks) => {
  const a = Array(48).fill('0');
  for (const [s, e] of blocks) {
    for (let i = Math.max(0, s); i < Math.min(48, e); i++) a[i] = '1';
    if (s - 1 >= 0 && a[s - 1] === '0') a[s - 1] = '2';
    if (e < 48 && a[e] === '0') a[e] = '2';
  }
  return a.join('');
};

let withTomorrow = false;
let bump = 0;
const toeGraph = () => {
  const { date, slot } = kyiv();
  // відключення: одне вже йде або скоро почнеться + ще одне ввечері
  const blocks = [[slot + 2, slot + 9], [Math.min(slot + 16, 44), Math.min(slot + 23, 48)]];
  if (bump) blocks.push([14 + bump * 2, 18 + bump * 2]); // «зміна протягом дня»
  const today = day(blocks);
  const days = { [date]: today };
  if (withTomorrow) days[addDays(date, 1)] = day([[12, 19], [31, 38]]);
  return graphResponse(days);
};

const w = loadGas({
  props: { API_TOKEN: TOKEN },
  toe: (url) => {
    if (url.includes('/a_gpv_g?')) return { code: 200, body: toeGraph() };
    return { code: 200, body: { buildingNames: [{ buildingName: '1', chergGpv: '1.2' }] } };
  }
});
w.ctx.setup();
w.ctx.fetchAndDiff(new Date());
withTomorrow = true;
w.ctx.fetchAndDiff(new Date()); // подія «графік на завтра» → є що показати в історії

http
  .createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (req.method === 'GET') {
      if (req.url.includes('bump=1')) {
        bump++;
        w.ctx.fetchAndDiff(new Date());
      }
      res.setHeader('Content-Type', 'application/json');
      return res.end(w.ctx.doGet().body);
    }
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const out = w.ctx.doPost({ postData: { contents: body } }).body;
      res.setHeader('Content-Type', 'application/json');
      setTimeout(() => res.end(out), 250); // імітація затримки Apps Script
    });
  })
  .listen(PORT, () => console.log(`mock API on http://localhost:${PORT}  token=${TOKEN}`));
