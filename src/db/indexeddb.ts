import type { ProjectDocument, ProjectExport } from '../domain/types';

const DB_NAME = 'imposition-workbench';
const DB_VERSION = 1;
const STORE_PROJECTS = 'projects';
const STORE_EXPORTS = 'exports';
const STORE_META = 'meta';
const META_ACTIVE_KEY = 'activeProjectId';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
        db.createObjectStore(STORE_PROJECTS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_EXPORTS)) {
        db.createObjectStore(STORE_EXPORTS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('IndexedDB 打开被阻塞，请关闭其它标签页后重试'));
  });
  return dbPromise;
}

function tx<T>(
  storeName: string,
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const transaction = db.transaction(storeName, mode);
        const request = run(transaction.objectStore(storeName));
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
        transaction.onerror = () => reject(transaction.error);
      }),
  );
}

export async function putProject(doc: ProjectDocument): Promise<void> {
  await tx(STORE_PROJECTS, 'readwrite', (store) => store.put(doc));
}

export async function getProject(id: string): Promise<ProjectDocument | undefined> {
  return tx(STORE_PROJECTS, 'readonly', (store) => store.get(id));
}

export async function getAllProjects(): Promise<ProjectDocument[]> {
  const docs = await tx<ProjectDocument[]>(STORE_PROJECTS, 'readonly', (store) =>
    store.getAll(),
  );
  return docs.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function deleteProject(id: string): Promise<void> {
  await tx(STORE_PROJECTS, 'readwrite', (store) => store.delete(id));
}

export async function setActiveProjectId(id: string | null): Promise<void> {
  if (id === null) {
    await tx(STORE_META, 'readwrite', (store) => store.delete(META_ACTIVE_KEY));
  } else {
    await tx(STORE_META, 'readwrite', (store) => store.put(id, META_ACTIVE_KEY));
  }
}

export async function getActiveProjectId(): Promise<string | undefined> {
  return tx<string | undefined>(STORE_META, 'readonly', (store) =>
    store.get(META_ACTIVE_KEY),
  );
}

/** 保存校样定稿时的导出快照（旧文件始终对应旧内容，不受后续换页影响） */
export interface StoredExport {
  id: string;
  projectId: string;
  projectName: string;
  createdAt: number;
  fingerprint: string;
  payload: ProjectExport;
}

export async function putExport(record: StoredExport): Promise<void> {
  await tx(STORE_EXPORTS, 'readwrite', (store) => store.put(record));
}

export async function getAllExports(): Promise<StoredExport[]> {
  const rows = await tx<StoredExport[]>(STORE_EXPORTS, 'readonly', (store) =>
    store.getAll(),
  );
  return rows.sort((a, b) => b.createdAt - a.createdAt);
}

export async function deleteExport(id: string): Promise<void> {
  await tx(STORE_EXPORTS, 'readwrite', (store) => store.delete(id));
}

/** 仅供测试重置数据库 */
export async function resetDatabase(): Promise<void> {
  const db = await openDb();
  db.close();
  dbPromise = null;
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('删除数据库被阻塞'));
  });
}
