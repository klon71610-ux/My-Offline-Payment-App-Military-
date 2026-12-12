"use strict";

/* IndexedDB + Supabase snapshot sync. Local data remains usable offline. */
(() => {
  const DB_NAME = "my-offline-payment-app";
  const STORE_NAME = "user_data";
  const LEGACY_KEY = "payment_calculator_military_v1";
  const OWNER_KEY = "payment_calculator_owner_v1";
  const $ = id => document.getElementById(id);
  let currentUserId = null;
  let syncTimer = null;
  let syncing = false;
  let pending = false;
  let dbPromise;

  function status(text, state) {
    const el = $("connectionStatus");
    if (!el) return;
    el.textContent = text;
    el.dataset.syncState = state || "idle";
    const icon = $("brandSyncIcon");
    if (icon) {
      const iconState = state || "loading";
      icon.dataset.state = iconState;
      icon.textContent = iconState === "success" ? "✓"
        : (iconState === "offline" || iconState === "error") ? "×" : "⟳";
      icon.setAttribute("aria-label", iconState === "success" ? "Синхронізація є"
        : (iconState === "offline" || iconState === "error") ? "Синхронізація відсутня" : "Оновлення синхронізації");
    }
  }

  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: "userId" });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return dbPromise;
  }

  async function readLocal(userId) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const request = db.transaction(STORE_NAME, "readonly")
        .objectStore(STORE_NAME).get(userId);
      request.onsuccess = () => resolve(request.result?.payload || null);
      request.onerror = () => reject(request.error);
    });
  }

  async function writeLocal(userId, payload) {
    if (!userId || !payload) return;
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put({ userId, payload, savedAt: new Date().toISOString() });
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }

  function normalize(payload) {
    return {
      year: Number(payload?.year) || new Date().getFullYear(),
      records: payload?.records && typeof payload.records === "object" ? payload.records : {},
      overrides: payload?.overrides && typeof payload.overrides === "object" ? payload.overrides : {},
      overrideUpdatedAt: payload?.overrideUpdatedAt && typeof payload.overrideUpdatedAt === "object" ? payload.overrideUpdatedAt : {},
      history: Array.isArray(payload?.history) ? payload.history : []
    };
  }

  function applyPayload(payload) {
    const app = window.PAYMENT_APP_DATA;
    if (!app) throw new Error("Payment app is not ready");
    app.replace(normalize(payload));
  }

  async function syncNow() {
    if (!currentUserId || !navigator.onLine || syncing) {
      pending = true;
      return;
    }
    const client = window.PAYMENT_AUTH?.getClient();
    if (!client) return;
    syncing = true;
    pending = false;
    status("SYNCING…", "syncing");
    try {
      const payload = normalize(window.PAYMENT_APP_DATA.get());
      await writeLocal(currentUserId, payload);
      const { data, error } = await client.rpc("sync_payment_data", { p_payload: payload });
      if (error) throw error;
      const serverPayload = data?.payload || data;
      if (serverPayload && typeof serverPayload === "object") {
        applyPayload(serverPayload);
        await writeLocal(currentUserId, normalize(serverPayload));
      }
      status("SYNCED", "success");
    } catch (error) {
      console.error("Payment sync failed:", error);
      status("SYNC ERROR — LOCAL SAVED", "error");
    } finally {
      syncing = false;
      if (pending && navigator.onLine) scheduleSync(500);
    }
  }

  function scheduleSync(delay = 1200) {
    if (!currentUserId) return;
    pending = true;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(syncNow, delay);
  }

  async function onAuthReady(event) {
    const user = event.detail?.user;
    if (!user?.id) return;
    currentUserId = user.id;
    status(navigator.onLine ? "LOADING DATA…" : "OFFLINE MODE", "loading");

    try {
      const owner = localStorage.getItem(OWNER_KEY);
      let local = await readLocal(currentUserId);
      if (!owner) localStorage.setItem(OWNER_KEY, currentUserId);

      // Legacy localStorage data is claimed only by the first account on this device.
      if (!local && (!owner || owner === currentUserId)) {
        const legacy = localStorage.getItem(LEGACY_KEY);
        if (legacy) {
          try { local = normalize(JSON.parse(legacy)); } catch (_) { local = null; }
        }
      }

      if (owner && owner !== currentUserId && !local) {
        local = { year: new Date().getFullYear(), records: {}, overrides: {}, overrideUpdatedAt: {}, history: [] };
      }

      if (local) applyPayload(local);
      await writeLocal(currentUserId, normalize(window.PAYMENT_APP_DATA.get()));
      if (navigator.onLine) await syncNow();
      else status("OFFLINE — LOCAL DATA", "offline");
    } catch (error) {
      console.error("Payment data initialization failed:", error);
      status("LOCAL DATA — CHECK STORAGE", "error");
    }
  }

  document.addEventListener("payment-auth-ready", onAuthReady);
  window.addEventListener("online", () => scheduleSync(300));
  window.addEventListener("offline", () => status("OFFLINE — LOCAL SAVED", "offline"));

  window.PAYMENT_SYNC = {
    schedule: scheduleSync,
    saveLocal: async payload => {
      if (currentUserId) await writeLocal(currentUserId, normalize(payload));
    },
    syncNow,
    getUserId: () => currentUserId
  };
})();
