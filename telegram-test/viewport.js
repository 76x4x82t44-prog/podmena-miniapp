(function initializeViewport(global) {
  'use strict';

  const edges = ['top', 'right', 'bottom', 'left'];
  const finite = value => Number.isFinite(value) && value >= 0 ? value : 0;

  function safeInsets(device = {}, content = {}) {
    return Object.fromEntries(edges.map(edge => [
      edge,
      Math.max(finite(device?.[edge]), finite(content?.[edge])),
    ]));
  }

  function measureViewport({
    layoutHeight, restingHeight, visualHeight, visualTop, scale = 1,
    telegramHeight, editing = false, previousKeyboard = false,
  }) {
    const unzoomed = Math.abs(scale - 1) < 0.03;
    const heights = [layoutHeight, telegramHeight, unzoomed && visualHeight].filter(value => finite(value) > 0);
    const height = Math.min(...heights);
    const top = unzoomed ? finite(visualTop) : 0;
    const startingHeight = Math.max(finite(layoutHeight), finite(restingHeight));
    return {
      height: Number.isFinite(height) ? height : 0,
      top,
      occlusion: Number.isFinite(height) ? Math.max(0, finite(layoutHeight) - height - top) : 0,
      keyboard: unzoomed && (editing || previousKeyboard) && startingHeight - height >= 90,
    };
  }

  function isEditor(target) {
    return Boolean(target && !target.disabled && !target.readOnly && (
      target.isContentEditable || target.tagName === 'TEXTAREA' ||
      target.tagName === 'INPUT' && /^(text|search|email|tel|password|url|number)$/.test(target.type)
    ));
  }

  function install(window, document) {
    const root = document.documentElement;
    const telegram = window.Telegram?.WebApp;
    const visual = window.visualViewport;
    const darkPreference = window.matchMedia?.('(prefers-color-scheme: dark)');
    let width = window.innerWidth;
    let restingHeight = 0;
    let keyboard = false;
    let queued = false;
    let reveal = false;

    function keepEditorVisible(target, metrics) {
      const composer = target.closest?.('#pilotComposer');
      const available = metrics.height - 24;
      const box = composer && composer.offsetHeight <= available ? composer : target;
      const rect = box.getBoundingClientRect();
      const top = metrics.top + 8;
      const bottom = metrics.top + metrics.height - 12;
      const distance = rect.bottom > bottom ? rect.bottom - bottom : Math.min(0, rect.top - top);
      if (Math.abs(distance) < 2) return;
      const dialog = target.closest?.('dialog[open]');
      if (dialog) dialog.scrollTop += distance;
      else window.scrollBy({ top: distance, behavior: 'auto' });
    }

    function sync() {
      queued = false;
      const focused = document.activeElement;
      const editing = isEditor(focused);
      if (window.innerWidth !== width) {
        width = window.innerWidth;
        restingHeight = 0;
        keyboard = false;
      }
      const metrics = measureViewport({
        layoutHeight: window.innerHeight,
        restingHeight,
        visualHeight: visual?.height,
        visualTop: visual?.offsetTop,
        scale: visual?.scale,
        // Telegram's instantaneous height can trail a frame: prefer VisualViewport when available.
        telegramHeight: finite(visual?.height) ? undefined : telegram?.viewportHeight,
        editing,
        previousKeyboard: keyboard,
      });
      if (!editing && !metrics.keyboard && metrics.height) restingHeight = metrics.height;
      keyboard = metrics.keyboard;

      const isTelegram = telegram?.initData || (telegram?.platform && telegram.platform !== 'unknown');
      const scheme = isTelegram && ['dark', 'light'].includes(telegram.colorScheme)
        ? telegram.colorScheme : darkPreference?.matches ? 'dark' : 'light';
      root.dataset.podmenaTheme = scheme;
      const themeColor = document.querySelector('meta[name="theme-color"]');
      themeColor?.setAttribute('content', scheme === 'dark' ? '#101c18' : '#102b24');

      for (const [edge, inset] of Object.entries(safeInsets(telegram?.safeAreaInset, telegram?.contentSafeAreaInset))) {
        root.style.setProperty(`--podmena-safe-${edge}`, `${inset}px`);
      }
      root.toggleAttribute('data-podmena-keyboard', keyboard);
      root.style.setProperty('--podmena-visual-top', `${metrics.top}px`);
      root.style.setProperty('--podmena-keyboard-offset', keyboard ? `${metrics.occlusion}px` : '0px');
      root.style.setProperty('--podmena-visible-height', metrics.height ? `${metrics.height}px` : '100vh');
      if (reveal && keyboard && editing) keepEditorVisible(focused, metrics);
      reveal = false;
    }

    function schedule(keepVisible = false) {
      reveal ||= keepVisible;
      if (queued) return;
      queued = true;
      window.requestAnimationFrame(sync);
    }

    const resized = () => schedule(true);
    const refreshed = () => schedule();
    window.addEventListener('resize', resized);
    window.addEventListener('pageshow', refreshed);
    visual?.addEventListener('resize', resized);
    visual?.addEventListener('scroll', refreshed);
    document.addEventListener('focusin', resized);
    document.addEventListener('focusout', refreshed);
    document.addEventListener('visibilitychange', refreshed);
    if (darkPreference?.addEventListener) darkPreference.addEventListener('change', refreshed);
    else darkPreference?.addListener?.(refreshed);

    if (telegram?.onEvent) {
      telegram.onEvent('viewportChanged', resized);
      for (const event of ['themeChanged', 'safeAreaChanged', 'contentSafeAreaChanged', 'fullscreenChanged', 'activated']) {
        telegram.onEvent(event, refreshed);
      }
    }

    sync();
  }

  if (global.window?.document) install(global.window, global.window.document);
  else global.PodmenaViewport = { measureViewport, safeInsets };
})(globalThis);
