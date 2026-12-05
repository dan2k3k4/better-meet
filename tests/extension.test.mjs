import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '..');
const BG_SRC = fs.readFileSync(path.join(ROOT, 'background.js'), 'utf8');
const CONTENT_SRC = fs.readFileSync(path.join(ROOT, 'content.js'), 'utf8');

function createBackgroundHarness({ hasNotifications = true, hasButtons = true, hasBadgeColor = true } = {}) {
  const listeners = {
    onMessage: [],
    onCommand: [],
    onActionClicked: [],
    onTabRemoved: [],
    onTabUpdated: [],
    onNotifClicked: [],
    onNotifButtonClicked: [],
  };
  const session = {};
  const calls = {
    badgeText: [],
    badgeColor: [],
    tabsSendMessage: [],
    tabsUpdate: [],
    windowsUpdate: [],
    notificationsCreate: [],
    notificationsClear: [],
  };
  const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

  const chrome = {
    storage: {
      session: {
        async get(key) {
          return { [key]: session[key] };
        },
        async set(obj) {
          Object.assign(session, clone(obj));
        },
      },
    },
    action: {
      setBadgeText(arg) {
        calls.badgeText.push(clone(arg));
      },
      ...(hasBadgeColor
        ? {
            setBadgeBackgroundColor(arg) {
              calls.badgeColor.push(clone(arg));
            },
          }
        : {}),
      onClicked: { addListener: (fn) => listeners.onActionClicked.push(fn) },
    },
    tabs: {
      sendMessage(tabId, msg) {
        calls.tabsSendMessage.push({ tabId, msg: clone(msg) });
        return Promise.resolve();
      },
      update(tabId, opts) {
        calls.tabsUpdate.push({ tabId, opts: clone(opts) });
      },
      onRemoved: { addListener: (fn) => listeners.onTabRemoved.push(fn) },
      onUpdated: { addListener: (fn) => listeners.onTabUpdated.push(fn) },
    },
    windows: {
      update(windowId, opts) {
        calls.windowsUpdate.push({ windowId, opts: clone(opts) });
      },
    },
    commands: {
      onCommand: { addListener: (fn) => listeners.onCommand.push(fn) },
    },
    runtime: {
      onMessage: { addListener: (fn) => listeners.onMessage.push(fn) },
    },
  };

  if (hasNotifications) {
    chrome.notifications = {
      create(id, opts) {
        calls.notificationsCreate.push({ id, opts: clone(opts) });
      },
      clear(id) {
        calls.notificationsClear.push(id);
      },
      onClicked: { addListener: (fn) => listeners.onNotifClicked.push(fn) },
      ...(hasButtons
        ? { onButtonClicked: { addListener: (fn) => listeners.onNotifButtonClicked.push(fn) } }
        : {}),
    };
  }

  vm.runInNewContext(BG_SRC, { chrome, Number, Boolean });
  return { chrome, listeners, calls, session };
}

function sendMessageToBg(listeners, msg, sender = { tab: { id: 42, windowId: 7 } }) {
  let response;
  for (const fn of listeners.onMessage) {
    fn(msg, sender, (res) => {
      response = res === undefined ? undefined : JSON.parse(JSON.stringify(res));
    });
  }
  return response;
}

test('Chrome background: creates hotmic notification with Mute button and handles click/mute', async () => {
  const { listeners, calls } = createBackgroundHarness({ hasNotifications: true, hasButtons: true });

  const caps = sendMessageToBg(listeners, { type: 'capabilities' });
  assert.deepEqual(caps, { notifications: true });

  const res = sendMessageToBg(listeners, { type: 'hotmic' });
  assert.deepEqual(res, { handled: true });
  assert.equal(calls.notificationsCreate.length, 1);
  assert.equal(calls.notificationsCreate[0].id, 'hotmic:42:7');
  assert.deepEqual(calls.notificationsCreate[0].opts.buttons, [{ title: 'Mute' }]);

  listeners.onNotifButtonClicked[0]('hotmic:42:7');
  assert.deepEqual(calls.tabsSendMessage, [{ tabId: 42, msg: { type: 'mic-mute' } }]);
  assert.deepEqual(calls.notificationsClear, ['hotmic:42:7']);
});

