(() => {
  const BAR = 'ytmusic-player-bar';
  const WIDGET = '.ytt-music-volume';
  const mounted = new Map();
  let step = YTT_DEFAULTS.musicVolumeStep;
  const clampVolume = (value) => Math.max(0, Math.min(100, value));

  function button(text, label) {
    const el = document.createElement('button');
    el.type = 'button';
    el.textContent = text;
    if (label) el.setAttribute('aria-label', label);
    return el;
  }

  function mount(slider, speaker) {
    const widget = document.createElement('div');
    widget.className = WIDGET.slice(1);
    const trigger = button('');
    const panel = document.createElement('div');
    panel.className = 'ytt-music-volume-panel';
    panel.popover = 'auto';
    panel.setAttribute('role', 'group');
    panel.setAttribute('aria-label', '音量調整');
    trigger.popoverTargetElement = panel;
    trigger.title = '點擊開啟音量調整，滾輪向上提高、向下降低';

    const range = document.createElement('input');
    range.type = 'range';
    range.min = '0';
    range.max = '100';
    range.setAttribute('aria-label', '音量百分比');
    range.autofocus = true;

    const down = button('−');
    const up = button('+');
    const fine = document.createElement('div');
    fine.className = 'ytt-music-volume-fine';
    fine.append(down, range, up);

    const presets = document.createElement('div');
    presets.className = 'ytt-music-volume-presets';
    for (const value of [10, 25, 50]) {
      const preset = button(`${value}%`, `將音量設為 ${value}%`);
      preset.addEventListener('click', () => setVolume(value));
      presets.append(preset);
    }
    panel.append(fine, presets);

    const feedback = document.createElement('div');
    feedback.className = 'ytt-music-volume-feedback';
    feedback.popover = 'manual';
    feedback.setAttribute('aria-hidden', 'true');
    const feedbackVolume = document.createElement('strong');
    const feedbackChange = document.createElement('span');
    feedback.append(feedbackVolume, feedbackChange);
    widget.append(trigger, panel, feedback);
    widget.addEventListener('click', (event) => event.stopPropagation());
    panel.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') event.stopPropagation();
    });

    const getVolume = () => Number(slider.getAttribute('aria-valuenow'));
    function setVolume(value) {
      slider.dispatchEvent(new CustomEvent('ytt-music-set-volume', {
        bubbles: true,
        detail: clampVolume(value),
      }));
    }

    let wheelFrom;
    let feedbackTimer;

    function clearFeedback() {
      clearTimeout(feedbackTimer);
      wheelFrom = undefined;
      if (feedback.matches(':popover-open')) feedback.hidePopover();
    }

    function showFeedback(value, change) {
      feedbackVolume.textContent = `${value}%`;
      feedbackChange.dataset.direction = change > 0 ? 'up' : change < 0 ? 'down' : 'limit';
      feedbackChange.textContent = change > 0 ? `+${change}` :
        change < 0 ? `−${-change}` : value === 100 ? '上限' : '下限';
      if (!feedback.matches(':popover-open')) {
        feedback.showPopover({ source: panel.matches(':popover-open') ? panel : trigger });
      }
    }

    function render() {
      const value = getVolume();
      const text = `${value}%`;
      if (trigger.textContent !== text) {
        trigger.textContent = text;
        trigger.setAttribute('aria-label', `音量 ${text}，開啟音量調整`);
      }
      if (range.valueAsNumber !== value) range.valueAsNumber = value;
      if (wheelFrom !== undefined && value !== wheelFrom) {
        const change = value - wheelFrom;
        wheelFrom = undefined;
        showFeedback(value, change);
      }
    }

    function renderStep() {
      down.setAttribute('aria-label', `降低音量 ${step} 個百分點`);
      up.setAttribute('aria-label', `提高音量 ${step} 個百分點`);
    }

    range.addEventListener('input', () => setVolume(range.valueAsNumber));
    down.addEventListener('click', () => setVolume(getVolume() - step));
    up.addEventListener('click', () => setVolume(getVolume() + step));
    panel.addEventListener('beforetoggle', clearFeedback);
    trigger.addEventListener('wheel', (event) => {
      if (event.ctrlKey || !event.deltaY) return;
      event.preventDefault();
      event.stopPropagation();
      clearTimeout(feedbackTimer);
      feedbackTimer = setTimeout(clearFeedback, 1400);

      const previous = getVolume();
      const next = clampVolume(previous - Math.sign(event.deltaY) * step);
      if (next === previous) {
        wheelFrom = undefined;
        showFeedback(previous, 0);
      } else {
        wheelFrom = previous;
        setVolume(next);
      }
    }, { passive: false });
    const observer = new MutationObserver(render);
    observer.observe(slider, { attributeFilter: ['aria-valuenow'] });
    render();
    renderStep();
    speaker.after(widget);
    return { widget, slider, speaker, observer, renderStep, clearFeedback };
  }

  function unmount(bar, entry) {
    entry.observer.disconnect();
    entry.clearFeedback();
    entry.widget.remove();
    mounted.delete(bar);
  }

  function reconcile() {
    for (const [bar, entry] of mounted) {
      if (!bar.contains(entry.slider) || !bar.contains(entry.speaker) ||
          !bar.isConnected || entry.speaker.nextElementSibling !== entry.widget) {
        unmount(bar, entry);
      }
    }
    for (const bar of document.querySelectorAll(BAR)) {
      if (mounted.has(bar)) continue;
      const slider = bar.querySelector('#right-controls > #volume-slider');
      const speaker = bar.querySelector('#right-controls .right-controls-buttons > yt-icon-button.volume');
      if (slider?.hasAttribute('aria-valuenow') && speaker) mounted.set(bar, mount(slider, speaker));
    }
  }

  function containsBar(nodes) {
    for (const node of nodes) {
      if (node.nodeType === Node.ELEMENT_NODE && (node.matches(BAR) || node.querySelector(BAR))) return true;
    }
    return false;
  }

  const lifecycle = new MutationObserver((records) => {
    for (const { type, target, addedNodes, removedNodes } of records) {
      if (type === 'attributes') {
        if (target.matches(`${BAR} #volume-slider`) && !mounted.has(target.closest(BAR))) {
          return reconcile();
        }
      } else if (!target.closest?.(WIDGET) && (target.closest?.(BAR) ||
          containsBar(addedNodes) || containsBar(removedNodes))) {
        return reconcile();
      }
    }
  });

  function apply(enabled, nextStep) {
    if (nextStep !== undefined && nextStep !== step) {
      step = nextStep;
      for (const entry of mounted.values()) entry.renderStep();
    }
    if (enabled === undefined) return;
    if (enabled) {
      lifecycle.observe(document, { childList: true, subtree: true, attributeFilter: ['aria-valuenow'] });
      reconcile();
    } else {
      lifecycle.disconnect();
      for (const [bar, entry] of mounted) unmount(bar, entry);
    }
  }

  chrome.storage.sync.get({
    musicVolumePercent: YTT_DEFAULTS.musicVolumePercent,
    musicVolumeStep: YTT_DEFAULTS.musicVolumeStep,
  }).then(({ musicVolumePercent, musicVolumeStep }) => apply(musicVolumePercent, musicVolumeStep));
  chrome.storage.onChanged.addListener(({ musicVolumePercent, musicVolumeStep }, area) => {
    if (area === 'sync') apply(
      musicVolumePercent && (musicVolumePercent.newValue ?? YTT_DEFAULTS.musicVolumePercent),
      musicVolumeStep && (musicVolumeStep.newValue ?? YTT_DEFAULTS.musicVolumeStep),
    );
  });
})();
