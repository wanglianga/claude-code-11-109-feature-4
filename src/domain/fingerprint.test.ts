import { describe, expect, it } from 'vitest';
import { computeFingerprint } from './fingerprint';

const pages = (titles: string[]) =>
  titles.map((t, i) => ({ id: `p${i + 1}`, title: t, body: `正文${i + 1}` }));

describe('内容指纹', () => {
  it('相同内容与份数指纹稳定', () => {
    const a = computeFingerprint({ pagesInOrder: pages(['甲', '乙']), copies: 2 });
    const b = computeFingerprint({ pagesInOrder: pages(['甲', '乙']), copies: 2 });
    expect(a).toBe(b);
  });

  it('调整顺序后指纹变化', () => {
    const before = computeFingerprint({ pagesInOrder: pages(['甲', '乙']), copies: 1 });
    const after = computeFingerprint({ pagesInOrder: pages(['乙', '甲']), copies: 1 });
    expect(after).not.toBe(before);
  });

  it('改文字、改份数、删页都会使指纹变化', () => {
    const base = computeFingerprint({ pagesInOrder: pages(['甲', '乙']), copies: 1 });
    expect(
      computeFingerprint({ pagesInOrder: pages(['甲改', '乙']), copies: 1 }),
    ).not.toBe(base);
    expect(
      computeFingerprint({ pagesInOrder: pages(['甲', '乙']), copies: 3 }),
    ).not.toBe(base);
    expect(
      computeFingerprint({ pagesInOrder: pages(['甲']), copies: 1 }),
    ).not.toBe(base);
  });
});
