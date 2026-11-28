import { describe, expect, it } from 'vitest';
import {
  bodyPageNumbers,
  buildIndexExport,
  diffLayouts,
  entryPositions,
  formatPageNumbers,
  layoutIndex,
  resolveIndex,
  seeAlsoCyclePath,
  sortedEntries,
  validateIndex,
  type MeasuredEntry,
} from './indexing';
import type { BodyIndex, IndexEntry, IndexReference, ProjectDocument } from './types';
import { createProject } from '../db/project';

function ref(pageId: string, anchorId: string, id = `${pageId}-${anchorId}`): IndexReference {
  return { id: `ref_${id}`, pageId, anchorId };
}

function entry(over: Partial<IndexEntry> & Pick<IndexEntry, 'id' | 'number' | 'display'>): IndexEntry {
  return {
    sortKey: over.display,
    note: '',
    refs: [],
    seeAlso: [],
    ...over,
  };
}

function measured(
  items: Array<{ id: string; number: number; display: string; h: number; pages?: string }>,
): MeasuredEntry[] {
  return items.map((x) => ({
    entryId: x.id,
    number: x.number,
    display: x.display,
    segments: [],
    pageLabel: x.pages ?? '',
    seeAlsoNumbers: [],
    jumpTargets: [],
    heightLines: x.h,
  }));
}

describe('正文编号与索引独立性', () => {
  it('正文从 1 编号，索引词条编号不影响正文章节号', () => {
    const numbers = bodyPageNumbers(['a', 'b', 'c']);
    expect(numbers.get('a')).toBe(1);
    expect(numbers.get('c')).toBe(3);
  });

  it('示例工程的词条编号与正文页数是独立序列', () => {
    const doc = createProject('编号测试');
    expect(doc.index.entries.map((e) => e.number)).toEqual([1, 2, 3, 4, 5]);
    expect(doc.pageOrder).toHaveLength(18);
    // 索引页不占正文编号：正文页仍是 18 页，与索引词条数无关
    expect(bodyPageNumbers(doc.pageOrder).size).toBe(18);
  });
});

describe('排序与同名不同编号', () => {
  it('按排序键排序，同名不同编号各自保留，不合并', () => {
    const index: BodyIndex = {
      layoutMode: 'sequential',
      columnLines: 10,
      nextEntryNumber: 4,
      entries: [
        entry({ id: 'e1', number: 1, display: '苹果', sortKey: 'pingguo' }),
        entry({ id: 'e2', number: 2, display: '苹果', sortKey: 'pingguo-b' }),
        entry({ id: 'e3', number: 3, display: '香蕉', sortKey: 'xiangjiao' }),
      ],
    };
    const sorted = sortedEntries(index);
    expect(sorted.map((e) => e.number)).toEqual([1, 2, 3]);
    expect(sorted.filter((e) => e.display === '苹果')).toHaveLength(2);
  });

  it('显示词改变不改变独立编号', () => {
    const index: BodyIndex = {
      layoutMode: 'sequential',
      columnLines: 10,
      nextEntryNumber: 3,
      entries: [
        entry({ id: 'e1', number: 1, display: '旧词', sortKey: 'a' }),
        entry({ id: 'e2', number: 2, display: '另一词', sortKey: 'z' }),
      ],
    };
    const sorted = sortedEntries(index);
    expect(sorted[0].number).toBe(1);
    expect(sorted[0].display).toBe('旧词');
  });

  it('排序键为空时退回显示词排序（不是一律排最前）', () => {
    const index: BodyIndex = {
      layoutMode: 'sequential',
      columnLines: 10,
      nextEntryNumber: 4,
      entries: [
        entry({ id: 'e2', number: 2, display: 'zebra', sortKey: '' }),
        entry({ id: 'e1', number: 1, display: 'apple', sortKey: '' }),
        entry({ id: 'e3', number: 3, display: 'middle', sortKey: 'm' }),
      ],
    };
    const sorted = sortedEntries(index);
    // 空键退回显示词：apple < m(middle) < zebra
    expect(sorted.map((e) => e.id)).toEqual(['e1', 'e3', 'e2']);
  });
});

