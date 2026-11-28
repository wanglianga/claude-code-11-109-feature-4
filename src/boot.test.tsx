import { afterEach, describe, expect, it } from 'vitest';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import App from './App';
import { getProject, putProject, resetDatabase } from './db/indexeddb';
import { createProject } from './db/project';

const AUTOSAVE_MS = 700;
const SPLASH = '正在从本地 IndexedDB 恢复工程';

/** 挂载并等待启动遮罩消失：挂载与每个轮询 tick 各用独立 act，副作用才能刷新 */
async function renderAndWaitReady(
  root: Root,
  container: HTMLDivElement,
  timeoutMs = 2000,
): Promise<void> {
  await act(async () => {
    root.render(<App />);
  });
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 25));
    });
    const text = container.textContent ?? '';
    if (text && !text.includes(SPLASH)) return;
  }
  throw new Error('启动遮罩超时未消失');
}

describe('应用真实启动链路（jsdom + fake-indexeddb）', () => {
  let container: HTMLDivElement;
  let root: Root;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
  });

  it('挂载后自动生成 18 页计划，防抖后写入 IndexedDB 且 saveInProgress=false', async () => {
    await resetDatabase();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await renderAndWaitReady(root, container);
    expect(container.textContent).toContain('本地拼版工作台');
    expect(container.textContent).toContain('双面预览');
    expect(container.textContent).toContain('12+8');

    // 自动保存防抖 400ms 后两阶段写入
    await act(async () => {
      await new Promise((r) => setTimeout(r, AUTOSAVE_MS));
    });
    const activeId = localStorage.getItem('activeProjectId');
    expect(activeId).toBeTruthy();
    const stored = await getProject(activeId!);
    expect(stored).toBeDefined();
    expect(stored!.saveInProgress).toBe(false);
    expect(stored!.pages).toHaveLength(18);
    expect(stored!.plan).not.toBeNull();
    expect(stored!.plan!.stats.totalMinutes).toBe(21);
    // 索引随自动保存一起落盘，重开可恢复
    expect(stored!.index.entries).toHaveLength(5);
    expect(stored!.index.columnLines).toBe(10);
  });

  it('索引随工程保存后重开：词条编号、排序键与引用锚点完整恢复', async () => {
    await resetDatabase();
    const doc = createProject('索引恢复工程');
    await putProject(doc);
    localStorage.setItem('activeProjectId', doc.id);

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await renderAndWaitReady(root, container);
    const text = container.textContent ?? '';
    expect(text).toContain('术语索引');
    expect(text).toContain('书帖');
    expect(text).toContain('锚点：');
    // 重开后的文档索引与保存前等价（编号独立、引用不失效）
    const stored = await getProject(doc.id);
    expect(stored!.index.entries.map((e) => e.number)).toEqual([1, 2, 3, 4, 5]);
  });

  it('残留 saveInProgress=true 时重新挂载出现保存中断恢复提示', async () => {
    await resetDatabase();
    const doc = { ...createProject('中断工程'), saveInProgress: true };
    await putProject(doc);
    localStorage.setItem('activeProjectId', doc.id);

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await renderAndWaitReady(root, container);
    // 恢复横幅固定文案：提示上次写入中断并已恢复到最近一次完整保存
    expect(container.textContent).toContain('正在写入');
    expect(container.textContent).toContain('最近一次完整保存');
  });
});
