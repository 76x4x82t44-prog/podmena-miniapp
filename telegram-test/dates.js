/* Форматирование дат без зависимости от часового пояса устройства. */
(function (root) {
  'use strict';
  const DEFAULT_ZONE = 'Europe/Moscow';
  const LOCALE = 'ru-RU';
  const DAY_MS = 86400000;
  const MINUTE_MS = 60000;
  const relativeDays = { '-1': 'Вчера', 0: 'Сегодня', 1: 'Завтра' };
  const formatters = new Map();
  const installed = new WeakMap();
  const isoDate = /^(\d{4})-(\d{2})-(\d{2})$/;
  const isoInstant = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,9})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;

  function calendarDate(value) {
    if (typeof value !== 'string') return null;
    const match = isoDate.exec(value);
    if (!match || +match[1] < 1969) return null;
    const date = new Date(Date.UTC(+match[1], +match[2] - 1, +match[3]));
    return date.toISOString().slice(0, 10) === value ? date : null;
  }

  function instant(value) {
    let time;
    if (typeof value === 'string') {
      const match = isoInstant.exec(value);
      if (!match || !calendarDate(match[1])) return null;
      time = Date.parse(value);
    } else if (value instanceof Date) {
      time = value.getTime();
    } else if (typeof value === 'number') {
      time = value;
    }
    if (!Number.isFinite(time) || time < 0 || time >= Date.UTC(10000, 0, 1)) return null;
    return new Date(time);
  }

  function formatter(zone) {
    // Exclude fixed offset strings, which some Intl implementations accept.
    if (typeof zone !== 'string' || !/^[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+)*$/.test(zone)) return null;
    if (formatters.has(zone)) return formatters.get(zone);
    try {
      const format = new Intl.DateTimeFormat(LOCALE, {
        timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
      });
      formatters.set(zone, format);
      return format;
    } catch {
      return null;
    }
  }

  function localFields(date, format) {
    const fields = Object.fromEntries(format.formatToParts(date)
      .filter(part => part.type !== 'literal').map(part => [part.type, part.value]));
    return {
      day: Date.UTC(+fields.year, +fields.month - 1, +fields.day) / DAY_MS,
      year: +fields.year,
      hour: +fields.hour,
      minute: +fields.minute
    };
  }

  const months = {
    long: new Intl.DateTimeFormat(LOCALE, { timeZone: 'UTC', day: 'numeric', month: 'long' }),
    short: new Intl.DateTimeFormat(LOCALE, { timeZone: 'UTC', day: 'numeric', month: 'short' })
  };

  function dayLabel(day, today, { compact = false, relative = true } = {}) {
    const label = relative && relativeDays[day.day - today.day];
    if (label) return label;
    const date = months[compact ? 'short' : 'long'].format(new Date(day.day * DAY_MS));
    return day.year === today.year ? date : `${date} ${day.year}`;
  }

  function timeLabel({ hour, minute }) {
    return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  }

  function formatShiftRange(startValue, endValue, timeZone, opts = {}) {
    const start = instant(startValue);
    const end = instant(endValue);
    const format = formatter(timeZone);
    if (!start || !end || end <= start || !format) return 'Время смены не указано';

    const today = localFields(instant(opts.now) ?? new Date(), format);
    const a = localFields(start, format);
    const b = localFields(end, format);
    const range = a.day === b.day
      ? `${dayLabel(a, today)}, ${timeLabel(a)}–${timeLabel(b)}`
      : `${dayLabel(a, today)}, ${timeLabel(a)} — ${dayLabel(b, today).toLocaleLowerCase(LOCALE)}, ${timeLabel(b)}`;

    const calendarMinutes = (b.day - a.day) * 1440 + (b.hour - a.hour) * 60 + b.minute - a.minute;
    const elapsedMinutes = Math.floor(end.getTime() / MINUTE_MS) - Math.floor(start.getTime() / MINUTE_MS);
    return calendarMinutes === elapsedMinutes ? range : `${range} (с переводом часов)`;
  }

  function formatEventDate(value, opts = {}) {
    const date = instant(value);
    const format = formatter(opts.timeZone ?? DEFAULT_ZONE);
    if (!date || !format) return 'Дата не указана';
    const today = localFields(instant(opts.now) ?? new Date(), format);
    const fields = localFields(date, format);
    return `${dayLabel(fields, today, opts)}${opts.compact ? ', ' : ' в '}${timeLabel(fields)}`;
  }

  function formatCalendarDate(value, opts = {}) {
    const date = calendarDate(value);
    const format = formatter(opts.timeZone ?? DEFAULT_ZONE);
    if (!date || !format) return 'Дата не указана';
    return dayLabel({ day: date.getTime() / DAY_MS, year: date.getUTCFullYear() },
      localFields(instant(opts.now) ?? new Date(), format), opts);
  }

  function formatDemoDay(offset = 0, opts = {}) {
    const format = formatter(opts.timeZone ?? DEFAULT_ZONE);
    if (!Number.isSafeInteger(offset) || !format) return 'Дата не указана';
    const today = localFields(instant(opts.now) ?? new Date(), format);
    const target = new Date((today.day + offset) * DAY_MS);
    if (!Number.isFinite(target.getTime())) return 'Дата не указана';
    return offset === 2 ? 'Послезавтра' : dayLabel({
      day: target.getTime() / DAY_MS, year: target.getUTCFullYear()
    }, today);
  }

  function refreshDateLabels(container, { now = new Date() } = {}) {
    for (const element of container.querySelectorAll('[data-podmena-date]')) {
      const { podmenaDate, at, startsAt, endsAt, timeZone, compact, dayOffset } = element.dataset;
      let label;
      if (podmenaDate === 'shift') label = formatShiftRange(startsAt, endsAt, timeZone, { now });
      else if (podmenaDate === 'event') label = formatEventDate(at, { now, timeZone, compact: compact === 'true' });
      else if (podmenaDate === 'demo') label = formatDemoDay(Number(dayOffset), { now, timeZone });
      else continue;
      if (element.textContent !== label) element.textContent = label;
    }
  }

  function installCalendarRefresh(document) {
    if (installed.has(document)) return installed.get(document);
    let timer;
    function update() {
      root.clearTimeout(timer);
      if (document.hidden) return;
      refreshDateLabels(document);
      // Offsets of supported contemporary IANA zones change day on a minute boundary.
      timer = root.setTimeout(update, MINUTE_MS - Date.now() % MINUTE_MS + 50);
    }
    document.addEventListener('visibilitychange', update);
    root.addEventListener('pageshow', update);
    function stop() {
      root.clearTimeout(timer);
      document.removeEventListener('visibilitychange', update);
      root.removeEventListener('pageshow', update);
      installed.delete(document);
    }
    installed.set(document, stop);
    update();
    return stop;
  }

  root.PodmenaDates = Object.freeze({
    formatShiftRange, formatEventDate, formatCalendarDate, formatDemoDay, refreshDateLabels, installCalendarRefresh
  });
})(typeof window !== 'undefined' ? window : globalThis);
