const assert = require('node:assert/strict');
const { mkdir, readFile } = require('node:fs/promises');
const { extname, resolve } = require('node:path');
const { after, before, test } = require('node:test');
const { chromium } = require('playwright');

const appPath = resolve(__dirname, '../telegram-test');
const screenshotPath = resolve(__dirname, '../docs/screenshots');
const appOrigin = 'https://miniapp.example.test';
const appUrl = appOrigin + '/telegram-test/';
const deviceZone = 'America/Los_Angeles';
const fixtureSession = 'a'.repeat(64);
const date = '2026-12-01T18:30:00Z';
const userId = '90000000-0000-4000-8000-000000000001';
const shiftId = '90000000-0000-4000-8000-000000000002';
const catalogId = '90000000-0000-4000-8000-000000000003';
const threadId = '90000000-0000-4000-8000-000000000004';
const messageId = '90000000-0000-4000-8000-000000000005';
const roundId = '90000000-0000-4000-8000-000000000006';
const olderOfferId = '90000000-0000-4000-8000-000000000007';
const newOfferId = '90000000-0000-4000-8000-000000000008';
const assets = new Set(['index.html', 'help.html', 'pilot.css', 'release.css', 'dates.js',
  'shifts.js', 'social.js', 'analytics.js', 'release.js', 'viewport.js']);
const contentTypes = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript' };

const navigation = [
  ['Главная', 'homePage'],
  ['Поиск', 'searchPage'],
  ['Смены', 'shiftsPage'],
  ['Чаты', 'messagesPage'],
  ['Профиль', 'profilePage']
];
const syntheticWorker = {
  name: 'Марина, тестовый профиль', city: 'Санкт-Петербург', district: 'Выборгский',
  platforms: ['ozon'], experience: 'Без опыта', about: 'Пример заполнения анкеты сотрудника.',
  accepts_single_shifts: true, accepts_permanent_work: false
};
const syntheticManager = {
  name: 'Павел, тестовый профиль', city: 'Санкт-Петербург', district: 'Выборгский',
  platform: 'wildberries', pickup_point: 'Тестовый пункт выдачи', conditions: 'Данные для проверки интерфейса.'
};
const syntheticShift = {
  id: shiftId, status: 'open', can_apply: true, application_count: 0,
  starts_at: '2026-12-01T19:00:00Z', ends_at: '2026-12-02T05:00:00Z',
  time_zone: 'Europe/Moscow', platform: 'ozon', city: 'Санкт-Петербург',
  district: 'Выборгский', pickup_point: 'Тестовый проспект, 12', pay_rubles: 3800,
  notes: 'Пример смены из тестового окружения.'
};
const syntheticCatalog = {
  catalog_id: catalogId, name: 'Александра, тестовая анкета', city: 'Санкт-Петербург',
  district: 'Приморский', platforms: ['ozon', 'wildberries'], work_types: ['single'],
  experience: 'От 1 года до 3 лет', description: 'Готова к разовым сменам. Пример анкеты для проверки.',
  average: 4.8, review_count: 5, completed_count: 12
};
const emptyList = { items: [], has_more: false };
const emptyReputation = { average: null, review_count: 0, completed_count: 0, reviews: [] };

let browser;
before(async () => {
  browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || process.env.PODMENA_CHROMIUM || undefined,
    headless: true,
  });
});
after(async () => {
  await browser?.close();
});

