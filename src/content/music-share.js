(() => {
  const BAR = 'ytmusic-player-bar';
  const MENU = '.middle-controls .middle-controls-buttons > ytmusic-menu-renderer';
  const BUTTON = '.ytt-music-share';
  const SVG_NS = 'http://www.w3.org/2000/svg';

  function shareEndpoint(menu) {
    for (const entry of menu?.data?.items ?? []) {
      const endpoint = entry.menuNavigationItemRenderer?.navigationEndpoint;
      if (endpoint?.shareEntityEndpoint) return endpoint;
    }
  }

  function makeIcon() {
    const icon = document.createElementNS(SVG_NS, 'svg');
    icon.setAttribute('viewBox', '0 0 24 24');
    icon.setAttribute('width', '20');
    icon.setAttribute('height', '20');
    icon.setAttribute('fill', 'none');
    icon.setAttribute('stroke', 'currentColor');
    icon.setAttribute('stroke-width', '1.75');
    icon.setAttribute('aria-hidden', 'true');

    const links = document.createElementNS(SVG_NS, 'path');
    links.setAttribute('d', 'm8.6 10.5 6.8-4m-6.8 7 6.8 4');
    icon.append(links);
    for (const [x, y] of [[6, 12], [18, 5], [18, 19]]) {
      const circle = document.createElementNS(SVG_NS, 'circle');
      circle.setAttribute('cx', x);
      circle.setAttribute('cy', y);
      circle.setAttribute('r', '3');
      icon.append(circle);
    }
    return icon;
  }

  function makeButton(bar) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = BUTTON.slice(1);
    button.title = '分享';
    button.setAttribute('aria-label', '分享');
    button.setAttribute('aria-haspopup', 'dialog');
    button.append(makeIcon());
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      const menu = bar.querySelector(MENU);
      const endpoint = shareEndpoint(menu);
      if (!endpoint) return;

      // 使用原生選單的分享指令，讓網站自行開啟分享視窗及選取目前歌曲。
      menu.dispatchEvent(new CustomEvent('yt-action', {
        bubbles: true,
        composed: true,
        detail: { actionName: 'yt-service-request', optionalAction: false, args: [menu, endpoint], returnValue: [] },
      }));
    });
    return button;
  }

  function reconcile() {
    for (const bar of document.querySelectorAll(BAR)) {
      const menu = bar.querySelector(MENU);
      const button = bar.querySelector(BUTTON);
      if (!shareEndpoint(menu)) {
        button?.remove();
      } else if (button?.nextElementSibling !== menu) {
        menu.before(button ?? makeButton(bar));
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
