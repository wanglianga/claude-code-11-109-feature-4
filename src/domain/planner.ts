import {
  BIND_MINUTES_PER_SIGNATURE,
  PRINT_MINUTES_PER_SHEET,
  SETUP_MINUTES_PER_TEMPLATE,
  SIGNATURE_CAPACITIES,
  buildSignatures,
  type SignatureCapacity,
} from './imposition';
import type {
  ImpositionPlan,
  PlanStats,
  PlanStrategy,
  Signature,
} from './types';

export interface PlanInput {
  pageOrder: string[];
  copies: number;
  blankLimit: number;
  /** 完成时间上限（分钟），null 不限制 */
  timeLimit: number | null;
  strategy: PlanStrategy;
}

/** 候选方案的轻量摘要（用于取舍对比面板） */
export interface CandidateSummary {
  capacities: SignatureCapacity[];
  signatureCount: number;
  sheetCount: number;
  blankCount: number;
  templateKinds: number;
  setupMinutes: number;
  printMinutes: number;
  bindMinutes: number;
  totalMinutes: number;
  feasible: boolean;
  violations: string[];
}

/** 枚举所有可行帖组合：容量序列（非递增，大帖在前，与题面“12+8”口径一致）之和 >= 真实页数 */
export function enumerateCapacityCombos(realPages: number): SignatureCapacity[][] {
  if (realPages <= 0) return [[]];
  const combos: SignatureCapacity[][] = [];
  // 大规格在前：序列非递增，例如 18 页得到 [12,12]、[12,8]、[8,8,8]
  const caps = [...SIGNATURE_CAPACITIES].reverse();

  const dfs = (current: SignatureCapacity[], sum: number, maxCapIdx: number) => {
    if (sum >= realPages) {
      combos.push([...current]);
      return;
    }
    for (let i = maxCapIdx; i < caps.length; i += 1) {
      current.push(caps[i]);
      dfs(current, sum + caps[i], i);
      current.pop();
    }
  };
  dfs([], 0, 0);
  return combos;
}

function statsOf(
  capacities: SignatureCapacity[],
  realPages: number,
  copies: number,
): PlanStats {
  const totalCapacity = capacities.reduce((a, b) => a + b, 0);
  const blankCount = totalCapacity - realPages;
  const signatureCount = capacities.length;
  // 每张双面纸 4 个页位
  const sheetCount = totalCapacity / 4;
  const templateKinds = new Set(capacities).size;
  const setupMinutes = templateKinds * SETUP_MINUTES_PER_TEMPLATE;
  const printMinutes = sheetCount * PRINT_MINUTES_PER_SHEET * copies;
  const bindMinutes = signatureCount * BIND_MINUTES_PER_SIGNATURE * copies;
  return {
    realPages,
    signatureCount,
    templateKinds,
    sheetCount,
    blankCount,
    setupMinutes,
    printMinutes,
    bindMinutes,
    totalMinutes: setupMinutes + printMinutes + bindMinutes,
  };
}

function evaluate(
  capacities: SignatureCapacity[],
  realPages: number,
  copies: number,
  blankLimit: number,
  timeLimit: number | null,
): CandidateSummary {
  const stats = statsOf(capacities, realPages, copies);
  const violations: string[] = [];
  if (stats.blankCount > blankLimit) {
    violations.push(`空白 ${stats.blankCount} 页超过上限 ${blankLimit} 页`);
  }
  if (timeLimit !== null && stats.totalMinutes > timeLimit) {
    violations.push(`工时 ${stats.totalMinutes} 分钟超过上限 ${timeLimit} 分钟`);
  }
  return {
    capacities,
    signatureCount: stats.signatureCount,
    sheetCount: stats.sheetCount,
    blankCount: stats.blankCount,
    templateKinds: stats.templateKinds,
    setupMinutes: stats.setupMinutes,
    printMinutes: stats.printMinutes,
    bindMinutes: stats.bindMinutes,
    totalMinutes: stats.totalMinutes,
    feasible: violations.length === 0,
    violations,
  };
}

/** 枚举全部候选方案并附可行性结论 */
export function enumerateCandidates(input: {
  realPages: number;
  copies: number;
  blankLimit: number;
  timeLimit: number | null;
}): CandidateSummary[] {
  return enumerateCapacityCombos(input.realPages).map((capacities) =>
    evaluate(
      capacities,
      input.realPages,
      input.copies,
      input.blankLimit,
      input.timeLimit,
    ),
  );
}

