import { useEffect, useRef, useState } from 'react';
import { getAllProjects } from '../db/indexeddb';
import type { ProjectDocument } from '../domain/types';
import { useProject } from '../state/ProjectContext';

/** 顶栏：工程命名、新建/切换/导入、保存状态、保存中断恢复提示 */
export function AppHeader() {
  const {
    doc,
    dispatch,
    isSaving,
    recoveryNotice,
    dismissRecovery,
    newProject,
    openProject,
    importProject,
    removeProject,
  } = useProject();
  const [projects, setProjects] = useState<ProjectDocument[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const refresh = () => {
    void getAllProjects().then(setProjects);
  };

  useEffect(() => {
    refresh();
  }, [doc.id, doc.updatedAt]);

  return (
    <header className="app-header">
      <div className="app-header__row">
        <div className="brand">
          <span className="brand__mark" aria-hidden>▣</span>
          <div>
            <h1>本地拼版工作台</h1>
            <p>React · TypeScript · SVG · IndexedDB（纯本地，不接印刷设备）</p>
          </div>
        </div>
        <div className="app-header__actions">
          <label className="project-name">
            工程名
            <input
              className="input"
              value={doc.name}
              onChange={(e) => dispatch({ type: 'rename', name: e.target.value })}
            />
          </label>
          <select
            className="input"
            value={doc.id}
            onChange={(e) => {
              void openProject(e.target.value);
            }}
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}（{p.pageOrder.length} 页 · {p.copies} 份）
              </option>
            ))}
          </select>
          <button type="button" className="btn" onClick={() => void newProject()}>
            新建工程
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => fileInputRef.current?.click()}
          >
            打开工程 JSON
          </button>
          <button
            type="button"
            className="btn btn--danger"
            onClick={() => {
              if (window.confirm(`删除工程「${doc.name}」？此操作不可恢复。`)) {
                void removeProject(doc.id).then(refresh);
              }
            }}
          >
            删除工程
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              try {
                const text = await file.text();
                await importProject(text);
                refresh();
              } catch (err) {
                window.alert(
                  `工程文件无法打开：${err instanceof Error ? err.message : String(err)}`,
                );
              } finally {
                e.target.value = '';
              }
            }}
          />
        </div>
      </div>
      <div className="save-status" role="status">
        {isSaving ? '正在写入 IndexedDB…' : '已自动保存到本地浏览器'}
        {doc.saveInProgress ? '（检测到未完成写入标记）' : ''}
      </div>
      {recoveryNotice && (
        <div className="recovery-banner" role="alert">
          <span>{recoveryNotice}</span>
          <button type="button" className="btn btn--small" onClick={dismissRecovery}>
            知道了
          </button>
        </div>
      )}
    </header>
  );
}
