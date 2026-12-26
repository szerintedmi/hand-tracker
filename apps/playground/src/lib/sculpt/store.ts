/** Keeps the sculpture between visits. It is too big for localStorage. */
const NAME = 'hand-tracker-sculpt';
const STORE = 'sculptures';
const KEY = 'current';

function run<T>(mode: IDBTransactionMode, act: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
	return new Promise((resolve, reject) => {
		const opening = indexedDB.open(NAME, 1);
		opening.onupgradeneeded = () => opening.result.createObjectStore(STORE);
		opening.onerror = () => reject(opening.error);
		opening.onsuccess = () => {
			const db = opening.result;
			const deal = db.transaction(STORE, mode);
			const request = act(deal.objectStore(STORE));
			deal.oncomplete = () => {
				db.close();
				resolve(request.result);
			};
			deal.onabort = () => {
				db.close();
				reject(deal.error);
			};
		};
	});
}

export async function loadSculpture(): Promise<Int16Array | null> {
	try {
		const saved: unknown = await run('readonly', (store) => store.get(KEY));
		return saved instanceof Int16Array ? saved : null;
	} catch {
		return null;
	}
}

export async function saveSculpture(copy: Int16Array) {
	try {
		await run('readwrite', (store) => store.put(copy, KEY));
	} catch {
		// Storage is full or turned off. Sculpting still works, it just won't be here next time.
	}
}
