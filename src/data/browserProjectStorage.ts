/** 浏览器中的当前时间轴项目。使用 IndexedDB，避免较大项目触及 localStorage 配额。 */
import type { EndaxisProjectDocument } from '../core/project/schema';
import { parseProjectDocument, serializeProjectDocument } from '../core/project/serialization';

const DATABASE_NAME = 'endaxis-timeline';
const STORE_NAME = 'projects';
const CURRENT_PROJECT_KEY = 'current';
const VERSION_KEY = 'currentVersion';
const RECOVERY_KEY = 'endaxis:pending-browser-save';
let savedVersion: string | null = null;
const pending = new Set<string>();
let latestContent: string | undefined;
let databasePromise: Promise<IDBDatabase> | null = null;

function openDatabase(): Promise<IDBDatabase> {
  if (databasePromise !== null) return databasePromise;
  const opening = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('当前浏览器不支持项目自动保存'));
      return;
    }
    const request = indexedDB.open(DATABASE_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = () => {
      const database = request.result;
      database.onversionchange = database.onclose = () => {
        database.close();
        if (databasePromise === opening) databasePromise = null;
      };
      resolve(database);
    };
    request.onerror = () => reject(request.error ?? new Error('无法打开浏览器项目存储'));
  }).catch(error => {
    databasePromise = null;
    throw error;
  });
  databasePromise = opening;
  return opening;
}

// 刷新可能中断已排队的 IndexedDB 写入。只在离页时暂存最后一版，正常编辑不写同步存储。
function preservePendingSave() {
  if (latestContent === undefined) return;
  try {
    sessionStorage.setItem(
      RECOVERY_KEY,
      JSON.stringify({ content: latestContent, versions: [savedVersion, ...pending] }),
    );
  } catch {
    // 禁用会话存储或项目超过配额时仍由离页确认保护未保存的修改。
  }
}

function readPendingSave() {
  try {
    const raw = sessionStorage.getItem(RECOVERY_KEY);
    if (raw === null) return;
    const value: unknown = JSON.parse(raw);
    if (
      value &&
      typeof value === 'object' &&
      'content' in value &&
      typeof value.content === 'string' &&
      'versions' in value &&
      Array.isArray(value.versions) &&
      parseProjectDocument(value.content).ok
    )
      return { content: value.content, versions: new Set<unknown>(value.versions) };
  } catch {
    // 会话存储不可用或损坏时继续读取正式存档。
  }
}

function writeProject(store: IDBObjectStore, content: string) {
  const version = crypto.getRandomValues(new Uint32Array(4)).join('-');
  store.put(content, CURRENT_PROJECT_KEY);
  store.put(version, VERSION_KEY);
  return version;
}

export async function loadBrowserProject(): Promise<string | undefined> {
  const database = await openDatabase();
  const draft = readPendingSave();
  return new Promise((resolve, reject) => {
    const tx = database.transaction(STORE_NAME, draft ? 'readwrite' : 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const version = store.get(VERSION_KEY);
    const request = store.get(CURRENT_PROJECT_KEY);
    let content: unknown;
    let revision: string | null;
    request.onsuccess = () => {
      content = request.result;
      revision = version.result ?? null;
      // 比较版本和补写在同一个事务内完成，不能覆盖其他标签页的新存档。
      if (draft?.versions.has(revision) && content !== draft.content) {
        content = draft.content;
        revision = writeProject(store, draft.content);
      }
    };
    tx.oncomplete = () => {
      savedVersion = revision;
      if (draft) {
        try {
          sessionStorage.removeItem(RECOVERY_KEY);
        } catch {
          // IndexedDB 已提交，下次打开时会用版本号排除这份旧草稿。
        }
      }
      if (content === undefined || typeof content === 'string') resolve(content);
      else reject(new Error('浏览器中的项目数据格式不正确'));
    };
    tx.onabort = () => reject(tx.error ?? new Error('读取浏览器项目失败'));
  });
}

export async function saveBrowserProject(project: EndaxisProjectDocument): Promise<void> {
  const content = serializeProjectDocument(project);
  const database = await openDatabase();
  const tx = database.transaction(STORE_NAME, 'readwrite');
  const version = writeProject(tx.objectStore(STORE_NAME), content);
  latestContent = content;
  pending.add(version);
  if (pending.size === 1) window.addEventListener('pagehide', preservePendingSave);
  try {
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error('浏览器项目自动保存失败'));
    });
    savedVersion = version;
  } finally {
    pending.delete(version);
    if (!pending.size) {
      latestContent = undefined;
      window.removeEventListener('pagehide', preservePendingSave);
    }
  }
}
