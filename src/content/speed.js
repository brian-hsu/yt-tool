// 播放速度控制：在所有網站（含 iframe 內的嵌入影片）執行。依賴 src/shared/defaults.js。
// 速度依網域分開記住（storage.local 的 `speed:<hostname>`），避免在 A 站調的 2x 跑到 B 站。
(() => {
  'use strict';

  const IS_YOUTUBE = location.hostname === 'www.youtube.com';
  const STORAGE_KEY = `speed:${location.hostname}`;
  const RESET_GUARD_MS = 2000; // 影片開始載入後這段時間內，網站把速度改掉視為「網站重設」而蓋回去
  const MAX_REAPPLY = 3;       // 每次載入最多蓋回幾次

  let settings = { ...YTT_DEFAULTS };
  let desiredRate = 1;

  const enabled = () => IS_YOUTUBE || settings.speedAllSites;

  // ---------- 設定 ----------

  async function loadSettings() {
    const [sync, local] = await Promise.all([
      chrome.storage.sync.get(YTT_DEFAULTS),
      chrome.storage.local.get({ [STORAGE_KEY]: 1 }),
    ]);
    settings = { ...YTT_DEFAULTS, ...sync };
    desiredRate = local[STORAGE_KEY];
    if (shouldAutoApply()) document.querySelectorAll('video').forEach(applyDesiredRate);
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'sync') return;
    for (const [key, { newValue }] of Object.entries(changes)) settings[key] = newValue;
  });

  // ---------- 找出目前的影片 ----------

  // 畫面上可見面積最大的影片，正在播放的優先（避開隱藏的、縮圖預覽等小影片）
  function pickVideo() {
    let best = null;
    let bestScore = 0;
    for (const v of document.querySelectorAll('video')) {
      const r = v.getBoundingClientRect();
      const w = Math.min(r.right, innerWidth) - Math.max(r.left, 0);
      const h = Math.min(r.bottom, innerHeight) - Math.max(r.top, 0);
      if (w <= 0 || h <= 0) continue;
      const score = w * h * (v.paused ? 1 : 4);
      if (score > bestScore) {
        best = v;
        bestScore = score;
      }
    }
    return best;
  }

  // ---------- 調整速度 ----------

  const clampRate = (r) =>
    Math.min(YTT_SPEED_MAX, Math.max(YTT_SPEED_MIN, Math.round(r * 100) / 100));

  function applyDesiredRate(video) {
    if (video instanceof HTMLVideoElement && video.playbackRate !== desiredRate) {
      video.playbackRate = desiredRate;
    }
  }

  function remember(rate) {
    desiredRate = rate;
    if (settings.rememberSpeed) chrome.storage.local.set({ [STORAGE_KEY]: rate });
  }

  function setRate(video, rate) {
    rate = clampRate(rate);
    remember(rate);
    video.playbackRate = rate;
    showToast(video, `${rate}x`);
  }

  // ---------- 提示 ----------

  let toastEl;
  let toastTimer;
  function showToast(video, text) {
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.setAttribute('aria-live', 'polite');
    }
    // 全螢幕時要放進全螢幕元素裡才看得到
    const fs = document.fullscreenElement;
    const host = fs && fs !== video ? fs : document.body || document.documentElement;
    if (toastEl.parentNode !== host) host.appendChild(toastEl);

    const r = video.getBoundingClientRect();
    toastEl.style.cssText = [
      'all:initial',
      'position:fixed',
      'z-index:2147483647',
      `left:${r.left + r.width / 2}px`,
      `top:${Math.max(r.top, 0) + Math.max(12, r.height * 0.12)}px`,
      'transform:translateX(-50%)',
      'padding:6px 14px',
      'border-radius:6px',
      'background:rgba(0,0,0,.72)',
      'color:#fff',
      'font:500 18px/1.4 system-ui,Roboto,Arial,sans-serif',
      'pointer-events:none',
      'transition:opacity .2s',
      'opacity:1',
    ].join(';');
    toastEl.textContent = text;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.style.opacity = '0'; }, 900);
  }

  // ---------- 快捷鍵 ----------

  function isTyping(e) {
    const t = e.composedPath()[0];
    return t instanceof HTMLElement &&
      (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
  }

  const KEY_DELTA = { ']': 1, '[': -1, '\\': 0 };

  window.addEventListener('keydown', (e) => {
    if (!enabled() || !settings.speedKeys) return;
    if (!(e.key in KEY_DELTA) || e.ctrlKey || e.metaKey || e.altKey || isTyping(e)) return;
    const video = pickVideo();
    if (!video) return; // 沒有影片就不攔截，讓網站原本的快捷鍵照常運作
    const step = Number(settings.speedStep) || 0.1;
    const delta = KEY_DELTA[e.key];
    setRate(video, delta === 0 ? 1 : video.playbackRate + delta * step);
    e.preventDefault();
    e.stopPropagation();
  }, true);

  // ---------- 換影片時沿用速度 ----------
  // 媒體事件不會冒泡，但 capture 階段仍會經過 document，所以不用逐一綁定每個 <video>

  // 其他調速擴充功能（例如 Video Speed Controller）也會在換影片時強制套用速度，
  // 兩邊同時強制會無限互搶，所以偵測到時就不自動套用，只保留快捷鍵。
  const otherSpeedTool = () => !!document.querySelector('vsc-controller, .vsc-controller');

  const loads = new WeakMap(); // video -> { at: 載入時間, reapplied: 已補回次數 }

  function shouldAutoApply() {
    return enabled() && settings.rememberSpeed && !otherSpeedTool();
  }

  document.addEventListener('loadstart', (e) => {
    if (e.target instanceof HTMLVideoElement) loads.set(e.target, { at: Date.now(), reapplied: 0 });
  }, true);

  document.addEventListener('loadedmetadata', (e) => {
    if (shouldAutoApply()) applyDesiredRate(e.target);
  }, true);

  document.addEventListener('ratechange', (e) => {
    const video = e.target;
    if (!(video instanceof HTMLVideoElement) || !shouldAutoApply()) return;
    const rate = video.playbackRate;
    if (rate === desiredRate || !(rate > 0)) return; // 0、NaN 等異常值不處理
    const load = loads.get(video);
    if (load && Date.now() - load.at < RESET_GUARD_MS) {
      // 網站在載入新影片時把速度重設，蓋回記住的速度；
      // 最多補回幾次，避免和網站或其他程式無限互搶
      if (load.reapplied < MAX_REAPPLY) {
        load.reapplied++;
        setTimeout(() => applyDesiredRate(video), 0);
      }
    } else if (!video.muted && video === pickVideo()) {
      // 使用者用網站自己的選單改速度，就跟著記住（排除靜音的縮圖預覽等）
      remember(clampRate(rate));
    }
  }, true);

  loadSettings();
})();
