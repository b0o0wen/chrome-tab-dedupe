import {
  DEFAULT_OPTIONS,
  analyzePrefixes,
  buildDedupePlan,
  groupTabsByTitleId,
  normalizePrefixes,
  planBrowserGroups,
  planGroupClose,
  planMoveUngroupedToEnd,
} from './core.js';

const state = {
  settings: { ...DEFAULT_OPTIONS },
  tabs: [],
  windows: [],
  currentWindowId: null,
  keeperOverrides: new Map(), // url -> tabId
  plan: null,
  titlePlan: null,
  invalidPrefixes: [],
};

const els = {
  rescan: document.getElementById('rescan'),
  viewButtons: Array.from(document.querySelectorAll('.view-btn')),
  scopeButtons: Array.from(document.querySelectorAll('.scope-btn')),
  prefixRow: document.getElementById('prefixRow'),
  prefixInput: document.getElementById('prefixInput'),
  prefixHint: document.getElementById('prefixHint'),
  protectPinned: document.getElementById('protectPinned'),
  preferActive: document.getElementById('preferActive'),
  summary: document.getElementById('summary'),
  groups: document.getElementById('groups'),
  footerBar: document.getElementById('footerBar'),
  dedupeAll: document.getElementById('dedupeAll'),
  toast: document.getElementById('toast'),
};

let toastTimer = null;
let saveTimer = null;

function scheduleSave() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    saveSettings();
  }, 200);
}

function showToast(message, isError = false) {
  els.toast.textContent = message;
  els.toast.classList.toggle('is-error', isError);
  els.toast.classList.add('is-visible');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.classList.remove('is-visible');
  }, 2200);
}

function renderPrefixHint() {
  const invalid = state.invalidPrefixes || [];
  if (invalid.length > 0) {
    els.prefixHint.textContent = `已忽略：${invalid.join('、')}（前缀需为 4 位字母）`;
    els.prefixHint.classList.add('is-error');
  } else {
    els.prefixHint.textContent = '仅支持 4 位字母，多个前缀用逗号分隔';
    els.prefixHint.classList.remove('is-error');
  }
}

function syncControls() {
  for (const btn of els.viewButtons) {
    btn.classList.toggle('is-active', btn.dataset.view === state.settings.view);
  }
  for (const btn of els.scopeButtons) {
    btn.classList.toggle('is-active', btn.dataset.scope === state.settings.scope);
  }
  const isTitle = state.settings.view === 'title';
  els.prefixRow.classList.toggle('hidden', !isTitle);
  state.invalidPrefixes = [];
  els.prefixInput.value = normalizePrefixes(state.settings.prefixes).join(', ');
  els.protectPinned.checked = Boolean(state.settings.protectPinned);
  els.preferActive.checked = Boolean(state.settings.preferActive);
  renderPrefixHint();
}

async function saveSettings() {
  try {
    await chrome.storage.local.set({ settings: state.settings });
  } catch (error) {
    console.error('保存设置失败', error);
  }
}

async function scan() {
  const [tabs, windows, currentWindow] = await Promise.all([
    chrome.tabs.query({}),
    chrome.windows.getAll({ populate: false }),
    chrome.windows.getCurrent(),
  ]);

  state.tabs = tabs;
  state.windows = [...windows].sort((a, b) => a.id - b.id);
  state.currentWindowId = currentWindow ? currentWindow.id : null;

  const aliveTabIds = new Set(tabs.map((tab) => tab.id));
  for (const [url, tabId] of state.keeperOverrides) {
    if (!aliveTabIds.has(tabId)) state.keeperOverrides.delete(url);
  }

  render();
}

function computePlan() {
  const base = buildDedupePlan(state.tabs, {
    ...state.settings,
    windowId: state.currentWindowId,
  });

  const groups = base.groups.map((group) => {
    const overrideId = state.keeperOverrides.get(group.url);
    if (overrideId == null || !group.tabs.some((tab) => tab.id === overrideId)) {
      return group;
    }
    const { toCloseIds, protectedPinnedIds } = planGroupClose(group.tabs, overrideId, state.settings);
    return { ...group, keeperId: overrideId, toCloseIds, protectedPinnedIds };
  });

  return {
    groups,
    totalDuplicateTabs: groups.reduce((sum, group) => sum + group.tabs.length - 1, 0),
    totalClosable: groups.reduce((sum, group) => sum + group.toCloseIds.length, 0),
    totalProtectedPinned: groups.reduce((sum, group) => sum + group.protectedPinnedIds.length, 0),
  };
}

