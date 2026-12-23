import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_OPTIONS,
  analyzePrefixes,
  buildDedupePlan,
  chooseKeeperId,
  colorForGroupKey,
  extractTitleIds,
  groupDuplicateTabs,
  groupTabsByTitleId,
  normalizePrefixes,
  planBrowserGroups,
  planGroupClose,
  planMoveUngroupedToEnd,
} from '../core.js';

function tab(id, url, overrides = {}) {
  return {
    id,
    windowId: 1,
    index: id,
    url,
    title: `Tab ${id}`,
    pinned: false,
    active: false,
    ...overrides,
  };
}

test('按 URL 完全相等分组，只返回至少 2 个标签页的组', () => {
  const tabs = [
    tab(1, 'https://example.com/a'),
    tab(2, 'https://example.com/a'),
    tab(3, 'https://example.com/b'),
    tab(4, 'https://example.com/a/'),
    tab(5, 'https://example.com/a?x=1'),
    tab(6, 'https://example.com/a?x=1'),
    tab(7, 'https://example.com/a?x=2'),
    tab(8, 'https://example.com/a#top'),
  ];
  const groups = groupDuplicateTabs(tabs);
  assert.deepEqual(
    groups.map((group) => group.url),
    ['https://example.com/a', 'https://example.com/a?x=1'],
  );
  assert.deepEqual(
    groups.map((group) => group.tabs.map((item) => item.id)),
    [
      [1, 2],
      [5, 6],
    ],
  );
});

test('忽略没有 URL 的标签页', () => {
  const tabs = [
    tab(1, ''),
    tab(2, undefined),
    tab(3, 'https://example.com/x'),
    tab(4, 'https://example.com/x'),
  ];
  const groups = groupDuplicateTabs(tabs);
  assert.equal(groups.length, 1);
  assert.deepEqual(
    groups[0].tabs.map((item) => item.id),
    [3, 4],
  );
});

test('current 范围只统计指定窗口', () => {
  const tabs = [
    tab(1, 'https://example.com/a', { windowId: 10 }),
    tab(2, 'https://example.com/a', { windowId: 20 }),
    tab(3, 'https://example.com/a', { windowId: 10 }),
  ];
  assert.equal(groupDuplicateTabs(tabs, { scope: 'all' })[0].tabs.length, 3);
  assert.equal(groupDuplicateTabs(tabs, { scope: 'current', windowId: 20 }).length, 0);
  assert.deepEqual(
    groupDuplicateTabs(tabs, { scope: 'current', windowId: 10 })[0].tabs.map((item) => item.id),
    [1, 3],
  );
});

test('keeper 优先当前激活标签页，其次固定标签页，最后按位置取第一个', () => {
  const tabs = [
    tab(1, 'u', { index: 0 }),
    tab(2, 'u', { index: 1, pinned: true }),
    tab(3, 'u', { index: 2, active: true }),
  ];
  assert.equal(chooseKeeperId(tabs), 3);
  assert.equal(chooseKeeperId(tabs, { preferActive: false }), 2);
  assert.equal(chooseKeeperId(tabs, { preferActive: false, protectPinned: false }), 1);
  assert.equal(chooseKeeperId([]), null);
});

test('protectPinned 时固定标签页不会进入关闭列表', () => {
  const tabs = [
    tab(1, 'u', { index: 0, pinned: true }),
    tab(2, 'u', { index: 1 }),
    tab(3, 'u', { index: 2, active: true }),
  ];
  const plan = buildDedupePlan(tabs);
  assert.equal(plan.groups.length, 1);
  const group = plan.groups[0];
  assert.equal(group.keeperId, 3);
  assert.deepEqual(group.toCloseIds, [2]);
  assert.deepEqual(group.protectedPinnedIds, [1]);
  assert.equal(plan.totalDuplicateTabs, 2);
  assert.equal(plan.totalClosable, 1);
  assert.equal(plan.totalProtectedPinned, 1);
});

test('关闭 protectPinned 后固定标签页也会被关闭', () => {
  const tabs = [
    tab(1, 'u', { index: 0, pinned: true }),
    tab(2, 'u', { index: 1, active: true }),
  ];
  const plan = buildDedupePlan(tabs, { protectPinned: false });
  assert.equal(plan.groups[0].keeperId, 2);
  assert.deepEqual(plan.groups[0].toCloseIds, [1]);
  assert.deepEqual(plan.groups[0].protectedPinnedIds, []);
  assert.equal(plan.totalClosable, 1);
});

test('planGroupClose 支持自定义 keeper', () => {
  const tabs = [
    tab(1, 'u', { index: 0, pinned: true }),
    tab(2, 'u', { index: 1 }),
    tab(3, 'u', { index: 2, active: true }),
  ];
  const result = planGroupClose(tabs, 2, { protectPinned: true });
  assert.deepEqual(result.toCloseIds, [3]);
  assert.deepEqual(result.protectedPinnedIds, [1]);
});

