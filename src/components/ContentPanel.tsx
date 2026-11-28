import { useEffect, useRef, useState } from 'react';
import type { LogicPage } from '../domain/types';
import { useProject } from '../state/ProjectContext';
import { FOCUS_ANCHOR_EVENT, type FocusAnchorDetail } from './IndexPanel';

interface FocusState {
  pageId: string;
  anchorId: string;
}

/** 内容与正文顺序面板：文字编辑 + 拖拽排序 + 页内锚点（索引引用的跳转目标） */
export function ContentPanel() {
  const { doc, dispatch } = useProject();
  const [editingId, setEditingId] = useState<string | null>(null);
  const dragIndex = useRef<number | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);
  const [focus, setFocus] = useState<FocusState | null>(null);
  const cardRefs = useRef(new Map<string, HTMLLIElement>());

  const byId = new Map(doc.pages.map((p) => [p.id, p]));
  const ordered: LogicPage[] = doc.pageOrder
    .map((id) => byId.get(id))
    .filter((p): p is LogicPage => Boolean(p));

  // 索引预览点击页码：滚动到对应页并高亮其锚点
  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<FocusAnchorDetail>).detail;
      if (!detail) return;
      setFocus({ pageId: detail.pageId, anchorId: detail.anchorId });
      const el = cardRefs.current.get(detail.pageId);
      el?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
    };
    window.addEventListener(FOCUS_ANCHOR_EVENT, handler);
    return () => window.removeEventListener(FOCUS_ANCHOR_EVENT, handler);
  }, []);

  return (
    <section className="panel content-panel" aria-label="正文内容与顺序">
      <header className="panel__header">
        <h2>正文与顺序（共 {ordered.length} 页，正文从 1 编号）</h2>
        <button
          type="button"
          className="btn btn--primary"
          onClick={() => dispatch({ type: 'addPage' })}
        >
          ＋ 新增页
        </button>
      </header>
      <p className="panel__hint">
        拖动卡片调整正文顺序；每张卡片有稳定 id，重排与重开工程后身份不变。拖回原位不会改动计划。
        每页的锚点是索引引用可绑定的页内位置，删锚点会让指向它的引用变为失效引用。
      </p>
      <ol className="page-list">
        {ordered.map((page, index) => {
          const isEditing = editingId === page.id;
          const focused = focus?.pageId === page.id;
          return (
            <li
              key={page.id}
              ref={(el) => {
                if (el) cardRefs.current.set(page.id, el);
                else cardRefs.current.delete(page.id);
              }}
              className={
                'page-card' +
                (overIndex === index ? ' page-card--over' : '') +
                (dragIndex.current === index ? ' page-card--dragging' : '') +
                (focused ? ' page-card--focused' : '')
              }
              draggable
              onDragStart={(e) => {
                dragIndex.current = index;
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', page.id);
              }}
              onDragOver={(e) => {
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                if (overIndex !== index) setOverIndex(index);
              }}
              onDragLeave={() => {
                if (overIndex === index) setOverIndex(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                const from = dragIndex.current;
                setOverIndex(null);
                dragIndex.current = null;
                if (from === null) return;
                // 连续拖同页 / 落到原位：合法空操作，状态与计划均不变
                dispatch({ type: 'movePage', fromIndex: from, toIndex: index });
              }}
              onDragEnd={() => {
                dragIndex.current = null;
                setOverIndex(null);
              }}
            >
              <div className="page-card__row">
                <span className="page-card__grip" title="拖动排序" aria-hidden>
                  ⠿
                </span>
                <span className="page-card__order">#{index + 1}</span>
                {isEditing ? (
                  <div className="page-card__editor">
                    <input
                      className="input"
                      value={page.title}
                      placeholder="标题"
                      onChange={(e) =>
                        dispatch({
                          type: 'updatePage',
                          pageId: page.id,
                          patch: { title: e.target.value },
                        })
                      }
                    />
                    <textarea
                      className="input textarea"
                      value={page.body}
                      rows={3}
                      placeholder="正文"
                      onChange={(e) =>
                        dispatch({
                          type: 'updatePage',
                          pageId: page.id,
                          patch: { body: e.target.value },
                        })
                      }
                    />
                    <button
                      type="button"
                      className="btn btn--small"
                      onClick={() => setEditingId(null)}
                    >
                      完成
                    </button>
                  </div>
                ) : (
                  <div className="page-card__text">
                    <strong>{page.title}</strong>
                    <p>{page.body}</p>
                    <code className="page-card__id">{page.id}</code>
                  </div>
                )}
                <div className="page-card__actions">
                  <button
                    type="button"
                    className="btn btn--small"
                    onClick={() => setEditingId(isEditing ? null : page.id)}
                  >
                    {isEditing ? '收起' : '编辑'}
                  </button>
                  <button
                    type="button"
                    className="btn btn--small btn--danger"
                    onClick={() => {
                      if (
                        window.confirm(
                          `删除「${page.title}」？指向该页的索引引用会变为失效引用，空白会在书尾重新平衡。`,
                        )
                      ) {
                        dispatch({ type: 'deletePage', pageId: page.id });
                      }
                    }}
                  >
                    删除
                  </button>
                </div>
              </div>

              <div className="anchor-list" aria-label={`${page.title} 的页内锚点`}>
                <span className="anchor-list__label">锚点：</span>
                {page.anchors.length === 0 && (
                  <span className="muted">无（索引引用需要至少一个锚点）</span>
                )}
                {page.anchors.map((anchor) => (
                  <span
                    key={anchor.id}
                    className={
                      focus?.pageId === page.id && focus?.anchorId === anchor.id
                        ? 'anchor-chip anchor-chip--active'
                        : 'anchor-chip'
                    }
                    title={anchor.id}
                  >
                    {anchor.label}
                    <button
                      type="button"
                      className="ref-chip__x"
                      aria-label={`删除锚点 ${anchor.label}`}
                      onClick={() =>
                        dispatch({
                          type: 'deleteAnchor',
                          pageId: page.id,
                          anchorId: anchor.id,
                        })
                      }
                    >
                      ×
                    </button>
                  </span>
                ))}
                <button
                  type="button"
                  className="btn btn--small"
                  onClick={() => {
                    const label = window.prompt('新锚点名称', `${page.title} · 新锚点`);
                    if (label && label.trim()) {
                      dispatch({ type: 'addAnchor', pageId: page.id, label });
                    }
                  }}
                >
                  ＋ 锚点
                </button>
              </div>
              {focused && focus && (
                <p className="anchor-focus-note" role="status">
                  已定位到「{page.title}」P{index + 1} 的锚点：
                  {page.anchors.find((a) => a.id === focus.anchorId)?.label ?? '（已失效）'}
                  <button
                    type="button"
                    className="btn btn--small"
                    onClick={() => setFocus(null)}
                  >
                    清除高亮
                  </button>
                </p>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