function computeTitlePlan() {
  const groups = groupTabsByTitleId(state.tabs, {
    ...state.settings,
    windowId: state.currentWindowId,
  });

  const uniqueTabIds = new Set();
  for (const group of groups) {
    for (const tab of group.tabs) uniqueTabIds.add(tab.id);
  }

  return {
    groups,
    totalTabs: uniqueTabIds.size,
  };
}

function render() {
  if (state.settings.view === 'title') {
    renderTitleView();
  } else {
    renderUrlView();
  }
}

// ---------- 重复标签页视图（按 URL） ----------

function renderUrlView() {
  const plan = computePlan();
  state.plan = plan;
  renderSummary(plan);
  renderGroups(plan);
  renderFooter(plan);
}

function renderSummary(plan) {
  els.summary.textContent = '';
  if (plan.groups.length === 0) return;

  const main = document.createElement('span');
  main.append('发现 ');
  const groupsStrong = document.createElement('strong');
  groupsStrong.textContent = String(plan.groups.length);
  main.append(groupsStrong, ' 组重复，共 ');
  const dupStrong = document.createElement('strong');
  dupStrong.textContent = String(plan.totalDuplicateTabs);
  main.append(dupStrong, ' 个重复标签页');
  els.summary.appendChild(main);

  if (plan.totalProtectedPinned > 0) {
    const note = document.createElement('div');
    note.textContent = `其中 ${plan.totalProtectedPinned} 个固定标签页受保护，不会被自动关闭`;
    els.summary.appendChild(note);
  }
}

function renderGroups(plan) {
  els.groups.textContent = '';
  if (plan.groups.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    const title = document.createElement('div');
    title.className = 'empty-title';
    title.textContent = '没有发现完全重复的标签页';
    const hint = document.createElement('div');
    hint.textContent = '同一 URL 打开多个标签页时会显示在这里';
    empty.append(title, hint);
    els.groups.appendChild(empty);
    return;
  }

  plan.groups.forEach((group, index) => {
    els.groups.appendChild(renderGroupCard(group, index));
  });
}

function renderGroupCard(group, index) {
  const card = document.createElement('article');
  card.className = 'group-card';

  const keeper = group.tabs.find((tab) => tab.id === group.keeperId) || group.tabs[0];

  const head = document.createElement('div');
  head.className = 'group-head';
  head.appendChild(createFavicon(keeper, 16));

  const titleWrap = document.createElement('div');
  titleWrap.className = 'group-title-wrap';
  const titleEl = document.createElement('div');
  titleEl.className = 'group-title';
  titleEl.textContent = keeper.title || group.url;
  titleEl.title = keeper.title || group.url;
  const urlEl = document.createElement('div');
  urlEl.className = 'group-url';
  urlEl.textContent = group.url;
  urlEl.title = group.url;
  titleWrap.append(titleEl, urlEl);
  head.appendChild(titleWrap);

  const countEl = document.createElement('span');
  countEl.className = 'count-pill';
  countEl.textContent = `×${group.tabs.length}`;
  head.appendChild(countEl);
  card.appendChild(head);

  const list = document.createElement('div');
  list.className = 'tab-list';
  group.tabs.forEach((tab) => {
    list.appendChild(renderTabRow(group, tab, index));
  });
  card.appendChild(list);

  const actions = document.createElement('div');
  actions.className = 'group-actions';
  const note = document.createElement('span');
  note.className = 'group-note';
  if (group.protectedPinnedIds.length > 0) {
    note.textContent = `已跳过 ${group.protectedPinnedIds.length} 个固定标签页`;
  }
  actions.appendChild(note);

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'secondary-btn';
  const closable = group.toCloseIds.length;
  closeBtn.textContent = closable > 0 ? `关闭其余 ${closable} 个` : '无需关闭';
  closeBtn.disabled = closable === 0;
  closeBtn.addEventListener('click', () => closeTabs(group.toCloseIds));
  actions.appendChild(closeBtn);
  card.appendChild(actions);

  return card;
}

