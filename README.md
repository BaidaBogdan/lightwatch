# LightWatch — графік відключень світла для однієї адреси

PWA для iPhone (як FitnessApp) + бекенд на Google Apps Script. Адреса: **Струсів, вул. Скала, 1** (черга ГПВ **1.2**).
Дані — з того самого відкритого API, що й сайт [poweron.toe.com.ua](https://poweron.toe.com.ua/).

- **Графік**: статус «зараз» з відліком, смуги на сьогодні й завтра, список відключень.
- **Історія**: поява нових графіків і зміни («було / стало»).
- **Сповіщення** (кожен пристрій налаштовує своє):
  - попередження перед відключенням: за 5 / 10 / 15 / 30 хв, 1 або 2 год (можна обрати кілька);
  - поява графіка на завтра;
  - зміни графіка (сьогодні й завтра);
  - «час на перемикання» (сірі півгодини) — окремий перемикач, м'якший текст;
  - «світло має з'явитися» в кінці відключення.

## Як це працює

```
api-poweron.toe.com.ua ──(fetchTick, кожні 5 хв)──► Apps Script ──► STATE (властивості скрипта) + вкладка Changes
                                                         │                 │
                                                         │      alertTick (щохвилини) — «скоро відключення»
                                                         ▼
                                Web Push ──► iPhone (PWA з початкового екрана)
                                         ◄── bootstrap / refresh / subscribePush (POST text/plain + токен)
```

Модель дня — 48 півгодинних слотів: `0` світло є, `1` відключення, `2` час на перемикання (у API це `"10"`).
Логіка (блоки, підсумки, «що зараз», попередження) — `apps-script/Schedule.gs` і її копія на TS `web/src/lib/schedule.ts`.

## Розгортання бекенду (~5 хв)

1. [sheets.new](https://sheets.new) → назви, напр., `LightWatch DB`.
2. **Розширення → Apps Script**. У редакторі створи файли й встав вміст:
   `Code.gs`, `Db.gs`, `Schedule.gs`, `Fetch.gs`, `Push.gs`, `WebPush.gs` (з папки [apps-script](apps-script)).
   ⚙️ Налаштування проєкту → часовий пояс **Europe/Kyiv**; увімкни «Показувати appsscript.json» і встав [appsscript.json](apps-script/appsscript.json).
3. **Перевір доступ до API з серверів Google**: обери функцію `debugFetch` → ▶ Виконати → дай дозволи.
   У журналі мають бути рядки на кшталт `2026-12-08: 06:00–09:30, 15:30–19:00`.
   Якщо помилка `HTTP 403`/таймаут — сайт блокує не-українські IP; напиши, перенесемо лише забирання графіка (Cloudflare Worker / домашній Mac), решта лишиться.
4. **Запусти `setup`**. У журналі буде `API_TOKEN: …` — це пароль для апки.
   Створяться вкладки `Changes`, `PushSubs`, ключі пушів і тригери `fetchTick` (5 хв) та `alertTick` (1 хв).
5. **Розгорнути → Нове розгортання → Вебзастосунок**: виконувати як **Я**, доступ **Усі** (захист — токен). Скопіюй URL `…/exec`.

Після змін у коді: Розгорнути → Керувати розгортаннями → ✏️ → Версія «Нова» (URL той самий). Після змін тригерів — ще раз `setup`.

Інша адреса: ⚙️ → Властивості скрипта → `CITY_ID`, `STREET_ID`, `BUILDING`, `GROUP`, `ADDRESS_LABEL`
(ID — з `https://api-poweron.toe.com.ua/api/pw_cities?pagination=false`, `…/pw_streets?pagination=false&city.id=<id>`,
`…/pw-accounts/building-names?cityId=<id>&streetId=<id>` → `chergGpv`). Черга перевіряється автоматично раз на добу.

## Фронтенд (GitHub Pages)

1. Створи репозиторій, запуш → Settings → Pages → Source: **GitHub Actions** (workflow `.github/workflows/pages.yml` уже є).
2. На iPhone: Safari → сторінка Pages → **Поділитися → На початковий екран**.
3. Відкрий апку з початкового екрана → введи URL `…/exec` і токен.
4. Вкладка **Сповіщення** → увімкни → обери, за скільки попереджати → «Надіслати тестове».
   Те саме на кожному телефоні сім'ї (налаштування в кожного свої).

## Обмеження, про які варто знати

- Зміни на сайті ловимо з затримкою до ~5 хв (тригер `fetchTick`); попередження «скоро» — точні до хвилини.
- Apps Script на безкоштовному акаунті: ~90 хв роботи тригерів на добу; обидва тригери разом ≈ 20–25 хв.
- iOS показує пуші лише для апки з початкового екрана (iOS 16.4+).

## API

`POST <exec URL>`, `Content-Type: text/plain`, тіло — JSON `{ "token", "action", ...params }` → `{ ok, data | error }`.

| action | params | що робить |
|---|---|---|
| `bootstrap` | — | адреса, черга, дні (`slots`), стан оновлення, останні 30 змін |
| `refresh` | — | забрати графік зараз (не частіше разу на хвилину) + `bootstrap` |
| `pushKey` | — | публічний VAPID-ключ |
| `subscribePush` | `subscription, name, leads[хв], changes, tomorrow, grey, restore, app_url?` | підписати / оновити налаштування пристрою |
| `getPushPrefs` | `endpoint` | налаштування пристрою (або `null`) |
| `unsubscribePush` | `endpoint` | відписка |
| `testPush` | `endpoint` | тестовий пуш з поточним станом |

## Розробка

```bash
npm test                 # бекенд (node --test, мок Apps Script) + фронтенд (vitest)
npm run mock-api         # http://localhost:8787, token: dev-token; GET /?bump=1 — імітувати зміну графіка
npm run dev              # http://localhost:5173
```
`apps-script/test/fixtures/a_gpv_g.json` — справжня відповідь API (7–8 грудня 2026).
`WebPush.gs` збирається з `apps-script/push/webpush.js`: `npm install && npm run build:push`.
