/* Persistence for the single-file distribution. Writes are acknowledged only
 * after IndexedDB commits; failed transactions restore the previous snapshot. */
(function () {
'use strict';
const DB_NAME = 'crm-qc-local-file-v1';
let database, queue = Promise.resolve();
function transaction(mode, value) {
  return new Promise((resolve, reject) => {
    const tx = database.transaction('snapshots', mode), store = tx.objectStore('snapshots');
    const req = mode === 'readonly' ? store.get('main') : store.put(value, 'main');
    let result;
    req.onsuccess = () => { result = req.result; };
    tx.oncomplete = () => resolve(result);
    tx.onerror = tx.onabort = () => reject(tx.error || req.error || new Error('ذخیره محلی ناموفق بود'));
  });
}
async function init() {
  database = await new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore('snapshots');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('پایگاه محلی توسط تب دیگری مسدود شده است'));
  });
  const stored = await transaction('readonly');
  if (stored) LocalApi.replaceSnapshot(stored);
  const original = { get: LocalApi.get, post: LocalApi.post, put: LocalApi.put, del: LocalApi.del };
  ['get','post','put','del'].forEach(method => {
    LocalApi[method] = (url, body) => {
      const operation = queue.then(async () => {
        if (method === 'get') return original.get(url, body);
        const before = LocalApi.backup();
        try {
          const result = await original[method](url, body);
          await transaction('readwrite', LocalApi.backup());
          return result;
        } catch (error) {
          LocalApi.replaceSnapshot(before);
          throw error;
        }
      });
      queue = operation.catch(() => {});
      return operation;
    };
  });
  App.init();
}
init().catch(error => {
  document.getElementById('content').textContent = 'ذخیره محلی مرورگر در دسترس نیست؛ برنامه برای جلوگیری از از دست رفتن اطلاعات اجرا نشد. ' + (error.message || error);
});
})();