async function openApp(t, options = {}) {
  const {
    width = 390, height = 844, theme = 'light', time = date,
    autoClock = false, mockKeyboard = false, workers = true, stateOverrides = {}
  } = options;
  const context = await browser.newContext({
    viewport: { width, height }, isMobile: true, hasTouch: true, colorScheme: theme,
    timezoneId: deviceZone, reducedMotion: 'reduce',
  });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  if (mockKeyboard) {
    await page.addInitScript(() => {
      const visual = new EventTarget();
      Object.defineProperty(visual, 'height', { get: () => visual.fixtureHeight ?? window.innerHeight });
      Object.assign(visual, { fixtureHeight: null, scale: 1, offsetTop: 0 });
      Object.defineProperty(window, 'visualViewport', { value: visual, configurable: true });
    });
  }
  if (autoClock) await page.clock.install({ time: new Date(time) });
  else await page.clock.setFixedTime(new Date(time));

  const state = {
    calls: [], unexpected: [], pageErrors: [],
    profiles: {
      worker: workers ? syntheticWorker : null,
      manager: workers ? syntheticManager : null,
      contacts: { worker: '', manager: '' }
    },
    settings: { visible: false, description: '', notifications_enabled: false },
    shift: syntheticShift, unread: true, expired: false, messageDelay: null,
    authError: false, profileError: false, shiftError: false, createError: false, offerId: null,
    ...stateOverrides
  };
  const expiresAt = new Date(Date.parse(time) + 90 * 60_000).toISOString();
  page.on('pageerror', error => state.pageErrors.push(error.message));

  // Intercept every request in the browser. The fixture never reaches Supabase,
  // Telegram, or the published Mini App, including for error paths.
  await page.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    if (url.origin === 'https://telegram.org') {
      return route.fulfill({
        contentType: 'application/javascript',
        body: `const events = new Map();
          window.Telegram={WebApp:{initData:"signed-fixture",colorScheme:${JSON.stringify(theme)},
            safeAreaInset:{top:12,bottom:18},contentSafeAreaInset:{top:7,bottom:24},ready(){},expand(){},
            onEvent(name,callback){ const listeners=events.get(name)??[]; listeners.push(callback); events.set(name,listeners); },
            offEvent(name,callback){ events.set(name,(events.get(name)??[]).filter(listener=>listener!==callback)); },
            fixtureEmit(name){ for(const listener of events.get(name)??[])listener(); }
          }};`
      });
    }
    if (url.origin === appOrigin) {
      const file = url.pathname.slice('/telegram-test/'.length) || 'index.html';
      if (!url.pathname.startsWith('/telegram-test/') || !assets.has(file)) {
        return route.fulfill({ status: 404, body: '' });
      }
      return route.fulfill({
        contentType: contentTypes[extname(file)] + '; charset=utf-8',
        body: await readFile(resolve(appPath, file))
      });
    }
    if (!url.hostname.endsWith('.supabase.co') || !url.pathname.startsWith('/functions/v1/')) {
      state.unexpected.push(url.origin + url.pathname);
      return route.abort();
    }

    const api = url.pathname.split('/').at(-1);
    const headers = {
      'access-control-allow-origin': appOrigin,
      'access-control-allow-methods': 'GET, POST, PUT, OPTIONS',
      'access-control-allow-headers': 'authorization, content-type'
    };
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const input = request.postDataJSON() ?? {};
    state.calls.push({ api, method, input });
    const reply = (json, status = 200) => route.fulfill({ json, status, headers });
    if (api === 'telegram-auth-') {
      if (state.authError && method === 'POST') {
        state.authError = false;
        return route.abort('internetdisconnected');
      }
      if (state.expired) return reply({ error: 'session_expired' }, 401);
      return reply({ userId, sessionToken: fixtureSession, expiresAt });
    }
    if (request.headers().authorization !== 'Bearer ' + fixtureSession || state.expired) {
      return reply({ error: 'session_expired' }, 401);
    }
    if (api === 'telegram-profiles') {
      if (state.profileError && method === 'GET') {
        state.profileError = false;
        return reply({ error: 'service_unavailable' }, 503);
      }
      if (method === 'PUT') {
        state.profiles[input.role] = input.profile;
        state.profiles.contacts[input.role] = input.contact;
        return reply({ saved: true });
      }
      return reply(state.profiles);
    }
    if (api === 'telegram-shifts') {
      if (input.action === 'reputation') {
        return reply({ worker: emptyReputation, manager: emptyReputation });
      }
      if (input.action === 'browse' && state.shiftError) {
        state.shiftError = false;
        return route.abort('internetdisconnected');
      }
      if (input.action === 'create') {
        if (state.createError) {
          state.createError = false;
          return reply({ error: 'service_unavailable' }, 503);
        }
        return reply({ id: shiftId });
      }
      if (input.action === 'accept_dispute') {
        if (state.offerId === olderOfferId) {
          state.offerId = newOfferId;
          return reply({ error: 'stale_dispute_offer' }, 409);
        }
        state.offerId = null;
        return reply({ saved: true });
      }
      if (input.action === 'browse' || input.action === 'owned') return reply({ items: [state.shift] });
      if (input.action === 'outgoing') return reply({ items: [{
        ...state.shift, application_status: 'selected', completion_state: 'pending', can_confirm_completion: true,
        ...(state.offerId ? {
          status: 'confirmed', completion_state: 'disputed', dispute_round_id: roundId,
          dispute_offer_id: state.offerId, can_accept_dispute: true, can_confirm_completion: false,
          dispute_events: [{ action: 'manager_reply', created_at: '2026-12-01T17:00:00Z',
            message: state.offerId === olderOfferId ? 'Первое тестовое предложение.' : 'Новое тестовое предложение.' }]
        } : {})
      }] });
      if (input.action === 'work_history') return reply({ items: [{
        ...state.shift, district: 'Выборгский', status: 'completed', starts_at: '2026-11-25T07:00:00Z',
        ends_at: '2026-11-25T16:00:00Z', minutes: 540, completion_state: 'confirmed'
      }] });
      return reply(emptyList);
    }
    if (api === 'telegram-social') {
      switch (input.action) {
        case 'settings': return reply(state.settings);
        case 'save_settings': Object.assign(state.settings, input.input); return reply(state.settings);
        case 'catalog': {
          const criteria = input.input ?? {};
          const matches = !criteria.city || syntheticCatalog.city.toLowerCase().includes(criteria.city.toLowerCase());
          return reply({ items: matches ? [syntheticCatalog] : [], has_more: false });
        }
        case 'connections': return reply(emptyList);
        case 'threads': return reply({ items: [{
          thread_id: threadId, name: 'Александра, тестовый диалог', unread_count: state.unread ? 1 : 0,
          blocked: false, blocked_by_me: false
        }], has_more: false });
        case 'messages': {
          if (state.messageDelay) await state.messageDelay;
          return reply({
            items: [
              { message_id: messageId, mine: false, body: 'Добрый вечер! Есть вопрос о начале смены.',
                created_at: '2026-12-01T17:00:00Z' },
              { message_id: shiftId, mine: true, body: 'Здравствуйте! Смена начинается в 22:00.',
                created_at: '2026-12-01T17:30:00Z' }
            ],
            blocked: false, blocked_by_me: false, can_send: true, has_more: false
          });
        }
        case 'mark_read': state.unread = false; return reply({ saved: true });
        default: return reply({ error: 'invalid_request' }, 400);
      }
    }
    state.unexpected.push(api);
    return reply({ error: 'unknown_fixture_endpoint' }, 502);
  });

  await page.goto(appUrl);
  return { page, state };
}

