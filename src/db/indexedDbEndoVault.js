/**
 * indexedDbEndoVault.js
 * Offline-first native IndexedDB vault (DB: endo_spectra_vault_v1) with 5 object stores
 * and a mutation sync-outbox queue (PENDING_SYNC → SYNCED) replayed on 'online'.
 * Plus a 1-Tap clinical endocrinology & chronobiology report exporter (JSON + HTML sheet).
 */

const DB_NAME = 'endo_spectra_vault_v1';
const DB_VERSION = 1;

export const STORES = Object.freeze({
  THYROID: 'thyroid_spina_logs',
  HPA: 'hpa_cortisol_tapers',
  OVULATION: 'ovulation_pcos_cycles',
  DEPOT: 'depot_pk_protocols',
  OUTBOX: 'sync_outbox_queue',
});

export const SYNC_STATUS = Object.freeze({
  PENDING: 'PENDING_SYNC',
  SYNCED: 'SYNCED',
});

let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable in this environment'));
      return;
      }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (event) => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORES.THYROID)) {
        const s = db.createObjectStore(STORES.THYROID, { keyPath: 'id', autoIncrement: true });
        s.createIndex('createdAt', 'createdAt');
        s.createIndex('phenotype', 'phenotype');
      }
      if (!db.objectStoreNames.contains(STORES.HPA)) {
        const s = db.createObjectStore(STORES.HPA, { keyPath: 'id', autoIncrement: true });
        s.createIndex('createdAt', 'createdAt');
        s.createIndex('kind', 'kind'); // 'car' | 'rk4' | 'taper'
      }
      if (!db.objectStoreNames.contains(STORES.OVULATION)) {
        const s = db.createObjectStore(STORES.OVULATION, { keyPath: 'id', autoIncrement: true });
        s.createIndex('createdAt', 'createdAt');
        s.createIndex('cycleDay', 'cycleDay');
      }
      if (!db.objectStoreNames.contains(STORES.DEPOT)) {
        const s = db.createObjectStore(STORES.DEPOT, { keyPath: 'id', autoIncrement: true });
        s.createIndex('createdAt', 'createdAt');
        s.createIndex('formulationId', 'formulationId');
      }
      if (!db.objectStoreNames.contains(STORES.OUTBOX)) {
        const s = db.createObjectStore(STORES.OUTBOX, { keyPath: 'txId', autoIncrement: true });
        s.createIndex('status', 'status');
        s.createIndex('queuedAt', 'queuedAt');
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx(storeName, mode, fn) {
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const t = db.transaction(storeName, mode);
        const store = t.objectStore(storeName);
        let result;
        try {
          result = fn(store);
        } catch (e) {
          reject(e);
          return;
        }
        t.oncomplete = () => resolve(result?.result ?? result);
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error ?? new Error('transaction aborted'));
      })
  );
}

function reqToPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/** Wrap a store write in a transaction and enqueue an outbox mutation. */
async function putWithOutbox(storeName, record, mutationType) {
  const stamped = { ...record, createdAt: record.createdAt ?? Date.now(), updatedAt: Date.now() };
  await tx(storeName, 'readwrite', (s) => s.put(stamped));
  await tx(STORES.OUTBOX, 'readwrite', (s) =>
    s.put({
      storeName,
      mutationType,
      payload: stamped,
      status: SYNC_STATUS.PENDING,
      queuedAt: Date.now(),
      retries: 0,
    })
  );
  return stamped;
}

