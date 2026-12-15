// YT Tool content script。依賴 src/shared/defaults.js 提供的 YTT_DEFAULTS。
(() => {
  'use strict';

  let settings = { ...YTT_DEFAULTS };
  let desiredRate = 1;        // 想要維持的播放速度
  let lastLoadAt = 0;         // 影片最後一次開始載入的時間，用來分辨 YouTube 自己重設速度
  const boundVideos = new WeakSet();

  // ---------- 設定 ----------

  async function loadSettings() {
    const [sync, local] = await Promise.all([
      chrome.storage.sync.get(YTT_DEFAULTS),
      chrome.storage.local.get({ lastSpeed: 1 }),
    ]);
    settings = { ...YTT_DEFAULTS, ...sync };
    desiredRate = settings.rememberSpeed ? local.lastSpeed : 1;
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'sync') return;
    for (const [key, { newValue }] of Object.entries(changes)) {
      settings[key] = newValue;
    }
    applyAll();
  });

  // ---------- 隱藏干擾元素 ----------

  const HIDE_CLASSES = {
    hideShorts: 'ytt-hide-shorts',
    hideHomeFeed: 'ytt-hide-home-feed',
    hideRelated: 'ytt-hide-related',
    hideComments: 'ytt-hide-comments',
    hideEndCards: 'ytt-hide-end-cards',
  };

  function applyHideClasses() {
    const root = document.documentElement;
    for (const [key, cls] of Object.entries(HIDE_CLASSES)) {
      root.classList.toggle(cls, !!settings[key]);
    }
  }

  // ---------- 播放速度 ----------

  const getVideo = () => document.querySelector('video.html5-main-video');
  const getPlayer = () => document.getElementById('movie_player');

  function clampRate(r) {
    return Math.min(YTT_SPEED_MAX, Math.max(YTT_SPEED_MIN, Math.round(r * 100) / 100));
  }

  function setRate(rate, { save = true, toast = true } = {}) {
    desiredRate = clampRate(rate);
    const video = getVideo();
    if (video) video.playbackRate = desiredRate;
    if (save && settings.rememberSpeed) chrome.storage.local.set({ lastSpeed: desiredRate });
    if (toast) showToast(`${desiredRate.toFixed(2).replace(/\.?0+$/, '')}x`);
    updateRemaining();
  }

  let toastTimer;
  function showToast(text) {
    const player = getPlayer();
    if (!player) return;
    let el = player.querySelector('.ytt-toast');
    if (!el) {
      el = document.createElement('div');
      el.className = 'ytt-toast';
      player.appendChild(el);
    }
    el.textContent = text;
    el.classList.add('ytt-show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('ytt-show'), 900);
  }

  function isTyping(e) {
    const t = e.target;
    return t instanceof HTMLElement &&
      (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
  }

  document.addEventListener('keydown', (e) => {
    if (!settings.speedKeys || isTyping(e) || e.ctrlKey || e.metaKey || e.altKey) return;
    if (!getVideo()) return;
    const step = Number(settings.speedStep) || 0.1;
    let handled = true;
    switch (e.key) {
      case ']': setRate(desiredRate + step); break;
      case '[': setRate(desiredRate - step); break;
      case '\\': setRate(1); break;
      default: handled = false;
    }
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, true);

  function bindVideo(video) {
    if (boundVideos.has(video)) return;
    boundVideos.add(video);

    video.addEventListener('loadstart', () => { lastLoadAt = Date.now(); });
    video.addEventListener('loadedmetadata', () => {
      if (!settings.rememberSpeed) desiredRate = 1;
      video.playbackRate = desiredRate;
    });
    video.addEventListener('ratechange', () => {
      if (video.playbackRate === desiredRate) return;
      if (Date.now() - lastLoadAt < 2000) {
        // 剛換影片時 YouTube 會把速度重設回 1，蓋回我們要的速度
        video.playbackRate = desiredRate;
      } else {
        // 使用者用 YouTube 自己的選單改了速度，就跟著記住
        setRate(video.playbackRate, { toast: false });
      }
    });
    video.addEventListener('timeupdate', updateRemaining);
  }

  // ---------- 停用自動播放下一部 ----------

  function applyAutoplay() {
    if (!settings.disableAutoplay) return;
    const btn = document.querySelector('.ytp-autonav-toggle-button[aria-checked="true"]');
    if (btn) btn.click();
  }

  // ---------- 清單：影片長度 / 播放清單 / 直播標籤放到標題區塊開頭 ----------

  const TIME_RE = /^\s*\d{1,2}(:\d{2}){1,2}\s*$/;
  const LIVE_RE = /^\s*(直播|LIVE)\s*$/i;

  // 依 YouTube 搜尋篩選的長度分級：3 分鐘內 / 3 到 20 分鐘 / 超過 20 分鐘
  function durationKind(text) {
    const sec = text.trim().split(':').reduce((acc, n) => acc * 60 + Number(n), 0);
    if (sec < 3 * 60) return 'short';
    if (sec <= 20 * 60) return 'medium';
    return 'long';
  }

  // 播放清單第一部影片的長度：videoId -> '1:27:20' | ''（查不到）| undefined（查詢中）
  const firstVideoDurations = new Map();
  const durationQueue = [];
  let durationInFlight = 0;
  let innertubeVersion;

  function getInnertubeVersion() {
    if (innertubeVersion) return innertubeVersion;
    for (const s of document.scripts) {
      const m = s.textContent.match(/"INNERTUBE_CLIENT_VERSION":"([^"]+)"/);
      if (m) return (innertubeVersion = m[1]);
    }
    return '2.20261214.00.00';
  }

  // 透過 YouTube 自己的 player API 查影片長度（同源請求，回應約 10 KB）
  async function fetchVideoDuration(videoId) {
    try {
      const res = await fetch('/youtubei/v1/player?prettyPrint=false', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          context: { client: { clientName: 'WEB', clientVersion: getInnertubeVersion() } },
          videoId,
        }),
      });
      const sec = Number((await res.json()).videoDetails?.lengthSeconds);
      return sec > 0 ? formatTime(sec) : '';
    } catch {
      return '';
    }
  }

  function pumpDurationQueue() {
    while (durationInFlight < 3 && durationQueue.length) {
      const id = durationQueue.shift();
      durationInFlight++;
      fetchVideoDuration(id).then((d) => {
        firstVideoDurations.set(id, d);
        durationInFlight--;
        pumpDurationQueue();
        scheduleApply();
      });
    }
  }

  function getFirstVideoDuration(videoId) {
    if (!firstVideoDurations.has(videoId)) {
      firstVideoDurations.set(videoId, undefined);
      durationQueue.push(videoId);
      pumpDurationQueue();
    }
    return firstVideoDurations.get(videoId) || '';
  }

  // YouTube 同時存在兩代影片卡片，各自定義：卡片、標題區塊、縮圖標籤（host: 要隱藏的外層元素）
  const CARD_TYPES = [
    {
      // 新版：首頁、觀看頁右側推薦等
      card: 'yt-lockup-view-model',
      meta: '.ytLockupMetadataViewModelTextContainer',
      badges: (card) =>
        [...card.querySelectorAll('yt-thumbnail-view-model badge-shape')].map((b) => ({
          host: b.closest('yt-thumbnail-badge-view-model') || b,
          text: b.textContent.trim(),
        })),
    },
    {
      // 舊版：搜尋結果
      card: 'ytd-video-renderer',
      meta: '#meta',
      badges: (card) =>
        [...card.querySelectorAll('ytd-thumbnail-overlay-time-status-renderer')].map((h) => ({
          host: h,
          text: (h.querySelector('badge-shape') || h).textContent.trim(),
        })),
    },
  ];

  // 依縮圖上的標籤判斷卡片類型，回傳 { kind, text, moved: 已搬走、可隱藏的縮圖標籤 } 或 null
  function getCardLabel(card, badges) {
    const time = badges.find((b) => TIME_RE.test(b.text));
    if (time) return { kind: durationKind(time.text), text: time.text, moved: [time.host] };

    const live = badges.find((b) => LIVE_RE.test(b.text));
    if (live) return { kind: 'live', text: '直播', moved: [live.host] };

    const listLink = card.querySelector('a[href*="list="]');
    if (listLink) {
      // 一般清單的標籤是「總集數：113」這類數字；YouTube 自動合輯（Mix）則只寫「合輯」
      const countBadge = badges.find((b) => /\d/.test(b.text));
      const nameBadge = countBadge ? null : badges[0];
      const firstId = new URL(listLink.href, location.origin).searchParams.get('v');
      const first = firstId ? getFirstVideoDuration(firstId) : '';
      const parts = [nameBadge ? nameBadge.text : '清單'];
      if (countBadge) parts.push(`${countBadge.text.match(/\d[\d,]*/)[0]} 集`);
      if (first) parts.push(`首集 ${first}`);
      const moved = [countBadge, nameBadge].filter(Boolean).map((b) => b.host);
      return { kind: 'list', text: parts.join(' · '), moved };
    }
    return null;
  }

  function applyDurationLabels() {
    if (!settings.durationBeforeTitle) {
      document.querySelectorAll('.ytt-duration').forEach((el) => el.remove());
      document.querySelectorAll('.ytt-moved-badge').forEach((el) => el.classList.remove('ytt-moved-badge'));
      return;
    }
    // YouTube 會重複利用清單元素顯示不同影片，所以每次都要比對內容並更新
    for (const type of CARD_TYPES) {
      for (const card of document.querySelectorAll(type.card)) {
        const container = card.querySelector(type.meta);
        if (container) applyCardLabel(card, container, type.badges(card).filter((b) => b.text));
      }
    }
  }

  function applyCardLabel(card, container, badges) {
    let label = container.querySelector(':scope > .ytt-duration');
    const info = getCardLabel(card, badges);
    // 已經搬到標題前的縮圖標籤就隱藏，其餘維持原樣
    for (const { host } of badges) {
      const moved = !!info?.moved.includes(host);
      if (host.classList.contains('ytt-moved-badge') !== moved) {
        host.classList.toggle('ytt-moved-badge', moved);
      }
    }
    if (!info) {
      label?.remove();
      return;
    }
    if (!label) {
      label = document.createElement('span');
      container.prepend(label);
    }
    const cls = `ytt-duration ytt-duration--${info.kind}`;
    if (label.className !== cls) label.className = cls;
    if (label.textContent !== info.text) label.textContent = info.text;
  }

  // ---------- 剩餘時間 ----------

  function formatTime(sec) {
    sec = Math.max(0, Math.floor(sec));
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = String(sec % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
  }

  function updateRemaining() {
    const display = document.querySelector('#movie_player .ytp-time-display');
    let el = display?.querySelector('.ytt-remaining');
    const video = getVideo();
    if (!settings.showRemaining || !display || !video || !isFinite(video.duration)) {
      el?.remove();
      return;
    }
    if (!el) {
      el = document.createElement('span');
      el.className = 'ytt-remaining';
      const duration = display.querySelector('.ytp-time-duration');
      (duration?.parentElement ?? display).appendChild(el);
    }
    const left = (video.duration - video.currentTime) / (video.playbackRate || 1);
    const text = `（剩 ${formatTime(left)}）`;
    // 只在內容變動時寫入，避免觸發 MutationObserver 形成每幀重跑的迴圈
    if (el.textContent !== text) el.textContent = text;
  }

  // ---------- 截圖 ----------

  const CAMERA_ICON = '<svg viewBox="0 0 24 24"><path d="M9 3 7.2 5H4a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-3.2L15 3H9zm3 15a5 5 0 1 1 0-10 5 5 0 0 1 0 10zm0-2a3 3 0 1 0 0-6 3 3 0 0 0 0 6z"/></svg>';

  function takeScreenshot() {
    const video = getVideo();
    if (!video || !video.videoWidth) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d').drawImage(video, 0, 0);
    canvas.toBlob((blob) => {
      if (!blob) return;
      const title = (document.title.replace(/ - YouTube$/, '') || 'youtube')
        .replace(/[\\/:*?"<>|]/g, '_').slice(0, 80);
      const time = formatTime(video.currentTime).replace(/:/g, '-');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${title}_${time}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    }, 'image/png');
  }

  function applyScreenshotButton() {
    const controls = document.querySelector('#movie_player .ytp-right-controls');
    let btn = controls?.querySelector('.ytt-screenshot-btn');
    if (!settings.screenshotButton || !controls) {
      btn?.remove();
      return;
    }
    if (btn) return;
    btn = document.createElement('button');
    btn.className = 'ytp-button ytt-screenshot-btn';
    btn.title = '截圖目前畫面';
    btn.innerHTML = CAMERA_ICON;
    btn.addEventListener('click', takeScreenshot);
    controls.prepend(btn);
  }

  // ---------- 主流程 ----------

  function applyAll() {
    applyHideClasses();
    const video = getVideo();
    if (video) {
      bindVideo(video);
      if (video.playbackRate !== desiredRate) video.playbackRate = desiredRate;
    }
    applyAutoplay();
    applyDurationLabels();
    updateRemaining();
    applyScreenshotButton();
  }

  // YouTube 是單頁應用，換頁不會重新載入，改用 DOM 變化與導覽事件觸發
  let scheduled = false;
  function scheduleApply() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      applyAll();
    });
  }

  loadSettings().then(() => {
    applyHideClasses();
    document.addEventListener('yt-navigate-finish', scheduleApply);
    new MutationObserver(scheduleApply).observe(document.documentElement, {
      childList: true,
      subtree: true,
    });
    scheduleApply();
  });
})();