function signedIn(page) {
  return page.locator('#telegramStatus').filter({ hasText: /Вход через Telegram подтверждён/ }).waitFor();
}

async function tab(page, name) {
  await page.getByRole('navigation', { name: 'Разделы приложения' }).getByRole('button', { name, exact: true }).click();
}

async function noOverflow(page) {
  const result = await page.evaluate(() => ({
    document: document.documentElement.scrollWidth, viewport: innerWidth
  }));
  assert.ok(result.document <= result.viewport + 1, `Горизонтальное переполнение: ${JSON.stringify(result)}`);
}

function noErrors(state) {
  assert.deepEqual(state.pageErrors, []);
  assert.deepEqual(state.unexpected, []);
}

async function screenshot(page, name) {
  if (process.env.PODMENA_SCREENSHOTS !== '1') return;
  await mkdir(screenshotPath, { recursive: true });
  await page.screenshot({ path: resolve(screenshotPath, name), animations: 'disabled', scale: 'css' });
}

test('все пять экранов доступны на ширине 320/360/390/430 в обеих темах', { timeout: 120_000 }, async t => {
  for (const theme of ['light', 'dark']) {
    for (const width of [320, 360, 390, 430]) {
      await t.test(`${theme}, ${width}px`, async t => {
        const { page, state } = await openApp(t, {
          width, theme, stateOverrides: {
            shift: { ...syntheticShift, pickup_point: 'Тестовыйдлинныйадрес'.repeat(7) }
          }
        });
        await signedIn(page);
        assert.equal(await page.evaluate(() => innerWidth), width);
        const scheme = await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme);
        assert.match(scheme, new RegExp(`\\b${theme}\\b`));
        await page.locator(`html[data-podmena-theme="${theme}"]`).waitFor({ state: 'attached' });
        assert.deepEqual(await page.evaluate(() => [
          document.documentElement.style.getPropertyValue('--podmena-safe-top'),
          document.documentElement.style.getPropertyValue('--podmena-safe-bottom')
        ]), ['12px', '24px']);
        const tabs = page.locator('.tabs > .tab');
        assert.equal(await tabs.count(), 5);
        for (const [name, id] of navigation) {
          await tab(page, name);
          assert.equal(await page.locator('.page.active').count(), 1);
          assert.equal(await page.locator('.page.active').getAttribute('id'), id);
          assert.equal(await page.locator('.tab[aria-current="page"]').count(), 1);
          assert.equal(await page.locator('.tab[aria-current="page"]').getAttribute('data-page'), id);
          assert.ok((await page.locator(`.tab[data-page="${id}"]`).boundingBox()).height >= 44);
          assert.ok((await page.locator(`.tab[data-page="${id}"] svg`).count()) >= 1);
          await noOverflow(page);
        }
        await page.locator('#workerName').waitFor();
        assert.ok((await page.locator('#workerName').boundingBox()).height >= 44);
        const fieldSize = await page.locator('#workerName').evaluate(node => parseFloat(getComputedStyle(node).fontSize));
        assert.ok(fieldSize >= 16);
        await page.getByRole('button', { name: /Ищу замену/ }).click();
        await tab(page, 'Поиск');
        await page.locator('#pilotCatalogItems').getByText(syntheticCatalog.name).waitFor();
        await noOverflow(page);
        noErrors(state);
      });
    }
  }
});

