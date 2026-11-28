import { describe, expect, it } from 'vitest';
import { createPlan, enumerateCandidates, enumerateCapacityCombos } from './planner';

const pages18 = Array.from({ length: 18 }, (_, i) => `p${i + 1}`);

describe('帖组合枚举', () => {
  it('18 页至少包含 12+8 与 12+12 两种组合', () => {
    const combos = enumerateCapacityCombos(18).map((c) => c.join('+'));
    expect(combos).toContain('12+8');
    expect(combos).toContain('12+12');
    // 非递增排列（大帖在前），无重复
    expect(new Set(combos).size).toBe(combos.length);
    combos.forEach((c) => {
      const nums = c.split('+').map(Number);
      const sorted = [...nums].sort((a, b) => b - a);
      expect(nums).toEqual(sorted);
    });
  });

  it('空订单返回单一空组合', () => {
    expect(enumerateCapacityCombos(0)).toEqual([[]]);
  });
});

describe('18 页订单的工时与可行性（题面算例）', () => {
  const input = { realPages: 18, copies: 1, blankLimit: 6, timeLimit: 22 };

  it('12+8：5 张纸、2 空白、21 分钟', () => {
    const c = enumerateCandidates(input).find((x) => x.capacities.join('+') === '12+8')!;
    expect(c.sheetCount).toBe(5);
    expect(c.blankCount).toBe(2);
    // 两种模板 -> 准备 12；5 张纸 -> 印刷 5；2 帖 -> 装订 4
    expect(c.setupMinutes).toBe(12);
    expect(c.printMinutes).toBe(5);
    expect(c.bindMinutes).toBe(4);
    expect(c.totalMinutes).toBe(21);
    expect(c.feasible).toBe(true);
  });

  it('12+12：6 张纸、6 空白、16 分钟', () => {
    const c = enumerateCandidates(input).find((x) => x.capacities.join('+') === '12+12')!;
    expect(c.sheetCount).toBe(6);
    expect(c.blankCount).toBe(6);
    // 一种模板 -> 准备 6；6 张纸 -> 印刷 6；2 帖 -> 装订 4
    expect(c.setupMinutes).toBe(6);
    expect(c.printMinutes).toBe(6);
    expect(c.bindMinutes).toBe(4);
    expect(c.totalMinutes).toBe(16);
    expect(c.feasible).toBe(true);
  });

  it('份数放大时印装按份计、准备只收一次：2 份 12+12 = 6+12+8 = 26', () => {
    const c = enumerateCandidates({ ...input, copies: 2 }).find(
      (x) => x.capacities.join('+') === '12+12',
    )!;
    expect(c.setupMinutes).toBe(6);
    expect(c.printMinutes).toBe(12);
    expect(c.bindMinutes).toBe(8);
    expect(c.totalMinutes).toBe(26);
  });

  it('空白超限与工时超限均判不可行', () => {
    const tightBlank = enumerateCandidates({ ...input, blankLimit: 1 }).find(
      (x) => x.capacities.join('+') === '12+12',
    )!;
    expect(tightBlank.feasible).toBe(false);
    expect(tightBlank.violations.join()).toContain('空白');

    const tightTime = enumerateCandidates({ ...input, timeLimit: 15 }).find(
      (x) => x.capacities.join('+') === '12+12',
    )!;
    expect(tightTime.feasible).toBe(false);
    expect(tightTime.violations.join()).toContain('工时');
  });
});

describe('两种编排策略', () => {
  const base = {
    pageOrder: pages18,
    copies: 1,
    blankLimit: 6,
    timeLimit: 22,
  };

  it('paper-first 选 12+8（用纸 5 张更少），uniform-first 选 12+12（工时 16 更短）', () => {
    const paper = createPlan({ ...base, strategy: 'paper-first' });
    expect(paper.signatures.map((s) => s.capacity)).toEqual([12, 8]);
    expect(paper.stats.totalMinutes).toBe(21);
    expect(paper.feasible).toBe(true);

    const uniform = createPlan({ ...base, strategy: 'uniform-first' });
    expect(uniform.signatures.map((s) => s.capacity)).toEqual([12, 12]);
    expect(uniform.stats.totalMinutes).toBe(16);
  });

  it('取舍说明同时写出两套方案的纸/空白/工时差异', () => {
    const paper = createPlan({ ...base, strategy: 'paper-first' });
    expect(paper.tradeoffNote).toContain('12+8');
    expect(paper.tradeoffNote).toContain('12+12');
    expect(paper.tradeoffNote).toContain('21');
    expect(paper.tradeoffNote).toContain('16');
  });

  it('计划由真实页 id 映射：首帖页位 1 即正文第一页', () => {
    const plan = createPlan({ ...base, strategy: 'paper-first' });
    expect(plan.signatures[0].slotToPageId[1]).toBe('p1');
    expect(plan.signatures[1].slotToPageId[1]).toBe('p13');
  });

  it('空正文计划不可行并给出原因', () => {
    const plan = createPlan({ ...base, pageOrder: [], strategy: 'paper-first' });
    expect(plan.feasible).toBe(false);
    expect(plan.violations.length).toBeGreaterThan(0);
  });
});
