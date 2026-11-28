import { useMemo, useRef, useState } from 'react';
import { locatePage } from '../domain/imposition';
import type { LogicPage } from '../domain/types';
import { useProject } from '../state/ProjectContext';
import { downloadTextFile, serializeSvg } from '../utils/svg';
import { FLIP_INSTRUCTION, SideSvg } from './SideSvg';

/** 双面预览：逐帖逐纸看正/背面，点击纸面页位可反查正文，并支持逐面 SVG 导出与打印 */
export function PressPreview() {
  const { doc } = useProject();
  const plan = doc.plan;
  const [selectedPageId, setSelectedPageId] = useState<string | null>(null);
  const [showPrint, setShowPrint] = useState(false);
  const printAreaRef = useRef<HTMLDivElement>(null);

  const pagesById = useMemo(
    () => new Map<string, LogicPage>(doc.pages.map((p) => [p.id, p])),
    [doc.pages],
  );

  const selectedLocation = useMemo(() => {
    if (!plan || !selectedPageId) return null;
    return locatePage(plan.signatures, selectedPageId);
  }, [plan, selectedPageId]);

  const selectedPage = selectedPageId ? pagesById.get(selectedPageId) ?? null : null;

  if (!plan) {
    return (
      <section className="panel" aria-label="双面预览">
        <h2>双面预览</h2>
        <p className="panel__hint">尚无计划。</p>
      </section>
    );
  }

  const exportSideSvg = (
    signatureIndex: number,
    sheetIndex: number,
    side: 'front' | 'back',
  ) => {
    const container = document.querySelector<HTMLElement>(
      `[data-side="${signatureIndex}-${sheetIndex}-${side}"] svg`,
    );
    if (!container) return;
    const content = serializeSvg(container as unknown as SVGSVGElement);
    downloadTextFile(
      `sig${signatureIndex + 1}_sheet${sheetIndex + 1}_${side}.svg`,
      content,
      'image/svg+xml',
    );
  };

  return (
    <section className="panel press-panel" aria-label="双面预览与反查">
      <header className="panel__header">
        <h2>双面预览（每 4 个逻辑页一张双面纸）</h2>
        <div className="btn-row">
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => {
              setShowPrint(true);
              // 等待打印区域渲染后再唤起浏览器打印
              window.setTimeout(() => window.print(), 150);
            }}
          >
            打印预览（含翻转说明）
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => {
              plan.signatures.forEach((sig) => {
                sig.sheets.forEach((sheet) => {
                  (['front', 'back'] as const).forEach((side) =>
                    exportSideSvg(sig.signatureIndex, sheet.sheetIndex, side),
                  );
                });
              });
            }}
          >
            导出全部逐面 SVG
          </button>
        </div>
      </header>

      <p className="flip-instruction">{FLIP_INSTRUCTION}</p>

      {selectedPage && selectedLocation && (
        <div className="reverse-lookup" role="status">
          <strong>反查：</strong>
          「{selectedPage.title}」位于第 {selectedLocation.signatureIndex + 1} 帖、局部页位{' '}
          {selectedLocation.slot}（稳定 id：{selectedPage.id}）。
          <button
            type="button"
            className="btn btn--small"
            onClick={() => setSelectedPageId(null)}
          >
            清除高亮
          </button>
        </div>
      )}

      {plan.signatures.map((sig) => (
        <div key={sig.signatureIndex} className="signature-block">
          <h3>
            第 {sig.signatureIndex + 1} 帖 · {sig.capacity} 页帖 · 真实页 {sig.realPageCount}
            ，空白 {sig.blankCount}
          </h3>
          {sig.sheets.map((sheet) => (
            <div key={sheet.sheetIndex} className="sheet-pair">
              {(['front', 'back'] as const).map((side) => (
                <div
                  key={side}
                  className="side-wrap"
                  data-side={`${sig.signatureIndex}-${sheet.sheetIndex}-${side}`}
                >
                  <SideSvg
                    signature={sig}
                    side={side}
                    sheetIndex={sheet.sheetIndex}
                    pagesById={pagesById}
                    selectedPageId={selectedPageId}
                    onSelectPage={setSelectedPageId}
                  />
                  <button
                    type="button"
                    className="btn btn--small"
                    onClick={() =>
                      exportSideSvg(sig.signatureIndex, sheet.sheetIndex, side)
                    }
                  >
                    导出该面 SVG
                  </button>
                </div>
              ))}
            </div>
          ))}
        </div>
      ))}

      {showPrint && (
        <div ref={printAreaRef} className="print-area">
          <div className="print-area__note">{FLIP_INSTRUCTION}</div>
          {plan.signatures.map((sig) =>
            sig.sheets.flatMap((sheet) =>
              (['front', 'back'] as const).map((side) => (
                <div
                  key={`${sig.signatureIndex}-${sheet.sheetIndex}-${side}`}
                  className="print-page"
                >
                  <SideSvg
                    signature={sig}
                    side={side}
                    sheetIndex={sheet.sheetIndex}
                    pagesById={pagesById}
                    selectedPageId={null}
                    embedded
                  />
                </div>
              )),
            ),
          )}
        </div>
      )}
    </section>
  );
}
