import { afterEach, describe, expect, it } from 'vitest';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { useReducer } from 'react';
import { AppLayout } from '../App';
import { createProject } from '../db/project';
import { formatPageNumbers, resolveIndex } from '../domain/indexing';
import { projectReducer } from '../state/reducer';
import { ProjectContext, type ProjectContextValue } from '../state/ProjectContext';
import { FOCUS_ANCHOR_EVENT, computeIndexLayout } from './IndexPanel';

function harness(doc: ReturnType<typeof createProject>, dispatch = () => undefined) {
  const state = projectReducer({ doc, confirmError: null }, { type: 'load', doc });
  const value: ProjectContextValue = {
    doc: state.doc,
    confirmError: null,
    isSaving: false,
    recoveryNotice: null,
    dispatch,
    newProject: async () => undefined,
    openProject: async () => undefined,
    importProject: async () => undefined,
    removeProject: async () => undefined,
    downloadExport: () => undefined,
    saveProofFile: async () => ({
      id: 'x',
      projectId: state.doc.id,
      projectName: state.doc.name,
      createdAt: 0,
      fingerprint: 'x',
      payload: {
        format: 'imposition-workbench-json',
        schemaVersion: 2,
        exportedAt: 0,
        project: state.doc,
      },
    }),
    dismissRecovery: () => undefined,
  };
  return {
    state,
    element: (
      <ProjectContext.Provider value={value}>
        <AppLayout />
      </ProjectContext.Provider>
    ),
  };
}

/** 测试用：接入真实 reducer，让界面上的点击真正驱动状态（不落库） */
function useDoc(initialDoc: ReturnType<typeof createProject>) {
  const [state, dispatch] = useReducer(projectReducer, null, () => ({
    doc: initialDoc,
    confirmError: null,
  }));
  const value: ProjectContextValue = {
    doc: state.doc,
    confirmError: state.confirmError,
    isSaving: false,
    recoveryNotice: null,
    dispatch,
    newProject: async () => undefined,
    openProject: async () => undefined,
    importProject: async () => undefined,
    removeProject: async () => undefined,
    downloadExport: () => undefined,
    saveProofFile: async () => ({
      id: 'x',
      projectId: state.doc.id,
      projectName: state.doc.name,
      createdAt: 0,
      fingerprint: 'x',
      payload: {
        format: 'imposition-workbench-json',
        schemaVersion: 2,
        exportedAt: 0,
        project: state.doc,
      },
    }),
    dismissRecovery: () => undefined,
  };
  return value;
}

function liveHarness(initialDoc: ReturnType<typeof createProject>) {
  function Live() {
    const value = useDoc(initialDoc);
    return (
      <ProjectContext.Provider value={value}>
        <AppLayout />
      </ProjectContext.Provider>
    );
  }
  return <Live />;
}

