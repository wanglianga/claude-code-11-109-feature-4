import type { PressSheet, PressSide, Signature } from './types';

/** 允许的书帖规格（页位数） */
export const SIGNATURE_CAPACITIES = [8, 12] as const;
export type SignatureCapacity = (typeof SIGNATURE_CAPACITIES)[number];

/** 每个模板种类的准备时间（分钟，只收一次） */
export const SETUP_MINUTES_PER_TEMPLATE = 6;
/** 每张双面纸印刷时间（分钟，按份数计） */
export const PRINT_MINUTES_PER_SHEET = 1;
/** 每帖装订时间（分钟，按份数计） */
export const BIND_MINUTES_PER_SIGNATURE = 2;
/** 一张双面纸承载的逻辑页数 */
export const PAGES_PER_SHEET = 4;

/**
 * 题面固定页位公式（P = 帖页位数，k = 纸序号，从 0 起）：
 * 正面左、右依次放 P-2k 和 1+2k；
 * 背面左、右依次放 2+2k 和 P-1-2k。
 * 注意：背面是纸张翻转后的面，屏幕上的左右不等于成书阅读顺序，
 * 翻转方式在打印预览中以固定文字说明。
 */
export function frontSlots(capacity: number, k: number): [number, number] {
  return [capacity - 2 * k, 1 + 2 * k];
}

export function backSlots(capacity: number, k: number): [number, number] {
  return [2 + 2 * k, capacity - 1 - 2 * k];
}

/** 一个帖包含的双面纸张数：每 4 个逻辑页（含空白页位）一张纸 */
export function sheetCountOf(capacity: number): number {
  return capacity / PAGES_PER_SHEET;
}

/**
 * 构造一个书帖。
 * @param signatureIndex 帖序号（从 0 起）
 * @param capacity 帖规格 8 或 12
 * @param pageIds 按局部顺序填入页位 1..m 的真实逻辑页 id；m <= capacity，
 *                页位 m+1..P 为空白，且空白只能出现在整本正文末尾
 */
export function buildSignature(
  signatureIndex: number,
  capacity: SignatureCapacity,
  pageIds: string[],
): Signature {
  if (pageIds.length > capacity) {
    throw new Error(`帖容量 ${capacity} 无法装入 ${pageIds.length} 个真实页`);
  }
  const slotToPageId: Record<number, string> = {};
  pageIds.forEach((id, i) => {
    slotToPageId[i + 1] = id;
  });

  const resolve = (slot: number): number | null =>
    Object.prototype.hasOwnProperty.call(slotToPageId, slot) ? slot : null;

  const sheets: PressSheet[] = [];
  const sheetTotal = sheetCountOf(capacity);
  for (let k = 0; k < sheetTotal; k += 1) {
    const [fl, fr] = frontSlots(capacity, k);
    const [bl, br] = backSlots(capacity, k);
    const front: PressSide = {
      sheetIndex: k,
      side: 'front',
      leftSlot: resolve(fl),
      rightSlot: resolve(fr),
    };
    const back: PressSide = {
      sheetIndex: k,
      side: 'back',
      leftSlot: resolve(bl),
      rightSlot: resolve(br),
    };
    sheets.push({ sheetIndex: k, front, back });
  }

  return {
    signatureIndex,
    capacity,
    realPageCount: pageIds.length,
    blankCount: capacity - pageIds.length,
    slotToPageId,
    sheets,
  };
}

/** 把逻辑页 id 序列按帖规格序列切分并展开为书帖列表 */
export function buildSignatures(
  capacities: SignatureCapacity[],
  orderedPageIds: string[],
): Signature[] {
  const signatures: Signature[] = [];
  let cursor = 0;
  capacities.forEach((capacity, sigIdx) => {
    const slice = orderedPageIds.slice(cursor, cursor + capacity);
    cursor += capacity;
    signatures.push(buildSignature(sigIdx, capacity, slice));
  });
  if (cursor < orderedPageIds.length) {
    throw new Error('帖容量总和不足以容纳全部逻辑页');
  }
  return signatures;
}

/** 反查：某帖某局部页位上的逻辑页 id（空白页位返回 null） */
export function pageIdAtSlot(sig: Signature, slot: number | null): string | null {
  if (slot === null) return null;
  return sig.slotToPageId[slot] ?? null;
}

/** 反查：某逻辑页 id 出现在哪个帖、哪个局部页位（找不到返回 null） */
export function locatePage(
  signatures: Signature[],
  pageId: string,
): { signatureIndex: number; slot: number } | null {
  for (const sig of signatures) {
    for (const [slotStr, id] of Object.entries(sig.slotToPageId)) {
      if (id === pageId) {
        return { signatureIndex: sig.signatureIndex, slot: Number(slotStr) };
      }
    }
  }
  return null;
}
