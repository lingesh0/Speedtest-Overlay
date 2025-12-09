// ============= IndexedDB Helpers =============
const DB_NAME = 'speedtest-db';
const DB_VERSION = 1;
const STORE_NAME = 'results';

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'ts' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function saveResultToIDB(record) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.put(record);
      req.onsuccess = () => { /* ok */ };
      req.onerror = () => { /* logged in tx handler */ };
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error || new Error('IDB transaction error'));
      tx.onabort = () => reject(tx.error || new Error('IDB transaction aborted'));
    } catch (e) {
      reject(e);
    }
  });
}

async function getAllResultsFromIDB() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    } catch (e) {
      reject(e);
    }
  });
}

async function clearResultsIDB() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    } catch (e) {
      reject(e);
    }
  });
}

// ============= Configuration =============
const PING_PROBES = 5;
const PING_URLS = [
  'https://www.google.com/generate_204',
  'https://speed.cloudflare.com/__down?bytes=64',
  'https://httpbin.org/bytes/64'
];
const DOWNLOAD_URL = 'https://speed.cloudflare.com/__down?bytes=20000000';
const UPLOAD_URL = 'https://httpbin.org/post';
const UPLOAD_SIZE_BYTES = 1_000_000;
const MAX_RECORDS = 30;

// ============= DOM Elements =============
const pingEl = document.getElementById('ping');
const downloadEl = document.getElementById('download');
const uploadEl = document.getElementById('upload');
const runBtn = document.getElementById('runBtn');
const clearBtn = document.getElementById('clearBtn');
const progressBar = document.getElementById('progressBar');
const progressText = document.getElementById('progressText');
const lastTestEl = document.getElementById('lastTest');
const canvas = document.getElementById('historyCanvas');
const ctx = canvas.getContext('2d');

// ============= In-Memory Fallback =============
let memoryHistory = [];

function pruneMemoryHistory() {
  if (memoryHistory.length > MAX_RECORDS) {
    memoryHistory = memoryHistory.slice(-MAX_RECORDS);
  }
}

// ============= Utilities =============
const clamp = (num, min, max) => Math.min(Math.max(num, min), max);

function setProgress(percent, text) {
  progressBar.style.width = `${clamp(percent, 0, 100)}%`;
  progressText.textContent = text;
}

function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

function formatNumber(value, unit) {
  return `${value.toFixed(1)} ${unit}`;
}

function updateMetrics(ping, down, up) {
  pingEl.textContent = formatNumber(ping, 'ms');
  downloadEl.textContent = formatNumber(down, 'Mbps');
  uploadEl.textContent = formatNumber(up, 'Mbps');
}

function updateLastTest(ts) {
  if (!ts) {
    lastTestEl.textContent = 'Last test: —';
    return;
  }
  const date = new Date(ts);
  lastTestEl.textContent = `Last test: ${date.toLocaleString()}`;
}

function clearCanvas() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
}

function drawGraph(history) {
  clearCanvas();
  if (!history.length) return;

  const padding = 10;
  const usableWidth = canvas.width - padding * 2;
  const usableHeight = canvas.height - padding * 2;
  const maxMbps = Math.max(...history.map((h) => h.download), 1);

  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(padding, canvas.height - padding);
  ctx.lineTo(canvas.width - padding, canvas.height - padding);
  ctx.moveTo(padding, padding);
  ctx.lineTo(padding, canvas.height - padding);
  ctx.stroke();

  ctx.strokeStyle = '#16a34a';
  ctx.lineWidth = 2;
  ctx.beginPath();
  history.forEach((item, index) => {
    const x = padding + (index / Math.max(history.length - 1, 1)) * usableWidth;
    const y = padding + (1 - item.download / maxMbps) * usableHeight;
    if (index === 0) {
      ctx.moveTo(x, y);
    } else {
      ctx.lineTo(x, y);
    }
  });
  ctx.stroke();

  ctx.fillStyle = '#0f172a';
  ctx.font = '10px "Segoe UI"';
  ctx.textAlign = 'right';
  ctx.fillText(`${maxMbps.toFixed(0)} Mbps`, canvas.width - padding, padding + 10);
}

// ============= Speed Test Methods =============
async function measurePing(updateCb) {
  const rtts = [];
  for (let i = 0; i < PING_PROBES; i += 1) {
    const base = PING_URLS[i % PING_URLS.length];
    const url = `${base}${base.includes('?') ? '&' : '?'}cachebust=${crypto.randomUUID()}`;
    const start = performance.now();
    try {
      await fetch(url, {
        cache: 'no-store',
        mode: 'no-cors',
        credentials: 'omit'
      });
      const end = performance.now();
      rtts.push(end - start);
    } catch (err) {
      console.error('Ping error', err);
    }
    updateCb?.(((i + 1) / PING_PROBES) * 100);
  }
  return median(rtts) || 0;
}

async function measureDownload(updateCb) {
  const start = performance.now();
  const response = await fetch(DOWNLOAD_URL, { cache: 'no-store' });
  if (!response.body) {
    throw new Error('Streaming not supported');
  }
  const reader = response.body.getReader();
  let received = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    received += value.byteLength;
    const elapsed = (performance.now() - start) / 1000;
    const mbps = elapsed > 0 ? (received * 8) / elapsed / 1_000_000 : 0;
    updateCb?.(clamp((received / 20_000_000) * 100, 0, 100), mbps);
  }
  const seconds = (performance.now() - start) / 1000;
  const mbps = seconds > 0 ? (received * 8) / seconds / 1_000_000 : 0;
  const safeMbps = Number.isFinite(mbps) && mbps >= 0 ? mbps : 0;
  return safeMbps;
}

