import type {
  BodyIndex,
  IndexEntry,
  IndexLayoutMode,
  IndexReference,
  LogicPage,
  ProjectDocument,
} from './types';

/** 索引栏内固定行高（像素）；字号与栏宽固定，不以缩放字号迁就版面 */
export const INDEX_LINE_HEIGHT_PX = 22;
/** 固定栏宽（像素） */
export const INDEX_COLUMN_WIDTH_PX = 320;

/** 正文编号：只对正文页编号（从 1 起）；索引自身不参与，也不可作为索引引用对象 */
export function bodyPageNumbers(pageOrder: string[]): Map<string, number> {
  const map = new Map<string, number>();
  pageOrder.forEach((id, i) => map.set(id, i + 1));
  return map;
}

/** 词条排序：先排序键、再显示词、最后独立编号；同名不同编号不会被合并 */
const collator = new Intl.Collator('zh-Hans-CN', { sensitivity: 'base', numeric: true });

export function compareEntries(a: IndexEntry, b: IndexEntry): number {
  // 排序键为空时退回显示词，避免空键排到最前
  const keyA = (a.sortKey.trim() || a.display.trim()).toLocaleLowerCase();
  const keyB = (b.sortKey.trim() || b.display.trim()).toLocaleLowerCase();
  const byKey = collator.compare(keyA, keyB);
  if (byKey !== 0) return byKey;
  const byDisplay = collator.compare(a.display.trim(), b.display.trim());
  if (byDisplay !== 0) return byDisplay;
  return a.number - b.number;
}

export function sortedEntries(index: BodyIndex): IndexEntry[] {
  return [...index.entries].sort(compareEntries);
}

/** 一段连续页码：单独页 label 为 "5"，长度 ≥3 的区间 label 为 "1—3" */
export interface PageLabelSegment {
  label: string;
  first: number;
  last: number;
  count: number;
}

/** 把页码切成显示段：同一页多处只出现一次，连续 ≥3 压成区间 */
export function pageLabelSegments(numbers: number[]): PageLabelSegment[] {
  const unique = [...new Set(numbers)].sort((a, b) => a - b);
  const segments: PageLabelSegment[] = [];
  let i = 0;
  while (i < unique.length) {
    let j = i;
    while (j + 1 < unique.length && unique[j + 1] === unique[j] + 1) j += 1;
    const count = j - i + 1;
    if (count >= 3) {
      segments.push({
        label: `${unique[i]}—${unique[j]}`,
        first: unique[i],
        last: unique[j],
        count,
      });
    } else {
      for (let k = i; k <= j; k += 1) {
        segments.push({ label: String(unique[k]), first: unique[k], last: unique[k], count: 1 });
      }
    }
    i = j + 1;
  }
  return segments;
}

/** 判断新增参见 targetId 是否会让 entryId 卷入环；是则返回环路径文字 */
export function seeAlsoCyclePath(
  index: BodyIndex,
  entryId: string,
  targetId: string,
): string | null {
  if (entryId === targetId) return '不能参见自身';
  const entryById = new Map(index.entries.map((e) => [e.id, e]));
  return findPathToTarget(entryById, targetId, entryId);
}

/** 序号显示：索引词条用独立编号，不复用、不合并同名 */
export function entryNumberLabel(entry: IndexEntry): string {
  return `${entry.number}`;
}

/**
 * 连续页码压成区间：同一页多处只列一次，1、2、3、5、5 → 1—3、5。
 * 仅长度 ≥3 的连续段压成区间，两个相邻页仍分开列，避免歧义。
 */
export function formatPageNumbers(numbers: number[]): string {
  const segments = pageLabelSegments(numbers);
  if (segments.length === 0) return '（无有效引用）';
  return segments.map((s) => s.label).join('、');
}