test('分组按标签页数量降序、URL 升序排列', () => {
  const tabs = [
    tab(1, 'https://b.com'),
    tab(2, 'https://b.com'),
    tab(3, 'https://a.com'),
    tab(4, 'https://a.com'),
    tab(5, 'https://a.com'),
  ];
  const groups = groupDuplicateTabs(tabs);
  assert.deepEqual(
    groups.map((group) => group.url),
    ['https://a.com', 'https://b.com'],
  );
});

test('DEFAULT_OPTIONS 默认值保持稳定', () => {
  assert.deepEqual(DEFAULT_OPTIONS, {
    scope: 'all',
    view: 'url',
    protectPinned: true,
    preferActive: true,
    prefixes: ['PASI'],
  });
});

test('规范化前缀输入：只接受 4 位字母，忽略大小写并去重', () => {
  assert.deepEqual(normalizePrefixes('PASI'), ['PASI']);
  assert.deepEqual(normalizePrefixes('PASI, jira; abcd-'), ['PASI', 'JIRA', 'ABCD']);
  assert.deepEqual(normalizePrefixes('PASI, pasi，Pasi'), ['PASI']);
  assert.deepEqual(normalizePrefixes([' PASI ', 'ABCD-', '']), ['PASI', 'ABCD']);
  assert.deepEqual(normalizePrefixes('XXX, ABCDE, AB1C, PASI'), ['PASI']);
  assert.deepEqual(normalizePrefixes(''), []);
  assert.deepEqual(normalizePrefixes(undefined), []);
});

test('analyzePrefixes 返回合法前缀和被忽略的非法输入', () => {
  assert.deepEqual(analyzePrefixes('PASI, XXX, ABCDE, AB1C'), {
    valid: ['PASI'],
    invalid: ['XXX', 'ABCDE', 'AB1C'],
  });
  assert.deepEqual(analyzePrefixes('pasi, jira'), { valid: ['PASI', 'JIRA'], invalid: [] });
  assert.deepEqual(analyzePrefixes(''), { valid: [], invalid: [] });
});

test('从标题中提取 “<前缀>-<id>” 编号，默认前缀为 PASI', () => {
  assert.deepEqual(extractTitleIds('PASI-307 Chrome 插件'), ['PASI-307']);
  assert.deepEqual(extractTitleIds('[PASI-42] fix bug'), ['PASI-42']);
  assert.deepEqual(extractTitleIds('pasi-7 test'), ['PASI-7']);
  assert.deepEqual(extractTitleIds('PASI-307 与 PASI-308'), ['PASI-307', 'PASI-308']);
  assert.deepEqual(extractTitleIds('PASI-307 和 PASI-307'), ['PASI-307']);
  assert.deepEqual(extractTitleIds('XPASI-307'), []);
  assert.deepEqual(extractTitleIds('PASI-307x'), []);
  assert.deepEqual(extractTitleIds(''), []);
  assert.deepEqual(extractTitleIds(undefined), []);
});

test('支持自定义前缀，标题含多个编号时按出现顺序去重', () => {
  assert.deepEqual(extractTitleIds('JIRA-12 自定义', ['PASI', 'JIRA']), ['JIRA-12']);
  assert.deepEqual(extractTitleIds('pasi-7 和 jira-8', ['PASI', 'JIRA']), ['PASI-7', 'JIRA-8']);
  assert.deepEqual(extractTitleIds('ABCD-1 EFGH-2', 'ABCD, EFGH'), ['ABCD-1', 'EFGH-2']);
  assert.deepEqual(extractTitleIds('PASI-307 页面', []), []);
  assert.deepEqual(extractTitleIds('XXX-12 页面', ['XXX']), []);
  assert.deepEqual(extractTitleIds('ABCDE-12 页面', ['ABCDE']), []);
});

test('按标题编号分组，标题含多个编号时进入多个分组', () => {
  const tabs = [
    tab(1, 'https://multica/307', { title: 'PASI-307 Chrome 插件' }),
    tab(2, 'https://multica/307/comments', { title: '[PASI-307] 评论' }),
    tab(3, 'https://multica/42', { title: 'PASI-42 其他' }),
    tab(4, 'https://multica/307+42', { title: 'PASI-307 与 PASI-42' }),
    tab(5, 'https://example.com', { title: '普通页面' }),
    tab(6, 'https://multica/jira/12', { title: 'JIRA-12 自定义' }),
  ];
  const defaultGroups = groupTabsByTitleId(tabs);
  assert.deepEqual(
    defaultGroups.map((group) => group.key),
    ['PASI-307', 'PASI-42'],
  );
  assert.deepEqual(
    defaultGroups[0].tabs.map((item) => item.id),
    [1, 2, 4],
  );
  assert.deepEqual(
    defaultGroups[1].tabs.map((item) => item.id),
    [3, 4],
  );

  const customGroups = groupTabsByTitleId(tabs, { prefixes: ['PASI', 'JIRA'] });
  assert.deepEqual(
    customGroups.map((group) => group.key),
    ['PASI-307', 'PASI-42', 'JIRA-12'],
  );
  assert.deepEqual(
    customGroups[2].tabs.map((item) => item.id),
    [6],
  );

  assert.equal(groupTabsByTitleId(tabs, { prefixes: ['XXX'] }).length, 0);
});