function renderTabRow(group, tab, groupIndex) {
  const row = document.createElement('label');
  row.className = 'tab-row';
  if (tab.id === group.keeperId) row.classList.add('is-keeper');

  const radio = document.createElement('input');
  radio.type = 'radio';
  radio.name = `keeper-${groupIndex}`;
  radio.checked = tab.id === group.keeperId;
  radio.addEventListener('change', () => {
    if (!radio.checked) return;
    state.keeperOverrides.set(group.url, tab.id);
    render();
  });
  row.appendChild(radio);

  row.appendChild(createFavicon(tab, 16));

  const info = document.createElement('div');
  info.className = 'tab-info';
  const titleEl = document.createElement('div');
  titleEl.className = 'tab-title';
  titleEl.textContent = tab.title || '（无标题）';
  titleEl.title = tab.title || '';
  const metaEl = document.createElement('div');
  metaEl.className = 'tab-meta';
  const parts = [];
  const winLabel = windowLabelFor(tab.windowId);
  if (winLabel) parts.push(winLabel);
  if (typeof tab.index === 'number') parts.push(`第 ${tab.index + 1} 个`);
  if (tab.active) parts.push('当前');
  if (tab.pinned) parts.push('固定');
  if (tab.id === group.keeperId) parts.push('保留');
  metaEl.textContent = parts.join(' · ');
  info.append(titleEl, metaEl);
  row.appendChild(info);

  return row;
}

function windowLabelFor(windowId) {
  if (state.settings.scope !== 'all' || state.windows.length <= 1) return '';
  const index = state.windows.findIndex((win) => win.id === windowId);
  return index >= 0 ? `窗口 ${index + 1}` : '';
}

function createFavicon(tab, size) {
  const wrap = document.createElement('span');
  wrap.className = 'favicon';
  wrap.style.width = `${size}px`;
  wrap.style.height = `${size}px`;

  const url = tab && tab.favIconUrl;
  if (url) {
    const img = document.createElement('img');
    img.width = size;
    img.height = size;
    img.alt = '';
    img.referrerPolicy = 'no-referrer';
    img.src = url;
    img.addEventListener(
      'error',
      () => {
        img.remove();
        wrap.classList.add('fallback');
      },
      { once: true },
    );
    wrap.appendChild(img);
  } else {
    wrap.classList.add('fallback');
  }
  return wrap;
}

function renderFooter(plan) {
  if (plan.totalClosable > 0) {
    els.dedupeAll.disabled = false;
    els.dedupeAll.textContent = `一键去重（关闭 ${plan.totalClosable} 个）`;
  } else {
    els.dedupeAll.disabled = true;
    els.dedupeAll.textContent = '一键去重';
  }
}

// ---------- 按标题分组视图（只做分组展示，不做去重） ----------

function renderTitleView() {
  const plan = computeTitlePlan();
  state.titlePlan = plan;
  renderPrefixHint();
  renderTitleSummary(plan);
  renderTitleGroups(plan);
  renderTitleFooter(plan);
}

function renderTitleFooter(plan) {
  if (plan.groups.length > 0) {
    els.dedupeAll.disabled = false;
    els.dedupeAll.textContent = `一键分组（${plan.groups.length} 组）`;
  } else {
    els.dedupeAll.disabled = true;
    els.dedupeAll.textContent = '一键分组';
  }
}

function renderTitleSummary(plan) {
  els.summary.textContent = '';
  if (plan.groups.length === 0) return;

  const main = document.createElement('span');
  main.append('发现 ');
  const groupsStrong = document.createElement('strong');
  groupsStrong.textContent = String(plan.groups.length);
  main.append(groupsStrong, ' 个标题分组，共 ');
  const tabsStrong = document.createElement('strong');
  tabsStrong.textContent = String(plan.totalTabs);
  main.append(tabsStrong, ' 个标签页');
  els.summary.appendChild(main);
}

function renderTitleGroups(plan) {
  els.groups.textContent = '';
  if (plan.groups.length === 0) {
    const prefixes = normalizePrefixes(state.settings.prefixes);
    const invalid = state.invalidPrefixes || [];
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    const title = document.createElement('div');
    title.className = 'empty-title';
    const hint = document.createElement('div');
    if (prefixes.length === 0) {
      if (invalid.length > 0) {
        title.textContent = '前缀不符合要求';
        hint.textContent = '前缀需为 4 位字母，例如 PASI';
      } else {
        title.textContent = '还没有配置标题前缀';
        hint.textContent = '在上方输入 4 位字母前缀，例如 PASI；多个前缀用逗号分隔';
      }
    } else {
      title.textContent = `没有发现标题包含 ${prefixes.map((item) => `${item}-`).join(' / ')} 的标签页`;
      hint.textContent = '标题里包含 <前缀>-<id> 的标签页会按分组显示';
    }
    empty.append(title, hint);
    els.groups.appendChild(empty);
    return;
  }

  plan.groups.forEach((group) => {
    els.groups.appendChild(renderTitleGroupCard(group));
  });
}

