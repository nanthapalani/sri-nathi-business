import { getDB, saveDB, LAST_SYNC_STATE, flushOfflineQueue, getOfflineQueueCount } from '/shared/db.js?v=17';
import { API_BASE } from './utils.js?v=2';

window.auditLogs = [];
window.rbacData = { roles: [], bindings: [] };
window.pendingRbacChange = null;
window.systemStatus = {
    storage: { used_bytes: 0 }
};

const LAST_SYNC_STORAGE_KEY = 'sri_nathi_last_sync_at';

const hydrateLastSyncTimestamp = () => {
    try {
        const raw = localStorage.getItem(LAST_SYNC_STORAGE_KEY);
        const parsed = raw ? Number(raw) : 0;
        return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
    } catch (_) {
        return null;
    }
};

window.lastSyncTimestamp = hydrateLastSyncTimestamp();

const DATASET_LABELS = {
    employees: 'Users / Staff',
    hr_requests: 'HR Requests',
    units: 'Business Locations',
    business_groups: 'Business Groups',
    vendors: 'Vendors',
    customers: 'Customers',
    menu: 'Catalog Items',
    invoices: 'Invoices',
    catering_orders: 'Catering Orders',
    inventory: 'Inventory Items',
    compliance_licenses: 'Compliance Licenses',
    utility_bills: 'Utility Bills',
    expenses: 'Expenses',
    vehicles: 'Vehicles',
    payroll_ledger: 'Payroll Ledger',
    pos_table_sessions: 'POS Sessions',
    aggregator_orders: 'Aggregator Orders',
    business_settings: 'System Settings',
    offline_queue: 'Offline Replay Queue'
};

// Server-generated / read-only collections are pulled, never flagged as "pending local push"
const READ_ONLY_COLLECTIONS = new Set([
    'audit_logs',
    'entity_change_history',
    'storage'
]);

const SYNC_STAGES = [
    { id: 'prepare', label: 'Checking pending changes' },
    { id: 'push', label: 'Pushing local changes' },
    { id: 'flush', label: 'Replaying offline queue' },
    { id: 'pull_db', label: 'Syncing PostgreSQL tables' },
    { id: 'pull_meta', label: 'Refreshing RBAC, audit & groups' }
];

const initialUIState = () => ({
    status: 'idle', // 'idle' | 'syncing' | 'success' | 'error'
    manual: false,
    visible: false,
    pct: 0,
    activeStage: null,
    stageLabel: 'Ready',
    detail: '',
    error: null,
    startedAt: null,
    finishedAt: null,
    durationMs: null,
    remainingAfter: 0,
    completedStages: [],
    stages: SYNC_STAGES
});

window._syncUIState = initialUIState();
let _activeSyncPromise = null;
let _cachedOfflineQueueCount = 0;

const refreshOfflineQueueCountCache = async () => {
    try {
        if (typeof getOfflineQueueCount === 'function') {
            _cachedOfflineQueueCount = await getOfflineQueueCount();
        }
    } catch (_) {}
    return _cachedOfflineQueueCount;
};

const readLocalStorageQueueCount = () => {
    try {
        const raw = localStorage.getItem('sri_nathi_offline_queue');
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed.length : 0;
    } catch (_) {
        return 0;
    }
};

const emitSyncState = (patch = {}) => {
    window._syncUIState = {
        ...window._syncUIState,
        ...patch
    };
    try {
        window.dispatchEvent(new CustomEvent('sri-nathi:sync-progress', {
            detail: { ...window._syncUIState }
        }));
    } catch (_) {}
};

const canonicalize = (val) => {
    if (val === null || typeof val !== 'object') return val;
    if (Array.isArray(val)) return val.map(canonicalize);
    const sorted = {};
    for (const k of Object.keys(val).sort()) {
        sorted[k] = canonicalize(val[k]);
    }
    return sorted;
};

const stableStringify = (val) => {
    try {
        return JSON.stringify(canonicalize(val));
    } catch (_) {
        return String(val);
    }
};

