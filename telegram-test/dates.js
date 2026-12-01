/* ПОДМЕНА · доступное форматирование дат для Telegram Mini App.
 * Время смены показывается в её часовом поясе; технические GMT/UTC не выводятся. */
(function (root) {
  'use strict';
  const DEFAULT_ZONE = 'Europe/Moscow';
  const locale = 'ru-RU';
  const zones = new Map();
  function zoneOf(zone) {
    const candidate = typeof zone === 'string' && zone ? zone : DEFAULT_ZONE;
    if (!zones.has(candidate)) {
      try { new Intl.DateTimeFormat(locale, { timeZone: candidate }); zones.set(candidate, candidate); }
      catch { zones.set(candidate, DEFAULT_ZONE); }
    }
    return zones.get(candidate);
  }
  function validDate(value) {
    const date = value instanceof Date ? value : new Date(value);
    return Number.isFinite(date.getTime()) ? date : null;
  }
  function fields(date, zone) {
    const parts = new Intl.DateTimeFormat(locale, {
      timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    }).formatToParts(date);
    return Object.fromEntries(parts.filter(part => part.type !== 'literal').map(part => [part.type, part.value]));
  }
  function dayIndex(data) { return Date.UTC(+data.year, +data.month - 1, +data.day) / 86400000; }
  function dayTitle(date, zone, now, options = {}) {
    const dateFields = fields(date, zone);
    const today = fields(now, zone);
    const difference = dayIndex(dateFields) - dayIndex(today);
    if (options.relative !== false && difference >= -1 && difference <= 2) {
      return { '-1': 'Вчера', 0: 'Сегодня', 1: 'Завтра', 2: 'Послезавтра' }[difference];
    }
    const includeYear = dateFields.year !== today.year;
    return new Intl.DateTimeFormat(locale, {
      timeZone: zone, day: 'numeric', month: options.compact ? 'short' : 'long',
      ...(includeYear ? { year: 'numeric' } : {})
    }).format(date);
  }
  function clock(data) { return `${data.hour}:${data.minute}`; }
  function formatShiftRange(startValue, endValue, timeZone, opts = {}) {
    const start = validDate(startValue);
    const end = validDate(endValue);
    if (!start || !end || end <= start) return 'Время смены не указано';
    const zone = zoneOf(timeZone);
    const now = validDate(opts.now) || new Date();
    const a = fields(start, zone);
    const b = fields(end, zone);
    const sameDay = dayIndex(a) === dayIndex(b);
    const startTitle = dayTitle(start, zone, now);
    return sameDay
      ? `${startTitle}, ${clock(a)}–${clock(b)}`
      : `${startTitle}, ${clock(a)} — ${dayTitle(end, zone, now)}, ${clock(b)}`;
  }
  function formatEventDate(value, opts = {}) {
    const date = validDate(value);
    if (!date) return 'Дата не указана';
    const zone = zoneOf(opts.timeZone);
    const now = validDate(opts.now) || new Date();
    const title = dayTitle(date, zone, now, { compact: opts.compact, relative: opts.relative });
    const time = clock(fields(date, zone));
    return opts.compact ? `${title}, ${time}` : `${title} в ${time}`;
  }
  function formatDemoDay(offset = 0, opts = {}) {
    const zone = zoneOf(opts.timeZone);
    const base = validDate(opts.now) || new Date();
    const target = new Date(base.getTime() + offset * 86400000);
    return dayTitle(target, zone, base);
  }
  root.PodmenaDates = Object.freeze({ formatShiftRange, formatEventDate, formatDemoDay });
})(typeof window !== 'undefined' ? window : globalThis);
