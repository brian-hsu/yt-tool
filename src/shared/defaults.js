// 共用的預設設定。content script 與 popup 都會載入這個檔案。
// 設定存在 chrome.storage.sync；最後使用的播放速度存在 chrome.storage.local。
const YTT_DEFAULTS = Object.freeze({
  // 播放速度
  speedKeys: true,       // 啟用 [ ] \ 快捷鍵
  speedStep: 0.1,        // 每次調整的級距
  rememberSpeed: true,   // 換影片時沿用上次的速度（每個網域分開記）
  speedAllSites: true,   // 速度功能也套用到 YouTube 以外的網站
  speedBadge: true,      // 影片左上角常駐顯示目前速度（滑鼠移上去可按 − + ↺）

  // YouTube Music 音量
  musicVolumePercent: true,
  musicVolumeStep: 1,

  // 隱藏干擾元素
  hideShorts: false,
  hideHomeFeed: false,
  hideRelated: false,
  hideComments: false,
  hideEndCards: false,

  // 播放行為
  disableAutoplay: false,

  // 影片清單
  durationBeforeTitle: true, // 把縮圖右下角的影片長度放到標題區塊開頭

  // 影片工具
  showRemaining: true,
  screenshotButton: true,
});

const YTT_SPEED_MIN = 0.1;
const YTT_SPEED_MAX = 16;