describe('页码去重与连续页压缩', () => {
  it('同一词同页多处只列一次，1、2、3、5、5 显示 1—3、5', () => {
    expect(formatPageNumbers([1, 2, 3, 5, 5])).toBe('1—3、5');
    expect(formatPageNumbers([5, 5, 5])).toBe('5');
    expect(formatPageNumbers([1, 2])).toBe('1、2');
    expect(formatPageNumbers([1, 2, 3, 4])).toBe('1—4');
  });

  it('重复引用被折叠，页码随正文调序一起更新', () => {
    const base = createProject('页码顺序');
    const pageA = base.pages[0];
    const pageB = base.pages[1];
    const index: BodyIndex = {
      layoutMode: 'sequential',
      columnLines: 10,
      nextEntryNumber: 2,
      entries: [
        entry({
          id: 'e1',
          number: 1,
          display: '术语',
          refs: [
            ref(pageA.id, pageA.anchors[0].id),
            ref(pageA.id, pageA.anchors[1].id),
            ref(pageB.id, pageB.anchors[0].id),
          ],
        }),
      ],
    };
    const doc: ProjectDocument = { ...base, index };
    const resolved = resolveIndex(doc);
    expect(resolved.entries[0].pageNumbers).toEqual([1, 2]);
    expect(resolved.entries[0].duplicatedRefCount).toBe(0);
    // 把第 2 页移到第 1 位：引用绑定稳定页 id，页码随之更新
    const reordered: ProjectDocument = {
      ...doc,
      pageOrder: [pageB.id, pageA.id, ...doc.pageOrder.slice(2)],
    };
    const after = resolveIndex(reordered);
    expect(after.entries[0].pageNumbers).toEqual([1, 2]);
    expect(after.entries[0].resolvedRefs[0].pageId).toBe(pageB.id);
    expect(after.entries[0].resolvedRefs[0].pageNumber).toBe(1);
  });

  it('页内重复锚点只算一次：同页多处不重复列页', () => {
    const base = createProject('同页多处');
    const page = base.pages[0];
    const index: BodyIndex = {
      layoutMode: 'sequential',
      columnLines: 10,
      nextEntryNumber: 2,
      entries: [
        entry({
          id: 'e1',
          number: 1,
          display: '术语',
          refs: [
            ref(page.id, page.anchors[0].id),
            ref(page.id, page.anchors[0].id),
          ],
        }),
      ],
    };
    const resolved = resolveIndex({ ...base, index });
    expect(resolved.entries[0].pageNumbers).toEqual([1]);
  });
});

describe('参见：不悬空、不自指、不成环', () => {
  function docWith(entries: IndexEntry[]): ProjectDocument {
    const base = createProject('参见');
    return {
      ...base,
      index: {
        entries,
        layoutMode: 'sequential',
        columnLines: 10,
        nextEntryNumber: entries.length + 1,
      },
    };
  }

  it('参见悬空被检出并指出具体词条', () => {
    const doc = docWith([
      entry({ id: 'e1', number: 1, display: '甲', refs: [ref('p1', 'a1')], seeAlso: ['missing'] }),
    ]);
    const report = validateIndex(doc);
    expect(report.ok).toBe(false);
    expect(report.seeAlso[0].kind).toBe('dangling');
    expect(report.seeAlso[0].message).toContain('不存在');
  });

  it('自指与重复参见被检出', () => {
    const doc = docWith([
      entry({ id: 'e1', number: 1, display: '甲', refs: [ref('p1', 'a1')], seeAlso: ['e1'] }),
    ]);
    const report = validateIndex(doc);
    expect(report.seeAlso.some((x) => x.kind === 'self')).toBe(true);

    const dup = docWith([
      entry({ id: 'e1', number: 1, display: '甲', refs: [ref('p1', 'a1')], seeAlso: ['e2', 'e2'] }),
      entry({ id: 'e2', number: 2, display: '乙', refs: [ref('p1', 'a2')] }),
    ]);
    expect(validateIndex(dup).seeAlso.some((x) => x.kind === 'duplicate')).toBe(true);
  });

  it('参见成环被检出，环路径可读', () => {
    const doc = docWith([
      entry({ id: 'e1', number: 1, display: '甲', refs: [ref('p1', 'a1')], seeAlso: ['e2'] }),
      entry({ id: 'e2', number: 2, display: '乙', refs: [ref('p1', 'a2')], seeAlso: ['e3'] }),
      entry({ id: 'e3', number: 3, display: '丙', refs: [ref('p1', 'a3')], seeAlso: ['e1'] }),
    ]);
    const report = validateIndex(doc);
    const cycle = report.seeAlso.filter((x) => x.kind === 'cycle');
    expect(cycle.length).toBeGreaterThan(0);
    expect(cycle[0].message).toContain('→');
  });

  it('新增参见前置检查：会成环时返回环路径', () => {
    const index: BodyIndex = {
      layoutMode: 'sequential',
      columnLines: 10,
      nextEntryNumber: 3,
      entries: [
        entry({ id: 'e1', number: 1, display: '甲', seeAlso: ['e2'] }),
        entry({ id: 'e2', number: 2, display: '乙', seeAlso: ['e1'] }),
      ],
    };
    expect(seeAlsoCyclePath(index, 'e1', 'e1')).toContain('自身');
    // 已有 e1→e2，再加 e2→e1 即形成环
    expect(seeAlsoCyclePath(index, 'e2', 'e1')).toContain('→');
    expect(seeAlsoCyclePath(index, 'e1', 'e2')).toContain('→');
  });
});

