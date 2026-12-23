// 标签页去重核心逻辑：纯函数，供 popup 与 background 共用。

export const DEFAULT_OPTIONS = {
  scope: 'all', // 'all' | 'current'
  view: 'url', // 'url' | 'title'
  protectPinned: true,
  preferActive: true,
  prefixes: ['PASI'], // 标题分组前缀，例如 PASI 对应 PASI-<数字>
};

function hasUrl(tab) {
  return Boolean(tab) && typeof tab.url === 'string' && tab.url.length > 0;
}

function compareTabOrder(a, b) {
  return (
    (a.windowId ?? 0) - (b.windowId ?? 0) ||
    (a.index ?? 0) - (b.index ?? 0) ||
    (a.id ?? 0) - (b.id ?? 0)
  );
}

// 按 URL 字符串完全相等分组；只有出现 2 个及以上标签页的组才算重复。
// 不做任何 URL 规范化：末尾斜杠、查询参数顺序、# 片段不同都视为不同页面。
export function groupDuplicateTabs(tabs, { scope = 'all', windowId = null } = {}) {
  const scoped = (tabs || []).filter(hasUrl).filter((tab) => {
    if (scope === 'current' && windowId != null) return tab.windowId === windowId;
    return true;
  });

  const byUrl = new Map();
  for (const tab of scoped) {
    const list = byUrl.get(tab.url);
    if (list) list.push(tab);
    else byUrl.set(tab.url, [tab]);
  }

  const groups = [];
  for (const [url, list] of byUrl) {
    if (list.length < 2) continue;
    groups.push({ url, tabs: [...list].sort(compareTabOrder) });
  }
  groups.sort((a, b) => b.tabs.length - a.tabs.length || a.url.localeCompare(b.url));
  return groups;
}

// 选择保留的标签页：优先当前激活标签页，其次固定标签页，最后按窗口与位置顺序取第一个。
export function chooseKeeperId(tabs, { protectPinned = true, preferActive = true } = {}) {
  if (!tabs || tabs.length === 0) return null;
  if (preferActive) {
    const active = tabs.find((tab) => tab.active);
    if (active) return active.id;
  }
  if (protectPinned) {
    const pinned = tabs.find((tab) => tab.pinned);
    if (pinned) return pinned.id;
  }
  return tabs[0].id;
}

// 在指定 keeper 的前提下，计算一组内需要关闭的标签页和受保护的固定标签页。
export function planGroupClose(tabs, keeperId, { protectPinned = true } = {}) {
  const toCloseIds = [];
  const protectedPinnedIds = [];
  for (const tab of tabs) {
    if (tab.id === keeperId) continue;
    if (protectPinned && tab.pinned) {
      protectedPinnedIds.push(tab.id);
    } else {
      toCloseIds.push(tab.id);
    }
  }
  return { toCloseIds, protectedPinnedIds };
}

