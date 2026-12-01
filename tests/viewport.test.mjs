import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

const source = await readFile(new URL('../telegram-test/viewport.js', import.meta.url), 'utf8');
const scope = {};
runInNewContext(source, scope);
const { measureViewport, safeInsets } = scope.PodmenaViewport;
const base = { layoutHeight: 780, restingHeight: 780, visualHeight: 780, visualTop: 0, scale: 1 };

test('iOS keyboard gap respects VisualViewport offset', () => {
  const value = measureViewport({ ...base, visualHeight: 462, visualTop: 48, editing: true });
  assert.equal(value.keyboard, true);
  assert.equal(value.height, 462);
  assert.equal(value.top, 48);
  assert.equal(value.occlusion, 270);
});

test('Android layout resizing preserves the pre-keyboard height', () => {
  const value = measureViewport({ ...base, layoutHeight: 480, visualHeight: 480, editing: true });
  assert.equal(value.keyboard, true);
  assert.equal(value.height, 480);
  assert.equal(value.occlusion, 0);
  assert.equal(measureViewport({ ...base, previousKeyboard: true }).keyboard, false);
});

test('without a visual viewport the Telegram height detects an open keyboard', () => {
  const value = measureViewport({ ...base, visualHeight: undefined, telegramHeight: 470, editing: true });
  assert.equal(value.height, 470);
  assert.equal(value.keyboard, true);
});

test('pinch zoom or compact Telegram sheet outside an editor is not a keyboard', () => {
  assert.equal(measureViewport({ ...base, visualHeight: 400, scale: 2, editing: true }).keyboard, false);
  assert.equal(measureViewport({ ...base, telegramHeight: 510, visualHeight: 510 }).keyboard, false);
  assert.equal(measureViewport({ ...base, telegramHeight: 740, visualHeight: 720, editing: true }).keyboard, false);
});

test('Telegram content and device safe areas are merged by edge', () => {
  const result = safeInsets(
    { top: 44, right: 0, bottom: 34, left: 20 },
    { top: 78, right: 12, bottom: -3, left: Infinity }
  );
  assert.deepEqual({ ...result }, { top: 78, right: 12, bottom: 34, left: 20 });
});
