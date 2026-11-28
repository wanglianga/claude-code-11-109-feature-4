import { useEffect, useMemo, useState } from 'react';
import { getAllExports, deleteExport, type StoredExport } from '../db/indexeddb';
import { validateIndex } from '../domain/indexing';
import { validatePlan } from '../domain/validate';
import { useProject } from '../state/ProjectContext';

const STATUS_TEXT = {
  draft: '草稿（未确认）',
  'pending-review': '待重审（定稿后内容或份数已变更）',
  confirmed: '已定稿（校样确认）',
} as const;

/** 校样确认：确认前逐册校验，超限拦截；定稿后变更转待重审，旧文件对应旧内容 */
export function ProofPanel() {
  const { doc, dispatch, confirmError, saveProofFile, downloadExport } = useProject();
  const [exports, setExports] = useState<StoredExport[]>([]);
  const [justSaved, setJustSaved] = useState<string | null>(null);

  const refreshExports = useMemo(
    () => () => {
      void getAllExports().then(setExports);
    },
    [],
  );

  useEffect(() => {
    refreshExports();
  }, [refreshExports, doc.contentVersion]);

  const validation = useMemo(
    () => (doc.plan ? validatePlan(doc.plan) : null),
    [doc.plan],
  );
  const indexCheck = useMemo(() => validateIndex(doc), [doc]);
  const indexErrorCount =
    indexCheck.references.length +
    indexCheck.seeAlso.length +
    indexCheck.emptyEntries.length;
  const canConfirm = Boolean(validation?.ok) && indexErrorCount === 0;

  const currentFingerprint = doc.confirmedSnapshot?.fingerprint ?? null;
  const staleAfterConfirm = doc.proofStatus === 'pending-review';

  return (
    <section className="panel proof-panel" aria-label="校样确认">
      <header className="panel__header">
        <h2>校样确认</h2>
        <span className={`status-tag status-tag--${doc.proofStatus}`}>
          {STATUS_TEXT[doc.proofStatus]}
        </span>
      </header>

      {staleAfterConfirm && doc.confirmedSnapshot && (
        <div className="stale-banner" role="alert">
          校样定稿后发生了换页/改顺序/改份数：计划已自动重算并转为「待重审」。
          上次定稿对应 {doc.confirmedSnapshot.pageCount} 页、{doc.confirmedSnapshot.copies} 份，
          已保存的旧文件仍对应旧内容，不会被本次改动覆盖。
        </div>
      )}

      {validation && (
        <div className="validation-box">
          <h3>确认前逐册校验（每一份都按同一计划复制）</h3>
          <ul className="check-list">
            <li className={validation.ok ? 'ok' : 'bad'}>
              正文每个逻辑页恰好出现一次：
              {Object.values(validation.pageOccurrences).every((n) => n === 1)
                ? '通过'
                : '失败'}
            </li>
            <li className={validation.blankPositions.length === 0 ? 'ok' : 'ok'}>
              空白只在书尾：{validation.blankPositions.length} 个空白页位
              {validation.blankPositions.length > 0 &&
                `（${validation.blankPositions.join('；')}）`}
            </li>
            <li className={validation.ok ? 'ok' : 'bad'}>
              正背无漏号、无重号：{validation.ok ? '通过' : '失败'}
            </li>
            <li
              className={
                doc.plan && doc.plan.stats.blankCount <= doc.blankLimit ? 'ok' : 'bad'
              }
            >
              空白 {doc.plan?.stats.blankCount} ≤ 上限 {doc.blankLimit}
            </li>
            <li
              className={
                doc.plan &&
                (doc.timeLimit === null || doc.plan.stats.totalMinutes <= doc.timeLimit)
                  ? 'ok'
                  : 'bad'
              }
            >
              工时 {doc.plan?.stats.totalMinutes} 分钟
              {doc.timeLimit === null ? '（无上限）' : ` ≤ 上限 ${doc.timeLimit} 分钟`}
            </li>
            <li className={indexErrorCount === 0 ? 'ok' : 'bad'}>
              索引引用与参见完整：{indexErrorCount === 0 ? '通过' : `${indexErrorCount} 项问题`}
              {indexCheck.references.length > 0 &&
                `（${indexCheck.references[0].message}${indexCheck.references.length > 1 ? '…' : ''}）`}
            </li>
          </ul>
          {!validation.ok && (
            <div className="validation-errors" role="alert">
              <strong>不能确认，原因：</strong>
              <ul>
                {validation.errors.map((err) => (
                  <li key={err}>{err}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {confirmError && (
        <div className="confirm-error" role="alert">
          确认被拦截：{confirmError}
        </div>
      )}

      <div className="btn-row">
        <button
          type="button"
          className="btn btn--primary"
          disabled={!canConfirm}
          onClick={() => dispatch({ type: 'confirmProof' })}
          title={indexErrorCount > 0 ? '索引存在失效引用/参见问题，修复前不能确认校样' : ''}
        >
          确认校样定稿
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => {
            downloadExport();
          }}
        >
          下载工程 JSON（可重开）
        </button>
        <button
          type="button"
          className="btn"
          disabled={doc.proofStatus !== 'confirmed'}
          onClick={async () => {
            const rec = await saveProofFile();
            setJustSaved(rec.id);
            refreshExports();
          }}
          title={doc.proofStatus !== 'confirmed' ? '需先确认校样定稿' : '把定稿快照存入本地'}
        >
          保存定稿文件
        </button>
      </div>
      {doc.proofStatus === 'confirmed' && currentFingerprint && (
        <p className="fingerprint-line">
          定稿指纹：<code>{currentFingerprint}</code>，任何内容或份数变更都会使计划回到待重审。
        </p>
      )}
      {justSaved && (
        <p className="save-ok">定稿文件已写入 IndexedDB（id：{justSaved}），与当前内容指纹绑定。</p>
      )}

      <h3>本地定稿文件（对应保存时的旧内容）</h3>
      {exports.length === 0 ? (
        <p className="panel__hint">暂无定稿文件。</p>
      ) : (
        <ul className="export-list">
          {exports.map((rec) => (
            <li key={rec.id} className="export-item">
              <div>
                <strong>{rec.projectName}</strong>
                <div className="export-meta">
                  {new Date(rec.createdAt).toLocaleString()} · 指纹{' '}
                  <code>{rec.fingerprint}</code>
                  {rec.fingerprint === currentFingerprint ? '（与当前一致）' : '（旧内容）'}
                </div>
              </div>
              <div className="btn-row">
                <button
                  type="button"
                  className="btn btn--small"
                  onClick={() =>
                    downloadText(
                      `${rec.projectName}.proof.json`,
                      JSON.stringify(rec.payload, null, 2),
                    )
                  }
                >
                  下载
                </button>
                <button
                  type="button"
                  className="btn btn--small btn--danger"
                  onClick={async () => {
                    await deleteExport(rec.id);
                    refreshExports();
                  }}
                >
                  删除
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function downloadText(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
