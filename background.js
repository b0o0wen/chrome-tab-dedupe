import { buildDedupePlan, DEFAULT_OPTIONS } from './core.js';

const BADGE_COLOR = '#f97316';
let refreshTimer = null;

async function readSettings() {
  try {
    const { settings } = await chrome.storage.local.get('settings');
    return { ...DEFAULT_OPTIONS, ...(settings || {}) };
  } catch (error) {
    console.error('读取设置失败', error);
    return { ...DEFAULT_OPTIONS };
  }
}

async function refreshBadge() {
  try {
    const [tabs, settings] = await Promise.all([chrome.tabs.query({}), readSettings()]);
    const plan = buildDedupePlan(tabs, { ...settings, scope: 'all' });
    const count = plan.totalClosable;

    await chrome.action.setBadgeBackgroundColor({ color: BADGE_COLOR });
    await chrome.action.setBadgeText({
      text: count > 0 ? (count > 99 ? '99+' : String(count)) : '',
    });
    await chrome.action.setTitle({
      title: count > 0 ? `标签页去重：${count} 个重复标签页可清理` : '标签页去重',
    });
  } catch (error) {
    console.error('刷新徽标失败', error);
  }
}

function scheduleRefresh() {
  if (refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    refreshTimer = null;
    refreshBadge();
  }, 150);
}

const TAB_EVENTS = [
  chrome.tabs.onCreated,
  chrome.tabs.onRemoved,
  chrome.tabs.onUpdated,
  chrome.tabs.onActivated,
  chrome.tabs.onAttached,
  chrome.tabs.onDetached,
  chrome.tabs.onMoved,
  chrome.tabs.onReplaced,
];

for (const event of TAB_EVENTS) {
  if (event && typeof event.addListener === 'function') {
    event.addListener(scheduleRefresh);
  }
}

chrome.runtime.onInstalled.addListener(scheduleRefresh);
chrome.runtime.onStartup.addListener(scheduleRefresh);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.settings) scheduleRefresh();
});
chrome.runtime.onMessage.addListener((message) => {
  if (message && message.type === 'refresh-badge') scheduleRefresh();
});