test('标题分组支持当前窗口范围，并按数量降序、编号升序排列', () => {
  const tabs = [
    tab(1, 'https://x/10', { windowId: 10, title: 'PASI-10 a' }),
    tab(2, 'https://x/10', { windowId: 20, title: 'PASI-10 b' }),
    tab(3, 'https://x/2', { windowId: 10, title: 'PASI-2 c' }),
    tab(4, 'https://x/2', { windowId: 10, title: 'PASI-2 d' }),
  ];
  const all = groupTabsByTitleId(tabs);
  assert.deepEqual(
    all.map((group) => group.key),
    ['PASI-2', 'PASI-10'],
  );
  const current = groupTabsByTitleId(tabs, { scope: 'current', windowId: 20 });
  assert.deepEqual(
    current.map((group) => group.key),
    ['PASI-10'],
  );
  assert.deepEqual(
    current[0].tabs.map((item) => item.id),
    [2],
  );
});

test('标题分组只做分组展示，与 URL 重复分组相互独立', () => {
  const tabs = [
    tab(1, 'https://same', { title: 'PASI-307 页面' }),
    tab(2, 'https://same', { title: 'PASI-307 页面' }),
    tab(3, 'https://other', { title: 'PASI-307 详情' }),
  ];
  const urlPlan = buildDedupePlan(tabs);
  assert.deepEqual(
    urlPlan.groups.map((group) => group.url),
    ['https://same'],
  );
  assert.deepEqual(urlPlan.groups[0].toCloseIds, [2]);

  const groups = groupTabsByTitleId(tabs);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].key, 'PASI-307');
  assert.deepEqual(
    groups[0].tabs.map((item) => item.id),
    [1, 2, 3],
  );
});

test('浏览器分组按窗口拆分并跳过固定标签页', () => {
  const group = {
    key: 'PASI-307',
    tabs: [
      tab(1, 'https://a', { windowId: 1, title: 'PASI-307 a' }),
      tab(2, 'https://b', { windowId: 1, title: 'PASI-307 b' }),
      tab(3, 'https://c', { windowId: 2, title: 'PASI-307 c' }),
      tab(4, 'https://d', { windowId: 1, title: 'PASI-307 d', pinned: true }),
    ],
  };
  const entries = planBrowserGroups([group]);
  assert.equal(entries.length, 2);
  assert.deepEqual(entries[0], {
    key: 'PASI-307',
    windowId: 1,
    tabs: [group.tabs[0], group.tabs[1]],
    tabIds: [1, 2],
    title: 'PASI-307',
    color: colorForGroupKey('PASI-307'),
  });
  assert.equal(entries[1].windowId, 2);
  assert.deepEqual(entries[1].tabIds, [3]);
  assert.deepEqual(planBrowserGroups([]), []);
  assert.deepEqual(planBrowserGroups([{ key: 'PASI-1', tabs: [tab(5, 'u', { pinned: true })] }]), []);
});

test('分组颜色按键稳定映射到 Chrome 支持的色值', () => {
  const allowed = ['blue', 'cyan', 'green', 'grey', 'orange', 'pink', 'purple', 'red', 'yellow'];
  assert.equal(colorForGroupKey('PASI-307'), colorForGroupKey('PASI-307'));
  assert.ok(allowed.includes(colorForGroupKey('PASI-307')));
  assert.ok(allowed.includes(colorForGroupKey('JIRA-12')));
  assert.ok(allowed.includes(colorForGroupKey('')));
});

test('一键分组后把未分组标签页移到窗口末尾，跳过固定标签页和已排好的情况', () => {
  const tabs = [
    tab(1, 'u1', { windowId: 1, index: 0, groupId: 10 }),
    tab(2, 'u2', { windowId: 1, index: 1 }),
    tab(3, 'u3', { windowId: 1, index: 2, groupId: 11 }),
    tab(4, 'u4', { windowId: 1, index: 3 }),
    tab(5, 'u5', { windowId: 2, index: 0, pinned: true }),
    tab(6, 'u6', { windowId: 2, index: 1 }),
    tab(7, 'u7', { windowId: 2, index: 2, groupId: 12 }),
  ];
  assert.deepEqual(planMoveUngroupedToEnd(tabs, 1), [2, 4]);
  assert.deepEqual(planMoveUngroupedToEnd(tabs, 2), [6]);

  const ordered = [
    tab(1, 'u1', { windowId: 1, index: 0, groupId: 10 }),
    tab(2, 'u2', { windowId: 1, index: 1, groupId: 10 }),
    tab(3, 'u3', { windowId: 1, index: 2 }),
    tab(4, 'u4', { windowId: 1, index: 3 }),
  ];
  assert.deepEqual(planMoveUngroupedToEnd(ordered, 1), []);
  assert.deepEqual(planMoveUngroupedToEnd([], 1), []);
});