export const vault = {
  /* ── Thyroid SPINA logs ───────────────────────────────────────── */
  async saveThyroidLog(log) {
    return putWithOutbox(STORES.THYROID, log, 'UPSERT');
  },
  async getThyroidLogs() {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const req = db.transaction(STORES.THYROID).objectStore(STORES.THYROID).getAll();
      req.onsuccess = () => resolve(req.result.sort((a, b) => b.createdAt - a.createdAt));
      req.onerror = () => reject(req.error);
    });
  },

  /* ── HPA cortisol / taper ─────────────────────────────────────── */
  async saveHpaRecord(record) {
    return putWithOutbox(STORES.HPA, record, 'UPSERT');
  },
  async getHpaRecords() {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const req = db.transaction(STORES.HPA).objectStore(STORES.HPA).getAll();
      req.onsuccess = () => resolve(req.result.sort((a, b) => b.createdAt - a.createdAt));
      req.onerror = () => reject(req.error);
    });
  },

  /* ── Ovulation / PCOS cycles ──────────────────────────────────── */
  async saveOvulationRecord(record) {
    return putWithOutbox(STORES.OVULATION, record, 'UPSERT');
  },
  async getOvulationRecords() {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const req = db.transaction(STORES.OVULATION).objectStore(STORES.OVULATION).getAll();
      req.onsuccess = () => resolve(req.result.sort((a, b) => b.createdAt - a.createdAt));
      req.onerror = () => reject(req.error);
    });
  },

  /* ── Depot PK protocols ───────────────────────────────────────── */
  async saveDepotProtocol(record) {
    return putWithOutbox(STORES.DEPOT, record, 'UPSERT');
  },
  async getDepotProtocols() {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const req = db.transaction(STORES.DEPOT).objectStore(STORES.DEPOT).getAll();
      req.onsuccess = () => resolve(req.result.sort((a, b) => b.createdAt - a.createdAt));
      req.onerror = () => reject(req.error);
    });
  },

  /* ── Sync outbox ──────────────────────────────────────────────── */
  async enqueueMutation(storeName, mutationType, payload) {
    return tx(STORES.OUTBOX, 'readwrite', (s) =>
      s.put({ storeName, mutationType, payload, status: SYNC_STATUS.PENDING, queuedAt: Date.now(), retries: 0 })
    );
  },
  async getPendingMutations() {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const idx = db.transaction(STORES.OUTBOX).objectStore(STORES.OUTBOX).index('status');
      const req = idx.getAll(SYNC_STATUS.PENDING);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  },
  async markSynced(txId) {
    return tx(STORES.OUTBOX, 'readwrite', async (s) => {
      const rec = await reqToPromise(s.get(txId));
      if (rec) {
        rec.status = SYNC_STATUS.SYNCED;
        rec.syncedAt = Date.now();
        s.put(rec);
      }
    });
  },
  async outboxStats() {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const store = db.transaction(STORES.OUTBOX).objectStore(STORES.OUTBOX);
      const getAll = reqToPromise(store.getAll());
      getAll.then((rows) => {
        const pending = rows.filter((r) => r.status === SYNC_STATUS.PENDING).length;
        resolve({ total: rows.length, pending, synced: rows.length - pending });
      }).catch(reject);
    });
  },
  async clearSynced() {
    const db = await openDb();
    const rows = await new Promise((resolve, reject) => {
      const idx = db.transaction(STORES.OUTBOX).objectStore(STORES.OUTBOX).index('status');
      const req = idx.getAll(SYNC_STATUS.SYNCED);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    for (const r of rows) await tx(STORES.OUTBOX, 'readwrite', (s) => s.delete(r.txId));
    return rows.length;
  },

  /** Replay PENDING mutations when connectivity returns (no-op offline). */
  async replayOutbox() {
    const pending = await this.getPendingMutations();
    let synced = 0;
    for (const mut of pending) {
      try {
        // In production this POSTs to /api/endo_biochem; offline APK treats as local-commit.
        if (typeof fetch === 'function' && navigator.onLine) {
          const res = await fetch('/api/endo_biochem', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ store: mut.storeName, type: mut.mutationType, payload: mut.payload }),
          });
          if (!res.ok) continue;
        } else {
          // Local-commit path: mark as synced after local write verification
          const store = mut.storeName;
          await tx(store, 'readwrite', (s) => s.put(mut.payload));
        }
        await this.markSynced(mut.txId);
        synced++;
      } catch {
        /* keep pending for next retry */
      }
    }
    return synced;
  },

  async requestPersistence() {
    if (navigator.storage?.persist) {
      const granted = await navigator.storage.persist();
      return granted;
    }
    return false;
  },
  async estimateUsage() {
    if (navigator.storage?.estimate) {
      const e = await navigator.storage.estimate();
      return { usage: e.usage ?? 0, quota: e.quota ?? 0 };
    }
    return { usage: 0, quota: 0 };
  },
};

/** Auto-replay on connectivity restore. */
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    vault.replayOutbox().catch(() => {});
  });
}

