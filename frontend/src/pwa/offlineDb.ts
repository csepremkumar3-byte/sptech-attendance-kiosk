import { openDB } from 'idb';

export interface OfflinePunch {
  id?: number;
  offline_txn_id: string;
  employee_id: number;
  employee_code: string;
  employee_name: string;
  kiosk_id: number | null;
  punch_type?: number;
  timestamp: string;
  synced: boolean;
}

const DB_NAME = 'SPTechKioskDB';
const DB_VERSION = 1;

export async function getDb() {
  try {
    if (typeof window === 'undefined' || !('indexedDB' in window) || !window.indexedDB) {
      return null;
    }
    return await openDB(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('offlinePunches')) {
          const store = db.createObjectStore('offlinePunches', {
            keyPath: 'id',
            autoIncrement: true,
          });
          store.createIndex('by-synced', 'synced');
          store.createIndex('by-txn', 'offline_txn_id', { unique: true });
        }
      },
    });
  } catch {
    // Gracefully handle restricted browser contexts where IndexedDB is denied
    return null;
  }
}

export async function storeOfflinePunch(punch: Omit<OfflinePunch, 'id' | 'synced'>) {
  try {
    const db = await getDb();
    if (!db) return null;
    return await db.add('offlinePunches', {
      ...punch,
      synced: false,
    });
  } catch {
    return null;
  }
}

export async function getPendingOfflinePunches(): Promise<OfflinePunch[]> {
  try {
    const db = await getDb();
    if (!db) return [];
    const tx = db.transaction('offlinePunches', 'readonly');
    const index = tx.store.index('by-synced');
    return await index.getAll(IDBKeyRange.only(false));
  } catch {
    return [];
  }
}

export async function markPunchesAsSynced(txnIds: string[]) {
  try {
    const db = await getDb();
    if (!db) return;
    const tx = db.transaction('offlinePunches', 'readwrite');
    for (const txnId of txnIds) {
      const item = await tx.store.index('by-txn').get(txnId);
      if (item && item.id) {
        item.synced = true;
        await tx.store.put(item);
      }
    }
    await tx.done;
  } catch {
    // Ignore storage denial
  }
}

export async function syncOfflinePunchesWithServer(): Promise<{ syncedCount: number; errors: any[] }> {
  const pending = await getPendingOfflinePunches();
  if (pending.length === 0) return { syncedCount: 0, errors: [] };

  try {
    const response = await fetch('/api/attendance/sync-offline', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ batch: pending }),
    });

    const data = await response.json();
    if (data.success && Array.isArray(data.results)) {
      const successfulTxns = data.results
        .filter((r: any) => r.success)
        .map((r: any) => r.offline_txn_id);

      if (successfulTxns.length > 0) {
        await markPunchesAsSynced(successfulTxns);
      }

      return {
        syncedCount: successfulTxns.length,
        errors: data.results.filter((r: any) => !r.success),
      };
    }
    return { syncedCount: 0, errors: [data.message] };
  } catch (err) {
    return { syncedCount: 0, errors: [err] };
  }
}
