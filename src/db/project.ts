import type {
  BodyIndex,
  IndexEntry,
  LogicPage,
  ProjectDocument,
  ProjectExport,
} from '../domain/types';
import { createPlan } from '../domain/planner';

export const SCHEMA_VERSION = 2;

export function createId(prefix: string): string {
  // crypto.randomUUID 在所有现代浏览器与 jsdom 中可用
  const rand =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

/** 新建工程时的示例页：以文字和矩形构成样页；每页带页内锚点供索引引用 */
export function createSamplePages(count = 18): LogicPage[] {
  return Array.from({ length: count }, (_, i) => ({
    id: createId('page'),
    title: `样页 ${i + 1}`,
    body: `这是第 ${i + 1} 页的正文段落，用于演示拼版页位。生产员可在左侧编辑文字、拖动调整顺序。`,
    anchors: [
      { id: createId('anchor'), label: `样页 ${i + 1} · 页首` },
      { id: createId('anchor'), label: `样页 ${i + 1} · 页中` },
    ],
  }));
}

export function createBlankPage(index: number): LogicPage {
  return {
    id: createId('page'),
    title: `新页 ${index}`,
    body: '请在此输入正文内容。',
    anchors: [{ id: createId('anchor'), label: `新页 ${index} · 页首` }],
  };
}

/**
 * 题面五项算例：用真实文本复现高 2、6、2、2、4 行（每栏 10 行）。
 * 每条标题占 1 行，note 的每个换行各自成行且行长受控不折行：
 * 书帖 1 行说明 = 2 行；索引 5 行说明 = 6 行；页码 1 行 = 2 行；
 * 正文 1 行 = 2 行；装订 3 行 = 4 行。排序键用拼音，和显示词分开保存。
 */
export function createDemoIndex(pages: LogicPage[]): BodyIndex {
  const specs: Array<{ display: string; sortKey: string; note: string }> = [
    { display: '书帖', sortKey: 'shutie', note: '装订成册的最小单位' },
    {
      display: '索引',
      sortKey: 'suoyin',
      note: [
        '正文之后附加的检索表',
        '按排序键排列词条',
        '页码指向正文页码',
        '词条以独立编号区分',
        '同名不同编号不合并',
      ].join('\n'),
    },
    { display: '页码', sortKey: 'yema', note: '正文从 1 起编号' },
    { display: '正文', sortKey: 'zhengwen', note: '索引不参与正文编号' },
    {
      display: '装订',
      sortKey: 'zhuangding',
      note: ['每帖装订一次', '装订按份数计时', '空白只补在书尾'].join('\n'),
    },
  ];
  const entries: IndexEntry[] = [];
  specs.forEach((spec, i) => {
    const page = pages[i];
    const anchor = page?.anchors[0];
    const entry: IndexEntry = {
      id: createId('entry'),
      number: i + 1,
      display: spec.display,
      sortKey: spec.sortKey,
      note: spec.note,
      refs:
        page && anchor
          ? [{ id: createId('ref'), pageId: page.id, anchorId: anchor.id }]
          : [],
      seeAlso: [],
    };
    entries.push(entry);
  });
  return {
    entries,
    layoutMode: 'sequential',
    columnLines: 10,
    nextEntryNumber: entries.length + 1,
  };
}

export function createEmptyIndex(): BodyIndex {
  return {
    entries: [],
    layoutMode: 'sequential',
    columnLines: 10,
    nextEntryNumber: 1,
  };
}

export function createProject(name = '未命名订单'): ProjectDocument {
  const pages = createSamplePages();
  const now = Date.now();
  const pageOrder = pages.map((p) => p.id);
  // 新建即派生计划，保证首屏在任何用户操作前就有完整拼版与工时
  const plan = createPlan({
    pageOrder,
    copies: 1,
    blankLimit: 6,
    timeLimit: 22,
    strategy: 'paper-first',
  });
  return {
    id: createId('proj'),
    name,
    pages,
    pageOrder,
    copies: 1,
    blankLimit: 6,
    timeLimit: 22,
    strategy: 'paper-first',
    plan,
    index: createDemoIndex(pages),
    proofStatus: 'draft',
    confirmedSnapshot: null,
    contentVersion: 1,
    updatedAt: now,
    createdAt: now,
    saveInProgress: false,
    schemaVersion: SCHEMA_VERSION,
  };
}

/** 旧工程（无索引字段）补齐索引结构与缺失锚点，避免重开报错 */
export function normalizeDocument(doc: ProjectDocument): ProjectDocument {
  const pages = doc.pages.map((p) => ({
    ...p,
    anchors: Array.isArray(p.anchors)
      ? p.anchors.filter((a) => a && typeof a.id === 'string' && typeof a.label === 'string')
      : [],
  }));
  const rawIndex = doc.index as BodyIndex | undefined;
  const entries: IndexEntry[] = Array.isArray(rawIndex?.entries)
    ? rawIndex!.entries.map((e) => ({
        id: typeof e.id === 'string' ? e.id : createId('entry'),
        number: typeof e.number === 'number' ? e.number : 0,
        display: typeof e.display === 'string' ? e.display : '',
        sortKey: typeof e.sortKey === 'string' ? e.sortKey : '',
        note: typeof e.note === 'string' ? e.note : '',
        refs: Array.isArray(e.refs) ? e.refs : [],
        seeAlso: Array.isArray(e.seeAlso) ? e.seeAlso : [],
      }))
    : [];
  const maxNumber = entries.reduce((m, e) => Math.max(m, e.number), 0);
  const index: BodyIndex = {
    entries,
    layoutMode: rawIndex?.layoutMode === 'balanced' ? 'balanced' : 'sequential',
    columnLines:
      typeof rawIndex?.columnLines === 'number' && rawIndex.columnLines > 0
        ? Math.floor(rawIndex.columnLines)
        : 10,
    nextEntryNumber:
      typeof rawIndex?.nextEntryNumber === 'number' && rawIndex.nextEntryNumber > maxNumber
        ? rawIndex.nextEntryNumber
        : maxNumber + 1,
  };
  return { ...doc, pages, index };
}

export function toExport(doc: ProjectDocument): ProjectExport {
  return {
    format: 'imposition-workbench-json',
    schemaVersion: SCHEMA_VERSION,
    exportedAt: Date.now(),
    project: structuredClone(doc),
  };
}

/** 重开工程 JSON：做最基本的结构校验，失败时抛出带中文说明的错误 */
export function parseImport(jsonText: string): ProjectDocument {
  let raw: unknown;
  try {
    raw = JSON.parse(jsonText);
  } catch {
    throw new Error('文件不是合法 JSON，无法打开');
  }
  const container = raw as Partial<ProjectExport>;
  const doc = (
    container && container.format === 'imposition-workbench-json'
      ? container.project
      : raw
  ) as Partial<ProjectDocument> | undefined;

  if (!doc || typeof doc.id !== 'string' || !Array.isArray(doc.pages)) {
    throw new Error('缺少工程必需字段（id / pages），不是本工作台的工程文件');
  }
  if (!Array.isArray(doc.pageOrder) || doc.pageOrder.length !== doc.pages.length) {
    throw new Error('正文顺序 pageOrder 与页面列表不一致，工程文件已损坏');
  }
  const ids = new Set(doc.pages.map((p) => p.id));
  if (ids.size !== doc.pages.length) {
    throw new Error('页面 id 存在重复，工程文件已损坏');
  }
  if (!doc.pageOrder.every((id) => ids.has(id))) {
    throw new Error('pageOrder 引用了不存在的页面，工程文件已损坏');
  }
  // 重开的工程视为待重审：即使带有 confirmedSnapshot，也需要重新确认
  const incoming = normalizeDocument(doc as ProjectDocument);
  return {
    ...incoming,
    saveInProgress: false,
    proofStatus:
      incoming.proofStatus === 'confirmed'
        ? 'pending-review'
        : incoming.proofStatus ?? 'draft',
  };
}