test('ночная смена использует пояс смены, история показывает договорную сумму и не подтверждает выплату', async t => {
  const { page, state } = await openApp(t);
  await signedIn(page);
  const shift = page.locator('#shiftResults .shift-card').first();
  await shift.waitFor();
  assert.match(await shift.locator('.shift-date').innerText(), /сегодня, 22:00\s*[—–]\s*завтра, 08:00/i);
  assert.doesNotMatch(await shift.innerText(), /GMT|UTC|MMT/);
  await screenshot(page, 'home-light-390.png');

  await tab(page, 'Смены');
  await page.getByRole('button', { name: 'История', exact: true }).click();
  const completed = page.locator('#myShiftResults .shift-card');
  await completed.waitFor();
  assert.match(await completed.locator('.shift-date').innerText(), /25 ноября, 10:00[–—]19:00/i);
  assert.match(await completed.innerText(), /Согласованная оплата/);
  assert.match(await completed.innerText(), /Выплата не подтверждена/);
  assert.doesNotMatch(await completed.innerText(), /смена оплачена|платёж выполнен/i);
  noErrors(state);
});

test('тема Telegram меняется независимо от системной темы и сохраняет контраст 4,5:1', async t => {
  const { page, state } = await openApp(t, { theme: 'light' });
  await signedIn(page);
  const card = page.locator('#shiftResults .shift-card').first();
  await card.waitFor();
  const lightBackground = await card.evaluate(node => getComputedStyle(node).backgroundColor);
  await page.evaluate(() => {
    window.Telegram.WebApp.colorScheme = 'dark';
    window.Telegram.WebApp.fixtureEmit('themeChanged');
  });
  await page.locator('html[data-podmena-theme="dark"]').waitFor({ state: 'attached' });
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme), 'dark');
  const colors = await card.evaluate(node => {
    const styles = getComputedStyle(node);
    return { foreground: styles.color, background: styles.backgroundColor };
  });
  assert.notEqual(colors.background, lightBackground);
  const luminance = color => color.match(/\d+/g).slice(0, 3)
    .map(value => Number(value) / 255)
    .map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
    .reduce((total, value, index) => total + value * [0.2126, 0.7152, 0.0722][index], 0);
  const [darker, brighter] = [luminance(colors.foreground), luminance(colors.background)].sort((a, b) => a - b);
  assert.ok((brighter + 0.05) / (darker + 0.05) >= 4.5, 'Нормальный текст на карточке: контраст не ниже 4,5:1');
  noErrors(state);
});

test('относительная дата карточки обновляется после полуночи в поясе смены', async t => {
  const { page, state } = await openApp(t, {
    time: '2026-12-01T20:59:30Z', autoClock: true,
    stateOverrides: { shift: { ...syntheticShift, starts_at: '2026-12-01T22:00:00Z', ends_at: '2026-12-02T06:00:00Z' } }
  });
  await signedIn(page);
  const dateLine = page.locator('#shiftResults .shift-date');
  await dateLine.filter({ hasText: /завтра, 01:00[–—]09:00/i }).waitFor();
  await page.clock.fastForward(121_000);
  await dateLine.filter({ hasText: /сегодня, 01:00[–—]09:00/i }).waitFor({ timeout: 4_000 });
  assert.equal(state.calls.filter(({ api, input }) => api === 'telegram-shifts' && input.action === 'browse').length, 1);
  noErrors(state);
});

