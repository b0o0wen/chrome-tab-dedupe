import test from 'node:test';
import assert from 'node:assert/strict';

// 用最小 DOM 与 chrome API 桩在 Node 中执行 popup.js，验证初始化、渲染和去重流程。

class FakeClassList {
  constructor() {
    this.set = new Set();
  }

  add(...names) {
    for (const name of names) this.set.add(name);
  }

  remove(...names) {
    for (const name of names) this.set.delete(name);
  }

  toggle(name, force) {
    if (force === undefined) {
      if (this.set.has(name)) {
        this.set.delete(name);
        return false;
      }
      this.set.add(name);
      return true;
    }
    if (force) this.set.add(name);
    else this.set.delete(name);
    return Boolean(force);
  }

  contains(name) {
    return this.set.has(name);
  }
}

class FakeElement {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.parent = null;
    this.listeners = new Map();
    this.classList = new FakeClassList();
    this.dataset = {};
    this.style = {};
    this.id = '';
    this.title = '';
    this.type = '';
    this.name = '';
    this.src = '';
    this.alt = '';
    this.width = 0;
    this.height = 0;
    this.referrerPolicy = '';
    this.disabled = false;
    this.checked = false;
    this._text = '';
  }

  set className(value) {
    this.classList = new FakeClassList();
    for (const name of String(value).split(/\s+/).filter(Boolean)) {
      this.classList.add(name);
    }
  }

  get className() {
    return [...this.classList.set].join(' ');
  }

  set textContent(value) {
    this._text = String(value);
    this.children = [];
  }

  get textContent() {
    if (this.children.length === 0) return this._text;
    return this.children.map((child) => child.textContent).join('');
  }

  append(...nodes) {
    for (const node of nodes) {
      if (typeof node === 'string') {
        const textNode = new FakeElement('#text');
        textNode._text = node;
        textNode.parent = this;
        this.children.push(textNode);
      } else {
        this.appendChild(node);
      }
    }
  }

  appendChild(node) {
    node.parent = this;
    this.children.push(node);
    return node;
  }

  remove() {
    if (this.parent) {
      this.parent.children = this.parent.children.filter((child) => child !== this);
      this.parent = null;
    }
  }

  addEventListener(type, handler) {
    const list = this.listeners.get(type) || [];
    list.push(handler);
    this.listeners.set(type, list);
  }

  async dispatch(type) {
    for (const handler of this.listeners.get(type) || []) {
      await handler({ target: this });
    }
  }

  click() {
    return this.dispatch('click');
  }

  querySelectorAll() {
    return [];
  }
}

function findAll(element, predicate, result = []) {
  if (predicate(element)) result.push(element);
  for (const child of element.children) findAll(child, predicate, result);
  return result;
}

