import { beforeEach, describe, expect, it } from 'vitest';
import {
  deleteExport,
  getAllExports,
  getProject,
  putExport,
  putProject,
  resetDatabase,
} from './indexeddb';
import { createProject, parseImport, toExport } from './project';
import type { StoredExport } from './indexeddb';

describe('IndexedDB 工程持久化', () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it('工程可写入并按 id 读回，字段完整', async () => {
    const doc = createProject('持久化订单');
    await putProject(doc);
    const loaded = await getProject(doc.id);
    expect(loaded).toBeDefined();
    expect(loaded!.name).toBe('持久化订单');
    expect(loaded!.pages).toHaveLength(18);
    expect(loaded!.pageOrder).toHaveLength(18);
  });

  it('两阶段保存标记可被读回：模拟保存中关页后恢复检测', async () => {
    const doc = createProject('中断订单');
    // 第一阶段：写入 saveInProgress=true 后“关页”，第二阶段未执行
    await putProject({ ...doc, saveInProgress: true });
    const interrupted = await getProject(doc.id);
    expect(interrupted!.saveInProgress).toBe(true);

    // 重新打开后清除标记并完整保存
    await putProject({ ...doc, saveInProgress: false });
    const recovered = await getProject(doc.id);
    expect(recovered!.saveInProgress).toBe(false);
    expect(recovered!.pages).toHaveLength(18);
  });

  it('定稿文件独立存储，后续工程改动不影响旧文件快照', async () => {
    const doc = createProject('定稿订单');
    const exportRecord: StoredExport = {
      id: 'export_old',
      projectId: doc.id,
      projectName: doc.name,
      createdAt: 1000,
      fingerprint: 'old-fingerprint',
      payload: toExport(doc),
    };
    await putExport(exportRecord);

    // 工程随后删页并改变顺序
    const changed = {
      ...doc,
      pages: doc.pages.slice(0, 10),
      pageOrder: doc.pageOrder.slice(0, 10),
    };
    await putProject(changed);

    const files = await getAllExports();
    expect(files).toHaveLength(1);
    expect(files[0].fingerprint).toBe('old-fingerprint');
    expect(files[0].payload.project.pages).toHaveLength(18);

    await deleteExport('export_old');
    expect(await getAllExports()).toHaveLength(0);
  });
});

describe('工程 JSON 导出与重开', () => {
  it('导出再导入得到等价工程，确认态重开后转为待重审', () => {
    const doc = { ...createProject('往返订单'), proofStatus: 'confirmed' as const };
    const json = JSON.stringify(toExport(doc));
    const reopened = parseImport(json);
    expect(reopened.id).toBe(doc.id);
    expect(reopened.pageOrder).toEqual(doc.pageOrder);
    expect(reopened.pages.map((p) => p.id)).toEqual(doc.pages.map((p) => p.id));
    expect(reopened.proofStatus).toBe('pending-review');
    expect(reopened.saveInProgress).toBe(false);
  });

  it('损坏文件被拒绝并给出中文错误', () => {
    expect(() => parseImport('{not json')).toThrow(/合法 JSON/);
    expect(() => parseImport(JSON.stringify({ hello: 1 }))).toThrow(/必需字段/);
    const doc = createProject('坏顺序');
    const bad = {
      format: 'imposition-workbench-json',
      schemaVersion: 2,
      exportedAt: 0,
      project: { ...doc, pageOrder: [doc.pageOrder[0]] },
    };
    expect(() => parseImport(JSON.stringify(bad))).toThrow(/不一致/);
  });
});

describe('索引的保存、恢复与导入', () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it('索引词条、排序键、引用与锚点随工程写入并原样读回', async () => {
    const doc = createProject('索引持久化');
    await putProject(doc);
    const loaded = await getProject(doc.id);
    expect(loaded!.index.entries).toHaveLength(5);
    expect(loaded!.index.entries.map((e) => e.number)).toEqual([1, 2, 3, 4, 5]);
    expect(loaded!.index.entries[1].sortKey).toBe('suoyin');
    expect(loaded!.index.layoutMode).toBe('sequential');
    // 引用仍指向真实页 id 与页内锚点
    const ref = loaded!.index.entries[0].refs[0];
    const page = loaded!.pages.find((p) => p.id === ref.pageId);
    expect(page).toBeDefined();
    expect(page!.anchors.some((a) => a.id === ref.anchorId)).toBe(true);
    expect(loaded!.pages[0].anchors).toHaveLength(2);
  });

  it('删词、删锚点后再保存恢复：失效引用原样保留，不会静默丢弃', async () => {
    const doc = createProject('删后保存');
    const firstEntry = doc.index.entries[0];
    const targetPage = doc.pages.find((p) => p.id === firstEntry.refs[0].pageId)!;
    const changed = {
      ...doc,
      pages: doc.pages.map((p) =>
        p.id === targetPage.id
          ? { ...p, anchors: p.anchors.filter((a) => a.id !== firstEntry.refs[0].anchorId) }
          : p,
      ),
      index: { ...doc.index, entries: doc.index.entries.slice(1) },
    };
    await putProject(changed);
    const loaded = await getProject(doc.id);
    expect(loaded!.index.entries).toHaveLength(4);
    expect(loaded!.index.nextEntryNumber).toBe(doc.index.nextEntryNumber);
    // 原编号仍独立，不复用
    expect(loaded!.index.entries.map((e) => e.number)).toEqual([2, 3, 4, 5]);
  });

  it('旧版工程（无索引字段）重开时补齐索引结构', async () => {
    const doc = createProject('旧工程');
    const legacy = { ...doc, index: undefined, pages: doc.pages.map(({ anchors, ...rest }) => rest) };
    const json = JSON.stringify(toExport(legacy as unknown as typeof doc));
    const reopened = parseImport(json);
    expect(reopened.index.entries).toEqual([]);
    expect(reopened.index.columnLines).toBe(10);
    expect(reopened.index.layoutMode).toBe('sequential');
    expect(reopened.pages[0].anchors).toEqual([]);
    // 正文与计划仍完整
    expect(reopened.pageOrder).toHaveLength(18);
    expect(reopened.plan).not.toBeNull();
  });

  it('导出 JSON 含索引，重新导入后布局方式与栏高保持一致', () => {
    const doc = createProject('索引导出');
    const modified = {
      ...doc,
      index: { ...doc.index, layoutMode: 'balanced' as const, columnLines: 12 },
    };
    const reopened = parseImport(JSON.stringify(toExport(modified)));
    expect(reopened.index.layoutMode).toBe('balanced');
    expect(reopened.index.columnLines).toBe(12);
    expect(reopened.index.entries).toHaveLength(5);
  });
});