test('ночная смена повторно публикуется с тем же ID запроса и часовым поясом объекта', async t => {
  const { page, state } = await openApp(t, { width: 360, stateOverrides: { createError: true } });
  await signedIn(page);
  await page.getByRole('button', { name: /Ищу замену/ }).click();
  await page.locator('#primaryAction').click();
  const form = page.locator('#createForm');
  await form.locator('#newZone').selectOption('Asia/Yekaterinburg');
  const zoneLabel = await form.locator('#newZone option:checked').innerText();
  assert.match(zoneLabel, /Екатеринбург/);
  assert.doesNotMatch(zoneLabel, /GMT|UTC/);
  await form.locator('#newCity').fill('Екатеринбург');
  await form.locator('#newLiveDistrict').fill('Тестовый район');
  await form.locator('#newAddress').fill('Тестовый ПВЗ для ночной смены');
  await form.locator('#newDate').fill('2026-12-03');
  await form.locator('#newStart').fill('22:00');
  await form.locator('#newEnd').fill('08:00');
  await form.locator('#newPrice').fill('3800');
  await form.locator('#newNote').fill('Синтетическая проверка формы.');
  await form.locator('#shiftPublish').click();
  await form.locator('#shiftCreateStatus').filter({ hasText: /не подтверждена|недоступен/i }).waitFor();
  assert.equal(await form.locator('#newDate').inputValue(), '2026-12-03');
  await form.locator('#shiftPublish').click();
  await page.locator('#toast').filter({ hasText: 'Смена опубликована.' }).waitFor();

  const creates = state.calls.filter(({ api, input }) => api === 'telegram-shifts' && input.action === 'create')
    .map(({ input }) => input.input);
  assert.equal(creates.length, 2);
  assert.deepEqual(creates[1], creates[0]);
  assert.match(creates[0].request_id, /^[0-9a-f-]{36}$/i);
  assert.equal(creates[0].date, '2026-12-03');
  assert.equal(creates[0].start_time, '22:00');
  assert.equal(creates[0].end_time, '08:00');
  assert.equal(creates[0].time_zone, 'Asia/Yekaterinburg');
  noErrors(state);
});

test('принятие устаревшего предложения обновляет спор до повторного действия', async t => {
  const { page, state } = await openApp(t, { stateOverrides: { offerId: olderOfferId } });
  await signedIn(page);
  await tab(page, 'Смены');
  await page.getByText('Первое тестовое предложение.', { exact: false }).waitFor();
  const accept = page.getByRole('button', { name: 'Принять предложение', exact: true });
  await accept.click();
  const dialog = page.locator('#shiftActionDialog');
  await dialog.waitFor();
  await dialog.locator('#shiftActionSubmit').click();
  await page.locator('#toast').filter({ hasText: /предложение или спор изменились/i }).waitFor();
  await page.getByText('Новое тестовое предложение.', { exact: false }).waitFor();
  await dialog.waitFor({ state: 'hidden' });
  await accept.click();
  await dialog.locator('#shiftActionSubmit').click();
  await accept.waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: 'Подтвердить выполнение', exact: true }).waitFor();
  const requests = state.calls.filter(({ api, input }) => api === 'telegram-shifts' && input.action === 'accept_dispute')
    .map(({ input }) => input.input);
  assert.equal(requests.length, 2);
  assert.deepEqual(requests.map(request => [request.round_id, request.offer_id]), [
    [roundId, olderOfferId], [roundId, newOfferId]
  ]);
  assert.notEqual(requests[0].request_id, requests[1].request_id);
  noErrors(state);
});