function pickPaperFirst(candidates: CandidateSummary[]): CandidateSummary {
  // 优先少纸（= 少空白），再优先工时短
  return [...candidates].sort((a, b) => {
    if (a.sheetCount !== b.sheetCount) return a.sheetCount - b.sheetCount;
    if (a.blankCount !== b.blankCount) return a.blankCount - b.blankCount;
    if (a.totalMinutes !== b.totalMinutes) return a.totalMinutes - b.totalMinutes;
    return a.signatureCount - b.signatureCount;
  })[0];
}

function pickUniformFirst(candidates: CandidateSummary[]): CandidateSummary {
  // 统一规格：只保留单模板种类方案，按工时最短排序（同分再少空白）
  const uniform = candidates.filter((c) => c.templateKinds === 1);
  const pool = uniform.length > 0 ? uniform : candidates;
  return [...pool].sort((a, b) => {
    if (a.totalMinutes !== b.totalMinutes) return a.totalMinutes - b.totalMinutes;
    if (a.blankCount !== b.blankCount) return a.blankCount - b.blankCount;
    return a.sheetCount - b.sheetCount;
  })[0];
}

function buildTradeoffNote(
  strategy: PlanStrategy,
  chosen: CandidateSummary,
  all: CandidateSummary[],
): string {
  const otherStrategy: PlanStrategy =
    strategy === 'paper-first' ? 'uniform-first' : 'paper-first';
  const other =
    otherStrategy === 'paper-first'
      ? pickPaperFirst(all)
      : pickUniformFirst(all);

  const samePlan =
    chosen.capacities.join('+') === other.capacities.join('+');
  if (samePlan) {
    return `两种策略在本订单下结论一致（${chosen.capacities.join('+')}）：${chosen.sheetCount} 张纸、${chosen.blankCount} 空白、${chosen.totalMinutes} 分钟，无取舍冲突。`;
  }

  const chosenLabel = strategy === 'paper-first' ? '少纸少空白' : '统一规格';
  const otherLabel = otherStrategy === 'paper-first' ? '少纸少空白' : '统一规格';
  return (
    `当前按「${chosenLabel}」选择 ${chosen.capacities.join('+')}：` +
    `${chosen.sheetCount} 张纸、${chosen.blankCount} 空白、${chosen.totalMinutes} 分钟。` +
    `若按「${otherLabel}」则为 ${other.capacities.join('+')}：` +
    `${other.sheetCount} 张纸、${other.blankCount} 空白、${other.totalMinutes} 分钟。` +
    `节纸与早完成不可兼得：本方案${chosen.sheetCount <= other.sheetCount ? '用纸更省但准备/工时更贵' : '准备更少、完成更早但用纸更多'}。`
  );
}

/** 依据输入与策略生成完整拼版计划（由真实页 id 映射到每帖页位） */
export function createPlan(input: PlanInput): ImpositionPlan {
  const realPages = input.pageOrder.length;
  const all = enumerateCandidates({
    realPages,
    copies: input.copies,
    blankLimit: input.blankLimit,
    timeLimit: input.timeLimit,
  });

  if (all.length === 0 || realPages === 0) {
    const emptyStats: PlanStats = {
      realPages: 0,
      signatureCount: 0,
      templateKinds: 0,
      sheetCount: 0,
      blankCount: 0,
      setupMinutes: 0,
      printMinutes: 0,
      bindMinutes: 0,
      totalMinutes: 0,
    };
    return {
      pageOrder: [],
      copies: input.copies,
      blankLimit: input.blankLimit,
      timeLimit: input.timeLimit,
      strategy: input.strategy,
      signatures: [],
      stats: emptyStats,
      feasible: false,
      violations: ['正文为空，无法生成拼版计划'],
      tradeoffNote: '请先添加正文页。',
    };
  }

  const chosen =
    input.strategy === 'paper-first'
      ? pickPaperFirst(all)
      : pickUniformFirst(all);

  const signatures: Signature[] = buildSignatures(
    chosen.capacities,
    input.pageOrder,
  );
  const stats = statsOf(chosen.capacities, realPages, input.copies);

  return {
    pageOrder: [...input.pageOrder],
    copies: input.copies,
    blankLimit: input.blankLimit,
    timeLimit: input.timeLimit,
    strategy: input.strategy,
    signatures,
    stats,
    feasible: chosen.feasible,
    violations: [...chosen.violations],
    tradeoffNote: buildTradeoffNote(input.strategy, chosen, all),
  };
}
