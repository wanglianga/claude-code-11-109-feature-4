import { pageIdAtSlot } from './imposition';
import { validateIndex } from './indexing';
import type { ImpositionPlan, ProjectDocument, ValidationResult } from './types';

/**
 * 确认前逐册校验：
 * 1. 每个真实逻辑页在整本正文中恰好出现一次；
 * 2. 空白页位只允许出现在整本正文的末尾（书尾）；
 * 3. 每张双面纸正、背共 4 个页位无漏号、无重号；
 * 4. 空白数、工时未超过订单上限（超限不能确认）。
 */
export function validatePlan(plan: ImpositionPlan): ValidationResult {
  const errors: string[] = [];
  const pageOccurrences: Record<string, number> = {};
  const blankPositions: string[] = [];
  const expectedIds = new Set(plan.pageOrder);

  plan.pageOrder.forEach((id) => {
    pageOccurrences[id] = 0;
  });

  // 按帖序、局部页位 1..P 展开“成书阅读顺序”，检查空白是否只在书尾
  let seenBlank = false;
  let totalSlots = 0;
  let realSlotCount = 0;

  plan.signatures.forEach((sig) => {
    for (let slot = 1; slot <= sig.capacity; slot += 1) {
      totalSlots += 1;
      const id = sig.slotToPageId[slot];
      if (id === undefined) {
        seenBlank = true;
        blankPositions.push(
          `第 ${sig.signatureIndex + 1} 帖（${sig.capacity} 页帖）页位 ${slot}`,
        );
      } else {
        realSlotCount += 1;
        if (seenBlank) {
          errors.push(
            `第 ${sig.signatureIndex + 1} 帖页位 ${slot} 是真实页，但前面已出现空白：空白必须全部位于书尾`,
          );
        }
        if (!expectedIds.has(id)) {
          errors.push(`页位映射到计划外的页面 id：${id}`);
        }
        pageOccurrences[id] = (pageOccurrences[id] ?? 0) + 1;
      }
    }
  });

  // 正文恰好一次
  plan.pageOrder.forEach((id) => {
    const times = pageOccurrences[id] ?? 0;
    if (times === 0) errors.push(`正文页 ${id} 在拼版中缺失`);
    else if (times > 1) errors.push(`正文页 ${id} 在拼版中出现 ${times} 次（重复）`);
  });

  if (realSlotCount !== plan.pageOrder.length) {
    errors.push(
      `真实页位数 ${realSlotCount} 与正文页数 ${plan.pageOrder.length} 不一致`,
    );
  }
  if (totalSlots !== plan.stats.sheetCount * 4) {
    errors.push('总页位数与纸张数×4 不一致，版面结构异常');
  }

  // 正背无漏重：每张纸四个位置展开后，帖内每个页位恰好出现一次
  plan.signatures.forEach((sig) => {
    const seen = new Map<number, string>();
    sig.sheets.forEach((sheet) => {
      const positions: Array<[string, number | null]> = [
        ['正面左', sheet.front.leftSlot],
        ['正面右', sheet.front.rightSlot],
        ['背面左', sheet.back.leftSlot],
        ['背面右', sheet.back.rightSlot],
      ];
      positions.forEach(([label, slot]) => {
        if (slot === null) return; // 空白页位
        if (slot < 1 || slot > sig.capacity) {
          errors.push(
            `第 ${sig.signatureIndex + 1} 帖第 ${sheet.sheetIndex + 1} 张纸${label}页位 ${slot} 越界`,
          );
          return;
        }
        const where = `${sheet.sheetIndex + 1} 张纸${label}`;
        if (seen.has(slot)) {
          errors.push(
            `第 ${sig.signatureIndex + 1} 帖页位 ${slot} 重复（${seen.get(slot)} 与 ${where}）`,
          );
        } else {
          seen.set(slot, where);
        }
      });
    });
    // 真实页位必须都能在纸面找到
    Object.keys(sig.slotToPageId).forEach((slotStr) => {
      const slot = Number(slotStr);
      if (!seen.has(slot)) {
        errors.push(`第 ${sig.signatureIndex + 1} 帖页位 ${slot} 未出现在任何纸面（漏号）`);
      }
    });
  });

  // 上限约束：超限不能确认
  if (plan.stats.blankCount > plan.blankLimit) {
    errors.push(
      `空白 ${plan.stats.blankCount} 页超过上限 ${plan.blankLimit} 页，不能确认校样`,
    );
  }
  if (plan.timeLimit !== null && plan.stats.totalMinutes > plan.timeLimit) {
    errors.push(
      `工时 ${plan.stats.totalMinutes} 分钟超过上限 ${plan.timeLimit} 分钟，不能确认校样`,
    );
  }

  // 反查一致性：每个页位映射的 id 必须能经 pageIdAtSlot 反查回来
  plan.signatures.forEach((sig) => {
    Object.entries(sig.slotToPageId).forEach(([slotStr, id]) => {
      const back = pageIdAtSlot(sig, Number(slotStr));
      if (back !== id) {
        errors.push(`帖 ${sig.signatureIndex + 1} 页位 ${slotStr} 反查不一致`);
      }
    });
  });

  return {
    ok: errors.length === 0,
    errors,
    pageOccurrences,
    blankPositions,
  };
}

/**
 * 索引完整性校验（确认校样前必须通过）：
 * - 引用必须绑定仍存在的正文页与页内锚点，删锚点要指出具体失效引用；
 * - 参见不得悬空、自指、重复或成环；
 * - 不得存在无有效引用的词条（避免索引收录空词条）。
 */
export function validateIndexForProof(doc: ProjectDocument): {
  ok: boolean;
  errors: string[];
} {
  const report = validateIndex(doc);
  const errors = [
    ...report.references.map((r) => r.message),
    ...report.seeAlso.map((r) => r.message),
    ...report.emptyEntries.map(
      (e) => `词条 ${e.entryNumber}「${e.entryDisplay}」没有任何有效正文引用`,
    ),
  ];
  return { ok: errors.length === 0, errors };
}

/** 计划校验 + 索引校验合并的确认门槛；任一失败都不能确认校样 */
export function validateForProof(doc: ProjectDocument): {
  ok: boolean;
  errors: string[];
  plan: ValidationResult | null;
  index: { ok: boolean; errors: string[] };
} {
  const plan = doc.plan ? validatePlan(doc.plan) : null;
  const index = validateIndexForProof(doc);
  const errors = [...(plan ? plan.errors : ['计划尚未生成']), ...index.errors];
  return { ok: errors.length === 0, errors, plan, index };
}