test('потеря сети при входе и загрузке смен имеет явный повтор, истечение сессии очищает экран', async t => {
  const { page, state } = await openApp(t, { stateOverrides: { authError: true, shiftError: true } });
  const login = page.locator('#telegramEntry');
  await login.getByText(/не удалось связаться с сервером входа/i).waitFor();
  await login.getByRole('button', { name: 'Повторить', exact: true }).click();
  await signedIn(page);
  const results = page.locator('#shiftResults');
  await results.getByText(/проверьте интернет/i).waitFor();
  await results.getByRole('button', { name: 'Повторить', exact: true }).click();
  await results.getByText(syntheticShift.pickup_point, { exact: false }).waitFor();
  assert.equal(state.calls.filter(({ api, method }) => api === 'telegram-auth-' && method === 'POST').length, 2);
  assert.equal(state.calls.filter(({ api, input }) => api === 'telegram-shifts' && input.action === 'browse').length, 2);

  await tab(page, 'Профиль');
  await page.locator('#profileNotice').filter({ hasText: /сохраняются в вашем аккаунте/i }).waitFor();
  assert.equal(await page.locator('#workerName').inputValue(), syntheticWorker.name);
  state.expired = true;
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await login.getByText(/сессия больше недействительна/i).waitFor();
  assert.equal(await page.locator('#workerName').inputValue(), '');
  assert.equal(await page.locator('#workerName').isDisabled(), true);
  assert.equal(await page.evaluate(() => Object.entries(localStorage).length + Object.entries(sessionStorage).length), 0);
  noErrors(state);
});

test('анкеты двух ролей сохраняются раздельно и восстанавливаются после перезапуска', async t => {
  const { page, state } = await openApp(t, { width: 430, workers: false, stateOverrides: { profileError: true } });
  await signedIn(page);
  await tab(page, 'Профиль');
  await page.locator('#profileNotice').filter({ hasText: /не удалось загрузить анкеты/i }).waitFor();
  await page.locator('#profileReload').click();
  await page.locator('#profileNotice').filter({ hasText: /сохраняются в вашем аккаунте/i }).waitFor();

  const worker = page.locator('#workerProfile');
  await worker.locator('#workerName').fill(syntheticWorker.name);
  await worker.locator('#workerCity').fill(syntheticWorker.city);
  await worker.locator('#workerDistrict').fill(syntheticWorker.district);
  await worker.getByLabel('Ozon', { exact: true }).check();
  await worker.locator('#workerExperience').selectOption(syntheticWorker.experience);
  await worker.getByLabel('Разовые смены', { exact: true }).check();
  await worker.locator('#workerAbout').fill(syntheticWorker.about);
  await worker.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await worker.getByText(/анкета сохранена/i).waitFor();

  await page.locator('[data-profile-role="manager"]').click();
  const manager = page.locator('#managerProfile');
  await manager.locator('#managerName').fill(syntheticManager.name);
  await manager.locator('#managerCity').fill(syntheticManager.city);
  await manager.locator('#managerDistrict').fill(syntheticManager.district);
  await manager.locator('#managerPoint').fill(syntheticManager.pickup_point);
  await manager.locator('#managerPlatform').selectOption('Wildberries');
  await manager.locator('#managerConditions').fill(syntheticManager.conditions);
  await manager.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await manager.getByText(/анкета сохранена/i).waitFor();

  assert.deepEqual(state.calls.filter(({ api, method }) => api === 'telegram-profiles' && method === 'PUT')
    .map(({ input }) => input), [
    { role: 'worker', profile: syntheticWorker, contact: '' },
    { role: 'manager', profile: syntheticManager, contact: '' }
  ]);
  await page.reload();
  await signedIn(page);
  await tab(page, 'Профиль');
  await page.locator('#profileNotice').filter({ hasText: /сохраняются в вашем аккаунте/i }).waitFor();
  assert.equal(await worker.locator('#workerName').inputValue(), syntheticWorker.name);
  await page.locator('[data-profile-role="manager"]').click();
  assert.equal(await manager.locator('#managerName').inputValue(), syntheticManager.name);
  assert.equal(await manager.locator('#managerPlatform').inputValue(), 'Wildberries');
  assert.equal(await page.evaluate(() => JSON.stringify({
    local: Object.entries(localStorage), session: Object.entries(sessionStorage)
  }).includes('aaaaaaaaaaaaaaaa')), false);
  await page.locator('#profilePage').evaluate(section => section.scrollIntoView());
  await screenshot(page, 'profile-light-430.png');
  noErrors(state);
});

