import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';import {
  INDEX_COLUMN_WIDTH_PX,
  INDEX_LINE_HEIGHT_PX,
  buildIndexExport,
  diffLayouts,
  layoutIndex,
  measuredFromResolved,
  resolveIndex,
  seeAlsoCyclePath,
  sortedEntries,
  validateIndex,
  type LayoutResult,
  type MeasuredEntry,
  type ResolvedEntry,
  type ResolvedIndex,
} from '../domain/indexing';
import { validateForProof } from '../domain/validate';
import { useProject } from '../state/ProjectContext';
import { downloadTextFile } from '../utils/svg';

// SSR（冒烟测试用 renderToString）没有布局，退回 useEffect
const useMeasureLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect;

/** 点击预览页码 → 通知正文面板滚动并高亮到具体页/锚点 */
export const FOCUS_ANCHOR_EVENT = 'imposition-focus-anchor';
export interface FocusAnchorDetail {
  pageId: string;
  anchorId: string;
}

export function emitFocusAnchor(detail: FocusAnchorDetail): void {
  window.dispatchEvent(
    new CustomEvent<FocusAnchorDetail>(FOCUS_ANCHOR_EVENT, { detail }),
  );
}

/**
 * 测量回退：jsdom 中 getBoundingClientRect 恒为 0，无法真实测量。
 * 仅在无法获取真实高度时按声明内容计行（浏览器里始终使用真实测量值）。
 */
export function fallbackLines(resolved: ResolvedEntry): number {
  const noteLines = resolved.entry.note
    ? resolved.entry.note.split('\n').filter(Boolean).length
    : 0;
  const seeAlso = resolved.seeAlsoNumbers.length > 0 ? 1 : 0;
  return 1 + noteLines + seeAlso;
}