test('popup 初始化渲染、切换范围与一键去重', async () => {
  const byId = new Map();
  for (const id of [
    'rescan',
    'prefixRow',
    'prefixInput',
    'prefixHint',
    'protectPinned',
    'preferActive',
    'summary',
    'groups',
    'footerBar',
    'dedupeAll',
    'toast',
  ]) {
    const el = new FakeElement('div');
    el.id = id;
    byId.set(id, el);
  }

  const viewUrl = new FakeElement('button');
  viewUrl.className = 'seg-btn view-btn is-active';
  viewUrl.dataset.view = 'url';
  const viewTitle = new FakeElement('button');
  viewTitle.className = 'seg-btn view-btn';
  viewTitle.dataset.view = 'title';

  const scopeAll = new FakeElement('button');
  scopeAll.className = 'seg-btn scope-btn is-active';
  scopeAll.dataset.scope = 'all';
  const scopeCurrent = new FakeElement('button');
  scopeCurrent.className = 'seg-btn scope-btn';
  scopeCurrent.dataset.scope = 'current';

  const documentStub = {
    getElementById(id) {
      return byId.get(id) || null;
    },
    querySelectorAll(selector) {
      if (selector === '.view-btn') return [viewUrl, viewTitle];
      if (selector === '.scope-btn') return [scopeAll, scopeCurrent];
      return [];
    },
    createElement(tag) {
      return new FakeElement(tag);
    },
  };

  let tabs = [
    { id: 1, windowId: 1, index: 0, url: 'https://a.com/x', title: 'A1', pinned: false, active: false },
    { id: 2, windowId: 1, index: 1, url: 'https://a.com/x', title: 'A2', pinned: false, active: true },
    { id: 3, windowId: 2, index: 0, url: 'https://b.com/y', title: 'B1', pinned: true, active: false },
    { id: 4, windowId: 2, index: 1, url: 'https://b.com/y', title: 'B2', pinned: false, active: false },
    { id: 5, windowId: 1, index: 2, url: 'https://c.com/z', title: 'C1', pinned: false, active: false },
    { id: 6, windowId: 1, index: 3, url: 'https://multica.example/issue/307', title: 'PASI-307 Chrome 插件', pinned: false, active: false },
    { id: 7, windowId: 2, index: 2, url: 'https://multica.example/issue/307/comments', title: '[PASI-307] 评论', pinned: false, active: false },
    { id: 8, windowId: 1, index: 4, url: 'https://multica.example/issue/42', title: 'PASI-42 其他', pinned: false, active: false },
    { id: 9, windowId: 2, index: 3, url: 'https://multica.example/issue/42/detail', title: 'PASI-42 详情', pinned: false, active: false },
    { id: 10, windowId: 1, index: 5, url: 'https://multica.example/issue/999', title: 'JIRA-12 自定义前缀', pinned: false, active: false },
  ];
  const removedCalls = [];
  const savedSettings = [];
  const groupCalls = [];
  const tabGroupUpdates = [];
  const moveCalls = [];
  let nextGroupId = 1;

  const chromeStub = {
    storage: {
      local: {
        async get() {
          return {};
        },
        async set(value) {
          savedSettings.push(value);
        },
      },
    },
    tabs: {
      async query() {
        return tabs;
      },
      async remove(ids) {
        removedCalls.push([...ids]);
        tabs = tabs.filter((tab) => !ids.includes(tab.id));
      },
      async group(options) {
        groupCalls.push(options);
        const groupId = options.groupId != null ? options.groupId : nextGroupId++;
        for (const tab of tabs) {
          if (options.tabIds.includes(tab.id)) tab.groupId = groupId;
        }
        return groupId;
      },
      async move(ids, props) {
        moveCalls.push({ tabIds: [...ids], ...props });
        const windowTabs = tabs
          .filter((tab) => tab.windowId === props.windowId)
          .sort((a, b) => a.index - b.index);
        const moving = new Set(ids);
        const rest = windowTabs.filter((tab) => !moving.has(tab.id));
        const moved = windowTabs.filter((tab) => moving.has(tab.id));
        [...rest, ...moved].forEach((tab, index) => {
          tab.index = index;
        });
      },
    },
    tabGroups: {
      async update(groupId, props) {
        tabGroupUpdates.push({ groupId, ...props });
      },
    },
    windows: {
      async getAll() {
        return [{ id: 1 }, { id: 2 }];
      },
      async getCurrent() {
        return { id: 1 };
      },
    },
    runtime: {
      async sendMessage() {
        return undefined;
      },
    },
  };

  globalThis.document = documentStub;
  globalThis.chrome = chromeStub;

  await import('../popup.js');
  await new Promise((resolve) => setTimeout(resolve, 30));

  const summary = byId.get('summary');
  const groups = byId.get('groups');
  const dedupeAll = byId.get('dedupeAll');
  const toast = byId.get('toast');

  assert.match(summary.textContent, /发现 2 组重复，共 2 个重复标签页/);
  assert.equal(groups.children.length, 2);
  assert.equal(dedupeAll.disabled, false);
  assert.equal(dedupeAll.textContent, '一键去重（关闭 2 个）');

  // 切到“当前窗口”后只剩 windowId=1 的一组。
  await scopeCurrent.click();
  assert.match(summary.textContent, /发现 1 组重复，共 1 个重复标签页/);
  assert.equal(savedSettings.at(-1).settings.scope, 'current');

  // 切回“全部窗口”并执行一键去重。
  await scopeAll.click();
  await dedupeAll.click();
  assert.equal(removedCalls.length, 1);
  assert.deepEqual([...removedCalls[0]].sort((a, b) => a - b), [1, 4]);
  assert.equal(tabs.length, 8);
  assert.equal(dedupeAll.disabled, true);
  assert.equal(toast.textContent, '已关闭 2 个重复标签页');
  assert.equal(findAll(groups, (el) => el.classList.contains('empty-state')).length, 1);

  // 切到“按标题分组”视图：提供创建分组和底部一键分组，不做组内去重。
  await viewTitle.click();
  assert.equal(savedSettings.at(-1).settings.view, 'title');
  assert.equal(byId.get('footerBar').classList.contains('hidden'), false);
  assert.equal(byId.get('prefixRow').classList.contains('hidden'), false);
  assert.match(summary.textContent, /发现 2 个标题分组，共 4 个标签页/);
  assert.equal(groups.children.length, 2);
  assert.equal(dedupeAll.disabled, false);
  assert.equal(dedupeAll.textContent, '一键分组（2 组）');
  assert.equal(findAll(groups, (el) => el.type === 'radio').length, 0);
  let createButtons = findAll(groups, (el) => el.classList.contains('secondary-btn'));
  assert.equal(createButtons.length, 2);
  assert.equal(createButtons[0].textContent, '创建分组');

  // 标题分组里仍保留单个关闭能力。
  let closeButtons = findAll(groups, (el) => el.classList.contains('tab-close-btn'));
  assert.equal(closeButtons.length, 4);
  await closeButtons[1].click();
  assert.equal(removedCalls.length, 2);
  assert.deepEqual(removedCalls[1], [9]);
  assert.equal(tabs.length, 7);
  assert.equal(toast.textContent, '已关闭 1 个标签页');
  assert.match(summary.textContent, /发现 2 个标题分组，共 3 个标签页/);
  assert.equal(dedupeAll.textContent, '一键分组（2 组）');

  // 单个分组创建浏览器标签分组：PASI-307 的标签页分布在两个窗口，各建一个同名分组。
  createButtons = findAll(groups, (el) => el.classList.contains('secondary-btn'));
  await createButtons[0].click();
  assert.equal(groupCalls.length, 2);
  assert.deepEqual(groupCalls[0], { tabIds: [6], createProperties: { windowId: 1 } });
  assert.deepEqual(groupCalls[1], { tabIds: [7], createProperties: { windowId: 2 } });
  assert.equal(tabGroupUpdates.length, 2);
  assert.equal(tabGroupUpdates[0].groupId, 1);
  assert.equal(tabGroupUpdates[0].title, 'PASI-307');
  assert.equal(tabGroupUpdates[0].collapsed, false);
  assert.ok(tabGroupUpdates[0].color);
  assert.equal(tabGroupUpdates[1].groupId, 2);
  assert.equal(tabGroupUpdates[1].title, 'PASI-307');
  assert.equal(toast.textContent, '已创建分组 PASI-307（2 个标签页）');
  assert.match(groups.textContent, /已在浏览器分组中/);
  assert.match(groups.textContent, /已分组/);
  assert.equal(moveCalls.length, 0);

  // 一键分组：已分组的复用原 groupId，其余分组新建，并把未分组标签页移到窗口末尾。
  await dedupeAll.click();
  assert.equal(groupCalls.length, 5);
  assert.deepEqual(groupCalls[2], { groupId: 1, tabIds: [6] });
  assert.deepEqual(groupCalls[3], { groupId: 2, tabIds: [7] });
  assert.deepEqual(groupCalls[4], { tabIds: [8], createProperties: { windowId: 1 } });
  assert.equal(tabGroupUpdates.length, 5);
  assert.equal(tabGroupUpdates[4].groupId, 3);
  assert.equal(tabGroupUpdates[4].title, 'PASI-42');
  assert.equal(tabs.find((tab) => tab.id === 8).groupId, 3);
  assert.equal(moveCalls.length, 1);
  assert.deepEqual(moveCalls[0], { tabIds: [2, 5, 10], windowId: 1, index: -1 });
  assert.equal(toast.textContent, '已创建 2 个分组，3 个未分组标签页已移到末尾');
  assert.deepEqual(
    tabs
      .filter((tab) => tab.windowId === 1)
      .sort((a, b) => a.index - b.index)
      .map((tab) => tab.id),
    [6, 8, 2, 5, 10],
  );

  // 再次点击一键分组：分组已就绪且未分组标签页已在末尾，不再移动。
  await dedupeAll.click();
  assert.equal(groupCalls.length, 8);
  assert.equal(moveCalls.length, 1);
  assert.equal(toast.textContent, '已创建 2 个分组（3 个标签页）');

  // 自定义 4 位字母前缀：加入 JIRA 后，JIRA-12 也会出现在分组里。
  const prefixInput = byId.get('prefixInput');
  const prefixHint = byId.get('prefixHint');
  prefixInput.value = 'PASI, JIRA';
  await prefixInput.dispatch('input');
  assert.match(summary.textContent, /发现 3 个标题分组，共 4 个标签页/);
  assert.equal(groups.children.length, 3);
  assert.equal(dedupeAll.textContent, '一键分组（3 组）');
  assert.equal(prefixHint.textContent, '仅支持 4 位字母，多个前缀用逗号分隔');
  assert.equal(prefixHint.classList.contains('is-error'), false);
  await new Promise((resolve) => setTimeout(resolve, 260));
  assert.deepEqual(savedSettings.at(-1).settings.prefixes, ['PASI', 'JIRA']);

  // 非 4 位字母的前缀被忽略并提示。
  prefixInput.value = 'PASI, XXX';
  await prefixInput.dispatch('input');
  assert.match(summary.textContent, /发现 2 个标题分组，共 3 个标签页/);
  assert.equal(prefixHint.textContent, '已忽略：XXX（前缀需为 4 位字母）');
  assert.equal(prefixHint.classList.contains('is-error'), true);

  prefixInput.value = 'XXX';
  await prefixInput.dispatch('input');
  assert.equal(summary.textContent, '');
  assert.equal(findAll(groups, (el) => el.classList.contains('empty-state')).length, 1);
  assert.match(groups.textContent, /前缀不符合要求/);
  assert.equal(dedupeAll.disabled, true);
  assert.equal(dedupeAll.textContent, '一键分组');

  // 清空前缀后提示配置。
  prefixInput.value = '';
  await prefixInput.dispatch('input');
  assert.equal(summary.textContent, '');
  assert.equal(findAll(groups, (el) => el.classList.contains('empty-state')).length, 1);
  assert.match(groups.textContent, /还没有配置标题前缀/);
  assert.equal(prefixHint.textContent, '仅支持 4 位字母，多个前缀用逗号分隔');
  assert.equal(prefixHint.classList.contains('is-error'), false);
  assert.equal(dedupeAll.disabled, true);

  // 切回“重复标签页”视图后底部按钮恢复为去重。
  await viewUrl.click();
  assert.equal(byId.get('footerBar').classList.contains('hidden'), false);
  assert.equal(dedupeAll.textContent, '一键去重');
});
