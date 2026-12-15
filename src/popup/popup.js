// 讀取設定填入表單，任何變更立即寫回 chrome.storage.sync（content script 會即時套用）。
(async () => {
  const settings = await chrome.storage.sync.get(YTT_DEFAULTS);

  for (const el of document.querySelectorAll('[data-key]')) {
    const key = el.dataset.key;
    if (el.type === 'checkbox') {
      el.checked = !!settings[key];
      el.addEventListener('change', () => chrome.storage.sync.set({ [key]: el.checked }));
    } else {
      el.value = String(settings[key]);
      el.addEventListener('change', () => chrome.storage.sync.set({ [key]: Number(el.value) }));
    }
  }
})();
