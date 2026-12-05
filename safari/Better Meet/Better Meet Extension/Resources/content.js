// ponytail: Meet has no API, so this scrapes its DOM. Text/aria matches are English-only;
// when Meet changes its UI, fix the selectors in this file first.
const DEFAULTS = { muteMic: true, muteCam: true, notifyWaiting: true, timer: true, hotMic: true };
const TITLE_PREFIX = /^\d+:\d\d:\d\d · /;

// Meet's mic/camera toggles, both on the join page and in the call.
const findToggle = (re) => [...document.querySelectorAll('[data-is-muted]')]
  .find((el) => re.test(el.getAttribute('aria-label') || ''));
const isMuted = (btn) => btn.getAttribute('data-is-muted') === 'true';

// From background.js: toolbar click, keyboard shortcut, or "Mute" on the hot-mic notification.
chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type !== 'mic-toggle' && msg.type !== 'mic-mute') return;
  const btn = findToggle(/microphone/i);
  if (btn && !(msg.type === 'mic-mute' && isMuted(btn))) btn.click();
});

chrome.storage.sync.get(DEFAULTS, (opts) => {
  const muted = { mic: !opts.muteMic, cam: !opts.muteCam }; // true = already handled
  let joinedAt = null;
  let badge = null;
  let lastNotified = 0;
  let mic; // 'live' | 'muted' | null (not in a call), as last reported to background.js

  const inCall = () =>
    !!document.querySelector('[aria-label="Leave call"], [jsname="CQylAd"]');

  // Mute once on the "join this call?" page; never re-mute after the user unmutes.
  function muteBeforeJoin() {
    for (const [key, re] of [['mic', /microphone/i], ['cam', /camera/i]]) {
      if (muted[key]) continue;
      const btn = findToggle(re);
      if (!btn) continue;
      if (!isMuted(btn)) btn.click();
      muted[key] = true;
    }
  }

  const hms = (ms) => {
    const s = Math.floor(ms / 1000);
    return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  };

  function updateTimer() {
    const base = document.title.replace(TITLE_PREFIX, '');
    if (!joinedAt) {
      if (document.title !== base) document.title = base;
      badge?.remove();
      badge = null;
      return;
    }
    const t = hms(Date.now() - joinedAt);
    document.title = `${t} · ${base}`;
    if (!badge?.isConnected) {
      // ponytail: anchor on the meeting code text in Meet's bottom-left bar (locale-proof).
      // If not found, only the window title shows the timer.
      const code = location.pathname.slice(1);
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let anchor = null;
      while (code && !anchor && walker.nextNode()) {
        const el = walker.currentNode.parentElement;
        if (walker.currentNode.nodeValue.trim() === code && el.getClientRects().length) anchor = el;
      }
      if (anchor) {
        badge = document.createElement('span');
        badge.dataset.betterMeet = 'timer';
        badge.style.marginLeft = '8px';
        anchor.after(badge);
      }
    }
    if (badge) badge.textContent = `· ${t}`;
  }

  setInterval(() => {
    const now = inCall();
    if (now && !joinedAt) joinedAt = Date.now();
    if (!now) joinedAt = null; // leave/rejoin restarts from 0
    if (!now) muteBeforeJoin();
    if (opts.timer) updateTimer();
    const btn = now && findToggle(/microphone/i);
    const state = btn ? (isMuted(btn) ? 'muted' : 'live') : null;
    if (state !== mic) chrome.runtime.sendMessage({ type: 'mic', state: (mic = state) });
  }, 500);

  function showWebNotification(type, text) {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    const isHotMic = type === 'hotmic';
    const title = isHotMic ? 'Your mic is on in Meet' : 'Someone is waiting to join';
    const body = isHotMic
      ? 'You left the Meet tab with your microphone on. Click to mute.'
      : text || 'Open Meet to admit them.';
    const n = new Notification(title, { body, icon: chrome.runtime.getURL?.('icon.png') });
    n.onclick = () => {
      if (isHotMic) {
        const btn = findToggle(/microphone/i);
        if (btn && !isMuted(btn)) btn.click();
      }
      window.focus();
      n.close();
    };
  }

  function notify(type, text) {
    chrome.runtime.sendMessage(text ? { type, text } : { type }, (res) => {
      void chrome.runtime.lastError;
      if (res && !res.handled) showWebNotification(type, text);
    });
  }

  // Safari lacks chrome.notifications; request Web Notification permission on first user click in Meet.
  if ((opts.hotMic || opts.notifyWaiting) && typeof Notification !== 'undefined' && Notification.permission === 'default') {
    chrome.runtime.sendMessage({ type: 'capabilities' }, (res) => {
      void chrome.runtime.lastError;
      if (res && !res.notifications) {
        document.addEventListener('click', () => void Notification.requestPermission(), { once: true });
      }
    });
  }

  if (opts.hotMic) {
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && mic === 'live') notify('hotmic');
    });
  }

  if (opts.notifyWaiting) {
    new MutationObserver((records) => {
      if (document.hasFocus() || Date.now() - lastNotified < 15000) return;
      for (const r of records) for (const n of r.addedNodes) {
        const text = n.textContent || '';
        if (/wants? to join/i.test(text)) {
          lastNotified = Date.now();
          notify('waiting', text.trim().slice(0, 120));
          return;
        }
      }
    }).observe(document.body, { childList: true, subtree: true });
  }
});