const recordIdentityKey = (item) => {
    if (!item || typeof item !== 'object') return String(item);
    if (item.id !== undefined && item.id !== null && item.id !== '') return `id:${item.id}`;
    if (item.code !== undefined && item.code !== null && item.code !== '') return `code:${item.code}`;
    if (item.key !== undefined && item.key !== null && item.key !== '') return `key:${item.key}`;
    return `hash:${stableStringify(item)}`;
};

export const formatRelativeSyncTime = (ts) => {
    if (!ts) return 'Not synced yet';
    const diffSec = Math.max(0, Math.floor((Date.now() - Number(ts)) / 1000));
    if (diffSec < 10) return 'Just now';
    if (diffSec < 60) return `${diffSec}s ago`;
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin} min${diffMin === 1 ? '' : 's'} ago`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `${diffHr} hr${diffHr === 1 ? '' : 's'} ago`;
    const diffDay = Math.floor(diffHr / 24);
    return `${diffDay} day${diffDay === 1 ? '' : 's'} ago`;
};
window.formatRelativeSyncTime = formatRelativeSyncTime;

window.fetchAuditLogs = async () => {
    try {
        const token = localStorage.getItem('sri_nathi_jwt_token') || sessionStorage.getItem('sri_nathi_session_token');
        const headers = token ? { 'Authorization': `Bearer ${token}` } : {};
        const res = await fetch(`${API_BASE}/api/audit_logs`, { headers });
        const data = await res.json();
        window.auditLogs = Array.isArray(data) ? data : (data.logs || []);
    } catch (e) { console.error("Audit logs fetch error", e); }
};

window.fetchRbacData = async () => {
    try {
        const token = localStorage.getItem('sri_nathi_jwt_token') || sessionStorage.getItem('sri_nathi_session_token');
        const headers = token ? { 'Authorization': `Bearer ${token}` } : {};
        const [rolesRes, bindingsRes] = await Promise.all([
            fetch(`${API_BASE}/api/rbac/roles`, { headers }),
            fetch(`${API_BASE}/api/rbac/bindings`, { headers })
        ]);
        const rolesData = await rolesRes.json();
        const bindingsData = await bindingsRes.json();
        window.rbacData.roles = rolesData.roles || [];
        window.rbacData.bindings = bindingsData.bindings || [];
    } catch (e) { console.error("RBAC fetch error", e); }
};

window.fetchSystemStatus = async () => {
    try {
        const token = localStorage.getItem('sri_nathi_jwt_token') || sessionStorage.getItem('sri_nathi_session_token');
        const headers = token ? { 'Authorization': `Bearer ${token}` } : {};
        const res = await fetch(`${API_BASE}/api/system/status`, { headers });
        const data = await res.json();
        if (data.storage) window.systemStatus = data;
    } catch (e) { console.error("Status fetch error", e); }
};

// Structured REAL pending breakdown across local cache vs LAST_SYNC_STATE + offline queue
export const getSyncBreakdown = () => {
    const db = getDB() || {};
    const items = [];
    let localDiffTotal = 0;

    for (const key of Object.keys(db)) {
        if (READ_ONLY_COLLECTIONS.has(key)) continue;
        const current = db[key];
        if (!Array.isArray(current)) continue;
        if (!Object.prototype.hasOwnProperty.call(LAST_SYNC_STATE, key)) continue;
        const synced = Array.isArray(LAST_SYNC_STATE[key]) ? LAST_SYNC_STATE[key] : [];

        const prevMap = new Map(synced.map(s => [recordIdentityKey(s), s]));
        const currMap = new Map(current.map(c => [recordIdentityKey(c), c]));

        let keyDiff = 0;
        for (const [id, currItem] of currMap.entries()) {
            const prevItem = prevMap.get(id);
            if (!prevItem || stableStringify(prevItem) !== stableStringify(currItem)) {
                keyDiff++;
            }
        }
        for (const id of prevMap.keys()) {
            if (!currMap.has(id)) {
                keyDiff++;
            }
        }

        if (keyDiff > 0) {
            localDiffTotal += keyDiff;
            items.push({
                key,
                label: DATASET_LABELS[key] || key.replace(/_/g, ' ').replace(/\b\w/g, m => m.toUpperCase()),
                count: keyDiff,
                source: 'local'
            });
        }
    }

    const offlineQueueCount = Math.max(_cachedOfflineQueueCount, readLocalStorageQueueCount());
    if (offlineQueueCount > 0) {
        items.push({
            key: 'offline_queue',
            label: DATASET_LABELS.offline_queue,
            count: offlineQueueCount,
            source: 'queue'
        });
    }

    items.sort((a, b) => b.count - a.count);

    return {
        total: localDiffTotal + offlineQueueCount,
        localDiffTotal,
        offlineQueueCount,
        lastSyncAt: window.lastSyncTimestamp,
        lastSyncRelative: formatRelativeSyncTime(window.lastSyncTimestamp),
        items
    };
};
window.getSyncBreakdown = getSyncBreakdown;

window.getUnsyncedCount = () => {
    return getSyncBreakdown().total;
};

// Full staged 2-way sync: PREPARE → PUSH → FLUSH → PULL DB (per table) → PULL META
export const syncBackend = async (options = {}) => {
    const manual = options && typeof options === 'object' && options.manual === false ? false : true;

    if (_activeSyncPromise) {
        if (manual) {
            emitSyncState({ manual: true, visible: true });
        }
        return _activeSyncPromise;
    }

    const run = async () => {
        const startedAt = Date.now();
        const completed = [];
        let currentStage = 'prepare';

        const setStage = (stageId, pct, label, detail = '') => {
            if (currentStage && currentStage !== stageId && !completed.includes(currentStage)) {
                completed.push(currentStage);
            }
            currentStage = stageId;
            emitSyncState({
                status: 'syncing',
                manual,
                visible: manual,
                pct: Math.max(0, Math.min(100, Math.round(pct))),
                activeStage: stageId,
                stageLabel: label,
                detail,
                error: null,
                startedAt,
                finishedAt: null,
                durationMs: null,
                completedStages: [...completed],
                stages: SYNC_STAGES
            });
        };

        try {
            // Stage 1: Prepare & snapshot pending breakdown
            setStage('prepare', 6, 'Checking pending changes…', 'Scanning local cache & offline queue');
            await refreshOfflineQueueCountCache();
            const preBreakdown = getSyncBreakdown();
            const preDetail = preBreakdown.total > 0
                ? `${preBreakdown.total} pending record${preBreakdown.total === 1 ? '' : 's'} detected`
                : 'No pending local edits';
            emitSyncState({ detail: preDetail });

            // Stage 2: Push local diffs to PostgreSQL
            setStage('push', 18, 'Pushing local changes…', preDetail);
            const db = getDB();
            await saveDB(db);
            emitSyncState({ pct: 28 });

            // Stage 3: Replay IndexedDB offline queue
            setStage('flush', 34, 'Replaying offline queue…', 'Flushing queued mutations');
            if (typeof flushOfflineQueue === 'function') {
                await flushOfflineQueue();
            }
            await refreshOfflineQueueCountCache();
            emitSyncState({ pct: 42 });

            // Stage 4: Refresh core + currently loaded lazy tables in parallel
            setStage('pull_db', 44, 'Syncing PostgreSQL tables…', 'Refreshing active datasets');
            if (typeof window.fetchDatabaseState === 'function') {
                const loaded = typeof window.getLoadedCollectionKeys === 'function' ? window.getLoadedCollectionKeys() : [];
                await window.fetchDatabaseState((key, index, total) => {
                    const ratio = total > 0 ? Math.min(1, index / total) : 1;
                    const pct = 44 + ratio * 34; // 44% -> 78%
                    const label = DATASET_LABELS[key] || key.replace(/_/g, ' ');
                    emitSyncState({
                        pct: Math.round(pct),
                        stageLabel: 'Syncing PostgreSQL tables…',
                        detail: `${label} (${Math.min(index, total)}/${total})`
                    });
                }, { force: true, keys: loaded.length ? loaded : null });
            }

            // Stage 5: Pull supplementary IT metadata
            setStage('pull_meta', 82, 'Refreshing audit, status & groups…', 'Audit logs');
            await window.fetchAuditLogs();
            emitSyncState({ pct: 90, detail: 'System health status' });
            await window.fetchSystemStatus();
            if (typeof window.fetchBusinessGroupsList === 'function') {
                emitSyncState({ pct: 95, detail: 'Business groups directory' });
                await window.fetchBusinessGroupsList(true);
            }

            // Persist timestamp & finalize
            await refreshOfflineQueueCountCache();
            const finishedAt = Date.now();
            window.lastSyncTimestamp = finishedAt;
            try {
                localStorage.setItem(LAST_SYNC_STORAGE_KEY, String(finishedAt));
            } catch (_) {}

            const remaining = getSyncBreakdown().total;
            if (!completed.includes(currentStage)) completed.push(currentStage);

            emitSyncState({
                status: 'success',
                manual,
                visible: manual,
                pct: 100,
                activeStage: 'done',
                stageLabel: 'All systems synchronized',
                detail: remaining === 0
                    ? '0 pending records · local cache matches PostgreSQL'
                    : `${remaining} pending record${remaining === 1 ? '' : 's'} remaining`,
                error: null,
                finishedAt,
                durationMs: finishedAt - startedAt,
                remainingAfter: remaining,
                completedStages: [...completed]
            });

            if (window.renderTabContentDOM) window.renderTabContentDOM();
            if (window.updateShellTelemetry) window.updateShellTelemetry();

            // Return button/widget smoothly to idle after showing success animation
            setTimeout(() => {
                if (window._syncUIState.status === 'success' && window._syncUIState.finishedAt === finishedAt) {
                    emitSyncState({ status: 'idle', visible: false, activeStage: null });
                }
            }, manual ? 3200 : 1200);
        } catch (err) {
            const finishedAt = Date.now();
            const errMsg = err?.message || 'Synchronization failed';
            console.error('[Sync] Failed:', err);
            emitSyncState({
                status: 'error',
                manual: true,
                visible: true,
                activeStage: currentStage,
                stageLabel: 'Sync interrupted',
                detail: errMsg,
                error: errMsg,
                finishedAt,
                durationMs: finishedAt - startedAt
            });
            if (window.updateShellTelemetry) window.updateShellTelemetry();
        } finally {
            _activeSyncPromise = null;
        }
    };

    _activeSyncPromise = run();
    return _activeSyncPromise;
};
window.syncBackend = syncBackend;

export const dismissSyncToast = () => {
    emitSyncState({ visible: false });
};
window.dismissSyncToast = dismissSyncToast;

export const initSync = async () => {
    // One-time wipe of old offline fake records to ensure we show true values
    if (!localStorage.getItem('wiped_fake_records_v5')) {
        console.log("Wiping fake offline records deeply...");
        await new Promise((resolve) => {
            const req = indexedDB.open('SriNathiOfflineDB', 1);
            req.onsuccess = (e) => {
                try {
                    const db = e.target.result;
                    if (db.objectStoreNames.contains('offline_queue')) {
                        const tx = db.transaction('offline_queue', 'readwrite');
                        tx.objectStore('offline_queue').clear();
                        tx.oncomplete = () => { db.close(); resolve(); };
                        tx.onerror = () => { db.close(); resolve(); };
                    } else {
                        db.close(); resolve();
                    }
                } catch (err) { resolve(); }
            };
            req.onerror = () => resolve();
        });

        if (window.resetAppCache) {
            await window.resetAppCache();
        }
        localStorage.setItem('wiped_fake_records_v5', '1');
    }

    await refreshOfflineQueueCountCache();
    setInterval(() => window.syncBackend({ manual: false }), 180000); // Silent 3-minute auto-sync
    window.addEventListener('beforeunload', () => {
        const db = window.getDB ? window.getDB() : {};
        if (window.saveDB) window.saveDB(db);
        navigator.sendBeacon(`/api/audit_logs`, JSON.stringify({ action: 'LOGOUT', details: 'User closed Business Console session' }));
    });
    setTimeout(() => window.syncBackend({ manual: false }), 1000);
};