/** 把重复引用（同页同锚点出现两次）折叠，保留首次出现的引用 id */
export function dedupeReferences(refs: IndexReference[]): IndexReference[] {
  const seen = new Set<string>();
  const out: IndexReference[] = [];
  for (const ref of refs) {
    const key = `${ref.pageId}|${ref.anchorId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(ref);
  }
  return out;
}

export interface ReferenceIssue {
  entryId: string;
  entryNumber: number;
  entryDisplay: string;
  refId: string;
  pageId: string;
  anchorId: string;
  reason: 'missing-page' | 'missing-anchor';
  message: string;
}

export interface SeeAlsoIssue {
  entryId: string;
  entryNumber: number;
  entryDisplay: string;
  targetId: string;
  kind: 'dangling' | 'self' | 'duplicate' | 'cycle';
  message: string;
}

export interface IndexIssueReport {
  references: ReferenceIssue[];
  seeAlso: SeeAlsoIssue[];
  /** 有词条但无任何有效引用（空词条不收进索引） */
  emptyEntries: Array<{ entryId: string; entryNumber: number; entryDisplay: string }>;
  ok: boolean;
}

/**
 * 索引完整性校验：失效页/失效锚点、参见悬空/自指/重复/成环。
 * 任何一项非空都会阻止校样确认，并指出具体引用。
 */
export function validateIndex(doc: ProjectDocument): IndexIssueReport {
  const pageById = new Map(doc.pages.map((p) => [p.id, p]));
  const entryById = new Map(doc.index.entries.map((e) => [e.id, e]));
  const references: ReferenceIssue[] = [];
  const seeAlso: SeeAlsoIssue[] = [];
  const emptyEntries: IndexIssueReport['emptyEntries'] = [];

  for (const entry of doc.index.entries) {
    let validRefs = 0;
    for (const ref of dedupeReferences(entry.refs)) {
      const page = pageById.get(ref.pageId);
      if (!page) {
        references.push({
          entryId: entry.id,
          entryNumber: entry.number,
          entryDisplay: entry.display,
          refId: ref.id,
          pageId: ref.pageId,
          anchorId: ref.anchorId,
          reason: 'missing-page',
          message: `词条 ${entry.number}「${entry.display}」的引用指向已删除的正文页 ${ref.pageId}`,
        });
        continue;
      }
      const anchor = page.anchors.find((a) => a.id === ref.anchorId);
      if (!anchor) {
        references.push({
          entryId: entry.id,
          entryNumber: entry.number,
          entryDisplay: entry.display,
          refId: ref.id,
          pageId: ref.pageId,
          anchorId: ref.anchorId,
          reason: 'missing-anchor',
          message: `词条 ${entry.number}「${entry.display}」的引用指向页「${page.title}」上已删除的锚点 ${ref.anchorId}`,
        });
        continue;
      }
      validRefs += 1;
    }
    if (validRefs === 0) {
      emptyEntries.push({
        entryId: entry.id,
        entryNumber: entry.number,
        entryDisplay: entry.display,
      });
    }

    const seenTargets = new Set<string>();
    for (const targetId of entry.seeAlso) {
      if (targetId === entry.id) {
        seeAlso.push({
          entryId: entry.id,
          entryNumber: entry.number,
          entryDisplay: entry.display,
          targetId,
          kind: 'self',
          message: `词条 ${entry.number}「${entry.display}」不能参见自身`,
        });
        continue;
      }
      if (seenTargets.has(targetId)) {
        seeAlso.push({
          entryId: entry.id,
          entryNumber: entry.number,
          entryDisplay: entry.display,
          targetId,
          kind: 'duplicate',
          message: `词条 ${entry.number}「${entry.display}」重复参见同一词条`,
        });
        continue;
      }
      seenTargets.add(targetId);
      const target = entryById.get(targetId);
      if (!target) {
        seeAlso.push({
          entryId: entry.id,
          entryNumber: entry.number,
          entryDisplay: entry.display,
          targetId,
          kind: 'dangling',
          message: `词条 ${entry.number}「${entry.display}」参见了不存在的词条 ${targetId}`,
        });
        continue;
      }
      // 成环检测：从目标出发若能回到本词条，即为环
      const cyclePath = findPathToTarget(entryById, targetId, entry.id);
      if (cyclePath) {
        seeAlso.push({
          entryId: entry.id,
          entryNumber: entry.number,
          entryDisplay: entry.display,
          targetId,
          kind: 'cycle',
          message: `参见成环：${cyclePath}`,
        });
      }
    }
  }

  return {
    references,
    seeAlso,
    emptyEntries,
    ok: references.length === 0 && seeAlso.length === 0 && emptyEntries.length === 0,
  };
}

/** 从 fromId 出发沿参见关系能否到达 targetId；能则返回环路径文字 */
function findPathToTarget(
  entryById: Map<string, IndexEntry>,
  fromId: string,
  targetId: string,
): string | null {
  const visited = new Set<string>();
  const stack: Array<{ id: string; path: string[] }> = [
    { id: fromId, path: [fromId] },
  ];
  while (stack.length > 0) {
    const { id, path } = stack.pop()!;
    if (id === targetId) {
      const names = path.map((x) => {
        const e = entryById.get(x);
        return e ? `${e.number}「${e.display}」` : x;
      });
      return names.join(' → ');
    }
    if (visited.has(id)) continue;
    visited.add(id);
    const entry = entryById.get(id);
    if (!entry) continue;
    for (const next of entry.seeAlso) {
      stack.push({ id: next, path: [...path, next] });
    }
  }
  return null;
}

export interface ResolvedReference {
  refId: string;
  pageId: string;
  pageNumber: number;
  anchorId: string;
  anchorLabel: string;
}

export interface ResolvedEntry {
  entry: IndexEntry;
  /** 按当前正文顺序派生的页码（升序、去重） */
  pageNumbers: number[];
  /** 显示用的页码段：同页多处只列一次，连续 ≥3 页压成区间 */
  segments: PageLabelSegment[];
  /** 参见词条的独立编号（按排序后的目标顺序） */
  seeAlsoNumbers: number[];
  /** 有效引用（供预览中逐页跳转；页码随正文顺序即时更新） */
  resolvedRefs: ResolvedReference[];
  /** 无效引用条数（不进入页码显示，但在检查清单中列出） */
  invalidRefCount: number;
  /** 重复引用被折叠的条数（例如同页多处只列一次） */
  duplicatedRefCount: number;
}

/** 由稳定页 id + 锚点 id 求当前页码；失效引用返回 null */
export function resolveEntry(
  entry: IndexEntry,
  pageNumbers: Map<string, number>,
  entryById: Map<string, IndexEntry>,
  pageById: Map<string, LogicPage>,
): ResolvedEntry {
  const deduped = dedupeReferences(entry.refs);
  const numbers: number[] = [];
  const resolvedRefs: ResolvedReference[] = [];
  let invalidRefCount = 0;
  for (const ref of deduped) {
    const n = pageNumbers.get(ref.pageId);
    const page = pageById.get(ref.pageId);
    const anchor = page?.anchors.find((a) => a.id === ref.anchorId);
    // 页在正文顺序中不存在（已删页）或锚点已删都视为失效
    if (n === undefined || !page || !anchor) {
      invalidRefCount += 1;
      continue;
    }
    numbers.push(n);
    resolvedRefs.push({
      refId: ref.id,
      pageId: ref.pageId,
      pageNumber: n,
      anchorId: ref.anchorId,
      anchorLabel: anchor.label,
    });
  }
  const seeAlsoNumbers = entry.seeAlso
    .map((id) => entryById.get(id))
    .filter((t): t is IndexEntry => Boolean(t))
    .sort(compareEntries)
    .map((t) => t.number);
  return {
    entry,
    pageNumbers: [...new Set(numbers)].sort((a, b) => a - b),
    segments: pageLabelSegments(numbers),
    seeAlsoNumbers,
    resolvedRefs: resolvedRefs.sort((a, b) => a.pageNumber - b.pageNumber),
    invalidRefCount,
    duplicatedRefCount: entry.refs.length - deduped.length,
  };
}

export interface ResolvedIndex {
  /** 按排序键排好的词条（索引收录全部词条，布局超限时另行报告） */
  entries: ResolvedEntry[];
  bodyPageCount: number;
}

export function resolveIndex(doc: ProjectDocument): ResolvedIndex {
  const numbers = bodyPageNumbers(doc.pageOrder);
  const entryById = new Map(doc.index.entries.map((e) => [e.id, e]));
  const pageById = new Map(doc.pages.map((p) => [p.id, p]));
  return {
    entries: sortedEntries(doc.index).map((entry) =>
      resolveEntry(entry, numbers, entryById, pageById),
    ),
    bodyPageCount: doc.pageOrder.length,
  };
}

// ---------------------------------------------------------------------------
// 两栏布局：顺排 / 平衡
// ---------------------------------------------------------------------------

export interface PlacedEntry {
  entryId: string;
  number: number;
  display: string;
  /** 页码显示段：每段是可跳转的独立页码/区间 */
  segments: PageLabelSegment[];
  pageLabel: string;
  seeAlsoNumbers: number[];
  jumpTargets: JumpTarget[];
  heightLines: number;
}

export interface ColumnLayout {
  /** 条目按索引顺序排列；词名与全部页码是完整条目，不跨栏 */
  items: PlacedEntry[];
  usedLines: number;
  /** 本栏留白行数（栏高 - 已用） */
  blankLines: number;
}

export interface LayoutPage {
  pageIndex: number;
  columns: [ColumnLayout, ColumnLayout];
  /** 本页左栏与右栏各放多少条目（平衡模式下的断点） */
  breakpoint: number;
}

export interface OverflowEntry {
  entryId: string;
  number: number;
  display: string;
  heightLines: number;
  columnLines: number;
  message: string;
}

export interface LayoutMetrics {
  /** 实测条目高度所用条目数（每个条目只测一次） */
  measuredEntries: number;
  /** 平衡模式枚举断点的试排次数；顺排不做试排，为 0 */
  trialCount: number;
  /** 每页左栏断点（条目数） */
  breakpoints: number[];
  /** 每栏留白（行） */
  blankLines: number[];
  /** 实际排入栏内的条目数（应等于全部有效条目数，否则有超高条目） */
  placedEntries: number;
  totalEntries: number;
  /** 超高条目数（不得跨栏，也不暗减字号） */
  overflowEntries: number;
}

export interface LayoutResult {
  mode: IndexLayoutMode;
  columnLines: number;
  pages: LayoutPage[];
  overflow: OverflowEntry[];
  metrics: LayoutMetrics;
}

export interface JumpTarget {
  pageNumber: number;
  pageId: string;
  anchorId: string;
}

export interface MeasuredEntry {
  entryId: string;
  number: number;
  display: string;
  segments: PageLabelSegment[];
  pageLabel: string;
  seeAlsoNumbers: number[];
  /** 点击页码可跳转的稳定目标（正文移页后由页 id 重新求页码） */
  jumpTargets: JumpTarget[];
  heightLines: number;
}

/** 由已解析词条构造测量输入；heightLines 由真实测量填入，而非估算 */
export function measuredFromResolved(r: ResolvedEntry, heightLines: number): MeasuredEntry {
  return {
    entryId: r.entry.id,
    number: r.entry.number,
    display: r.entry.display,
    segments: r.segments,
    pageLabel: formatPageNumbers(r.pageNumbers),
    seeAlsoNumbers: r.seeAlsoNumbers,
    jumpTargets: r.resolvedRefs.map((ref) => ({
      pageNumber: ref.pageNumber,
      pageId: ref.pageId,
      anchorId: ref.anchorId,
    })),
    heightLines,
  };
}

/**
 * 两栏布局。
 * @param measured 每个词条的真实测量高度（行）；必须由外部真实测量后传入
 * @param columnLines 每栏可容纳行数（栏高）
 * @param mode sequential=顺排装满再换栏；balanced=枚举同页合法断点平衡两栏
 */
export function layoutIndex(
  measured: MeasuredEntry[],
  columnLines: number,
  mode: IndexLayoutMode,
): LayoutResult {
  const lines = Math.max(1, Math.floor(columnLines));
  const overflow: OverflowEntry[] = [];
  const placeable: MeasuredEntry[] = [];

  for (const item of measured) {
    const h = Math.max(1, Math.ceil(item.heightLines));
    if (h > lines) {
      overflow.push({
        entryId: item.entryId,
        number: item.number,
        display: item.display,
        heightLines: h,
        columnLines: lines,
        message: `词条 ${item.number}「${item.display}」高 ${h} 行、超过每栏 ${lines} 行，须交编辑缩短说明；不会跨栏，也不会暗减字号。`,
      });
    } else {
      placeable.push({ ...item, heightLines: h });
    }
  }

  const pages: LayoutPage[] = [];
  let trialCount = 0;
  let cursor = 0;

  while (cursor < placeable.length) {
    let left: PlacedEntry[] = [];
    let right: PlacedEntry[] = [];
    let leftUsed = 0;
    let rightUsed = 0;

    if (mode === 'sequential') {
      // 顺排：先装满左栏，再换右栏；放不下就换页
      while (cursor < placeable.length) {
        const item = placeable[cursor];
        if (leftUsed + item.heightLines <= lines) {
          left.push(toPlaced(item));
          leftUsed += item.heightLines;
          cursor += 1;
          continue;
        }
        if (left.length > 0) break; // 左栏已满，开始右栏
        // 左栏为空但单条放不下（理论上超高已过滤，这里保险）
        break;
      }
      while (cursor < placeable.length) {
        const item = placeable[cursor];
        if (rightUsed + item.heightLines <= lines) {
          right.push(toPlaced(item));
          rightUsed += item.heightLines;
          cursor += 1;
          continue;
        }
        break;
      }
      if (left.length === 0 && right.length === 0) {
        // 一条也放不下（异常保护）：放入左栏并结束本页，避免死循环
        const item = placeable[cursor];
        left.push(toPlaced(item));
        leftUsed = lines;
        cursor += 1;
      }
    } else {
      // 平衡：先取本页两栏能装下的最大连续条目窗口
      let windowEnd = cursor;
      let sum = 0;
      while (windowEnd < placeable.length) {
        const h = placeable[windowEnd].heightLines;
        if (sum + h > lines * 2) break;
        sum += h;
        windowEnd += 1;
      }

      // 在窗口内枚举合法断点（左右栏都不超过栏高）。
      // 若整个窗口无合法断点，逐步收缩窗口（把放不下的条目留给下一页），
      // 每次尝试都计入试排次数。
      let chosenK = 0;
      let windowStartSum = sum;
      while (windowEnd - cursor >= 2) {
        let best: { k: number; max: number; diff: number } | null = null;
        let leftSum = placeable[cursor].heightLines;
        for (let k = 1; k < windowEnd - cursor; k += 1) {
          const rightSum = windowStartSum - leftSum;
          trialCount += 1;
          if (leftSum <= lines && rightSum <= lines) {
            const mx = Math.max(leftSum, rightSum);
            const diff = Math.abs(leftSum - rightSum);
            if (
              !best ||
              mx < best.max ||
              (mx === best.max && diff < best.diff) ||
              (mx === best.max && diff === best.diff && k < best.k)
            ) {
              best = { k, max: mx, diff };
            }
          }
          leftSum += placeable[cursor + k].heightLines;
        }
        if (best) {
          chosenK = best.k;
          break;
        }
        // 收缩窗口最右一项，重新计算窗口总高后再试
        windowEnd -= 1;
        windowStartSum -= placeable[windowEnd].heightLines;
      }

      if (chosenK === 0) {
        // 两项也排不进同页：左栏放首项，右栏空，下一页继续
        const item = placeable[cursor];
        left.push(toPlaced(item));
        leftUsed = item.heightLines;
        cursor += 1;
      } else {
        const chosenLeft = placeable.slice(cursor, cursor + chosenK);
        const chosenRight = placeable.slice(cursor + chosenK, windowEnd);
        left = chosenLeft.map(toPlaced);
        right = chosenRight.map(toPlaced);
        leftUsed = chosenLeft.reduce((a, b) => a + b.heightLines, 0);
        rightUsed = chosenRight.reduce((a, b) => a + b.heightLines, 0);
        cursor = windowEnd;
      }
    }

    pages.push({
      pageIndex: pages.length,
      columns: [
        { items: left, usedLines: leftUsed, blankLines: lines - leftUsed },
        { items: right, usedLines: rightUsed, blankLines: lines - rightUsed },
      ],
      breakpoint: left.length,
    });
  }

  const blankLines: number[] = [];
  const breakpoints: number[] = [];
  for (const page of pages) {
    for (const col of page.columns) blankLines.push(col.blankLines);
    breakpoints.push(page.breakpoint);
  }

  return {
    mode,
    columnLines: lines,
    pages,
    overflow,
    metrics: {
      measuredEntries: measured.length,
      trialCount,
      breakpoints,
      blankLines,
      placedEntries: placeable.length,
      totalEntries: measured.length,
      overflowEntries: overflow.length,
    },
  };
}

function toPlaced(item: MeasuredEntry): PlacedEntry {
  return {
    entryId: item.entryId,
    number: item.number,
    display: item.display,
    segments: item.segments,
    pageLabel: item.pageLabel,
    seeAlsoNumbers: item.seeAlsoNumbers,
    jumpTargets: item.jumpTargets,
    heightLines: item.heightLines,
  };
}

/** 条目在布局中的位置：页序号 + 栏（0 左 / 1 右）+ 栏内序号 */
export interface EntryPosition {
  pageIndex: number;
  column: 0 | 1;
  row: number;
}

export function entryPositions(layout: LayoutResult): Map<string, EntryPosition> {
  const map = new Map<string, EntryPosition>();
  layout.pages.forEach((page) => {
    page.columns.forEach((col, ci) => {
      col.items.forEach((item, row) => {
        map.set(item.entryId, {
          pageIndex: page.pageIndex,
          column: ci as 0 | 1,
          row,
        });
      });
    });
  });
  return map;
}

export interface MovedEntry {
  entryId: string;
  number: number;
  display: string;
  from: EntryPosition | null;
  to: EntryPosition | null;
  /** 该条目自身高度是否变化（用于区分“末项变长导致未改前项挪位”） */
  heightChanged: boolean;
}

/**
 * 对比上次与本次布局，报告挪位的条目。
 * 末项变长会改变平衡断点，使未改动的前项从前一栏挪到另一栏，这里能明确指出。
 */
export function diffLayouts(
  previous: LayoutResult,
  next: LayoutResult,
  previousHeights: Map<string, number>,
  nextHeights: Map<string, number>,
): MovedEntry[] {
  const prev = entryPositions(previous);
  const curr = entryPositions(next);
  const ids = new Set<string>([...prev.keys(), ...curr.keys()]);
  const moved: MovedEntry[] = [];
  for (const entryId of ids) {
    const from = prev.get(entryId) ?? null;
    const to = curr.get(entryId) ?? null;
    const same =
      from && to
        ? from.pageIndex === to.pageIndex &&
          from.column === to.column &&
          from.row === to.row
        : from === null && to === null;
    if (same) continue;
    const item =
      [...next.pages].flatMap((p) => p.columns).flatMap((c) => c.items).find(
        (x) => x.entryId === entryId,
      ) ??
      [...previous.pages].flatMap((p) => p.columns).flatMap((c) => c.items).find(
        (x) => x.entryId === entryId,
      );
    moved.push({
      entryId,
      number: item?.number ?? 0,
      display: item?.display ?? entryId,
      from,
      to,
      heightChanged:
        (previousHeights.get(entryId) ?? 0) !== (nextHeights.get(entryId) ?? 0),
    });
  }
  return moved;
}

/** 导出索引：强制沿用屏幕的正文编号与排序，不重新编页 */
export interface IndexExportEntry {
  number: number;
  display: string;
  sortKey: string;
  note: string;
  /** 屏幕显示的页码文字（连续页已压范围） */
  pages: string;
  pageNumbers: number[];
  seeAlsoNumbers: number[];
  references: Array<{
    pageId: string;
    pageNumber: number;
    anchorId: string;
    anchorLabel: string;
  }>;
  heightLines: number;
}

export interface IndexExportDocument {
  format: 'imposition-workbench-index-json';
  schemaVersion: number;
  bodyPageCount: number;
  /** 正文编号映射：稳定页 id -> 正文页码（与屏幕一致） */
  bodyPages: Array<{ pageId: string; pageNumber: number; title: string }>;
  layoutMode: IndexLayoutMode;
  columnLines: number;
  entries: IndexExportEntry[];
  layout: LayoutResult;
  /** 布局记录：断点、留白、测量/试排次数，便于核对 */
  layoutMetrics: LayoutMetrics;
  issues: IndexIssueReport;
}

export function buildIndexExport(
  doc: ProjectDocument,
  resolved: ResolvedIndex,
  layout: LayoutResult,
): IndexExportDocument {
  const numbers = bodyPageNumbers(doc.pageOrder);
  const pageById = new Map(doc.pages.map((p) => [p.id, p]));
  const heights = new Map<string, number>();
  for (const page of layout.pages) {
    for (const col of page.columns) {
      for (const item of col.items) heights.set(item.entryId, item.heightLines);
    }
  }
  for (const over of layout.overflow) heights.set(over.entryId, over.heightLines);
  const entries: IndexExportEntry[] = resolved.entries.map((r) => {
    const refs = dedupeReferences(r.entry.refs)
      .map((ref) => {
        const page = pageById.get(ref.pageId);
        const pageNumber = numbers.get(ref.pageId);
        if (!page || pageNumber === undefined) return null;
        const anchor = page.anchors.find((a) => a.id === ref.anchorId);
        if (!anchor) return null;
        return {
          pageId: ref.pageId,
          pageNumber,
          anchorId: ref.anchorId,
          anchorLabel: anchor.label,
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x))
      .sort((a, b) => a.pageNumber - b.pageNumber);
    return {
      number: r.entry.number,
      display: r.entry.display,
      sortKey: r.entry.sortKey,
      note: r.entry.note,
      pages: formatPageNumbers(r.pageNumbers),
      pageNumbers: r.pageNumbers,
      seeAlsoNumbers: r.seeAlsoNumbers,
      references: refs,
      heightLines: heights.get(r.entry.id) ?? 0,
    };
  });

  return {
    format: 'imposition-workbench-index-json',
    schemaVersion: 1,
    bodyPageCount: resolved.bodyPageCount,
    bodyPages: doc.pageOrder.map((id) => {
      const page = pageById.get(id);
      return {
        pageId: id,
        pageNumber: numbers.get(id) ?? 0,
        title: page?.title ?? '',
      };
    }),
    layoutMode: layout.mode,
    columnLines: layout.columnLines,
    entries,
    layout,
    layoutMetrics: layout.metrics,
    issues: validateIndex(doc),
  };
}
