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
      chrome.storage.local.get({ [STORAGE_KEY]: 1, [BADGE_POS_KEY]: badgePos }),
    ]);
    settings = { ...YTT_DEFAULTS, ...sync };
    desiredRate = local[STORAGE_KEY];
    badgePos = local[BADGE_POS_KEY];
    refreshBadges();
    if (shouldAutoApply()) document.querySelectorAll('video').forEach(applyDesiredRate);
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'sync') return;
    for (const [key, { newValue }] of Object.entries(changes)) settings[key] = newValue;
    refreshBadges();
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

  function setRate(video, rate, { toast = true } = {}) {
    rate = clampRate(rate);
    remember(rate);
    video.playbackRate = rate;
    if (toast) showToast(video, `${rate}x`);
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

  // 用實體按鍵位置（e.code）判斷：開著注音等輸入法時 e.key 會變成 "Process"，
  // 但 e.code 仍是 BracketRight 等，這樣輸入法開或關都能用
  const CODE_DELTA = { BracketRight: 1, BracketLeft: -1, Backslash: 0 };
  const KEY_DELTA = { ']': 1, '[': -1, '\\': 0 };

  window.addEventListener('keydown', (e) => {
    if (!enabled() || !settings.speedKeys) return;
    const delta = CODE_DELTA[e.code] ?? KEY_DELTA[e.key];
    if (delta === undefined || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || isTyping(e)) return;
    const video = pickVideo();
    if (!video) return; // 沒有影片就不攔截，讓網站原本的快捷鍵照常運作
    adjustRate(video, delta);
    e.preventDefault();
    e.stopPropagation();
  }, true);

  // delta：1 加速、-1 減速、0 還原 1x
  function adjustRate(video, delta, opts) {
    const step = Number(settings.speedStep) || 0.1;
    setRate(video, delta === 0 ? 1 : video.playbackRate + delta * step, opts);
  }

  // ---------- 常駐速度標記 ----------
  // 插在 <video> 旁邊（同一個父元素）並用絕對定位對齊影片，全螢幕播放器裡也看得到。
  // 樣式包在 closed shadow DOM 裡，不受網站 CSS 影響。
  // 可拖曳移動，位置是「相對影片左上角的偏移」，每個網站分開記住。

  const BADGE_MIN_W = 200;
  const BADGE_MIN_H = 120;
  const BADGE_POS_KEY = `badgePos:${location.hostname}`;
  const badgedVideos = new Map(); // video -> { host, wrap, label }
  let badgePos = { x: 8, y: 8 };

  // 平常幾乎透明；滑鼠移上去（或拖曳中）完全不透明、文字變黃
  const BADGE_HTML = `<style>
    .wrap { display: inline-flex; align-items: center; gap: 2px; padding: 2px 4px;
      border-radius: 5px; background: rgba(0,0,0,.6); color: #fff; opacity: .3;
      font: 600 13px/1.5 system-ui, Roboto, Arial, sans-serif; user-select: none;
      cursor: grab; touch-action: none; transition: opacity .15s; }
    .wrap:hover, .wrap.dragging { opacity: 1; background: #000; color: #ffd600; }
    .wrap.dragging { cursor: grabbing; }
    .rate { min-width: 3.4em; padding: 0 3px; text-align: center; font-variant-numeric: tabular-nums; }
    button { all: unset; display: none; padding: 0 6px; border-radius: 3px; cursor: pointer; font: inherit; color: inherit; }
    .wrap:hover button, .wrap.dragging button { display: inline-block; }
    button:hover { background: rgba(255,255,255,.25); }
  </style><div class="wrap" title="拖曳可移動"><button data-d="-1" title="減速（[）">−</button><span class="rate"></span><button data-d="1" title="加速（]）">+</button><button data-d="0" title="還原 1x（\\）">↺</button></div>`;

  function badgeAllowed(video) {
    return enabled() && settings.speedBadge && video.isConnected && video.parentElement &&
      video.offsetWidth >= BADGE_MIN_W && video.offsetHeight >= BADGE_MIN_H &&
      !video.closest('#inline-preview-player'); // YouTube 首頁的滑鼠預覽
  }

  function createBadge(video) {
    const host = document.createElement('ytt-speed-badge');
    const root = host.attachShadow({ mode: 'closed' });
    root.innerHTML = BADGE_HTML;
    const wrap = root.querySelector('.wrap');
    const badge = { host, wrap, label: root.querySelector('.rate') };
    // 擋掉點擊與拖曳，避免穿透到播放器造成暫停/播放
    for (const type of ['click', 'dblclick', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'pointermove']) {
      wrap.addEventListener(type, (e) => e.stopPropagation());
    }
    wrap.addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (btn) adjustRate(video, Number(btn.dataset.d), { toast: false });
    });

    // 拖曳：按住按鈕以外的地方移動
    let drag = null;
    wrap.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('button')) return;
      e.preventDefault();
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, from: { ...badgePos } };
      wrap.setPointerCapture(e.pointerId);
      wrap.classList.add('dragging');
    });
    wrap.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      badgePos = { x: drag.from.x + e.clientX - drag.x, y: drag.from.y + e.clientY - drag.y };
      positionBadge(video, badge);
    });
    const endDrag = (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      drag = null;
      wrap.classList.remove('dragging');
      badgePos = clampPos(video, badge); // 存的是實際顯示的位置（已限制在影片範圍內）
      chrome.storage.local.set({ [BADGE_POS_KEY]: badgePos });
      refreshBadges(); // 同一頁其他影片的標記一起移到新位置
    };
    wrap.addEventListener('pointerup', endDrag);
    wrap.addEventListener('pointercancel', endDrag);
    return badge;
  }

  // 把偏移量限制在影片範圍內（影片縮小或切換全螢幕時也不會跑出畫面）
  function clampPos(video, badge) {
    const maxX = Math.max(0, video.offsetWidth - badge.host.offsetWidth);
    const maxY = Math.max(0, video.offsetHeight - badge.host.offsetHeight);
    return {
      x: Math.round(Math.min(maxX, Math.max(0, badgePos.x))),
      y: Math.round(Math.min(maxY, Math.max(0, badgePos.y))),
    };
  }

  // 與影片同一個定位基準，所以用 offsetTop/Left 加上偏移量
  function positionBadge(video, badge) {
    const { x, y } = clampPos(video, badge);
    const style = `all:initial;display:block;position:absolute;z-index:2147483646;` +
      `top:${video.offsetTop + y}px;left:${video.offsetLeft + x}px`;
    if (badge.host.style.cssText !== style) badge.host.style.cssText = style;
  }

  function updateBadge(video) {
    if (!badgeAllowed(video)) {
      badgedVideos.get(video)?.host.remove();
      badgedVideos.delete(video);
      return;
    }
    let badge = badgedVideos.get(video);
    if (!badge || badge.host.parentElement !== video.parentElement) {
      badge?.host.remove();
      badge = createBadge(video);
      badgedVideos.set(video, badge);
      video.parentElement.insertBefore(badge.host, video);
    }
    const text = `${video.playbackRate.toFixed(2)}x`;
    if (badge.label.textContent !== text) badge.label.textContent = text;
    positionBadge(video, badge); // 文字先更新，寬度才正確
  }

  function refreshBadges() {
    for (const video of [...badgedVideos.keys()]) updateBadge(video);
    if (enabled() && settings.speedBadge) {
      document.querySelectorAll('video').forEach((v) => { if (!v.paused) updateBadge(v); });
    }
  }

  // 影片開始播放、速度改變、播放中（約每 250ms，順便跟上版面變化）時更新
  for (const type of ['play', 'ratechange', 'timeupdate', 'loadedmetadata']) {
    document.addEventListener(type, (e) => {
      if (e.target instanceof HTMLVideoElement) updateBadge(e.target);
    }, true);
  }
  window.addEventListener('resize', refreshBadges);
  document.addEventListener('fullscreenchange', refreshBadges);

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