describe('失效引用：删锚点/删页都指出具体引用', () => {
  it('删锚点后指出该词条的具体失效引用', () => {
    const base = createProject('删锚点');
    const page = base.pages[0];
    const index: BodyIndex = {
      layoutMode: 'sequential',
      columnLines: 10,
      nextEntryNumber: 2,
      entries: [
        entry({ id: 'e1', number: 1, display: '术语', refs: [ref(page.id, page.anchors[0].id)] }),
      ],
    };
    // 删除被引用的锚点（不含引用修补）
    const doc: ProjectDocument = {
      ...base,
      index,
      pages: base.pages.map((p, i) =>
        i === 0 ? { ...p, anchors: p.anchors.slice(1) } : p,
      ),
    };
    const report = validateIndex(doc);
    expect(report.references).toHaveLength(1);
    expect(report.references[0].reason).toBe('missing-anchor');
    expect(report.references[0].entryNumber).toBe(1);
    expect(report.references[0].message).toContain('已删除的锚点');
  });

  it('删页后指出失效引用，且空词条被检出', () => {
    const base = createProject('删页');
    const page = base.pages[0];
    const index: BodyIndex = {
      layoutMode: 'sequential',
      columnLines: 10,
      nextEntryNumber: 2,
      entries: [
        entry({ id: 'e1', number: 1, display: '术语', refs: [ref(page.id, page.anchors[0].id)] }),
      ],
    };
    const doc: ProjectDocument = {
      ...base,
      index,
      pages: base.pages.filter((p) => p.id !== page.id),
      pageOrder: base.pageOrder.filter((id) => id !== page.id),
    };
    const report = validateIndex(doc);
    expect(report.references[0].reason).toBe('missing-page');
    expect(report.emptyEntries).toHaveLength(1);
    expect(report.ok).toBe(false);
  });
});

