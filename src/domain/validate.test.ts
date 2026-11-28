import { describe, expect, it } from 'vitest';
import { createPlan } from './planner';
import type { ImpositionPlan } from './types';
import { validatePlan } from './validate';

const pages18 = Array.from({ length: 18 }, (_, i) => `p${i + 1}`);
const baseInput = {
  pageOrder: pages18,
  copies: 1,
  blankLimit: 6,
  timeLimit: 22,
  strategy: 'paper-first' as const,
};

describe('校样校验', () => {
  it('合法 12+8 计划：每个正文页恰好一次、空白在书尾、无漏重', () => {
    const plan = createPlan(baseInput);
    const result = validatePlan(plan);
    expect(result.ok).toBe(true);
    expect(result.errors).toEqual([]);
    Object.values(result.pageOccurrences).forEach((n) => expect(n).toBe(1));
    // 2 个空白都在第二帖（8 页帖满）之外——实际是第一帖 12 满、第二帖 8 满……
    // 12+8 总容量 20，2 空白位于最后一帖最高两个页位
    expect(result.blankPositions).toHaveLength(2);
  });

  it('删除正文后空白增加且仍只出现在书尾', () => {
    const plan = createPlan({ ...baseInput, pageOrder: pages18.slice(0, 15) });
    // 少纸优先：15 页选 8+8（容量 16，4 张纸），1 空白；上限 6 仍合法
    expect(plan.stats.blankCount).toBe(1);
    expect(plan.signatures.map((s) => s.capacity)).toEqual([8, 8]);
    expect(validatePlan(plan).ok).toBe(true);
  });

  it('空白超过上限不能确认', () => {
    const plan = createPlan({ ...baseInput, blankLimit: 1 });
    expect(plan.feasible).toBe(false);
    const result = validatePlan(plan);
    expect(result.ok).toBe(false);
    expect(result.errors.join()).toContain('空白');
  });

  it('工时超过上限不能确认', () => {
    const plan = createPlan({ ...baseInput, timeLimit: 10 });
    const result = validatePlan(plan);
    expect(result.ok).toBe(false);
    expect(result.errors.join()).toContain('工时');
  });

  it('人为制造重复映射时校验失败', () => {
    const plan: ImpositionPlan = structuredClone(createPlan(baseInput));
    // 把第二帖页位 2 强行改成页位 1 的同一页，制造重复 + 缺页
    const sig1 = plan.signatures[1];
    sig1.slotToPageId[2] = sig1.slotToPageId[1];
    const result = validatePlan(plan);
    expect(result.ok).toBe(false);
    expect(result.errors.join()).toMatch(/重复|缺失/);
  });

  it('空白后再出现真实页（非书尾空白）校验失败', () => {
    const plan: ImpositionPlan = structuredClone(createPlan(baseInput));
    const sig1 = plan.signatures[1];
    // 第二帖为 8 页帖、真实页占页位 1..6；删掉低位页位 3，使 3 变空白而 4..6 仍真实
    const pageAt3 = sig1.slotToPageId[3];
    expect(pageAt3).toBeDefined();
    delete sig1.slotToPageId[3];
    const result = validatePlan(plan);
    expect(result.ok).toBe(false);
    expect(result.errors.join()).toContain('书尾');
  });
});
