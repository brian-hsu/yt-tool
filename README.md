# YT Tool

優化 YouTube 使用體驗的 Chrome 擴充功能（Manifest V3，純 JS，不需要建置）。

## 功能

| 類別 | 功能 |
| --- | --- |
| 播放速度 | `]` 加速、`[` 減速、`\` 還原 1x；級距可設 0.05～0.5；上限 16x；換影片沿用上次速度 |
| 隱藏 | Shorts、首頁推薦、觀看頁右側推薦、留言區、片尾畫面卡片（各自開關） |
| 影片清單 | 縮圖右下角的長度搬到標題前並依長短上色（3 分鐘內綠、3～20 分鐘琥珀、超過 20 分鐘紫）；播放清單顯示「清單 · 113 集 · 首集 1:27:20」（藍）；直播顯示「直播」（紅）；原縮圖標籤隱藏 |
| 播放 | 停用自動播放下一部 |
| 工具 | 時間列顯示依目前速度換算的剩餘時間、播放器上的截圖按鈕（存成 PNG） |

設定在點擊工具列圖示後的彈出視窗中切換，會即時套用並透過 `chrome.storage.sync` 同步。

## 安裝（開發模式）

1. 開啟 `chrome://extensions`
2. 右上角開啟「開發人員模式」
3. 點「載入未封裝項目」，選擇本資料夾
4. 修改程式後，在擴充功能頁按重新整理圖示，再重新整理 YouTube 分頁

## 結構

```
manifest.json
src/shared/defaults.js     預設設定（content script 與 popup 共用）
src/content/content.js     注入 YouTube 的主要邏輯
src/content/content.css    隱藏元素的選擇器與注入元件樣式
src/popup/                 工具列彈出視窗
```

YouTube 改版時，隱藏功能的選擇器最可能失效，集中在 `src/content/content.css` 維護。

## 隱私

擴充功能只在 `www.youtube.com` 上執行，不會把資料送到其他網站。播放清單「首集」長度是向 YouTube 自己的 `/youtubei/v1/player` 查詢（同源請求，每個清單只查一次）；這是 YouTube 的內部介面，改版時可能失效，失效時只是不顯示首集長度。

## 授權

[MIT](LICENSE)