describe('两栏布局：顺排与平衡（题面算例）', () => {
  // 排序后高 2、6、2、2、4 行，每栏 10 行
  const five = measured([
    { id: 'a', number: 1, display: '书帖', h: 2, pages: '1' },
    { id: 'b', number: 2, display: '索引', h: 6, pages: '2' },
    { id: 'c', number: 3, display: '页码', h: 2, pages: '3' },
    { id: 'd', number: 4, display: '正文', h: 2, pages: '4' },
    { id: 'e', number: 5, display: '装订', h: 4, pages: '5' },
  ]);

  it('顺排：左栏 10 行、右栏 6 行，均一页', () => {
    const layout = layoutIndex(five, 10, 'sequential');
    expect(layout.pages).toHaveLength(1);
    expect(layout.pages[0].columns[0].usedLines).toBe(10);
    expect(layout.pages[0].columns[1].usedLines).toBe(6);
    expect(layout.pages[0].breakpoint).toBe(3);
    expect(layout.metrics.breakpoints).toEqual([3]);
    expect(layout.metrics.trialCount).toBe(0);
    expect(layout.metrics.blankLines).toEqual([0, 4]);
    expect(layout.metrics.placedEntries).toBe(5);
  });

  it('平衡：8/8，均一页，记录断点、留白与试排次数', () => {
    const layout = layoutIndex(five, 10, 'balanced');
    expect(layout.pages).toHaveLength(1);
    expect(layout.pages[0].columns[0].usedLines).toBe(8);
    expect(layout.pages[0].columns[1].usedLines).toBe(8);
    expect(layout.pages[0].breakpoint).toBe(2);
    expect(layout.metrics.breakpoints).toEqual([2]);
    // 5 条窗口内枚举 k=1..4，共试排 4 次（多于顺排的 0 次）
    expect(layout.metrics.trialCount).toBe(4);
    expect(layout.metrics.blankLines).toEqual([2, 2]);
    // 条目顺序不变，词名与页码都完整落在同一栏
    const flat = [...layout.pages[0].columns[0].items, ...layout.pages[0].columns[1].items];
    expect(flat.map((x) => x.entryId)).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(flat.map((x) => x.heightLines)).toEqual([2, 6, 2, 2, 4]);
  });

  it('顺排可能右栏空（试排少），平衡会把两栏都排上', () => {
    const items = measured([
      { id: 'a', number: 1, display: '甲', h: 4 },
      { id: 'b', number: 2, display: '乙', h: 6 },
    ]);
    const seq = layoutIndex(items, 10, 'sequential');
    expect(seq.pages).toHaveLength(1);
    expect(seq.pages[0].columns[0].usedLines).toBe(10);
    expect(seq.pages[0].columns[1].usedLines).toBe(0); // 右栏空
    expect(seq.metrics.trialCount).toBe(0);

    const bal = layoutIndex(items, 10, 'balanced');
    expect(bal.pages[0].columns[0].usedLines).toBe(4);
    expect(bal.pages[0].columns[1].usedLines).toBe(6);
    expect(bal.pages[0].columns[0].items).toHaveLength(1);
    expect(bal.pages[0].columns[1].items).toHaveLength(1);
    expect(bal.metrics.trialCount).toBeGreaterThan(0);
  });

  it('末项变长：未改前项从右栏挪到左栏，diff 指出挪位', () => {
    const before = layoutIndex(five, 10, 'balanced');
    // 末项从 4 行变 8 行（原 2、6、2、2、4 → 2、6、2、2、8，总计 20）
    const afterItems = measured([
      { id: 'a', number: 1, display: '书帖', h: 2, pages: '1' },
      { id: 'b', number: 2, display: '索引', h: 6, pages: '2' },
      { id: 'c', number: 3, display: '页码', h: 2, pages: '3' },
      { id: 'd', number: 4, display: '正文', h: 2, pages: '4' },
      { id: 'e', number: 5, display: '装订', h: 8, pages: '5' },
    ]);
    const after = layoutIndex(afterItems, 10, 'balanced');
    expect(after.pages).toHaveLength(1);
    expect(after.pages[0].breakpoint).toBe(3);
    expect(after.pages[0].columns[0].usedLines).toBe(10);
    expect(after.pages[0].columns[1].usedLines).toBe(10);

    const prevHeights = new Map([
      ['a', 2], ['b', 6], ['c', 2], ['d', 2], ['e', 4],
    ]);
    const nextHeights = new Map([
      ['a', 2], ['b', 6], ['c', 2], ['d', 2], ['e', 8],
    ]);
    const moved = diffLayouts(before, after, prevHeights, nextHeights);
    const c = moved.find((m) => m.entryId === 'c');
    expect(c).toBeDefined();
    expect(c!.heightChanged).toBe(false); // 第 3 项自身没改
    expect(c!.from?.column).toBe(1);
    expect(c!.to?.column).toBe(0);
    const e = moved.find((m) => m.entryId === 'e');
    expect(e!.heightChanged).toBe(true);
  });

  it('超高条目不得跨栏、不缩字号：单独报告并保持原高度', () => {
    const items = measured([
      { id: 'a', number: 1, display: '甲', h: 12 },
      { id: 'b', number: 2, display: '乙', h: 4 },
    ]);
    const layout = layoutIndex(items, 10, 'sequential');
    expect(layout.overflow).toHaveLength(1);
    expect(layout.overflow[0].heightLines).toBe(12);
    expect(layout.overflow[0].message).toContain('须交编辑缩短说明');
    expect(layout.overflow[0].message).toContain('不会暗减字号');
    // 超高条目不进入栏内，但条目高度原样保留（未缩字号）
    expect(layout.metrics.placedEntries).toBe(1);
    expect(layout.metrics.overflowEntries).toBe(1);
    const flat = [...layout.pages[0].columns[0].items, ...layout.pages[0].columns[1].items];
    expect(flat.map((x) => x.entryId)).toEqual(['b']);
  });

  it('两高条目排不进同页时右栏留空而不溢出栏外', () => {
    // 两条 7 行：合计 14 超过两栏 20 可装，但窗口内只有 k=1 一种断点，7+7 超栏高
    const items = measured([
      { id: 'a', number: 1, display: '甲', h: 7 },
      { id: 'b', number: 2, display: '乙', h: 7 },
    ]);
    const layout = layoutIndex(items, 10, 'balanced');
    // 每条 7 行 <= 10 行，不算超高；两栏分别容纳，绝不出现 >10 行的栏
    for (const page of layout.pages) {
      for (const col of page.columns) {
        expect(col.usedLines).toBeLessThanOrEqual(10);
      }
    }
    expect(layout.metrics.placedEntries).toBe(2);
    expect(layout.overflow).toHaveLength(0);
  });

  it('条目位置映射可用于跳转', () => {
    const layout = layoutIndex(five, 10, 'balanced');
    const pos = entryPositions(layout);
    expect(pos.get('a')).toMatchObject({ pageIndex: 0, column: 0, row: 0 });
    expect(pos.get('b')).toMatchObject({ pageIndex: 0, column: 0, row: 1 });
    expect(pos.get('c')).toMatchObject({ pageIndex: 0, column: 1, row: 0 });
  });
});