function renderTitleGroupCard(group) {
  const card = document.createElement('article');
  card.className = 'group-card';

  const first = group.tabs[0];

  const head = document.createElement('div');
  head.className = 'group-head';

  const badge = document.createElement('span');
  badge.className = 'pasi-badge';
  badge.textContent = group.key;
  head.appendChild(badge);

  const titleWrap = document.createElement('div');
  titleWrap.className = 'group-title-wrap';
  const titleEl = document.createElement('div');
  titleEl.className = 'group-title';
  titleEl.textContent = first.title || group.key;
  titleEl.title = first.title || group.key;
  titleWrap.appendChild(titleEl);
  head.appendChild(titleWrap);

  const countEl = document.createElement('span');
  countEl.className = 'count-pill';
  countEl.textContent = `×${group.tabs.length}`;
  head.appendChild(countEl);
  card.appendChild(head);

  const list = document.createElement('div');
  list.className = 'tab-list';
  group.tabs.forEach((tab) => {
    list.appendChild(renderTitleTabRow(tab));
  });
  card.appendChild(list);

  const entries = planBrowserGroups([group]);
  const allGrouped = entries.length > 0 && entries.every(isPartitionGrouped);
  const pinnedCount = group.tabs.filter((tab) => tab.pinned).length;

  const actions = document.createElement('div');
  actions.className = 'group-actions';
  const note = document.createElement('span');
  note.className = 'group-note';
  if (allGrouped) {
    note.textContent = '已在浏览器分组中';
  } else if (entries.length === 0) {
    note.textContent = '固定标签页不支持加入分组';
  } else if (pinnedCount > 0) {
    note.textContent = `已跳过 ${pinnedCount} 个固定标签页`;
  }
  actions.appendChild(note);

  const groupBtn = document.createElement('button');
  groupBtn.type = 'button';
  groupBtn.className = 'secondary-btn';
  groupBtn.textContent = '创建分组';
  groupBtn.title = '在浏览器中创建标签分组';
  groupBtn.disabled = entries.length === 0;
  groupBtn.addEventListener('click', () => createBrowserGroup(group));
  actions.appendChild(groupBtn);
  card.appendChild(actions);

  return card;
}

function renderTitleTabRow(tab) {
  const row = document.createElement('div');
  row.className = 'tab-row static';

  row.appendChild(createFavicon(tab, 16));

  const info = document.createElement('div');
  info.className = 'tab-info';
  const titleEl = document.createElement('div');
  titleEl.className = 'tab-title';
  titleEl.textContent = tab.title || '（无标题）';
  titleEl.title = tab.title || '';
  const urlEl = document.createElement('div');
  urlEl.className = 'tab-url';
  urlEl.textContent = tab.url || '';
  urlEl.title = tab.url || '';
  const metaEl = document.createElement('div');
  metaEl.className = 'tab-meta';
  const parts = [];
  const winLabel = windowLabelFor(tab.windowId);
  if (winLabel) parts.push(winLabel);
  if (typeof tab.index === 'number') parts.push(`第 ${tab.index + 1} 个`);
  if (tab.active) parts.push('当前');
  if (tab.pinned) parts.push('固定');
  if (typeof tab.groupId === 'number' && tab.groupId >= 0) parts.push('已分组');
  metaEl.textContent = parts.join(' · ');
  info.append(titleEl, urlEl, metaEl);
  row.appendChild(info);

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'tab-close-btn';
  closeBtn.textContent = '关闭';
  closeBtn.title = '关闭此标签页';
  closeBtn.addEventListener('click', () => closeTabs([tab.id], { label: '标签页' }));
  row.appendChild(closeBtn);

  return row;
}

// ---------- 关闭与事件 ----------

async function closeTabs(ids, { label = '重复标签页' } = {}) {
  const uniqueIds = [...new Set(ids)];
  if (uniqueIds.length === 0) return;

  try {
    await chrome.tabs.remove(uniqueIds);
    try {
      await chrome.runtime.sendMessage({ type: 'refresh-badge' });
    } catch (_) {
      // background 尚未就绪时忽略，标签页事件本身也会触发徽标刷新。
    }
    await scan();
    showToast(`已关闭 ${uniqueIds.length} 个${label}`);
  } catch (error) {
    showToast(`关闭失败：${error && error.message ? error.message : error}`, true);
  }
}

// ---------- 在浏览器中创建标签分组 ----------

function isPartitionGrouped(entry) {
  const ids = new Set(
    entry.tabs.map((tab) => (typeof tab.groupId === 'number' ? tab.groupId : -1)),
  );
  return ids.size === 1 && [...ids][0] >= 0;
}

