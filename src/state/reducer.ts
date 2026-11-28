import { computeFingerprint } from '../domain/fingerprint';
import { seeAlsoCyclePath } from '../domain/indexing';
import { createPlan } from '../domain/planner';
import type {
  IndexEntry,
  IndexLayoutMode,
  IndexReference,
  LogicPage,
  PlanStrategy,
  ProjectDocument,
  ProofStatus,
} from '../domain/types';
import { validateForProof } from '../domain/validate';
import { createBlankPage, createId } from '../db/project';

export type ProjectAction =
  | { type: 'load'; doc: ProjectDocument }
  | { type: 'replace'; doc: ProjectDocument }
  | { type: 'rename'; name: string }
  | { type: 'addPage' }
  | { type: 'deletePage'; pageId: string }
  | { type: 'updatePage'; pageId: string; patch: Partial<Pick<LogicPage, 'title' | 'body'>> }
  | { type: 'movePage'; fromIndex: number; toIndex: number }
  | { type: 'addAnchor'; pageId: string; label: string }
  | { type: 'renameAnchor'; pageId: string; anchorId: string; label: string }
  | { type: 'deleteAnchor'; pageId: string; anchorId: string }
  | { type: 'addEntry'; display: string; sortKey: string }
  | {
      type: 'updateEntry';
      entryId: string;
      patch: Partial<Pick<IndexEntry, 'display' | 'sortKey' | 'note'>>;
    }
  | { type: 'deleteEntry'; entryId: string }
  | { type: 'addRef'; entryId: string; pageId: string; anchorId: string }
  | { type: 'removeRef'; entryId: string; refId: string }
  | { type: 'setSeeAlso'; entryId: string; targetIds: string[] }
  | { type: 'setIndexLayout'; mode: IndexLayoutMode }
  | { type: 'setColumnLines'; columnLines: number }
  | { type: 'setCopies'; copies: number }
  | { type: 'setBlankLimit'; blankLimit: number }
  | { type: 'setTimeLimit'; timeLimit: number | null }
  | { type: 'setStrategy'; strategy: PlanStrategy }
  | { type: 'confirmProof' }
  | { type: 'clearRecoveryFlag' };

export interface ReducerResult {
  doc: ProjectDocument;
  /** confirmProof 被拦截时的错误信息 */
  confirmError: string | null;
}

function pagesInOrder(doc: ProjectDocument): LogicPage[] {
  const byId = new Map(doc.pages.map((p) => [p.id, p]));
  return doc.pageOrder.map((id) => byId.get(id)!).filter(Boolean);
}

/** 重新派生计划；任何影响拼版的变更都走这里，保证计划始终由真实页映射算出 */
function withReplan(base: ProjectDocument): ProjectDocument {
  const plan = createPlan({
    pageOrder: base.pageOrder,
    copies: base.copies,
    blankLimit: base.blankLimit,
    timeLimit: base.timeLimit,
    strategy: base.strategy,
  });
  return { ...base, plan };
}

/**
 * 内容/参数变更后的统一收口：
 * - 重新生成计划
 * - 已定稿的校样一律转「待重审」，旧快照保留（旧文件仍对应旧内容）
 * - contentVersion 递增
 */
function applyContentChange(base: ProjectDocument, patch: Partial<ProjectDocument>): ProjectDocument {
  const next: ProjectDocument = {
    ...base,
    ...patch,
    updatedAt: Date.now(),
    contentVersion: base.contentVersion + 1,
  };
  if (base.proofStatus === 'confirmed') {
    next.proofStatus = 'pending-review';
  }
  return withReplan(next);
}

