import { useMemo } from 'react';
import { enumerateCandidates } from '../domain/planner';
import type { PlanStrategy } from '../domain/types';
import { useProject } from '../state/ProjectContext';

const STRATEGY_LABELS: Record<PlanStrategy, string> = {
  'paper-first': '优先少纸少空白',
  'uniform-first': '统一规格缩短准备',
};

/** 订单参数、候选方案对比与取舍说明 */
export function PlanPanel() {
  const { doc, dispatch } = useProject();
  const plan = doc.plan;

  const candidates = useMemo(
    () =>
      enumerateCandidates({
        realPages: doc.pageOrder.length,
        copies: doc.copies,
        blankLimit: doc.blankLimit,
        timeLimit: doc.timeLimit,
      }),
    [doc.pageOrder.length, doc.copies, doc.blankLimit, doc.timeLimit],
  );

  const chosenKey = plan
    ? plan.signatures.map((s) => s.capacity).join('+')
    : '';

  return (
    <section className="panel plan-panel" aria-label="订单与拼版计划">
      <header className="panel__header">
        <h2>订单与自动排帖</h2>
      </header>

      <div className="form-grid">
        <label className="field">
          <span>份数（≥1）</span>
          <input
            className="input"
            type="number"
            min={1}
            value={doc.copies}
            onChange={(e) =>
              dispatch({ type: 'setCopies', copies: Number(e.target.value) })
            }
          />
        </label>
        <label className="field">
          <span>空白上限（页）</span>
          <input
            className="input"
            type="number"
            min={0}
            value={doc.blankLimit}
            onChange={(e) =>
              dispatch({ type: 'setBlankLimit', blankLimit: Number(e.target.value) })
            }
          />
        </label>
        <label className="field">
          <span>工时上限（分钟，留空不限）</span>
          <input
            className="input"
            type="number"
            min={1}
            value={doc.timeLimit ?? ''}
            placeholder="不限"
            onChange={(e) =>
              dispatch({
                type: 'setTimeLimit',
                timeLimit: e.target.value === '' ? null : Number(e.target.value),
              })
            }
          />
        </label>
        <fieldset className="field strategy-field">
          <span>编排策略</span>
          <div className="radio-row">
            {(Object.keys(STRATEGY_LABELS) as PlanStrategy[]).map((key) => (
              <label key={key} className="radio">
                <input
                  type="radio"
                  name="strategy"
                  checked={doc.strategy === key}
                  onChange={() => dispatch({ type: 'setStrategy', strategy: key })}
                />
                {STRATEGY_LABELS[key]}
              </label>
            ))}
          </div>
        </fieldset>
      </div>

      {plan && (
        <>
          <div className={'plan-verdict ' + (plan.feasible ? 'ok' : 'bad')}>
            {plan.feasible ? (
              <span>
                ✓ 当前方案满足全部约束：{plan.stats.sheetCount} 张双面纸、
                {plan.stats.blankCount} 空白、{plan.stats.totalMinutes} 分钟
              </span>
            ) : (
              <span>✗ 超限，不能确认校样：{plan.violations.join('；')}</span>
            )}
          </div>

          <div className="stats-grid">
            <div><b>{plan.stats.signatureCount}</b><span>书帖</span></div>
            <div><b>{plan.stats.sheetCount}</b><span>双面纸</span></div>
            <div><b>{plan.stats.blankCount}</b><span>空白页位</span></div>
            <div><b>{plan.stats.templateKinds}</b><span>模板种类</span></div>
            <div><b>{plan.stats.setupMinutes}</b><span>准备/分</span></div>
            <div><b>{plan.stats.printMinutes}</b><span>印刷/分</span></div>
            <div><b>{plan.stats.bindMinutes}</b><span>装订/分</span></div>
            <div><b>{plan.stats.totalMinutes}</b><span>总工时/分</span></div>
          </div>
          <p className="worktime-note">
            工时口径：每种帖模板准备一次 6 分钟（共 {plan.stats.templateKinds} 种 →{' '}
            {plan.stats.setupMinutes} 分）；每张双面纸 1 分钟 × {doc.copies} 份 →{' '}
            {plan.stats.printMinutes} 分；每帖装订 2 分钟 × {doc.copies} 份 →{' '}
            {plan.stats.bindMinutes} 分。
          </p>

          <h3>全部合法帖组合（自动枚举，高亮为当前选择）</h3>
          <div className="table-wrap">
            <table className="candidate-table">
              <thead>
                <tr>
                  <th>帖规格</th>
                  <th>帖数</th>
                  <th>纸张</th>
                  <th>空白</th>
                  <th>模板种类</th>
                  <th>准备</th>
                  <th>印刷</th>
                  <th>装订</th>
                  <th>总工时</th>
                  <th>判定</th>
                </tr>
              </thead>
              <tbody>
                {candidates.map((c) => {
                  const key = c.capacities.join('+');
                  return (
                    <tr
                      key={key}
                      className={key === chosenKey ? 'is-chosen' : c.feasible ? '' : 'is-infeasible'}
                    >
                      <td>{key}</td>
                      <td>{c.signatureCount}</td>
                      <td>{c.sheetCount}</td>
                      <td>{c.blankCount}</td>
                      <td>{c.templateKinds}</td>
                      <td>{c.setupMinutes}</td>
                      <td>{c.printMinutes}</td>
                      <td>{c.bindMinutes}</td>
                      <td>{c.totalMinutes}</td>
                      <td>
                        {c.feasible ? (
                          <span className="tag tag--ok">合法</span>
                        ) : (
                          <span className="tag tag--bad" title={c.violations.join('；')}>
                            超限
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="tradeoff-note">
            <strong>计划取舍：</strong>
            {plan.tradeoffNote}
          </p>
        </>
      )}
    </section>
  );
}