test('каталог показывает пустой результат, затем карточку при изменении фильтра', async t => {
  const { page, state } = await openApp(t, { width: 360 });
  await signedIn(page);
  await page.getByRole('button', { name: /Ищу замену/ }).click();
  await tab(page, 'Поиск');
  const items = page.locator('#pilotCatalogItems');
  await items.getByText(syntheticCatalog.name, { exact: true }).waitFor();
  const filters = page.locator('#pilotCatalogFilters');
  const city = filters.getByLabel('Город', { exact: true });
  const search = filters.getByRole('button', { name: 'Найти сотрудников' });
  await city.fill('Нет такого города');
  await search.click();
  await items.getByText(/сотрудники не найдены/i).waitFor();
  await city.fill('Санкт-Петербург');
  await search.click();
  await items.getByText(syntheticCatalog.name, { exact: true }).waitFor();
  assert.match(await items.innerText(), /Подтверждённых смен: 12/);
  assert.doesNotMatch(await items.innerText(), /телефон|telegram_id|Контактная информация/i);
  await page.locator('#searchPage').evaluate(section => section.scrollIntoView());
  await screenshot(page, 'catalog-light-360.png');
  noErrors(state);
});

test('чат показывает непрочитанное, не забирает фокус и оставляет доступной отправку при малой высоте', async t => {
  let release;
  const deferred = new Promise(resolve => { release = resolve; });
  t.after(() => release());
  const { page, state } = await openApp(t, { theme: 'dark', mockKeyboard: true, stateOverrides: { messageDelay: deferred } });
  await signedIn(page);
  await tab(page, 'Чаты');
  await page.locator('#pilotThreadList').getByText(/непрочитанных: 1/i).waitFor();
  assert.equal(await page.locator('#pilotUnreadBadge').isVisible(), true);
  await page.locator('#pilotThreadList').getByRole('button', { name: 'Открыть диалог' }).click();
  await page.locator('#pilotChatStatus').filter({ hasText: /загружаем сообщения/i }).waitFor();
  assert.equal(await page.locator('#pilotMessage').isDisabled(), true);
  release();
  const history = page.locator('#pilotChatHistory');
  await history.getByText(/смена начинается в 22:00/i).waitFor();
  assert.match(await history.locator('[data-podmena-date="event"]').first().innerText(), /сегодня, 20:00/i);
  assert.equal(await page.locator('#pilotMessage').evaluate(node => document.activeElement === node), false);
  await page.locator('#pilotUnreadBadge').waitFor({ state: 'hidden' });
  await page.locator('#messagesPage').evaluate(section => section.scrollIntoView());
  await screenshot(page, 'chat-dark-390.png');

  // Simulate shrinkage of the visual viewport while preserving layout height.
  // A real iOS/Android keyboard and VoiceOver are separate device checks.
  await page.setViewportSize({ width: 320, height: 844 });
  await page.locator('#pilotMessage').focus();
  await page.evaluate(() => {
    window.visualViewport.fixtureHeight = innerHeight - 300;
    window.visualViewport.dispatchEvent(new Event('resize'));
  });
  await page.locator('html[data-podmena-keyboard]').waitFor({ state: 'attached' });
  assert.equal(await page.locator('.tabs').isVisible(), false);
  const send = page.locator('#pilotSend');
  await page.waitForFunction(() => {
    const box = document.getElementById('pilotSend').getBoundingClientRect();
    return box.height >= 44 && box.top >= 0 && box.bottom <= window.visualViewport.height;
  }, null, { timeout: 4_000 });
  assert.equal(await send.isEnabled(), true);
  await page.evaluate(() => {
    document.activeElement.blur();
    window.visualViewport.fixtureHeight = null;
    window.visualViewport.dispatchEvent(new Event('resize'));
  });
  await page.locator('html[data-podmena-keyboard]').waitFor({ state: 'detached' });
  assert.equal(await page.locator('.tabs').isVisible(), true);
  await noOverflow(page);
  noErrors(state);
});

test('пять разделов и справка проходят автоматическую проверку доступности в обеих темах', async t => {
  async function checkPage(page, label) {
    await page.addScriptTag({ path: require.resolve('axe-core/axe.min.js') });
    const violations = await page.evaluate(async () => {
      const result = await window.axe.run({
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
      });
      return result.violations.map(rule => ({
        rule: rule.id,
        elements: rule.nodes.map(node => node.target),
      }));
    });
    assert.deepEqual(violations, [], label);
  }

  for (const theme of ['light', 'dark']) {
    const { page, state } = await openApp(t, { theme });
    await signedIn(page);
    for (const [name] of navigation) {
      await tab(page, name);
      await checkPage(page, `${theme}: ${name}`);
    }
    await page.goto(appOrigin + '/telegram-test/help.html');
    await checkPage(page, `${theme}: справка`);
    noErrors(state);
  }
});
