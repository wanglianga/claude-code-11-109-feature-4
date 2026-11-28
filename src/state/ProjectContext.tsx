import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  deleteProject as dbDeleteProject,
  getAllProjects,
  getProject,
  putExport,
  putProject,
  setActiveProjectId,
  type StoredExport,
} from '../db/indexeddb';
import { createProject, normalizeDocument, parseImport, toExport } from '../db/project';
import { computeFingerprint } from '../domain/fingerprint';
import type { ProjectDocument } from '../domain/types';
import { pagesInOrder, projectReducer, type ProjectAction } from './reducer';

export interface ProjectContextValue {
  doc: ProjectDocument;
  confirmError: string | null;
  isSaving: boolean;
  /** 启动时发现上次写入中断（保存中关页） */
  recoveryNotice: string | null;
  dispatch: (action: ProjectAction) => void;
  newProject: () => Promise<void>;
  openProject: (id: string) => Promise<void>;
  importProject: (jsonText: string) => Promise<void>;
  removeProject: (id: string) => Promise<void>;
  downloadExport: () => void;
  saveProofFile: () => Promise<StoredExport>;
  dismissRecovery: () => void;
}

const ProjectContext = createContext<ProjectContextValue | null>(null);
export { ProjectContext };

const AUTOSAVE_DELAY_MS = 400;

export function ProjectProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(projectReducer, null, () => ({
    doc: createProject('18 页示例订单'),
    confirmError: null,
  }));
  const [ready, setReady] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [recoveryNotice, setRecoveryNotice] = useState<string | null>(null);
  const saveTimer = useRef<number | null>(null);
  const dirtyRef = useRef(false);
  const docRef = useRef(state.doc);
  docRef.current = state.doc;

  // 启动：恢复上次活动工程；若 saveInProgress 残留则提示保存中断
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const activeId = localStorage.getItem('activeProjectId');
        if (activeId) {
          const stored = await getProject(activeId);
          if (stored && !cancelled) {
            if (stored.saveInProgress) {
              setRecoveryNotice(
                '检测到上次关闭页面时工程正在写入，已恢复到最近一次完整保存的内容，请核对后继续。',
              );
            }
            dispatch({ type: 'replace', doc: normalizeDocument(stored) });
          }
        }
      } catch (err) {
        console.error('工程恢复失败', err);
      } finally {
        if (!cancelled) setReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  /**
   * 两阶段写入：先落 saveInProgress=true 的副本，再落 false。
   * 若在两次写入之间关闭页面，重开时即可通过残留标记发现保存中断。
   */
  const persist = useCallback(async (doc: ProjectDocument) => {
    setIsSaving(true);
    try {
      await putProject({ ...doc, saveInProgress: true });
      await putProject({ ...doc, saveInProgress: false });
      localStorage.setItem('activeProjectId', doc.id);
      dirtyRef.current = false;
    } finally {
      setIsSaving(false);
    }
  }, []);

  // 自动保存（防抖）
  useEffect(() => {
    if (!ready) return;
    dirtyRef.current = true;
    if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      void persist(docRef.current);
    }, AUTOSAVE_DELAY_MS);
    return () => {
      if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
    };
  }, [state.doc, ready, persist]);

  // 有未落盘改动时，关闭/刷新页面给出提示
  useEffect(() => {
    const handler = (event: BeforeUnloadEvent) => {
      if (dirtyRef.current || isSaving) {
        event.preventDefault();
        event.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [isSaving]);

  const newProject = useCallback(async () => {
    const doc = createProject();
    await persist(doc);
    await setActiveProjectId(doc.id);
    dispatch({ type: 'replace', doc });
  }, [persist]);

  const openProject = useCallback(
    async (id: string) => {
      const stored = await getProject(id);
      if (!stored) throw new Error('工程不存在或已被删除');
      localStorage.setItem('activeProjectId', id);
      dispatch({ type: 'replace', doc: normalizeDocument(stored) });
    },
    [],
  );

  const importProject = useCallback(
    async (jsonText: string) => {
      const doc = parseImport(jsonText);
      await persist(doc);
      localStorage.setItem('activeProjectId', doc.id);
      dispatch({ type: 'replace', doc });
    },
    [persist],
  );

  const removeProject = useCallback(
    async (id: string) => {
      await dbDeleteProject(id);
      if (id === docRef.current.id) {
        const remaining = await getAllProjects();
        if (remaining.length > 0) {
          await openProject(remaining[0].id);
        } else {
          const doc = createProject();
          await persist(doc);
          dispatch({ type: 'replace', doc });
        }
      }
    },
    [openProject, persist],
  );

  const downloadExport = useCallback(() => {
    const payload = toExport(docRef.current);
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${docRef.current.name.replace(/[\\/:*?"<>|]/g, '_')}.imposition.json`;
    a.click();
    URL.revokeObjectURL(url);
  }, []);

  const saveProofFile = useCallback(async (): Promise<StoredExport> => {
    const doc = docRef.current;
    const fingerprint = computeFingerprint({
      pagesInOrder: pagesInOrder(doc),
      copies: doc.copies,
      index: doc.index,
    });
    const record: StoredExport = {
      id: `export_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
      projectId: doc.id,
      projectName: doc.name,
      createdAt: Date.now(),
      fingerprint,
      payload: toExport(doc),
    };
    await putExport(record);
    return record;
  }, []);

  const dismissRecovery = useCallback(() => {
    setRecoveryNotice(null);
    dispatch({ type: 'clearRecoveryFlag' });
  }, []);

  const value = useMemo<ProjectContextValue>(
    () => ({
      doc: state.doc,
      confirmError: state.confirmError,
      isSaving,
      recoveryNotice,
      dispatch,
      newProject,
      openProject,
      importProject,
      removeProject,
      downloadExport,
      saveProofFile,
      dismissRecovery,
    }),
    [
      state,
      isSaving,
      recoveryNotice,
      newProject,
      openProject,
      importProject,
      removeProject,
      downloadExport,
      saveProofFile,
      dismissRecovery,
    ],
  );

  if (!ready) {
    return (
      <div className="boot-splash">正在从本地 IndexedDB 恢复工程…</div>
    );
  }
  return <ProjectContext.Provider value={value}>{children}</ProjectContext.Provider>;
}

export function useProject(): ProjectContextValue {
  const ctx = useContext(ProjectContext);
  if (!ctx) throw new Error('useProject 必须在 ProjectProvider 内使用');
  return ctx;
}
