// 音量透過播放器列原有的更新路徑變更，讓網站同步滑桿、靜音狀態及音量偏好。
document.addEventListener('ytt-music-set-volume', (event) => {
  if (!event.target.matches?.('ytmusic-player-bar #right-controls > #volume-slider')) return;
  const value = event.detail;
  if (Number.isInteger(value) && value >= 0 && value <= 100) {
    event.target.closest('ytmusic-player-bar').updateVolume?.(value);
  }
});
