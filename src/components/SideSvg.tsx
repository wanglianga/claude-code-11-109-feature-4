import { pageIdAtSlot } from '../domain/imposition';
import type { LogicPage, Signature } from '../domain/types';
import { wrapText } from '../utils/svg';

export const PAGE_W = 240;
export const PAGE_H = 340;
export const PAGE_GAP = 24;
export const SIDE_W = PAGE_W * 2 + PAGE_GAP;
export const SIDE_H = PAGE_H + 56;

interface PageBoxProps {
  x: number;
  y: number;
  slot: number | null;
  page: LogicPage | null;
  highlighted: boolean;
  onSelect?: (pageId: string) => void;
}

/** 单个页位：矩形 + 文字；空白页位画斜线底纹 */
function PageBox({ x, y, slot, page, highlighted, onSelect }: PageBoxProps) {
  const isBlank = slot === null || page === null;
  const fill = isBlank ? '#f4f5f7' : highlighted ? '#e8f1ff' : '#ffffff';
  const stroke = highlighted ? '#2563eb' : '#334155';
  return (
    <g
      className={onSelect && !isBlank ? 'page-box page-box--clickable' : 'page-box'}
      onClick={() => {
        if (!isBlank && page && onSelect) onSelect(page.id);
      }}
    >
      <rect
        x={x}
        y={y}
        width={PAGE_W}
        height={PAGE_H}
        rx={4}
        fill={fill}
        stroke={stroke}
        strokeWidth={highlighted ? 2.5 : 1.2}
      />
      {isBlank ? (
        <>
          {Array.from({ length: 9 }, (_, i) => {
            const x1 = x + i * (PAGE_W / 8) - 40;
            return (
              <line
                key={i}
                x1={x1}
                y1={y + PAGE_H}
                x2={x1 + 90}
                y2={y}
                stroke="#cbd5e1"
                strokeWidth={1}
              />
            );
          })}
          <text
            x={x + PAGE_W / 2}
            y={y + PAGE_H / 2}
            textAnchor="middle"
            className="svg-blank-label"
          >
            空白页位
          </text>
          <text
            x={x + PAGE_W / 2}
            y={y + PAGE_H / 2 + 22}
            textAnchor="middle"
            className="svg-blank-sub"
          >
            （书尾补白）
          </text>
        </>
      ) : (
        <>
          <text x={x + 12} y={y + 26} className="svg-slot-no">
            页位 {slot}
          </text>
          <rect
            x={x + 12}
            y={y + 40}
            width={PAGE_W - 24}
            height={46}
            rx={3}
            fill="#0f172a"
          />
          <text x={x + PAGE_W / 2} y={y + 70} textAnchor="middle" className="svg-title">
            {page.title}
          </text>
          {wrapText(page.body, 15)
            .slice(0, 9)
            .map((line, i) => (
              <text
                key={i}
                x={x + 14}
                y={y + 112 + i * 22}
                className="svg-body"
              >
                {line}
              </text>
            ))}
          <text x={x + 12} y={y + PAGE_H - 12} className="svg-id">
            id: {page.id}
          </text>
        </>
      )}
    </g>
  );
}

interface SideSvgProps {
  signature: Signature;
  side: 'front' | 'back';
  sheetIndex: number;
  pagesById: Map<string, LogicPage>;
  selectedPageId: string | null;
  onSelectPage?: (pageId: string) => void;
  /** 打印模式下省略交互样式与外层说明 */
  embedded?: boolean;
}

/** 一张纸某一面的完整 SVG：左、右两个页位，屏内左右不等于阅读顺序 */
export function SideSvg({
  signature,
  side,
  sheetIndex,
  pagesById,
  selectedPageId,
  onSelectPage,
  embedded = false,
}: SideSvgProps) {
  const sheet = signature.sheets[sheetIndex];
  const pressSide = side === 'front' ? sheet.front : sheet.back;
  const leftId = pageIdAtSlot(signature, pressSide.leftSlot);
  const rightId = pageIdAtSlot(signature, pressSide.rightSlot);
  const leftPage = leftId ? pagesById.get(leftId) ?? null : null;
  const rightPage = rightId ? pagesById.get(rightId) ?? null : null;
  const x0 = 0;
  const y0 = 36;

  return (
    <svg
      viewBox={`0 0 ${SIDE_W} ${SIDE_H}`}
      className="side-svg"
      role="img"
      aria-label={`第 ${signature.signatureIndex + 1} 帖第 ${sheetIndex + 1} 张纸${
        side === 'front' ? '正面' : '背面'
      }`}
    >
      <text x={0} y={18} className="svg-side-title">
        第 {signature.signatureIndex + 1} 帖（{signature.capacity} 页帖）· 第{' '}
        {sheetIndex + 1} 张双面纸 · {side === 'front' ? '正面' : '背面'} · 屏内左/右
      </text>
      <rect
        x={x0 - 8}
        y={y0 - 8}
        width={SIDE_W + 16}
        height={PAGE_H + 16}
        rx={6}
        fill="#e2e8f0"
        stroke="#94a3b8"
      />
      <PageBox
        x={x0}
        y={y0}
        slot={pressSide.leftSlot}
        page={leftPage}
        highlighted={leftId !== null && leftId === selectedPageId}
        onSelect={embedded ? undefined : onSelectPage}
      />
      <PageBox
        x={x0 + PAGE_W + PAGE_GAP}
        y={y0}
        slot={pressSide.rightSlot}
        page={rightPage}
        highlighted={rightId !== null && rightId === selectedPageId}
        onSelect={embedded ? undefined : onSelectPage}
      />
      <text x={x0 + PAGE_W / 2} y={SIDE_H - 6} textAnchor="middle" className="svg-edge-label">
        屏内左（{pressSide.leftSlot ?? '空白'}）
      </text>
      <text
        x={x0 + PAGE_W + PAGE_GAP + PAGE_W / 2}
        y={SIDE_H - 6}
        textAnchor="middle"
        className="svg-edge-label"
      >
        屏内右（{pressSide.rightSlot ?? '空白'}）
      </text>
    </svg>
  );
}

/** 固定的背面翻转说明，屏幕与打印输出中文字保持一致 */
export const FLIP_INSTRUCTION =
  '打印预览固定说明：双面采用左右翻转——印完正面后，将纸张沿竖直装订边翻转 180° 再印背面，切勿上下翻转。' +
  '翻转后背面在屏幕上的左右与成书阅读顺序相反：背面屏内左、右页位依次为 2+2k、P-1-2k，' +
  '请按帖内局部页号 1→P 阅读，不能把屏幕左右当作阅读顺序。';