async function measureUpload(updateCb) {
  const payload = new Uint8Array(UPLOAD_SIZE_BYTES);
  crypto.getRandomValues(payload);
  const start = performance.now();
  await fetch(UPLOAD_URL, {
    method: 'POST',
    body: payload,
    headers: { 'Content-Type': 'application/octet-stream' }
  });
  const seconds = (performance.now() - start) / 1000;
  const mbps = seconds > 0 ? (UPLOAD_SIZE_BYTES * 8) / seconds / 1_000_000 : 0;
  const safeMbps = Number.isFinite(mbps) && mbps >= 0 ? mbps : 0;
  updateCb?.(100, safeMbps);
  return safeMbps;
}

// ============= History Management =============
async function addResult(result) {
  // Strictly sanitize numeric fields
  const clean = {
    ping: Number(result.ping) || 0,
    download: Number(result.download) || 0,
    upload: Number(result.upload) || 0,
    ts: Number(result.ts) || Date.now()
  };

  if (!Number.isFinite(clean.ping)) clean.ping = 0;
  if (!Number.isFinite(clean.download)) clean.download = 0;
  if (!Number.isFinite(clean.upload)) clean.upload = 0;

  // Try saving to IndexedDB first (robust)
  try {
    await saveResultToIDB(clean);

    // Prune DB to last MAX_RECORDS
    try {
      const all = await getAllResultsFromIDB();
      all.sort((a, b) => a.ts - b.ts);
      const keep = all.slice(-MAX_RECORDS);

      // If there are extra records, delete them
      if (all.length > MAX_RECORDS) {
        const toDelete = all.slice(0, all.length - MAX_RECORDS);
        const db = await openDB();
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        toDelete.forEach((r) => store.delete(r.ts));

        // Wait for tx complete
        await new Promise((res, rej) => {
          tx.oncomplete = res;
          tx.onerror = () => rej(tx.error);
        });
      }

      memoryHistory = keep;
      return keep;
    } catch (innerErr) {
      // If pruning fails, still return last MAX_RECORDS from DB
      const some = await getAllResultsFromIDB();
      const result = some.slice(-MAX_RECORDS);
      memoryHistory = result;
      return result;
    }
  } catch (err) {
    // On any IDB error (including quota), fallback to in-memory history
    console.warn('IDB write failed, falling back to in-memory history:', err);
    memoryHistory.push(clean);
    pruneMemoryHistory();
    return memoryHistory.slice(-MAX_RECORDS);
  }
}

// ============= Event Handlers =============
async function handleRun() {
  runBtn.disabled = true;
  clearBtn.disabled = true;
  setProgress(0, 'Testing...');
  updateMetrics(0, 0, 0);

  try {
    setProgress(0, 'Measuring ping');
    const ping = await measurePing((pct) => setProgress(pct * 0.2, 'Measuring ping'));

    setProgress(20, 'Measuring download');
    const download = await measureDownload((pct, liveMbps) => {
      const scaled = 20 + pct * 0.5;
      const text = liveMbps ? `Download ${liveMbps.toFixed(1)} Mbps` : 'Measuring download';
      setProgress(scaled, text);
    });

    setProgress(70, 'Measuring upload');
    const upload = await measureUpload((pct, liveMbps) => {
      const scaled = 70 + pct * 0.3;
      const text = liveMbps ? `Upload ${liveMbps.toFixed(1)} Mbps` : 'Measuring upload';
      setProgress(scaled, text);
    });

    updateMetrics(ping, download, upload);
    const ts = Date.now();
    updateLastTest(ts);

    const history = await addResult({ ping, download, upload, ts });
    drawGraph(history);

    setProgress(100, 'Done');
  } catch (err) {
    console.error('Speed test error:', err);
    setProgress(0, 'Error');
    alert('Speed test failed. Please try again.');
  } finally {
    setTimeout(() => setProgress(0, 'Idle'), 800);
    runBtn.disabled = false;
    clearBtn.disabled = false;
  }
}

async function handleClear() {
  try {
    await clearResultsIDB();
  } catch (err) {
    console.warn('Failed to clear IDB, clearing memoryHistory instead:', err);
  }
  memoryHistory = [];
  drawGraph([]);
  updateLastTest(null);
}

// ============= Initialization =============
async function init() {
  try {
    const all = await getAllResultsFromIDB();
    all.sort((a, b) => a.ts - b.ts);
    const last30 = all.slice(-MAX_RECORDS);
    memoryHistory = last30;
    drawGraph(last30);

    if (last30.length) {
      const latest = last30[last30.length - 1];
      updateMetrics(latest.ping, latest.download, latest.upload);
      updateLastTest(latest.ts);
    } else {
      updateLastTest(null);
    }
  } catch (err) {
    console.warn('Failed to load IDB history; using in-memory fallback:', err);
    drawGraph(memoryHistory);

    if (memoryHistory.length) {
      const latest = memoryHistory[memoryHistory.length - 1];
      updateMetrics(latest.ping, latest.download, latest.upload);
      updateLastTest(latest.ts);
    } else {
      updateLastTest(null);
    }
  }
}

// ============= Event Listeners =============
runBtn.addEventListener('click', handleRun);
clearBtn.addEventListener('click', handleClear);

document.addEventListener('DOMContentLoaded', init);