export function projectReducer(prev: ReducerResult, action: ProjectAction): ReducerResult {
  switch (action.type) {
    case 'load':
    case 'replace':
      return { doc: withReplan(action.doc), confirmError: null };

    case 'rename':
      return {
        doc: { ...prev.doc, name: action.name, updatedAt: Date.now() },
        confirmError: null,
      };

    case 'addPage': {
      const page = createBlankPage(prev.doc.pages.length + 1);
      const doc = applyContentChange(prev.doc, {
        pages: [...prev.doc.pages, page],
        pageOrder: [...prev.doc.pageOrder, page.id],
      });
      return { doc, confirmError: null };
    }

    case 'deletePage': {
      const pages = prev.doc.pages.filter((p) => p.id !== action.pageId);
      const pageOrder = prev.doc.pageOrder.filter((id) => id !== action.pageId);
      return {
        doc: applyContentChange(prev.doc, { pages, pageOrder }),
        confirmError: null,
      };
    }

    case 'updatePage': {
      const pages = prev.doc.pages.map((p) =>
        p.id === action.pageId ? { ...p, ...action.patch } : p,
      );
      // 文字内容变化也会使定稿失效（指纹包含标题与正文）
      return {
        doc: applyContentChange(prev.doc, { pages }),
        confirmError: null,
      };
    }

    case 'movePage': {
      const { fromIndex, toIndex } = action;
      if (
        fromIndex === toIndex ||
        fromIndex < 0 ||
        toIndex < 0 ||
        fromIndex >= prev.doc.pageOrder.length ||
        toIndex >= prev.doc.pageOrder.length
      ) {
        // 连续拖同页（落到原位）是合法空操作，状态保持不变
        return prev;
      }
      const order = [...prev.doc.pageOrder];
      const [moved] = order.splice(fromIndex, 1);
      order.splice(toIndex, 0, moved);
      // 索引引用绑定稳定页 id：正文调序后页码由新顺序重新派生，无需改引用
      return {
        doc: applyContentChange(prev.doc, { pageOrder: order }),
        confirmError: null,
      };
    }

    case 'addAnchor': {
      const label = action.label.trim();
      if (!label) return { ...prev, confirmError: '锚点名称不能为空' };
      const pages = prev.doc.pages.map((p) =>
        p.id === action.pageId
          ? { ...p, anchors: [...p.anchors, { id: createId('anchor'), label }] }
          : p,
      );
      return {
        doc: applyContentChange(prev.doc, { pages }),
        confirmError: null,
      };
    }

    case 'renameAnchor': {
      const label = action.label.trim();
      if (!label) return { ...prev, confirmError: '锚点名称不能为空' };
      const pages = prev.doc.pages.map((p) =>
        p.id === action.pageId
          ? {
              ...p,
              anchors: p.anchors.map((a) =>
                a.id === action.anchorId ? { ...a, label } : a,
              ),
            }
          : p,
      );
      return {
        doc: applyContentChange(prev.doc, { pages }),
        confirmError: null,
      };
    }

    case 'deleteAnchor': {
      // 删锚点不静默修补引用：失效引用保留并在校验里逐条指出，修复前不能确认
      const pages = prev.doc.pages.map((p) =>
        p.id === action.pageId
          ? { ...p, anchors: p.anchors.filter((a) => a.id !== action.anchorId) }
          : p,
      );
      return {
        doc: applyContentChange(prev.doc, { pages }),
        confirmError: null,
      };
    }

    case 'addEntry': {
      const display = action.display.trim();
      if (!display) return { ...prev, confirmError: '词条显示词不能为空' };
      const number = prev.doc.index.nextEntryNumber;
      const entry: IndexEntry = {
        id: createId('entry'),
        number,
        display,
        sortKey: action.sortKey.trim() || display,
        note: '',
        refs: [],
        seeAlso: [],
      };
      const index = {
        ...prev.doc.index,
        entries: [...prev.doc.index.entries, entry],
        nextEntryNumber: number + 1,
      };
      return {
        doc: applyContentChange(prev.doc, { index }),
        confirmError: null,
      };
    }

    case 'updateEntry': {
      const index = {
        ...prev.doc.index,
        entries: prev.doc.index.entries.map((e) =>
          e.id === action.entryId ? { ...e, ...action.patch } : e,
        ),
      };
      return {
        doc: applyContentChange(prev.doc, { index }),
        confirmError: null,
      };
    }

    case 'deleteEntry': {
      // 删词时同时清掉指向它的参见，避免留下悬空参见；指向它的引用随词条一起移除
      const index = {
        ...prev.doc.index,
        entries: prev.doc.index.entries
          .filter((e) => e.id !== action.entryId)
          .map((e) => ({
            ...e,
            seeAlso: e.seeAlso.filter((id) => id !== action.entryId),
          })),
      };
      return {
        doc: applyContentChange(prev.doc, { index }),
        confirmError: null,
      };
    }

    case 'addRef': {
      const index = {
        ...prev.doc.index,
        entries: prev.doc.index.entries.map((e) => {
          if (e.id !== action.entryId) return e;
          const existing = e.refs.find(
            (r) => r.pageId === action.pageId && r.anchorId === action.anchorId,
          );
          if (existing) return e; // 重复页引用：同页同锚点不重复落库
          const ref: IndexReference = {
            id: createId('ref'),
            pageId: action.pageId,
            anchorId: action.anchorId,
          };
          return { ...e, refs: [...e.refs, ref] };
        }),
      };
      return {
        doc: applyContentChange(prev.doc, { index }),
        confirmError: null,
      };
    }

    case 'removeRef': {
      const index = {
        ...prev.doc.index,
        entries: prev.doc.index.entries.map((e) =>
          e.id === action.entryId
            ? { ...e, refs: e.refs.filter((r) => r.id !== action.refId) }
            : e,
        ),
      };
      return {
        doc: applyContentChange(prev.doc, { index }),
        confirmError: null,
      };
    }

    case 'setSeeAlso': {
      const entry = prev.doc.index.entries.find((e) => e.id === action.entryId);
      if (!entry) return { ...prev, confirmError: '词条不存在' };
      const targets = [...new Set(action.targetIds)]
        .map((id) => id.trim())
        .filter(Boolean);
      for (const id of targets) {
        if (id === entry.id) {
          return { ...prev, confirmError: '参见不能指向词条自身' };
        }
        if (!prev.doc.index.entries.some((e) => e.id === id)) {
          return { ...prev, confirmError: '参见目标不存在（不能悬空）' };
        }
        const cycle = seeAlsoCyclePath(prev.doc.index, entry.id, id);
        if (cycle) {
          return { ...prev, confirmError: `参见成环：${cycle}` };
        }
      }
      const index = {
        ...prev.doc.index,
        entries: prev.doc.index.entries.map((e) =>
          e.id === action.entryId ? { ...e, seeAlso: targets } : e,
        ),
      };
      return {
        doc: applyContentChange(prev.doc, { index }),
        confirmError: null,
      };
    }

    case 'setIndexLayout': {
      if (action.mode === prev.doc.index.layoutMode) return prev;
      const index = { ...prev.doc.index, layoutMode: action.mode };
      return {
        doc: applyContentChange(prev.doc, { index }),
        confirmError: null,
      };
    }

    case 'setColumnLines': {
      const columnLines = Math.max(1, Math.floor(action.columnLines) || 1);
      if (columnLines === prev.doc.index.columnLines) return prev;
      const index = { ...prev.doc.index, columnLines };
      return {
        doc: applyContentChange(prev.doc, { index }),
        confirmError: null,
      };
    }

    case 'setCopies': {
      const copies = Math.max(1, Math.floor(action.copies) || 1);
      if (copies === prev.doc.copies) return prev;
      return { doc: applyContentChange(prev.doc, { copies }), confirmError: null };
    }

    case 'setBlankLimit': {
      const blankLimit = Math.max(0, Math.floor(action.blankLimit) || 0);
      if (blankLimit === prev.doc.blankLimit) return prev;
      return { doc: applyContentChange(prev.doc, { blankLimit }), confirmError: null };
    }

    case 'setTimeLimit': {
      return {
        doc: applyContentChange(prev.doc, { timeLimit: action.timeLimit }),
        confirmError: null,
      };
    }

    case 'setStrategy': {
      if (action.strategy === prev.doc.strategy) return prev;
      return {
        doc: applyContentChange(prev.doc, { strategy: action.strategy }),
        confirmError: null,
      };
    }

    case 'confirmProof': {
      const plan = prev.doc.plan;
      if (!plan) {
        return { ...prev, confirmError: '计划尚未生成，不能确认' };
      }
      // 计划校验 + 索引校验（失效引用、参见环/悬空、空词条）全部通过才允许定稿
      const result = validateForProof(prev.doc);
      if (!result.ok) {
        return { ...prev, confirmError: result.errors.join('；') };
      }
      const fingerprint = computeFingerprint({
        pagesInOrder: pagesInOrder(prev.doc),
        copies: prev.doc.copies,
        index: prev.doc.index,
      });
      const doc: ProjectDocument = {
        ...prev.doc,
        proofStatus: 'confirmed' satisfies ProofStatus,
        confirmedSnapshot: {
          fingerprint,
          pageCount: prev.doc.pageOrder.length,
          copies: prev.doc.copies,
          confirmedAt: Date.now(),
        },
        updatedAt: Date.now(),
      };
      return { doc, confirmError: null };
    }

    case 'clearRecoveryFlag':
      return { doc: { ...prev.doc, saveInProgress: false }, confirmError: null };

    default:
      return prev;
  }
}

export { createId, pagesInOrder };
