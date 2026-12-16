// 播放速度控制：在所有網站（含 iframe 內的嵌入影片）執行。依賴 src/shared/defaults.js。
// 速度依網域分開記住（storage.local 的 `speed:<hostname>`），避免在 A 站調的 2x 跑到 B 站。
(() => {
  'use strict';

  const IS_YOUTUBE = location.hostname === 'www.youtube.com';
  const IS_UDEMY = location.hostname === 'udemy.com' || location.hostname.endsWith('.udemy.com');
  const STORAGE_KEY = `speed:${location.hostname}`;
  const RESET_GUARD_MS = 2000; // 影片開始載入後這段時間內，網站把速度改掉視為「網站重設」而蓋回去
  const MAX_REAPPLY = 3;       // 每次載入最多蓋回幾次

  let settings = { ...YTT_DEFAULTS };
  let desiredRate = 1;
  let hasSavedRate = false;

  const enabled = () => IS_YOUTUBE || settings.speedAllSites;

  // ---------- 設定 ----------

  async function loadSettings() {
    const [sync, local] = await Promise.all([
      chrome.storage.sync.get(YTT_DEFAULTS),
      chrome.storage.local.get([STORAGE_KEY, BADGE_POS_KEY]),
    ]);
    settings = { ...YTT_DEFAULTS, ...sync };
    hasSavedRate = local[STORAGE_KEY] !== undefined;
    desiredRate = local[STORAGE_KEY] ?? 1;
    badgePos = local[BADGE_POS_KEY] ?? badgePos;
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
    if (settings.rememberSpeed) {
      hasSavedRate = true;
      chrome.storage.local.set({ [STORAGE_KEY]: rate });
    }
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
  const BADGE_REVEAL_MS = 5000;
  const BADGE_POS_KEY = `badgePos:${location.hostname}`;
  const badgedVideos = new WeakMap();
  let badgePos = { x: 8, y: 8 };

  // 播放器可能在載入後才顯示，即使影片還暫停也要跟著尺寸更新。
  const badgeSizes = new ResizeObserver((entries) => {
    for (const { target: video } of entries) {
      if (!video.isConnected) badgeSizes.unobserve(video);
      updateBadge(video);
    }
  });

  const BADGE_HTML = `<style>
    .wrap { display: inline-flex; align-items: center; gap: 2px; padding: 2px 4px;
      border-radius: 5px; background: #242424; color: #fff; opacity: .4;
      font: 600 13px/1.5 system-ui, Roboto, Arial, sans-serif; user-select: none;
      cursor: grab; touch-action: none; transition: background-color .15s; }
    .wrap:hover, .wrap.dragging, .wrap.revealed { opacity: 1; }
    .wrap:hover, .wrap.dragging { background: #000; color: #ffd600; }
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
    host.style.cssText = 'all:initial;display:block;position:absolute;z-index:2147483646;width:max-content';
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
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, from: clampPos(video, badge) };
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

  // Udemy 等播放器會用置中的 contain 留黑邊；以實際影像而非整個 <video> 為準。
  function pictureBounds(video) {
    const width = video.offsetWidth;
    const height = video.offsetHeight;
    const { videoWidth, videoHeight } = video;
    if (videoWidth && videoHeight) {
      const scale = Math.min(width / videoWidth, height / videoHeight);
      const fittedWidth = Math.round(videoWidth * scale);
      const fittedHeight = Math.round(videoHeight * scale);
      if (fittedWidth !== width || fittedHeight !== height) {
        const { objectFit, objectPosition } = getComputedStyle(video);
        if (objectFit === 'contain' && objectPosition === '50% 50%') {
          return { x: (width - fittedWidth) / 2, y: (height - fittedHeight) / 2,
            width: fittedWidth, height: fittedHeight };
        }
      }
    }
    return { x: 0, y: 0, width, height };
  }

  function clampPos(video, badge) {
    const { width, height } = pictureBounds(video);
    return {
      x: Math.round(Math.max(0, Math.min(badgePos.x, width - badge.host.offsetWidth))),
      y: Math.round(Math.max(0, Math.min(badgePos.y, height - badge.host.offsetHeight))),
    };
  }

  function positionBadge(video, badge) {
    const { x, y, width, height } = pictureBounds(video);
    const { style } = badge.host;
    const left = `${video.offsetLeft + x}px`;
    const top = `${video.offsetTop + y}px`;
    // translate 的百分比以標記自身為準；滑鼠移入展開按鈕時也不會超出畫面。
    const translate = `clamp(0px, ${badgePos.x}px, -100% + ${width}px) ` +
      `clamp(0px, ${badgePos.y}px, -100% + ${height}px)`;
    if (style.left !== left) style.left = left;
    if (style.top !== top) style.top = top;
    if (style.translate !== translate) style.translate = translate;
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
    return badge;
  }

  function watchBadge(video) {
    badgeSizes.observe(video, { box: 'border-box' });
    updateBadge(video);
  }

  function refreshBadges() {
    document.querySelectorAll('video').forEach(watchBadge);
  }

  for (const type of ['loadedmetadata', 'play', 'resize']) {
    document.addEventListener(type, (e) => {
      if (e.target instanceof HTMLVideoElement) watchBadge(e.target);
    }, true);
  }
  document.addEventListener('ratechange', (e) => {
    const video = e.target;
    if (!(video instanceof HTMLVideoElement) || udemyPlaybacks.get(video)) return;
    const badge = updateBadge(video);
    if (!badge) return;
    badge.wrap.classList.add('revealed');
    clearTimeout(badge.revealTimer);
    badge.revealTimer = setTimeout(() => badge.wrap.classList.remove('revealed'), BADGE_REVEAL_MS);
  }, true);

  // 播放中也更新位置，跟上尺寸不變的版面變化。
  document.addEventListener('timeupdate', (e) => {
    if (e.target instanceof HTMLVideoElement) updateBadge(e.target);
  }, true);
  window.addEventListener('resize', refreshBadges);
  document.addEventListener('fullscreenchange', refreshBadges);

  // ---------- 換影片時沿用速度 ----------
  // 媒體事件不會冒泡，但 capture 階段仍會經過 document，所以不用逐一綁定每個 <video>

  // 其他調速擴充功能（例如 Video Speed Controller）也會在換影片時強制套用速度，
  // 兩邊同時強制會無限互搶，所以偵測到時就不自動套用，只保留快捷鍵。
  const otherSpeedTool = () => !!document.querySelector('vsc-controller, .vsc-controller');

  const loads = new WeakMap(); // video -> { at: 載入時間, reapplied: 已補回次數 }
  const udemyPlaybacks = new WeakMap(); // null：已播放；{ rate }：等待還原倍速

  if (IS_UDEMY) {
    document.addEventListener('play', (e) => {
      const video = e.target;
      if (!(video instanceof HTMLVideoElement) || !video.closest('[id^="shaka-video-container-"]')) return;
      const previous = udemyPlaybacks.get(video);
      const firstPlay = previous === undefined;
      if (!enabled() || otherSpeedTool() || (firstPlay && (!settings.rememberSpeed || !hasSavedRate))) {
        udemyPlaybacks.set(video, null);
        return;
      }

      // 舊版 Udemy 每次 play 都會套回選單倍速；首次播放用已記住的速度，繼續播放則沿用暫停前的速度。
      const pending = { rate: firstPlay ? desiredRate : (previous?.rate ?? video.playbackRate) };
      udemyPlaybacks.set(video, pending);
      setTimeout(() => {
        if (udemyPlaybacks.get(video) !== pending) return;
        udemyPlaybacks.set(video, null);
        if (video.isConnected && video.playbackRate !== pending.rate) video.playbackRate = pending.rate;
      }, 0);
    }, true);
  }

  function shouldAutoApply() {
    return enabled() && settings.rememberSpeed && !otherSpeedTool();
  }

  document.addEventListener('loadstart', (e) => {
    const video = e.target;
    if (!(video instanceof HTMLVideoElement)) return;
    loads.set(video, { at: Date.now(), reapplied: 0 });
    udemyPlaybacks.delete(video);
  }, true);

  document.addEventListener('loadedmetadata', (e) => {
    if (shouldAutoApply()) applyDesiredRate(e.target);
  }, true);

  document.addEventListener('ratechange', (e) => {
    const video = e.target;
    if (!(video instanceof HTMLVideoElement) || udemyPlaybacks.get(video) || !shouldAutoApply()) return;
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