async function applyBrowserGroup(entry) {
  let groupId = null;
  if (isPartitionGrouped(entry)) {
    groupId = entry.tabs[0].groupId;
  }
  if (groupId == null) {
    groupId = await chrome.tabs.group({
      tabIds: entry.tabIds,
      createProperties: { windowId: entry.windowId },
    });
  } else {
    await chrome.tabs.group({ groupId, tabIds: entry.tabIds });
  }
  await chrome.tabGroups.update(groupId, {
    title: entry.title,
    color: entry.color,
    collapsed: false,
  });
  return groupId;
}

async function createBrowserGroup(group) {
  const entries = planBrowserGroups([group]);
  if (entries.length === 0) return;
  const tabCount = new Set(entries.flatMap((entry) => entry.tabIds)).size;
  try {
    for (const entry of entries) {
      await applyBrowserGroup(entry);
    }
    await scan();
    showToast(`已创建分组 ${group.key}（${tabCount} 个标签页）`);
  } catch (error) {
    showToast(`创建分组失败：${error && error.message ? error.message : error}`, true);
  }
}

async function moveUngroupedTabsToEnd() {
  const tabs = await chrome.tabs.query({});
  const windowIds = [...new Set(tabs.map((tab) => tab.windowId))];
  let movedCount = 0;
  for (const windowId of windowIds) {
    const ids = planMoveUngroupedToEnd(tabs, windowId);
    if (ids.length === 0) continue;
    await chrome.tabs.move(ids, { windowId, index: -1 });
    movedCount += ids.length;
  }
  return movedCount;
}

async function groupAllTitleGroups() {
  if (!state.titlePlan) return;
  const groups = state.titlePlan.groups;
  const totalTabs = state.titlePlan.totalTabs;
  const entries = planBrowserGroups(groups);
  if (entries.length === 0) return;
  try {
    for (const entry of entries) {
      await applyBrowserGroup(entry);
    }
    const moved = await moveUngroupedTabsToEnd();
    await scan();
    if (moved > 0) {
      showToast(`已创建 ${groups.length} 个分组，${moved} 个未分组标签页已移到末尾`);
    } else {
      showToast(`已创建 ${groups.length} 个分组（${totalTabs} 个标签页）`);
    }
  } catch (error) {
    showToast(`创建分组失败：${error && error.message ? error.message : error}`, true);
  }
}

function bindEvents() {
  els.rescan.addEventListener('click', () => {
    scan().catch((error) => {
      console.error('扫描标签页失败', error);
      showToast('扫描标签页失败', true);
    });
  });

  for (const btn of els.viewButtons) {
    btn.addEventListener('click', async () => {
      const view = btn.dataset.view;
      if (view === state.settings.view) return;
      state.settings.view = view;
      syncControls();
      await saveSettings();
      render();
    });
  }

  for (const btn of els.scopeButtons) {
    btn.addEventListener('click', async () => {
      const scope = btn.dataset.scope;
      if (scope === state.settings.scope) return;
      state.settings.scope = scope;
      syncControls();
      await saveSettings();
      render();
    });
  }

  els.protectPinned.addEventListener('change', async () => {
    state.settings.protectPinned = els.protectPinned.checked;
    await saveSettings();
    render();
  });

  els.preferActive.addEventListener('change', async () => {
    state.settings.preferActive = els.preferActive.checked;
    await saveSettings();
    render();
  });

  els.prefixInput.addEventListener('input', () => {
    const { valid, invalid } = analyzePrefixes(els.prefixInput.value);
    state.settings.prefixes = valid;
    state.invalidPrefixes = invalid;
    render();
    scheduleSave();
  });

  els.dedupeAll.addEventListener('click', () => {
    if (state.settings.view === 'title') {
      return groupAllTitleGroups();
    }
    if (!state.plan) return;
    const ids = state.plan.groups.flatMap((group) => group.toCloseIds);
    return closeTabs(ids);
  });
}

async function init() {
  try {
    const { settings } = await chrome.storage.local.get('settings');
    state.settings = { ...DEFAULT_OPTIONS, ...(settings || {}) };
    state.settings.prefixes = normalizePrefixes(state.settings.prefixes);
  } catch (error) {
    console.error('读取设置失败', error);
  }

  syncControls();
  bindEvents();

  try {
    await scan();
  } catch (error) {
    console.error('扫描标签页失败', error);
    showToast('扫描标签页失败', true);
  }
}

init();
