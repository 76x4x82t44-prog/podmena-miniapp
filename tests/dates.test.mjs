import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';
const ctx = { Date, Intl, Map, Object };
vm.runInNewContext(readFileSync(resolve(import.meta.dirname, '../telegram-test/dates.js'), 'utf8'), ctx);
const { formatShiftRange, formatEventDate, formatCalendarDate, formatDemoDay, refreshDateLabels } = ctx.PodmenaDates;
const now = '2026-12-01T10:00:00Z';
test('смена отображается по-русски и без технического GMT/UTC', () => {
  const text = formatShiftRange('2026-12-01T11:00:00Z','2026-12-01T20:00:00Z','Europe/Moscow',{now});
  assert.equal(text, 'Сегодня, 14:00–23:00');
  assert.doesNotMatch(text, /GMT|UTC|\+03:00|MMT/);
});
test('ночная смена переносится на следующий день без потери даты', () => {
  assert.equal(formatShiftRange('2026-12-01T19:00:00Z','2026-12-02T05:00:00Z','Europe/Moscow',{now}), 'Сегодня, 22:00 — завтра, 08:00');
});
test('региональное время отличается от московского при отображении', () => {
  assert.equal(formatShiftRange('2026-12-01T07:00:00Z','2026-12-01T16:00:00Z','Asia/Yekaterinburg',{now}), 'Сегодня, 12:00–21:00');
});
test('будущий год и недействительные даты обрабатываются корректно', () => {
  assert.match(formatEventDate('2027-01-05T07:15:00Z',{now,relative:false}),/2027/);
  assert.equal(formatEventDate('invalid'), 'Дата не указана');
  assert.equal(formatShiftRange('invalid','2026-12-01T16:00:00Z'), 'Время смены не указано');
});
test('демо-метка относительной даты не устаревает', () => {
  assert.equal(formatDemoDay(2,{now}), 'Послезавтра');
});

test('нулевые, отрицательные, недействительные и локальные даты не превращаются в реальные события', () => {
  for (const value of [null, undefined, true, '', -1, NaN, '2026-02-30T09:00:00Z', '2026-12-01T11:00:00',
    '2026-01-01T24:00:00Z', '1969-12-31T23:59:59Z']) {
    assert.equal(formatEventDate(value, {now}), 'Дата не указана', String(value));
  }
  assert.equal(formatShiftRange('2026-12-01T15:00:00Z', '2026-12-01T13:00:00Z', 'Europe/Moscow', {now}), 'Время смены не указано');
  assert.equal(formatShiftRange('2026-12-01T15:00:00Z', '2026-12-01T15:00:00Z', 'Europe/Moscow', {now}), 'Время смены не указано');
});

test('неподдерживаемый пояс смены не подменяется московским или поясом устройства', () => {
  for (const zone of ['', undefined, 'Mars/Phobos', '+03:00']) {
    assert.equal(formatShiftRange('2026-12-01T11:00:00Z', '2026-12-01T20:00:00Z', zone, {now}), 'Время смены не указано');
  }
  assert.equal(formatEventDate('2026-12-01T11:00:00Z', {now, timeZone:'Mars/Phobos'}), 'Дата не указана');
});

test('календарный день определяется поясом смены, а не смещением в timestamp', () => {
  assert.equal(
    formatShiftRange('2026-12-02T01:00:00+03:00', '2026-12-02T03:00:00+03:00', 'Asia/Yekaterinburg',
      {now: '2026-12-01T18:00:00Z'}),
    'Завтра, 03:00–05:00'
  );
  assert.equal(formatEventDate('2026-12-01T20:59:00.123456+00:00', {now:'2026-12-01T21:01:00Z', compact:true}), 'Вчера, 23:59');
});

test('DST весной и осенью: часы и метки дней берутся из IANA, демо не прибавляет 24 часа', () => {
  const zone = 'Europe/Berlin';
  assert.equal(formatShiftRange('2026-03-29T00:30:00Z', '2026-03-29T01:30:00Z', zone,
    {now:'2026-03-29T00:00:00Z'}), 'Сегодня, 01:30–03:30 (с переводом часов)');
  assert.equal(formatShiftRange('2026-10-25T00:30:00Z', '2026-10-25T01:30:00Z', zone,
    {now:'2026-10-25T00:00:00Z'}), 'Сегодня, 02:30–02:30 (с переводом часов)');
  assert.equal(formatDemoDay(1, {now:'2026-10-24T22:30:00Z', timeZone:zone}), 'Завтра');
});