test('Firefox background: creates notifications WITHOUT unsupported buttons field', () => {
  const { listeners, calls } = createBackgroundHarness({ hasNotifications: true, hasButtons: false });

  assert.equal(listeners.onNotifButtonClicked.length, 0);
  const res = sendMessageToBg(listeners, { type: 'hotmic' });
  assert.deepEqual(res, { handled: true });
  assert.equal(calls.notificationsCreate.length, 1);
  assert.equal('buttons' in calls.notificationsCreate[0].opts, false);

  listeners.onNotifClicked[0]('hotmic:42:7');
  assert.deepEqual(calls.windowsUpdate, [{ windowId: 7, opts: { focused: true } }]);
  assert.deepEqual(calls.tabsUpdate, [{ tabId: 42, opts: { active: true } }]);
});

test('Safari background: loads cleanly without chrome.notifications or setBadgeBackgroundColor', async () => {
  const { listeners, calls } = createBackgroundHarness({
    hasNotifications: false,
    hasButtons: false,
    hasBadgeColor: false,
  });

  const caps = sendMessageToBg(listeners, { type: 'capabilities' });
  assert.deepEqual(caps, { notifications: false });

  // Mic badge update still works without setBadgeBackgroundColor
  sendMessageToBg(listeners, { type: 'mic', state: 'live' });
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(calls.badgeText, [{ text: 'ON' }]);

  // Notification request signals fallback to content.js
  const res = sendMessageToBg(listeners, { type: 'waiting', text: 'Alex wants to join' });
  assert.deepEqual(res, { handled: false });
});

test('Safari content.js: falls back to Web Notification API when background cannot notify', () => {
  const createdNotifications = [];
  let permissionRequests = 0;
  let focused = false;
  let micClicks = 0;

  const docListeners = {};
  const micBtn = {
    getAttribute(attr) {
      if (attr === 'aria-label') return 'Turn off microphone';
      if (attr === 'data-is-muted') return 'false';
      return null;
    },
    click() {
      micClicks += 1;
    },
  };

  let intervalFn = null;
  let observerFn = null;
  const document = {
    hidden: false,
    title: 'Meet - abc-defg-hij',
    body: {},
    hasFocus: () => false,
    querySelector: (sel) => (sel.includes('Leave call') ? {} : null),
    querySelectorAll: (sel) => (sel === '[data-is-muted]' ? [micBtn] : []),
    createTreeWalker: () => ({ nextNode: () => false }),
    addEventListener(type, fn) {
      (docListeners[type] ||= []).push(fn);
    },
  };

  class MockNotification {
    static permission = 'default';
    static requestPermission() {
      permissionRequests += 1;
      MockNotification.permission = 'granted';
      return Promise.resolve('granted');
    }
    constructor(title, opts) {
      this.title = title;
      this.opts = opts;
      this.onclick = null;
      this.closed = false;
      createdNotifications.push(this);
    }
    close() {
      this.closed = true;
    }
  }

  class MockMutationObserver {
    constructor(fn) {
      observerFn = fn;
    }
    observe() {}
  }

  const chrome = {
    runtime: {
      onMessage: { addListener() {} },
      getURL: (p) => `safari-web-extension://test/${p}`,
      sendMessage(msg, cb) {
        if (msg.type === 'capabilities') cb?.({ notifications: false });
        else if (msg.type === 'hotmic' || msg.type === 'waiting') cb?.({ handled: false });
      },
    },
    storage: {
      sync: {
        get(defaults, cb) {
          cb({ ...defaults });
        },
      },
    },
  };

  vm.runInNewContext(CONTENT_SRC, {
    chrome,
    document,
    location: { pathname: '/abc-defg-hij' },
    window: { focus: () => { focused = true; } },
    Notification: MockNotification,
    MutationObserver: MockMutationObserver,
    NodeFilter: { SHOW_TEXT: 4 },
    setInterval: (fn) => {
      intervalFn = fn;
    },
    Date,
  });

  // Clicking in Meet requests Notification permission once (Safari user-gesture requirement)
  assert.ok(docListeners.click?.length >= 1, 'should attach click listener for Safari Notification permission');
  docListeners.click[0]();
  assert.equal(permissionRequests, 1);

  // Tick once so content.js detects mic === 'live'
  intervalFn();

  // Trigger hot-mic notification when leaving tab
  document.hidden = true;
  docListeners.visibilitychange[0]();
  assert.equal(createdNotifications.length, 1);
  assert.equal(createdNotifications[0].title, 'Your mic is on in Meet');

  // Clicking hot-mic Web Notification mutes and focuses Meet
  createdNotifications[0].onclick();
  assert.equal(micClicks, 1);
  assert.equal(focused, true);
  assert.equal(createdNotifications[0].closed, true);

  // Trigger waiting notification
  focused = false;
  observerFn([{ addedNodes: [{ textContent: 'Jane Doe wants to join this call' }] }]);
  assert.equal(createdNotifications.length, 2);
  assert.equal(createdNotifications[1].title, 'Someone is waiting to join');
  createdNotifications[1].onclick();
  assert.equal(focused, true);
});

