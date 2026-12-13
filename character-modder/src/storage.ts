import type { AlphabetExport } from './core/alphabet';
import type { EditingState, LibraryEntry, Session } from './core/session';
import { libraryEntry } from './core/session';

let database: Promise<IDBDatabase> | undefined;
function db(): Promise<IDBDatabase> {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('handwriter-character-modder', 1);
    request.onupgradeneeded = () => { for (const name of ['sources', 'states', 'library']) request.result.createObjectStore(name); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => { database = undefined; reject(request.error); };
  });
  return database;
}
async function read<T>(store: string, key?: string): Promise<T> {
  const database = await db();
  return new Promise((resolve, reject) => {
    const tx = database.transaction(store, 'readonly');
    const request = key === undefined ? tx.objectStore(store).getAll() : tx.objectStore(store).get(key);
    tx.oncomplete = () => resolve(request.result as T);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('Storage read was interrupted.'));
  });
}
export async function saveSession(session: Session, includeSource = false): Promise<void> {
  const database = await db();
  return new Promise((resolve, reject) => {
    const tx = database.transaction(includeSource ? ['sources', 'states', 'library'] : ['states', 'library'], 'readwrite');
    // Settings change often; the original source is stored just once for each revision.
    if (includeSource) { const { modder: _, ...source } = session.source; tx.objectStore('sources').put(source, session.id); }
    tx.objectStore('states').put(session.state, session.id);
    tx.objectStore('library').put(libraryEntry(session), session.id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('Saving was interrupted.'));
  });
}
export const listLibrary = () => read<LibraryEntry[]>('library').then(items => items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
export async function loadSession(id: string): Promise<Session | null> {
  const [source, state, entry] = await Promise.all([read<AlphabetExport | undefined>('sources', id), read<EditingState | undefined>('states', id), read<LibraryEntry | undefined>('library', id)]);
  return source && state && entry ? { id, source, state, updatedAt: entry.updatedAt } : null;
}
