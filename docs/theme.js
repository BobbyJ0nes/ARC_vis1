/* =========================================================================
   ARC / FIELDNOTES — theme controller (additive, no dependencies)
   - Applies data-theme="dark" | "light" on document.documentElement.
   - Explicit choice is stored under localStorage key "arc-fieldnotes-theme".
   - Falls back to prefers-color-scheme when no explicit choice exists.
   - Tolerates storage failures (choice still applies for the session).
   - Follows live OS preference changes only while no explicit choice exists.
   - Keeps #themeToggle's aria-pressed / label / title in sync.
   New file only — existing files are untouched.
   ========================================================================= */
(function () {
  'use strict';

  var STORAGE_KEY = 'arc-fieldnotes-theme';
  var DARK = 'dark';
  var LIGHT = 'light';

  var root = document.documentElement;
  var button = null;
  var explicit = null;      // 'dark' | 'light' | null (no user selection)
  var current = LIGHT;

  /* --------------------------------------------------------- storage */
  function readStoredTheme() {
    try {
      var value = window.localStorage.getItem(STORAGE_KEY);
      if (value === DARK || value === LIGHT) { return value; }
    } catch (err) {
      /* Storage unavailable (private mode / blocked): treat as no choice. */
    }
    return null;
  }

  function storeTheme(value) {
    try {
      window.localStorage.setItem(STORAGE_KEY, value);
      return true;
    } catch (err) {
      /* Non-fatal: the in-memory choice still applies this session. */
      return false;
    }
  }

  /* --------------------------------------------------------- system */
  function systemPrefersDark() {
    try {
      return !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
    } catch (err) {
      return false;
    }
  }

  function systemMediaQuery() {
    try {
      return window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
    } catch (err) {
      return null;
    }
  }

  /* --------------------------------------------------------- button */
  function labelButton() {
    if (!button) { return; }
    var isDark = current === DARK;
    button.setAttribute('aria-pressed', isDark ? 'true' : 'false');
    if (isDark) {
      button.textContent = 'Light mode';
      button.setAttribute('aria-label', 'Switch to light mode');
      button.setAttribute('title', 'Dark theme active — switch to light mode');
    } else {
      button.textContent = 'Dark mode';
      button.setAttribute('aria-label', 'Switch to dark mode');
      button.setAttribute('title', 'Light theme active — switch to dark mode');
    }
  }

  /* --------------------------------------------------------- engine */
  function applyTheme(theme) {
    current = (theme === DARK) ? DARK : LIGHT;
    root.setAttribute('data-theme', current);
    labelButton();
  }

  function toggleTheme() {
    var next = (current === DARK) ? LIGHT : DARK;
    explicit = next;           // user has now made an explicit choice
    storeTheme(next);          // best-effort persistence
    applyTheme(next);
  }

  function handleSystemChange(event) {
    if (explicit) { return; }  // explicit choice always wins
    applyTheme(event.matches ? DARK : LIGHT);
  }

  /* ------------------------------------------- initial resolve + paint */
  explicit = readStoredTheme();
  current = explicit || (systemPrefersDark() ? DARK : LIGHT);
  root.setAttribute('data-theme', current); // set before init to limit flash

  function init() {
    button = document.getElementById('themeToggle');
    labelButton();

    var mq = systemMediaQuery();
    if (mq) {
      if (mq.addEventListener) { mq.addEventListener('change', handleSystemChange); }
      else if (mq.addListener) { mq.addListener(handleSystemChange); }
    }

    // Delegated click so the control also works if it mounts after init.
    document.addEventListener('click', function (event) {
      var target = event.target;
      if (target && target.closest && target.closest('#themeToggle')) {
        toggleTheme();
      }
    });

    // Pick up a late-mounted button and refresh its label.
    window.addEventListener('load', function () {
      if (!button) {
        button = document.getElementById('themeToggle');
        labelButton();
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