test('Packaging: dist manifests and zips match Chrome, Firefox, and Safari store requirements', () => {
  const distDir = path.join(ROOT, 'dist');
  for (const browser of ['chrome', 'firefox', 'safari']) {
    const zipPath = path.join(distDir, `better-meet-${browser}.zip`);
    assert.ok(fs.existsSync(zipPath), `Expected ${zipPath} to exist (run make all)`);
    const listing = execFileSync('unzip', ['-Z1', zipPath], { encoding: 'utf8' }).trim().split('\n');
    assert.ok(listing.includes('manifest.json'), `${browser} zip must include manifest.json`);
    assert.ok(listing.includes('background.js'), `${browser} zip must include background.js`);
    assert.ok(listing.includes('content.js'), `${browser} zip must include content.js`);
    assert.ok(listing.includes('options.html'), `${browser} zip must include options.html`);
    assert.ok(listing.includes('options.js'), `${browser} zip must include options.js`);
    assert.ok(listing.includes('icon.png'), `${browser} zip must include icon.png`);
    assert.ok(
      !listing.some((f) => f.startsWith('safari/') || f.startsWith('tests/')),
      `${browser} zip must not contain repo scaffolding`
    );
  }

  const readZipManifest = (browser) =>
    JSON.parse(
      execFileSync('unzip', ['-p', path.join(distDir, `better-meet-${browser}.zip`), 'manifest.json'], {
        encoding: 'utf8',
      })
    );

  const chromeManifest = readZipManifest('chrome');
  assert.equal(chromeManifest.background.service_worker, 'background.js');
  assert.equal(chromeManifest.background.scripts, undefined);
  assert.equal(chromeManifest.browser_specific_settings, undefined);
  assert.ok(chromeManifest.permissions.includes('notifications'));
  assert.ok(chromeManifest.description.length <= 132);

  const firefoxManifest = readZipManifest('firefox');
  assert.deepEqual(firefoxManifest.background.scripts, ['background.js']);
  assert.equal(firefoxManifest.background.service_worker, undefined);
  assert.equal(firefoxManifest.browser_specific_settings.gecko.id, 'better-meet@dan2k3k4.github.io');
  assert.equal(firefoxManifest.browser_specific_settings.gecko.strict_min_version, '140.0');
  assert.deepEqual(firefoxManifest.browser_specific_settings.gecko.data_collection_permissions, {
    required: ['none'],
  });
  assert.ok(firefoxManifest.permissions.includes('notifications'));

  const safariManifest = readZipManifest('safari');
  assert.equal(safariManifest.background.service_worker, 'background.js');
  assert.equal(safariManifest.browser_specific_settings, undefined);
  assert.equal(safariManifest.permissions.includes('notifications'), false);
  assert.ok(safariManifest.permissions.includes('storage'));
  assert.ok(safariManifest.icons['512'], 'Safari manifest should provide high-res 512px icon');
});
