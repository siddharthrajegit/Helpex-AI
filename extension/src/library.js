const databaseName = "helpex";
const storeName = "documents";

function openLibrary() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(storeName, { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function runTransaction(mode, operation) {
  const database = await openLibrary();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(storeName, mode);
      const request = operation(transaction.objectStore(storeName));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(request.error ?? transaction.error);
    });
  } finally {
    database.close();
  }
}

export function listDocuments() {
  return runTransaction("readonly", (store) => store.getAll());
}

export function saveDocument(document) {
  return runTransaction("readwrite", (store) => store.add(document));
}

export function updateDocument(document) {
  return runTransaction("readwrite", (store) => store.put(document));
}

export function deleteDocument(id) {
  return runTransaction("readwrite", (store) => store.delete(id));
}
