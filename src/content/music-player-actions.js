(() => {
  const BAR = 'ytmusic-player-bar';
  const MENU = '.middle-controls .middle-controls-buttons > ytmusic-menu-renderer';
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const SAVE_ENDPOINT = 'addToPlaylistEndpoint';
  const ACTIONS = [
    {
      className: 'ytt-music-save',
      label: '儲存至播放清單',
      key: SAVE_ENDPOINT,
      path: 'M3 6h16M3 11h16M3 16h9m2 2h8m-4-4v8',
    },
    {
      className: 'ytt-music-share',
      label: '分享',
      key: 'shareEntityEndpoint',
      path: 'M9 12a3 3 0 1 1 -6 0 3 3 0 1 1 6 0M21 5a3 3 0 1 1 -6 0 3 3 0 1 1 6 0M21 19a3 3 0 1 1 -6 0 3 3 0 1 1 6 0M8.6 10.5l6.8-4m-6.8 7 6.8 4',
    },
  ];

  function getEndpoint(menu, key) {
    for (const entry of menu?.data?.items ?? []) {
      const endpoint = entry.menuNavigationItemRenderer?.navigationEndpoint;
      if (endpoint?.[key]) return endpoint;
    }
  }

  function dispatchAction(menu, actionName, ...args) {
    const detail = { actionName, optionalAction: false, args, returnValue: [] };
    menu.dispatchEvent(new CustomEvent('yt-action', { bubbles: true, composed: true, detail }));
    return detail.returnValue[0];
  }

  function makeIcon(path) {
    const icon = document.createElementNS(SVG_NS, 'svg');
    icon.setAttribute('viewBox', '0 0 24 24');
    icon.setAttribute('width', '20');
    icon.setAttribute('height', '20');
    icon.setAttribute('fill', 'none');
    icon.setAttribute('stroke', 'currentColor');
    icon.setAttribute('stroke-width', '1.75');
    icon.setAttribute('aria-hidden', 'true');

    const shape = document.createElementNS(SVG_NS, 'path');
    shape.setAttribute('d', path);
    icon.append(shape);
    return icon;
  }

  async function openPlaylistDialog(menu, endpoint, request) {
    const { data } = await request.ajaxPromise;
    const item = data?.contents?.find((content) => content.addToPlaylistRenderer);
    if (!item || !menu.isConnected || getEndpoint(menu, SAVE_ENDPOINT) !== endpoint) return;

    // 分享的回應會自行開啟視窗；儲存的回應只提供原生視窗的內容。
    dispatchAction(menu, 'yt-open-popup-action', {
      openPopupAction: { popupType: 'DIALOG', popup: { addToPlaylistRenderer: item.addToPlaylistRenderer } },
    }, menu);
  }

  function makeButton(bar, { className, label, key, path }) {
    const button = document.createElement('button');
    button.type = 'button';
    button.classList.add('ytt-music-player-action', className);
    button.title = label;
    button.setAttribute('aria-label', label);
    button.setAttribute('aria-haspopup', 'dialog');
    button.append(makeIcon(path));
    button.addEventListener('click', async (event) => {
      event.stopPropagation();
      if (button.hasAttribute('aria-busy')) return;
      const menu = bar.querySelector(MENU);
      const endpoint = getEndpoint(menu, key);
      if (!endpoint) return;

      const request = dispatchAction(menu, 'yt-service-request', menu, endpoint);
      if (key !== SAVE_ENDPOINT || !request) return;

      button.setAttribute('aria-busy', 'true');
      try {
        await openPlaylistDialog(menu, endpoint, request);
      } catch (error) {
        console.warn('YT Tool：無法開啟儲存至播放清單視窗', error);
      } finally {
        button.removeAttribute('aria-busy');
      }
    });
    return button;
  }

  function reconcile() {
    for (const bar of document.querySelectorAll(BAR)) {
      const menu = bar.querySelector(MENU);
      let anchor = menu;
      for (let i = ACTIONS.length - 1; i >= 0; i--) {
        const action = ACTIONS[i];
        let button = bar.querySelector(`.${action.className}`);
        if (!getEndpoint(menu, action.key)) {
          button?.remove();
          continue;
        }
        button ??= makeButton(bar, action);
        if (button.nextElementSibling !== anchor) anchor.before(button);
        anchor = button;
      }
    }
  }

  function containsBar(nodes) {
    for (const node of nodes) {
      if (node.nodeType === Node.ELEMENT_NODE && (node.matches(BAR) || node.querySelector(BAR))) return true;
    }
    return false;
  }

  new MutationObserver((records) => {
    for (const { target, addedNodes } of records) {
      if (target.closest?.(BAR) || containsBar(addedNodes)) return reconcile();
    }
  }).observe(document, { subtree: true, childList: true });
  document.addEventListener('DOMContentLoaded', reconcile, { once: true });
  document.addEventListener('yt-navigate-finish', reconcile);
  document.addEventListener('loadedmetadata', (event) => {
    if (event.target.matches?.('video.html5-main-video')) reconcile();
  }, true);
  reconcile();
})();