/** 索引编辑 + 两栏预览：词名与全部页码是完整条目，不跨栏、不缩字号 */
export function IndexPanel() {
  const { doc, dispatch } = useProject();
  const [newDisplay, setNewDisplay] = useState('');
  const [newSortKey, setNewSortKey] = useState('');
  const [heights, setHeights] = useState<Map<string, number>>(new Map());
  const [movedNotice, setMovedNotice] = useState<string | null>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const previousRef = useRef<{
    layout: LayoutResult;
    heights: Map<string, number>;
  } | null>(null);

  const resolved = useMemo<ResolvedIndex>(() => resolveIndex(doc), [doc]);
  const issues = useMemo(() => validateIndex(doc), [doc]);
  const proof = useMemo(() => validateForProof(doc), [doc]);

  const byId = new Map(doc.pages.map((p) => [p.id, p]));
  const entryById = new Map(doc.index.entries.map((e) => [e.id, e]));
  const sorted = sortedEntries(doc.index);
  const bodyPages = doc.pageOrder
    .map((id) => byId.get(id))
    .filter((p): p is NonNullable<typeof p> => Boolean(p));

  // 真实测量：隐藏容器与预览使用同一字号/栏宽/行高
  useMeasureLayoutEffect(() => {
    const container = measureRef.current;
    if (!container) return;
    const next = new Map<string, number>();
    resolved.entries.forEach((r) => {
      const el = container.querySelector<HTMLElement>(
        `[data-measure-id="${r.entry.id}"]`,
      );
      if (!el) return;
      const px = el.getBoundingClientRect().height;
      const lines =
        px > 0
          ? Math.max(1, Math.round(px / INDEX_LINE_HEIGHT_PX))
          : fallbackLines(r);
      next.set(r.entry.id, lines);
    });
    setHeights((prev) => {
      if (prev.size === next.size) {
        let same = true;
        next.forEach((v, k) => {
          if (Math.abs((prev.get(k) ?? -1) - v) > 0.01) same = false;
        });
        if (same) return prev;
      }
      return next;
    });
  }, [resolved]);

  const measured: MeasuredEntry[] = resolved.entries.map((r) =>
    measuredFromResolved(r, heights.get(r.entry.id) ?? fallbackLines(r)),
  );
  const layout = useMemo(
    () => layoutIndex(measured, doc.index.columnLines, doc.index.layoutMode),
    // resolved 变化（正文调序/改词/改引用）都会更新页码与条目，必须重排
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [resolved, heights, doc.index.columnLines, doc.index.layoutMode],
  );

  // 与上一次布局比较：报告挪位条目（末项变长会让未改前项换栏）
  const measuredHeights = new Map(measured.map((m) => [m.entryId, m.heightLines]));
  useEffect(() => {
    const prev = previousRef.current;
    if (prev) {
      const moved = diffLayouts(prev.layout, layout, prev.heights, measuredHeights);
      if (moved.length > 0) {
        const changed = moved.filter((m) => m.heightChanged);
        const others = moved.filter((m) => !m.heightChanged);
        const parts: string[] = [];
        if (changed.length > 0) {
          parts.push(
            `${changed.map((m) => `${m.number}「${m.display}」`).join('、')} 条目自身高度变化`,
          );
        }
        if (others.length > 0) {
          parts.push(
            `${others
              .map(
                (m) =>
                  `${m.number}「${m.display}」(${positionLabel(m.from)} → ${positionLabel(m.to)})`,
              )
              .join('、')} 因断点移动`,
          );
        }
        setMovedNotice(`上次重排后：${parts.join('；')}。`);
      } else {
        setMovedNotice(null);
      }
    }
    previousRef.current = { layout, heights: measuredHeights };
    // 仅在布局真正变化时记录
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout]);

  const toggleSeeAlso = (entryId: string, targetId: string) => {
    const entry = entryById.get(entryId);
    if (!entry) return;
    const has = entry.seeAlso.includes(targetId);
    const next = has
      ? entry.seeAlso.filter((id) => id !== targetId)
      : [...entry.seeAlso, targetId];
    if (!has) {
      const cycle = seeAlsoCyclePath(doc.index, entryId, targetId);
      if (cycle) {
        window.alert(`不能添加该参见：会成环（${cycle}）`);
        return;
      }
    }
    dispatch({ type: 'setSeeAlso', entryId, targetIds: next });
  };

  const exportIndexJson = () => {
    const payload = buildIndexExport(doc, resolved, layout);
    downloadTextFile(
      `${doc.name.replace(/[\\/:*?"<>|]/g, '_')}.index.json`,
      JSON.stringify(payload, null, 2),
      'application/json',
    );
  };

  const exportIndexText = () => {
    const lines: string[] = [];
    lines.push(
      `# ${doc.name} · 索引（正文 ${doc.pageOrder.length} 页，索引不参与正文编号）`,
    );
    lines.push('');
    layout.pages.forEach((page) => {
      lines.push(`## 索引页 ${page.pageIndex + 1}（左栏断点 ${page.breakpoint}）`);
      page.columns.forEach((col, ci) => {
        lines.push(
          `### ${ci === 0 ? '左栏' : '右栏'}（用 ${col.usedLines}/${layout.columnLines} 行，留白 ${col.blankLines} 行）`,
        );
        col.items.forEach((item) => {
          const see = item.seeAlsoNumbers.length
            ? ` 参见 ${item.seeAlsoNumbers.join('、')}`
            : '';
          lines.push(`${item.number}. ${item.display}　${item.pageLabel}${see}`);
        });
      });
      lines.push('');
    });
    layout.overflow.forEach((o) => lines.push(`［须编辑缩说明］${o.message}`));
    lines.push(
      `测量 ${layout.metrics.measuredEntries} 条、试排 ${layout.metrics.trialCount} 次、排入 ${layout.metrics.placedEntries}/${layout.metrics.totalEntries} 条。`,
    );
    downloadTextFile(
      `${doc.name.replace(/[\\/:*?"<>|]/g, '_')}.index.txt`,
      lines.join('\n'),
      'text/plain',
    );
  };

  return (
    <section className="panel index-panel" aria-label="正文之后的术语索引">
      <header className="panel__header">
        <h2>术语索引（正文之后，自身不参与正文编号）</h2>
        <div className="btn-row">
          <button type="button" className="btn" onClick={exportIndexJson}>
            导出索引 JSON
          </button>
          <button type="button" className="btn" onClick={exportIndexText}>
            导出索引文本
          </button>
        </div>
      </header>
      <p className="panel__hint">
        正文从 1 起编号；索引自身不参与正文编号，也不作为索引引用对象。引用绑定稳定正文页 id
        与页内锚点，正文调序后页码显示与跳转一起更新；导出索引沿用屏幕的正文编号与排序。
      </p>

      <div className="form-grid index-config">
        <fieldset className="field strategy-field">
          <span>分栏方式</span>
          <div className="radio-row">
            <label className="radio">
              <input
                type="radio"
                name="index-layout"
                checked={doc.index.layoutMode === 'sequential'}
                onChange={() =>
                  dispatch({ type: 'setIndexLayout', mode: 'sequential' })
                }
              />
              顺排（装满再换栏）
            </label>
            <label className="radio">
              <input
                type="radio"
                name="index-layout"
                checked={doc.index.layoutMode === 'balanced'}
                onChange={() => dispatch({ type: 'setIndexLayout', mode: 'balanced' })}
              />
              平衡（枚举同页合法断点）
            </label>
          </div>
        </fieldset>
        <label className="field">
          <span>每栏行数（栏高；字号与栏宽固定）</span>
          <input
            className="input"
            type="number"
            min={1}
            value={doc.index.columnLines}
            onChange={(e) =>
              dispatch({
                type: 'setColumnLines',
                columnLines: Number(e.target.value),
              })
            }
          />
        </label>
      </div>

      {!issues.ok && (
        <div className="validation-errors index-issues" role="alert">
          <strong>索引检查未通过（修复前不能确认校样）：</strong>
          <ul>
            {issues.references.map((r) => (
              <li key={`${r.entryId}-${r.refId}`}>
                {r.message}
                <button
                  type="button"
                  className="btn btn--small"
                  onClick={() =>
                    dispatch({ type: 'removeRef', entryId: r.entryId, refId: r.refId })
                  }
                >
                  删除该失效引用
                </button>
              </li>
            ))}
            {issues.seeAlso.map((r, i) => (
              <li key={`${r.entryId}-see-${i}`}>{r.message}</li>
            ))}
            {issues.emptyEntries.map((e) => (
              <li key={`${e.entryId}-empty`}>
                词条 {e.entryNumber}「{e.entryDisplay}」没有任何有效正文引用（空词条不收进索引）
              </li>
            ))}
          </ul>
          {!proof.ok && (
            <p className="proof-gate">
              校样确认门槛：{proof.errors.length} 项未通过（{proof.errors[0]}…）
            </p>
          )}
        </div>
      )}

      {layout.overflow.length > 0 && (
        <div className="validation-errors index-overflow" role="alert">
          <strong>超高条目（不得跨栏、不暗减字号，须交编辑缩短说明）：</strong>
          <ul>
            {layout.overflow.map((o) => (
              <li key={o.entryId}>{o.message}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="index-editor">
        <h3>词条编辑（独立编号，同名不同编号不合并）</h3>
        <ul className="entry-list">
          {doc.index.entries.map((entry) => {
            const r = resolved.entries.find((x) => x.entry.id === entry.id);
            return (
              <li key={entry.id} className="entry-item">
                <div className="entry-item__head">
                  <code className="entry-number">#{entry.number}</code>
                  <input
                    className="input"
                    value={entry.display}
                    aria-label={`词条 ${entry.number} 显示词`}
                    onChange={(e) =>
                      dispatch({
                        type: 'updateEntry',
                        entryId: entry.id,
                        patch: { display: e.target.value },
                      })
                    }
                  />
                  <input
                    className="input"
                    value={entry.sortKey}
                    aria-label={`词条 ${entry.number} 排序键`}
                    placeholder="排序键"
                    onChange={(e) =>
                      dispatch({
                        type: 'updateEntry',
                        entryId: entry.id,
                        patch: { sortKey: e.target.value },
                      })
                    }
                  />
                  <button
                    type="button"
                    className="btn btn--small btn--danger"
                    onClick={() =>
                      dispatch({ type: 'deleteEntry', entryId: entry.id })
                    }
                  >
                    删词
                  </button>
                </div>
                <textarea
                  className="input textarea entry-note"
                  rows={2}
                  value={entry.note}
                  placeholder="条目说明（每行占一行，用于复现条目高度，不改变字号）"
                  onChange={(e) =>
                    dispatch({
                      type: 'updateEntry',
                      entryId: entry.id,
                      patch: { note: e.target.value },
                    })
                  }
                />
                <div className="entry-refs">
                  <span className="entry-refs__label">引用（页码由正文顺序派生）：</span>
                  {entry.refs.length === 0 && <span className="muted">无</span>}
                  {entry.refs.map((ref) => {
                    const page = byId.get(ref.pageId);
                    const anchor = page?.anchors.find((a) => a.id === ref.anchorId);
                    const pageNo = doc.pageOrder.indexOf(ref.pageId) + 1;
                    const broken = !page || !anchor;
                    return (
                      <span
                        key={ref.id}
                        className={broken ? 'ref-chip ref-chip--broken' : 'ref-chip'}
                      >
                        {broken ? '失效：' : ''}
                        {page ? page.title : ref.pageId}
                        {anchor ? `·${anchor.label}` : ''}
                        {page ? ` P${pageNo}` : ''}
                        <button
                          type="button"
                          className="ref-chip__x"
                          aria-label="删除引用"
                          onClick={() =>
                            dispatch({
                              type: 'removeRef',
                              entryId: entry.id,
                              refId: ref.id,
                            })
                          }
                        >
                          ×
                        </button>
                      </span>
                    );
                  })}
                  <select
                    className="input"
                    aria-label={`为词条 ${entry.number} 添加引用`}
                    value=""
                    onChange={(e) => {
                      const page = byId.get(e.target.value);
                      if (!page) return;
                      dispatch({
                        type: 'addRef',
                        entryId: entry.id,
                        pageId: page.id,
                        anchorId: page.anchors[0]?.id ?? '',
                      });
                    }}
                  >
                    <option value="">＋ 引用正文页…</option>
                    {bodyPages.map((p, i) => (
                      <option key={p.id} value={p.id}>
                        P{i + 1} {p.title}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="entry-seealso">
                  <span className="entry-refs__label">参见（不得成环或悬空）：</span>
                  {sorted
                    .filter((t) => t.id !== entry.id)
                    .map((t) => (
                      <label key={t.id} className="radio see-option">
                        <input
                          type="checkbox"
                          checked={entry.seeAlso.includes(t.id)}
                          onChange={() => toggleSeeAlso(entry.id, t.id)}
                        />
                        #{t.number} {t.display}
                      </label>
                    ))}
                  {r && r.seeAlsoNumbers.length > 0 && (
                    <span className="muted">
                      （预览显示：参见 {r.seeAlsoNumbers.join('、')}）
                    </span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>

        <div className="entry-add">
          <input
            className="input"
            value={newDisplay}
            placeholder="新词显示词"
            aria-label="新词显示词"
            onChange={(e) => setNewDisplay(e.target.value)}
          />
          <input
            className="input"
            value={newSortKey}
            placeholder="排序键（留空用显示词）"
            aria-label="新词排序键"
            onChange={(e) => setNewSortKey(e.target.value)}
          />
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => {
              dispatch({ type: 'addEntry', display: newDisplay, sortKey: newSortKey });
              setNewDisplay('');
              setNewSortKey('');
            }}
          >
            ＋ 新增词条
          </button>
        </div>
      </div>

      <h3>两栏预览（字号与栏宽固定，真实测量条目高度）</h3>
      {/* 隐藏测量层：与预览相同的样式，仅用于求高度 */}
      <div ref={measureRef} className="index-measure" aria-hidden>
        {resolved.entries.map((r) => (
          <div key={r.entry.id} data-measure-id={r.entry.id} className="index-entry">
            <EntryLineBody resolved={r} />
          </div>
        ))}
      </div>

      <div className="layout-metrics">
        <span>测量 {layout.metrics.measuredEntries} 条</span>
        <span>试排 {layout.metrics.trialCount} 次</span>
        <span>每页断点（左栏条目数）：{layout.metrics.breakpoints.join(' / ') || '—'}</span>
        <span>栏内留白（行）：{layout.metrics.blankLines.join(' / ') || '—'}</span>
        <span>
          已排入 {layout.metrics.placedEntries}/{layout.metrics.totalEntries} 条
        </span>
        {layout.overflow.length > 0 && (
          <span className="bad">超高 {layout.overflow.length} 条</span>
        )}
      </div>

      {movedNotice && (
        <p className="moved-note" role="status">
          {movedNotice}
        </p>
      )}

      {layout.pages.length === 0 ? (
        <p className="panel__hint">还没有可排入索引的词条。</p>
      ) : (
        layout.pages.map((page) => (
          <div key={page.pageIndex} className="index-layout-page">
            <h4>
              索引页 {page.pageIndex + 1} · 左栏断点 {page.breakpoint}（左{' '}
              {page.columns[0].usedLines} 行 / 右 {page.columns[1].usedLines} 行，每栏{' '}
              {layout.columnLines} 行）
            </h4>
            <div className="index-columns">
              {page.columns.map((col, ci) => (
                <div
                  key={ci}
                  className="index-column"
                  style={{
                    width: INDEX_COLUMN_WIDTH_PX,
                    height: layout.columnLines * INDEX_LINE_HEIGHT_PX,
                  }}
                >
                  {col.items.map((item) => {
                    const r = resolved.entries.find(
                      (x) => x.entry.id === item.entryId,
                    );
                    return (
                      <div
                        key={item.entryId}
                        className="index-entry index-entry--clickable"
                        // 高度容差 1px：真实测量向上取整，避免亚像素误差裁掉最后一行
                        style={{ height: item.heightLines * INDEX_LINE_HEIGHT_PX + 1 }}
                        data-entry-id={item.entryId}
                        data-lines={item.heightLines}
                      >
                        {r ? (
                          <EntryLineBody resolved={r} onJump={emitFocusAnchor} />
                        ) : (
                          <span>{item.display}</span>
                        )}
                      </div>
                    );
                  })}
                  {col.blankLines > 0 && (
                    <div
                      className="index-blank"
                      style={{ height: col.blankLines * INDEX_LINE_HEIGHT_PX }}
                      aria-hidden
                    >
                      留白 {col.blankLines} 行
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        ))
      )}
    </section>
  );
}

/** 条目内部的固定行：词名 + 全部页码为完整不可分条目 */
function EntryLineBody({
  resolved,
  onJump,
}: {
  resolved: ResolvedEntry;
  onJump?: (d: FocusAnchorDetail) => void;
}) {
  const { entry, segments, seeAlsoNumbers, resolvedRefs } = resolved;
  return (
    <>
      <div className="index-entry__line index-entry__line--word">
        <span className="index-entry__word">{entry.display}</span>
        <span className="index-entry__num">{entry.number}</span>
        <span className="index-entry__pages">
          {segments.map((seg, i) => {
            const target = resolvedRefs.find((ref) => ref.pageNumber === seg.first);
            return (
              <React.Fragment key={`${seg.first}-${i}`}>
                {i > 0 && '、'}
                {onJump && target ? (
                  <button
                    type="button"
                    className="index-page-link"
                    title={`跳转到锚点 ${target.anchorLabel}`}
                    onClick={() =>
                      onJump({ pageId: target.pageId, anchorId: target.anchorId })
                    }
                  >
                    {seg.label}
                  </button>
                ) : (
                  <span>{seg.label}</span>
                )}
              </React.Fragment>
            );
          })}
        </span>
      </div>
      {seeAlsoNumbers.length > 0 && (
        <div className="index-entry__line index-entry__see">
          参见 {seeAlsoNumbers.join('、')}
        </div>
      )}
      {entry.note
        .split('\n')
        .filter(Boolean)
        .map((line, i) => (
          <div key={i} className="index-entry__line index-entry__note">
            {line}
          </div>
        ))}
    </>
  );
}

function positionLabel(
  pos: { pageIndex: number; column: 0 | 1; row: number } | null,
): string {
  if (!pos) return '栏外';
  return `页${pos.pageIndex + 1}${pos.column === 0 ? '左' : '右'}栏第${pos.row + 1}项`;
}

/** 供测试复用：把已解析词条按给定栏高排成两栏 */
export function computeIndexLayout(
  resolved: ResolvedIndex,
  columnLines: number,
  mode: 'sequential' | 'balanced',
  heights?: Map<string, number>,
): LayoutResult {
  const measured = resolved.entries.map((r) =>
    measuredFromResolved(r, heights?.get(r.entry.id) ?? fallbackLines(r)),
  );
  return layoutIndex(measured, columnLines, mode);
}