describe('导出索引沿用屏幕正文编号与排序', () => {
  it('导出条目顺序与页码与屏幕解析一致', () => {
    const doc = createProject('导出');
    const resolved = resolveIndex(doc);
    const layout = layoutIndex(
      resolved.entries.map((r, i) => ({
        entryId: r.entry.id,
        number: r.entry.number,
        display: r.entry.display,
        segments: r.segments,
        pageLabel: formatPageNumbers(r.pageNumbers),
        seeAlsoNumbers: r.seeAlsoNumbers,
        jumpTargets: r.resolvedRefs.map((x) => ({
          pageNumber: x.pageNumber,
          pageId: x.pageId,
          anchorId: x.anchorId,
        })),
        heightLines: [2, 6, 2, 2, 4][i] ?? 2,
      })),
      10,
      'sequential',
    );
    const exported = buildIndexExport(doc, resolved, layout);
    expect(exported.format).toBe('imposition-workbench-index-json');
    expect(exported.entries.map((e) => e.number)).toEqual(
      resolved.entries.map((r) => r.entry.number),
    );
    expect(exported.entries.map((e) => e.display)).toEqual(
      resolved.entries.map((r) => r.entry.display),
    );
    expect(exported.entries.map((e) => e.pages)).toEqual(
      resolved.entries.map((r) => formatPageNumbers(r.pageNumbers)),
    );
    expect(exported.bodyPageCount).toBe(18);
    expect(exported.bodyPages.map((p) => p.pageNumber)).toEqual(
      Array.from({ length: 18 }, (_, i) => i + 1),
    );
    expect(exported.layoutMetrics.breakpoints).toEqual(layout.metrics.breakpoints);
  });
});

describe('示例索引精确复现题面算例', () => {
  it('示例词条按排序键得到 2、6、2、2、4 行的五项', () => {
    const doc = createProject('算例');
    const resolved = resolveIndex(doc);
    const heights = resolved.entries.map((r) => {
      const noteLines = r.entry.note.split('\n').filter(Boolean).length;
      const see = r.seeAlsoNumbers.length > 0 ? 1 : 0;
      return 1 + noteLines + see;
    });
    expect(heights).toEqual([2, 6, 2, 2, 4]);
    expect(resolved.entries.map((r) => r.entry.display)).toEqual([
      '书帖',
      '索引',
      '页码',
      '正文',
      '装订',
    ]);
  });
});
