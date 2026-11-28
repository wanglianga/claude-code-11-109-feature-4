import { describe, expect, it } from 'vitest';
import {
  backSlots,
  buildSignature,
  buildSignatures,
  frontSlots,
  locatePage,
  pageIdAtSlot,
  sheetCountOf,
} from './imposition';

describe('页位公式（题面固定规则）', () => {
  it('单 12 页帖第一张纸（k=0）：正面 12、1，背面 2、11', () => {
    expect(frontSlots(12, 0)).toEqual([12, 1]);
    expect(backSlots(12, 0)).toEqual([2, 11]);
  });

  it('12 页帖第二张纸（k=1）：正面 10、3，背面 4、9', () => {
    expect(frontSlots(12, 1)).toEqual([10, 3]);
    expect(backSlots(12, 1)).toEqual([4, 9]);
  });

  it('8 页帖两张纸覆盖页位 1..8 且无重漏', () => {
    expect(sheetCountOf(8)).toBe(2);
    const all: Array<[number, number, number, number]> = [];
    for (let k = 0; k < 2; k += 1) {
      all.push([...frontSlots(8, k), ...backSlots(8, k)]);
    }
    const flat = all.flat();
    expect(flat.slice().sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(new Set(flat).size).toBe(8);
  });

  it('每个页位在正/背面恰好出现一次（12 页帖 3 张纸）', () => {
    const seen = new Set<number>();
    for (let k = 0; k < 3; k += 1) {
      [...frontSlots(12, k), ...backSlots(12, k)].forEach((s) => {
        expect(seen.has(s)).toBe(false);
        seen.add(s);
      });
    }
    expect([...seen].sort((a, b) => a - b)).toEqual(
      Array.from({ length: 12 }, (_, i) => i + 1),
    );
  });

  it('背面方向防回归：屏内左必须是 2+2k、右必须是 P-1-2k，不能按屏幕左右当阅读顺序', () => {
    // 若有人把背面左右写反（左=P-1-2k、右=2+2k），该用例立即失败
    for (let k = 0; k < 3; k += 1) {
      const [left, right] = backSlots(12, k);
      expect(left).toBe(2 + 2 * k);
      expect(right).toBe(12 - 1 - 2 * k);
      expect(left).not.toBe(12 - 1 - 2 * k);
    }
    // 8 页帖同样固定
    expect(backSlots(8, 0)).toEqual([2, 7]);
    expect(backSlots(8, 1)).toEqual([4, 5]);
  });
});

describe('书帖展开与反查', () => {
  const ids = Array.from({ length: 12 }, (_, i) => `p${i + 1}`);

  it('帖内 slotToPageId 按局部顺序 1..P 映射真实页', () => {
    const sig = buildSignature(0, 12, ids);
    expect(sig.realPageCount).toBe(12);
    expect(sig.blankCount).toBe(0);
    expect(sig.slotToPageId[1]).toBe('p1');
    expect(sig.slotToPageId[12]).toBe('p12');
  });

  it('不足容量时空白落在高号页位（书尾），纸面空白位置解析为 null', () => {
    const partial = ids.slice(0, 10); // 10 真实页 + 2 空白
    const sig = buildSignature(0, 12, partial);
    expect(sig.blankCount).toBe(2);
    expect(sig.slotToPageId[11]).toBeUndefined();
    expect(sig.slotToPageId[12]).toBeUndefined();
    // k=0 正面左是页位 12 -> 空白
    expect(pageIdAtSlot(sig, frontSlots(12, 0)[0])).toBeNull();
    // 正面右页位 1 -> p1
    expect(pageIdAtSlot(sig, frontSlots(12, 0)[1])).toBe('p1');
  });

  it('locatePage 能由真实页反查帖与页位', () => {
    const sigs = buildSignatures([12, 8], [...ids, ...Array.from({ length: 8 }, (_, i) => `q${i + 1}`)]);
    expect(sigs).toHaveLength(2);
    expect(locatePage(sigs, 'q1')).toEqual({ signatureIndex: 1, slot: 1 });
    expect(locatePage(sigs, 'p12')).toEqual({ signatureIndex: 0, slot: 12 });
    expect(locatePage(sigs, 'nope')).toBeNull();
  });
});
