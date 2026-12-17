// Larger storage on this device (IndexedDB) for copies that do not fit into localStorage's ~5 MB.
//
// The copies of other profiles' books (ui/friends.js) lived in localStorage. When it was full, the largest copy
// was pushed out first (data/storage_room.js), so a profile with many books kept vanishing from the overview and
// "Lesevergleich" until it was fetched again, and then pushed out again. IndexedDB has room for all of them.
// Only copies live here: everything can be fetched from the server again, so every failure simply returns null.

const NAME = "captra";
const STORE = "copies";
let opening = null;

function open() {
  if (opening) return opening;
  opening = new Promise((resolve) => {
    try {
      if (typeof indexedDB === "undefined") return resolve(null);
      const request = indexedDB.open(NAME, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return opening;
}

async function run(mode, action) {
  const db = await open();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, mode);
      const request = action(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(mode === "readonly" ? request.result ?? null : true);
      tx.onerror = () => resolve(null);
      tx.onabort = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export const get = (key) => run("readonly", (store) => store.get(key));
export const set = (key, value) => run("readwrite", (store) => store.put(value, key));
export const remove = (key) => run("readwrite", (store) => store.delete(key));