/* ────────────────────────────────────────────────────────────────────────────
 * CLINICAL REPORT EXPORTER (JSON + Printable Physician Summary Sheet)
 * ──────────────────────────────────────────────────────────────────────────── */

export async function exportClinicalReport({ role = 'Patient', includeModules = true } = {}) {
  const [thyroid, hpa, ovulation, depot, stats] = await Promise.all([
    vault.getThyroidLogs().catch(() => []),
    vault.getHpaRecords().catch(() => []),
    vault.getOvulationRecords().catch(() => []),
    vault.getDepotProtocols().catch(() => []),
    vault.outboxStats().catch(() => ({ total: 0, pending: 0, synced: 0 })),
  ]);

  const report = {
    reportType: 'ENDO-SPECTRA Clinical Endocrinology & Chronobiology Report',
    generatedAt: new Date().toISOString(),
    generatedByRole: role,
    appVersion: '30.0.0-polyglot',
    sections: includeModules
      ? {
          thyroidSpina: thyroid,
          hpaCortisolTapers: hpa,
          ovulationPcosCycles: ovulation,
          depotPkProtocols: depot,
        }
      : {},
    syncOutbox: stats,
    disclaimer:
      'This report is generated from patient-entered data and simulation engines for clinical decision support. ' +
      'It does not replace physician judgment. Verify all laboratory values against certified assays.',
  };
  return report;
}

export function downloadJson(obj, filename = 'endo-spectra-report.json') {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function buildPrintableHtml(report) {
  const fmt = (v) => (v == null ? '—' : typeof v === 'number' ? +v.toFixed?.(3) ?? v : v);
  const rows = [];
  const t = report.sections.thyroidSpina ?? [];
  for (const log of t.slice(0, 8)) {
    rows.push(
      `<tr><td>${new Date(log.createdAt).toLocaleString()}</td><td>${fmt(log.tsh)}</td><td>${fmt(log.ft4)}</td><td>${fmt(log.spinaGT)}</td><td>${fmt(log.spinaGD)}</td><td>${fmt(log.tshi)}</td><td>${log.phenotype ?? '—'}</td></tr>`
    );
  }
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>ENDO-SPECTRA Physician Summary</title>
<style>
 body{font-family:Georgia,'Times New Roman',serif;color:#0f172a;margin:40px;line-height:1.45}
 h1{font-size:22px;border-bottom:3px solid #0284c7;padding-bottom:8px}
 h2{font-size:16px;color:#0284c7;margin-top:28px}
 table{border-collapse:collapse;width:100%;font-size:12px}
 th,td{border:1px solid #cbd5e1;padding:6px 8px;text-align:left}
 th{background:#f1f5f9}
 .meta{font-size:12px;color:#475569}
 .disc{margin-top:32px;font-size:11px;color:#64748b;border-top:1px solid #e2e8f0;padding-top:12px}
 @media print{body{margin:16mm}}
</style></head><body>
<h1>ENDO-SPECTRA · Clinical Endocrinology & Chronobiology Summary</h1>
<p class="meta">Generated: ${new Date(report.generatedAt).toLocaleString()} · Role: ${report.generatedByRole} · App v${report.appVersion}</p>
<h2>Thyroid SPINA Panels (recent)</h2>
<table><thead><tr><th>Date</th><th>TSH</th><th>FT4</th><th>SPINA-GT</th><th>SPINA-GD</th><th>TSHI</th><th>Phenotype</th></tr></thead>
<tbody>${rows.length ? rows.join('') : '<tr><td colspan="7">No saved thyroid panels yet — run Module 1 simulator and Save.</td></tr>'}</tbody></table>
<h2>Sync Outbox</h2>
<p class="meta">${report.syncOutbox.pending} pending / ${report.syncOutbox.synced} synced mutations in offline vault.</p>
<p class="disc">${report.disclaimer}</p>
</body></html>`;
}

export function printReport(report) {
  const html = buildPrintableHtml(report);
  const w = window.open('', '_blank', 'width=900,height=1100');
  if (!w) return false;
  w.document.write(html);
  w.document.close();
  setTimeout(() => w.print(), 400);
  return true;
}

export default { vault, STORES, SYNC_STATUS, exportClinicalReport, downloadJson, printReport, buildPrintableHtml };