test('за пределами относительных меток показана компактная дата и год при переходе', () => {
  assert.equal(formatShiftRange('2026-12-03T09:00:00Z', '2026-12-03T18:00:00Z', 'Europe/Moscow', {now}), '3 декабря, 12:00–21:00');
  assert.equal(formatShiftRange('2026-12-31T19:00:00Z', '2027-01-01T05:00:00Z', 'Europe/Moscow', {now}), '31 декабря, 22:00 — 1 января 2027, 08:00');
});

test('метки смены и события обновляются на месте после локальной полуночи', () => {
  const shift = { dataset: {podmenaDate:'shift', startsAt:'2026-12-02T00:00:00Z',
    endsAt:'2026-12-02T06:00:00Z', timeZone:'Asia/Yekaterinburg'}, textContent:'' };
  const event = { dataset: {podmenaDate:'event', at:'2026-12-01T20:52:00Z', compact:'true'}, textContent:'' };
  const root = { querySelectorAll: () => [shift, event] };
  refreshDateLabels(root, { now:'2026-12-01T18:59:00Z' });
  assert.equal(shift.textContent, 'Завтра, 05:00–11:00');
  assert.equal(event.textContent, 'Сегодня, 23:52');
  refreshDateLabels(root, { now:'2026-12-01T19:01:00Z' });
  assert.equal(shift.textContent, 'Сегодня, 05:00–11:00');
  assert.equal(event.textContent, 'Сегодня, 23:52');
  refreshDateLabels(root, { now:'2026-12-01T21:01:00Z' });
  assert.equal(event.textContent, 'Вчера, 23:52');
});

test('календарный ввод смены не становится timestamp с поясом устройства', () => {
  assert.equal(formatCalendarDate('2027-01-05', {now, relative:false}), '5 января 2027');
  assert.equal(formatCalendarDate('2026-02-30', {now}), 'Дата не указана');
  assert.equal(formatCalendarDate('2026-12-01T11:00:00Z', {now}), 'Дата не указана');
});

test('таймер замолкает в фоне и обновляет метки сразу при возврате', () => {
  let epoch = Date.parse('2026-12-01T20:59:30Z');
  class Clock extends Date {
    constructor(...args) { super(...(args.length ? args : [epoch])); }
    static now() { return epoch; }
  }
  const listeners = new Map();
  const timers = new Map();
  const time = { dataset: {podmenaDate:'event', at:'2026-12-01T20:59:00Z', compact:'true'}, textContent:'' };
  const document = {
    hidden: false,
    querySelectorAll: () => [time],
    addEventListener: (name, run) => listeners.set(name, run),
    removeEventListener: name => listeners.delete(name)
  };
  let nextTimer = 0;
  const window = {
    setTimeout(run, delay) { timers.set(++nextTimer, { run, delay }); return nextTimer; },
    clearTimeout: id => timers.delete(id),
    addEventListener: document.addEventListener,
    removeEventListener: document.removeEventListener
  };
  vm.runInNewContext(readFileSync(resolve(import.meta.dirname, '../telegram-test/dates.js'), 'utf8'), {
    Date: Clock, Intl, window
  });
  const stop = window.PodmenaDates.installCalendarRefresh(document);
  assert.equal(window.PodmenaDates.installCalendarRefresh(document), stop);
  assert.equal(time.textContent, 'Сегодня, 23:59');
  assert.equal(timers.get(1).delay, 30050);
  epoch += timers.get(1).delay;
  timers.get(1).run();
  assert.equal(time.textContent, 'Вчера, 23:59');
  document.hidden = true;
  listeners.get('visibilitychange')();
  assert.equal(timers.size, 0);
  epoch += 86400000;
  document.hidden = false;
  listeners.get('visibilitychange')();
  assert.equal(time.textContent, '1 дек., 23:59');
  assert.equal(timers.size, 1);
  stop();
  assert.equal(timers.size, 0);
  assert.equal(listeners.size, 0);
});
