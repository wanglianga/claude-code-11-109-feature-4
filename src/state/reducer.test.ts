import { describe, expect, it } from 'vitest';
import { projectReducer, type ReducerResult } from './reducer';
import { createProject } from '../db/project';
import { resolveIndex, validateIndex } from '../domain/indexing';
import { validatePlan } from '../domain/validate';

function freshState(): ReducerResult {
  return projectReducer(
    { doc: createProject('测试订单'), confirmError: null },
    { type: 'load', doc: createProject('测试订单') },
  );
}

describe('状态机：编辑、拖动与定稿失效', () => {
  it('初始 18 页示例计划可通过校验', () => {
    const state = freshState();
    expect(state.doc.pageOrder).toHaveLength(18);
    expect(state.doc.plan).not.toBeNull();
    expect(validatePlan(state.doc.plan!).ok).toBe(true);
    expect(state.doc.proofStatus).toBe('draft');
  });

  it('连续拖同页（from === to）是空操作，计划与版本不变', () => {
    const state = freshState();
    const before = state.doc.contentVersion;
    const orderBefore = [...state.doc.pageOrder];
    const next = projectReducer(state, { type: 'movePage', fromIndex: 3, toIndex: 3 });
    expect(next).toBe(state);
    expect(next.doc.pageOrder).toEqual(orderBefore);
    expect(next.doc.contentVersion).toBe(before);
  });

  it('拖动到不同位置会重排顺序并重新生成计划', () => {
    const state = freshState();
    const firstId = state.doc.pageOrder[0];
    const secondId = state.doc.pageOrder[1];
    const next = projectReducer(state, { type: 'movePage', fromIndex: 0, toIndex: 2 });
    expect(next.doc.pageOrder[2]).toBe(firstId);
    expect(next.doc.contentVersion).toBe(state.doc.contentVersion + 1);
    // 计划由新顺序映射：页位 1 变成原第二页，被移动的首页现在在局部页位 3
    expect(next.doc.plan!.signatures[0].slotToPageId[1]).toBe(secondId);
    expect(next.doc.plan!.signatures[0].slotToPageId[3]).toBe(firstId);
  });

  it('删除正文改变空白：18 页删 1 页后 12+8 方案变 3 空白', () => {
    const state = freshState();
    const targetId = state.doc.pageOrder[0];
    const next = projectReducer(state, { type: 'deletePage', pageId: targetId });
    expect(next.doc.pageOrder).toHaveLength(17);
    // 12+8 容量 20 - 17 = 3 空白
    expect(next.doc.plan!.stats.blankCount).toBe(3);
    expect(validatePlan(next.doc.plan!).ok).toBe(true);
  });

  it('确认定稿后再改份数，计划转待重审且保留旧快照', () => {
    let state = freshState();
    state = projectReducer(state, { type: 'confirmProof' });
    expect(state.doc.proofStatus).toBe('confirmed');
    expect(state.doc.confirmedSnapshot).not.toBeNull();
    const snapshot = state.doc.confirmedSnapshot!;

    state = projectReducer(state, { type: 'setCopies', copies: 3 });
    expect(state.doc.proofStatus).toBe('pending-review');
    // 旧快照仍在，旧文件仍可对应旧内容
    expect(state.doc.confirmedSnapshot).toEqual(snapshot);
    expect(state.doc.copies).toBe(3);
  });

  it('确认定稿后换页（编辑文字）同样转待重审', () => {
    let state = freshState();
    state = projectReducer(state, { type: 'confirmProof' });
    const pageId = state.doc.pageOrder[0];
    state = projectReducer(state, {
      type: 'updatePage',
      pageId,
      patch: { title: '改过的标题' },
    });
    expect(state.doc.proofStatus).toBe('pending-review');
  });

  it('超限方案确认被拦截并返回错误，状态保持草稿', () => {
    let state = freshState();
    state = projectReducer(state, { type: 'setTimeLimit', timeLimit: 5 });
    const blocked = projectReducer(state, { type: 'confirmProof' });
    expect(blocked.doc.proofStatus).toBe('draft');
    expect(blocked.confirmError).toContain('工时');
  });

  it('份数小于 1 会被归一化，非法输入不产生 NaN', () => {
    const state = freshState();
    const next = projectReducer(state, { type: 'setCopies', copies: Number('abc') });
    expect(next.doc.copies).toBeGreaterThanOrEqual(1);
  });
});

