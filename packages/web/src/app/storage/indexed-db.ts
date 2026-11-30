export function settled<Result>(request: IDBRequest<Result>): Promise<Result> {
  return new Promise((resolve, reject) => {
    request.addEventListener('success', () => {
      resolve(request.result);
    });
    request.addEventListener('error', () => {
      reject(request.error ?? new Error('The browser refused the request.'));
    });
  });
}

/** Opens a database that holds one object store, made with the database. */
export function openStore(indexedDB: IDBFactory, database: string, store: string): Promise<IDBDatabase> {
  const request = indexedDB.open(database, 1);
  request.addEventListener('upgradeneeded', () => {
    request.result.createObjectStore(store);
  });
  return settled(request);
}