describe('索引面板渲染与分栏算例（真实文本）', () => {
  let container: HTMLDivElement | undefined;
  let root: Root | undefined;

  afterEach(() => {
    if (root) act(() => root!.unmount());
    container?.remove();
    container = undefined;
    root = undefined;
  });

  async function mount(doc = createProject('索引界面')) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    const h = harness(doc);
    await act(async () => {
      root!.render(h.element);
    });
    return h;
  }

  async function mountLive(doc = createProject('索引交互')) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(liveHarness(doc));
    });
  }

  it('首屏渲染索引词条、两栏预览与测量/试排统计，并跳过启动遮罩', async () => {
    await mount();
    const text = container!.textContent ?? '';
    expect(text).toContain('术语索引');
    expect(text).toContain('书帖');
    expect(text).toContain('索引');
    expect(text).toContain('测量 5 条');
    expect(text).toContain('栏内留白');
    // 顺排算例：左栏 10 行、右栏 6 行，断点 3
    expect(text).toContain('左栏断点 3');
    expect(text).toMatch(/左 10 行 \/ 右 6 行/);
  });

  it('jsdom 无法真实测量时按声明内容计行：五个词条高 2、6、2、2、4', async () => {
    await mount();
    const entries = container!.querySelectorAll('.index-column .index-entry');
    expect(entries).toHaveLength(5);
    const lines = [...entries].map((el) => Number(el.getAttribute('data-lines')));
    expect(lines).toEqual([2, 6, 2, 2, 4]);
  });

  it('点击预览页码派发跳转事件，携带稳定页 id 与锚点 id', async () => {
    await mount();
    const doc = createProject('跳转');
    // 用与界面相同的领域解析验证目标正确
    const resolved = resolveIndex(doc);
    const firstRef = resolved.entries[0].resolvedRefs[0];
    expect(firstRef.pageNumber).toBeGreaterThan(0);

    const buttons = container!.querySelectorAll<HTMLButtonElement>('.index-page-link');
    expect(buttons.length).toBeGreaterThan(0);
    let detail: unknown = null;
    const handler = (e: Event) => {
      detail = (e as CustomEvent).detail;
    };
    window.addEventListener(FOCUS_ANCHOR_EVENT, handler);
    await act(async () => {
      buttons[0].click();
    });
    window.removeEventListener(FOCUS_ANCHOR_EVENT, handler);
    expect(detail).toMatchObject({
      pageId: expect.any(String),
      anchorId: expect.any(String),
    });
  });

  it('正文面板显示每页锚点，点击索引页码后高亮对应锚点', async () => {
    await mountLive();
    const text = container!.textContent ?? '';
    expect(text).toContain('锚点：');
    const btn = container!.querySelector<HTMLButtonElement>('.index-page-link')!;
    await act(async () => {
      btn.click();
    });
    // 正文面板出现定位说明，锚点被激活
    const focused = container!.querySelector('.anchor-chip--active');
    expect(focused).toBeTruthy();
    const note = container!.querySelector('.anchor-focus-note');
    expect(note).toBeTruthy();
    expect(note!.textContent).toContain('已定位到');
  });

  it('删锚点后界面指出失效引用，点“删除该失效引用”后恢复可确认', async () => {
    await mountLive();
    // 删除被首个词条引用的、第 1 页第一个锚点
    const firstDelete = container!.querySelector<HTMLButtonElement>(
      '.anchor-list .ref-chip__x',
    )!;
    await act(async () => {
      firstDelete.click();
    });
    const issues = container!.querySelector('.index-issues');
    expect(issues).toBeTruthy();
    const issueText = issues!.textContent ?? '';
    expect(issueText).toContain('已删除的锚点');
    expect(issueText).toContain('词条');
    const fix = issues!.querySelector<HTMLButtonElement>('button')!;
    expect(fix.textContent).toContain('删除该失效引用');

    // 修复前确认按钮被禁用
    const confirmBtn = [...container!.querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => b.textContent === '确认校样定稿',
    )!;
    expect(confirmBtn.disabled).toBe(true);

    await act(async () => {
      fix.click();
    });
    // 空词条仍会拦截（有效引用被删光），但失效引用本身已消失
    expect(container!.querySelector('.index-issues')?.textContent).toContain('没有任何有效正文引用');
  });

  it('切到平衡分栏，预览变为左 8 / 右 8、断点 2、试排 4', async () => {
    await mountLive();
    const balancedInput = [...container!.querySelectorAll<HTMLInputElement>(
      'input[name="index-layout"]',
    )].find((el) => el.value === 'balanced' || el.parentElement?.textContent?.includes('平衡'))!;
    await act(async () => {
      balancedInput.click();
    });
    const text = container!.textContent ?? '';
    expect(text).toMatch(/左 8 行 \/ 右 8 行/);
    expect(text).toContain('左栏断点 2');
    expect(text).toContain('试排 4 次');
  });

  it('末项变长后平衡重排：词条「页码」从未改却换栏，界面写出挪位提示', async () => {
    await mountLive();
    // 切到平衡，得到稳定基线 8/8
    const balancedInput = [...container!.querySelectorAll<HTMLInputElement>(
      'input[name="index-layout"]',
    )].find((el) => el.value === 'balanced' || el.parentElement?.textContent?.includes('平衡'))!;
    await act(async () => {
      balancedInput.click();
    });
    // 找到「装订」词条的说明框，把末项从 4 行（1+3 行说明）加长到 8 行（1+7 行说明）
    const notes = [...container!.querySelectorAll<HTMLTextAreaElement>('.entry-note')];
    const zhudingNote = notes[4]; // 词条编辑按创建顺序排列，第 5 条为装订
    const bigger = [
      '每帖装订一次',
      '装订按份数计时',
      '空白只补在书尾',
      '装订顺序决定翻阅',
      '装订折手对齐',
      '装订前需压平',
      '装订后裁切',
    ].join('\n');
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        'value',
      )!.set!;
      setter.call(zhudingNote, bigger);
      zhudingNote.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const text = container!.textContent ?? '';
    expect(text).toContain('左栏断点 3');
    expect(text).toMatch(/左 10 行 \/ 右 10 行/);
    expect(text).toContain('上次重排后');
    expect(text).toContain('因断点移动');
    expect(text).toContain('「页码」');
  });
});

describe('分栏纯计算（与界面共用同一布局函数）', () => {
  it('题面 2/6/2/2/4、每栏 10 行：顺排 10/6、平衡 8/8，均一页', () => {
    const doc = createProject('分栏算例');
    const resolved = resolveIndex(doc);
    const heights = new Map([
      [resolved.entries[0].entry.id, 2],
      [resolved.entries[1].entry.id, 6],
      [resolved.entries[2].entry.id, 2],
      [resolved.entries[3].entry.id, 2],
      [resolved.entries[4].entry.id, 4],
    ]);

    const seq = computeIndexLayout(resolved, 10, 'sequential', heights);
    expect(seq.pages).toHaveLength(1);
    expect(seq.pages[0].columns[0].usedLines).toBe(10);
    expect(seq.pages[0].columns[1].usedLines).toBe(6);
    expect(seq.metrics.breakpoints).toEqual([3]);
    expect(seq.metrics.trialCount).toBe(0);
    expect(seq.metrics.blankLines).toEqual([0, 4]);

    const bal = computeIndexLayout(resolved, 10, 'balanced', heights);
    expect(bal.pages).toHaveLength(1);
    expect(bal.pages[0].columns[0].usedLines).toBe(8);
    expect(bal.pages[0].columns[1].usedLines).toBe(8);
    expect(bal.metrics.breakpoints).toEqual([2]);
    expect(bal.metrics.trialCount).toBe(4);
    expect(bal.metrics.blankLines).toEqual([2, 2]);

    // 两栏条目顺序一致，词名与页码不跨栏
    const flat = [
      ...bal.pages[0].columns[0].items,
      ...bal.pages[0].columns[1].items,
    ];
    expect(flat.map((x) => x.entryId)).toEqual(
      resolved.entries.map((r) => r.entry.id),
    );
    expect(flat.map((x) => x.pageLabel)).toEqual([
      '1',
      '2',
      '3',
      '4',
      '5',
    ]);
    expect(flat.every((x) => x.pageLabel === formatPageNumbers(x.segments.map((s) => s.first)))).toBe(true);
  });
});