describe('状态机：术语索引与锚点', () => {
  it('示例索引通过完整性校验，可确认定稿', () => {
    const state = freshState();
    expect(validateIndex(state.doc).ok).toBe(true);
    const confirmed = projectReducer(state, { type: 'confirmProof' });
    expect(confirmed.confirmError).toBeNull();
    expect(confirmed.doc.proofStatus).toBe('confirmed');
  });

  it('删锚点后确认被拦截，并指出具体失效引用；修复后可确认', () => {
    let state = freshState();
    const page = state.doc.pages[0];
    const anchorId = page.anchors[0].id;
    const entryNumber = 1; // 首个示例词条引用该锚点
    state = projectReducer(state, {
      type: 'deleteAnchor',
      pageId: page.id,
      anchorId,
    });
    expect(state.doc.proofStatus).toBe('draft');
    const blocked = projectReducer(state, { type: 'confirmProof' });
    expect(blocked.doc.proofStatus).toBe('draft');
    expect(blocked.confirmError).toContain('已删除的锚点');
    expect(blocked.confirmError).toContain(`词条 ${entryNumber}`);

    // 修复：删除失效引用并补一个新引用
    const entry = blocked.doc.index.entries.find((e) => e.number === entryNumber)!;
    state = projectReducer(blocked, {
      type: 'removeRef',
      entryId: entry.id,
      refId: entry.refs[0].id,
    });
    state = projectReducer(state, {
      type: 'addRef',
      entryId: entry.id,
      pageId: page.id,
      anchorId: page.anchors[1].id,
    });
    expect(validateIndex(state.doc).ok).toBe(true);
    const fixed = projectReducer(
      { ...state, doc: { ...state.doc, proofStatus: 'draft' } },
      { type: 'confirmProof' },
    );
    expect(fixed.confirmError).toBeNull();
  });

  it('新增词条分配独立编号；同名不同编号不合并', () => {
    let state = freshState();
    const nextNumber = state.doc.index.nextEntryNumber;
    state = projectReducer(state, {
      type: 'addEntry',
      display: '书帖',
      sortKey: 'shutie',
    });
    const added = state.doc.index.entries.find((e) => e.number === nextNumber)!;
    expect(added.display).toBe('书帖');
    expect(state.doc.index.entries.filter((e) => e.display === '书帖')).toHaveLength(2);
    // 新词暂无引用：空词条禁止确认，直到补引用
    const blocked = projectReducer(state, { type: 'confirmProof' });
    expect(blocked.confirmError).toContain('没有任何有效正文引用');
  });

  it('删词不复用编号，并清理指向它的参见', () => {
    let state = freshState();
    const [first, second] = state.doc.index.entries;
    // 先让 second 参见 first
    state = projectReducer(state, {
      type: 'setSeeAlso',
      entryId: second.id,
      targetIds: [first.id],
    });
    const nextBefore = state.doc.index.nextEntryNumber;
    state = projectReducer(state, { type: 'deleteEntry', entryId: first.id });
    expect(state.doc.index.entries.find((e) => e.id === first.id)).toBeUndefined();
    expect(state.doc.index.nextEntryNumber).toBe(nextBefore);
    expect(
      state.doc.index.entries.find((e) => e.id === second.id)!.seeAlso,
    ).not.toContain(first.id);
    expect(validateIndex(state.doc).ok).toBe(true);
  });

  it('参见成环/悬空/自指被状态机拒绝，给出可读原因', () => {
    let state = freshState();
    const [a, b] = state.doc.index.entries;
    state = projectReducer(state, {
      type: 'setSeeAlso',
      entryId: b.id,
      targetIds: [a.id],
    });
    const cycle = projectReducer(state, {
      type: 'setSeeAlso',
      entryId: a.id,
      targetIds: [b.id],
    });
    expect(cycle.confirmError).toContain('参见成环');
    // 状态未被改动
    expect(cycle.doc.index.entries.find((e) => e.id === a.id)!.seeAlso).toEqual([]);

    const self = projectReducer(state, {
      type: 'setSeeAlso',
      entryId: a.id,
      targetIds: [a.id],
    });
    expect(self.confirmError).toContain('自身');

    const dangling = projectReducer(state, {
      type: 'setSeeAlso',
      entryId: a.id,
      targetIds: ['missing-entry'],
    });
    expect(dangling.confirmError).toContain('不能悬空');
  });

  it('正文调序：引用不动，页码显示随顺序更新', () => {
    let state = freshState();
    const entry = state.doc.index.entries.find((e) => e.number === 3)!;
    const beforePageId = entry.refs[0].pageId;
    const before = resolveIndex(state.doc).entries.find(
      (r) => r.entry.id === entry.id,
    )!.pageNumbers[0];
    // 词条独立编号 3「页码」引用正文第 3 页页首
    expect(before).toBe(3);
    // 把被引用页拖到正文最前
    const fromIndex = state.doc.pageOrder.indexOf(beforePageId);
    state = projectReducer(state, { type: 'movePage', fromIndex, toIndex: 0 });
    const after = resolveIndex(state.doc).entries.find(
      (r) => r.entry.id === entry.id,
    )!.pageNumbers[0];
    expect(after).toBe(1);
    // 引用仍绑定同一稳定页 id
    const stillEntry = state.doc.index.entries.find((e) => e.id === entry.id)!;
    expect(stillEntry.refs[0].pageId).toBe(beforePageId);
  });

  it('删页使引用失效并拦截确认；删词后不再拦截该词条', () => {
    let state = freshState();
    const entry = state.doc.index.entries[0];
    const pageId = entry.refs[0].pageId;
    state = projectReducer(state, { type: 'deletePage', pageId });
    const blocked = projectReducer(state, { type: 'confirmProof' });
    expect(blocked.confirmError).toContain(entry.display);
    // 删掉该词条后，其余索引仍完整
    const fixed = projectReducer(
      { ...blocked, doc: { ...blocked.doc, proofStatus: 'draft' } },
      { type: 'deleteEntry', entryId: entry.id },
    );
    expect(validateIndex(fixed.doc).ok).toBe(true);
  });

  it('索引改动（词名/排序键/版式）也会使定稿转待重审', () => {
    let state = freshState();
    state = projectReducer(state, { type: 'confirmProof' });
    expect(state.doc.proofStatus).toBe('confirmed');
    const entry = state.doc.index.entries[0];
    state = projectReducer(state, {
      type: 'updateEntry',
      entryId: entry.id,
      patch: { sortKey: 'aaa' },
    });
    expect(state.doc.proofStatus).toBe('pending-review');

    let state2 = freshState();
    state2 = projectReducer(state2, { type: 'confirmProof' });
    state2 = projectReducer(state2, { type: 'setIndexLayout', mode: 'balanced' });
    expect(state2.doc.proofStatus).toBe('pending-review');
    expect(state2.doc.index.layoutMode).toBe('balanced');
  });

  it('重复页引用不重复落库（同页同锚点只存一条）', () => {
    let state = freshState();
    const entry = state.doc.index.entries[0];
    const ref = entry.refs[0];
    const before = state.doc.index.entries.find((e) => e.id === entry.id)!.refs.length;
    state = projectReducer(state, {
      type: 'addRef',
      entryId: entry.id,
      pageId: ref.pageId,
      anchorId: ref.anchorId,
    });
    const after = state.doc.index.entries.find((e) => e.id === entry.id)!.refs.length;
    expect(after).toBe(before);
  });

  it('索引与计划校验相互独立：索引通过但工时超限仍不能确认', () => {
    let state = freshState();
    state = projectReducer(state, { type: 'setTimeLimit', timeLimit: 5 });
    const blocked = projectReducer(state, { type: 'confirmProof' });
    expect(validateIndex(blocked.doc).ok).toBe(true);
    expect(validatePlan(blocked.doc.plan!).ok).toBe(false);
    expect(blocked.confirmError).toContain('工时');
  });
});