export function buildDedupePlan(tabs, options = {}) {
  const opts = { ...DEFAULT_OPTIONS, ...options };
  const groups = groupDuplicateTabs(tabs, opts).map((group) => {
    const keeperId = chooseKeeperId(group.tabs, opts);
    const { toCloseIds, protectedPinnedIds } = planGroupClose(group.tabs, keeperId, opts);
    return {
      url: group.url,
      tabs: group.tabs,
      keeperId,
      toCloseIds,
      protectedPinnedIds,
    };
  });

  const totalDuplicateTabs = groups.reduce((sum, group) => sum + group.tabs.length - 1, 0);
  const totalClosable = groups.reduce((sum, group) => sum + group.toCloseIds.length, 0);
  const totalProtectedPinned = groups.reduce((sum, group) => sum + group.protectedPinnedIds.length, 0);

  return {
    groups,
    totalDuplicateTabs,
    totalClosable,
    totalProtectedPinned,
  };
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const PREFIX_PATTERN = /^[A-Z]{4}$/;

// 解析前缀输入：支持数组或逗号、分号、空白分隔的字符串；去掉末尾的 “-”，统一大写。
// 只有 4 位字母才算合法前缀，其余输入放入 invalid 供界面提示。
export function analyzePrefixes(prefixes) {
  const rawList = Array.isArray(prefixes)
    ? prefixes
    : String(prefixes == null ? '' : prefixes).split(/[,，;；\s]+/);
  const valid = [];
  const invalid = [];
  const seen = new Set();
  for (const raw of rawList) {
    let value = String(raw == null ? '' : raw).trim();
    while (value.endsWith('-')) value = value.slice(0, -1).trim();
    if (!value) continue;
    const upper = value.toUpperCase();
    if (!PREFIX_PATTERN.test(upper)) {
      if (!invalid.includes(upper)) invalid.push(upper);
      continue;
    }
    if (seen.has(upper)) continue;
    seen.add(upper);
    valid.push(upper);
  }
  return { valid, invalid };
}

export function normalizePrefixes(prefixes) {
  return analyzePrefixes(prefixes).valid;
}

// 从页面标题中提取所有 “<前缀>-<数字>” 编号，按出现顺序去重，统一返回大写形式。
export function extractTitleIds(title, prefixes = DEFAULT_OPTIONS.prefixes) {
  const list = normalizePrefixes(prefixes);
  if (typeof title !== 'string' || title.length === 0 || list.length === 0) return [];

  const matches = [];
  list.forEach((prefix, order) => {
    const pattern = new RegExp(
      `(?<![A-Za-z0-9_])${escapeRegExp(prefix)}-(\\d+)(?![A-Za-z0-9_])`,
      'gi',
    );
    for (const match of title.matchAll(pattern)) {
      matches.push({
        key: `${prefix.toUpperCase()}-${match[1]}`,
        index: match.index == null ? 0 : match.index,
        order,
      });
    }
  });
  matches.sort((a, b) => a.index - b.index || a.order - b.order);

  const ids = [];
  const seen = new Set();
  for (const item of matches) {
    if (seen.has(item.key)) continue;
    seen.add(item.key);
    ids.push(item.key);
  }
  return ids;
}

function compareTitleKey(a, b) {
  const numA = Number(a.key.slice(a.key.lastIndexOf('-') + 1));
  const numB = Number(b.key.slice(b.key.lastIndexOf('-') + 1));
  if (Number.isFinite(numA) && Number.isFinite(numB) && numA !== numB) return numA - numB;
  return a.key.localeCompare(b.key);
}

// 按标题中的 “<前缀>-<数字>” 分组；只做分组展示，不做去重。
// 标题含多个编号时标签页会出现在多个分组中；与 URL 重复分组相互独立。
export function groupTabsByTitleId(tabs, options = {}) {
  const { prefixes = DEFAULT_OPTIONS.prefixes, scope = 'all', windowId = null } = options;
  const list = normalizePrefixes(prefixes);
  if (list.length === 0) return [];

  const scoped = (tabs || []).filter((tab) => {
    if (!tab || typeof tab.title !== 'string' || tab.title.length === 0) return false;
    if (scope === 'current' && windowId != null) return tab.windowId === windowId;
    return true;
  });

  const byKey = new Map();
  for (const tab of scoped) {
    for (const key of extractTitleIds(tab.title, list)) {
      const existing = byKey.get(key);
      if (existing) existing.push(tab);
      else byKey.set(key, [tab]);
    }
  }

  const groups = [];
  for (const [key, listForKey] of byKey) {
    groups.push({ key, tabs: [...listForKey].sort(compareTabOrder) });
  }
  groups.sort((a, b) => b.tabs.length - a.tabs.length || compareTitleKey(a, b));
  return groups;
}

const GROUP_COLORS = ['blue', 'cyan', 'green', 'grey', 'orange', 'pink', 'purple', 'red', 'yellow'];

// 同一个分组标题始终映射到同一个 Chrome 分组颜色。
export function colorForGroupKey(key) {
  let hash = 0;
  const text = String(key || '');
  for (let i = 0; i < text.length; i += 1) {
    hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
  }
  return GROUP_COLORS[hash % GROUP_COLORS.length];
}

// Chrome 的标签分组只能在同一个窗口内创建：把逻辑分组按窗口拆分，并跳过固定标签页。
export function planBrowserGroups(groups) {
  const entries = [];
  for (const group of groups || []) {
    const byWindow = new Map();
    for (const tab of group.tabs || []) {
      if (!tab || tab.pinned) continue;
      const list = byWindow.get(tab.windowId);
      if (list) list.push(tab);
      else byWindow.set(tab.windowId, [tab]);
    }
    for (const [windowId, tabs] of byWindow) {
      entries.push({
        key: group.key,
        windowId,
        tabs,
        tabIds: tabs.map((tab) => tab.id),
        title: group.key,
        color: colorForGroupKey(group.key),
      });
    }
  }
  return entries;
}

// 计算需要移到窗口末尾的未分组标签页：排除固定标签页；已经排在末尾时返回空数组。
export function planMoveUngroupedToEnd(tabs, windowId) {
  const isGrouped = (tab) => typeof tab.groupId === 'number' && tab.groupId >= 0;
  const windowTabs = (tabs || [])
    .filter((tab) => tab && tab.windowId === windowId && !tab.pinned)
    .sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  const ungrouped = windowTabs.filter((tab) => !isGrouped(tab));
  if (ungrouped.length === 0) return [];
  const firstUngroupedIndex = windowTabs.findIndex((tab) => !isGrouped(tab));
  const hasGroupedAfter = windowTabs.slice(firstUngroupedIndex).some(isGrouped);
  if (!hasGroupedAfter) return [];
  return ungrouped.map((tab) => tab.id);
}
