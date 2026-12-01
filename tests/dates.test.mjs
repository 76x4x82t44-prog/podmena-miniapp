import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';
const ctx = { Date, Intl, Map, Object };
vm.runInNewContext(readFileSync(resolve(import.meta.dirname, '../telegram-test/dates.js'), 'utf8'), ctx);
const { formatShiftRange, formatEventDate, formatDemoDay } = ctx.PodmenaDates;
const now = '2026-12-01T10:00:00Z';
test('смена отображается по-русски и без технического GMT/UTC', () => {
  const text = formatShiftRange('2026-12-01T11:00:00Z','2026-12-01T20:00:00Z','Europe/Moscow',{now});
  assert.equal(text, 'Сегодня, 14:00–23:00');
  assert.doesNotMatch(text, /GMT|UTC|\+03:00|MMT/);
});
test('ночная смена переносится на следующий день без потери даты', () => {
  assert.equal(formatShiftRange('2026-12-01T19:00:00Z','2026-12-02T05:00:00Z','Europe/Moscow',{now}), 'Сегодня, 22:00 — Завтра, 08:00');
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
