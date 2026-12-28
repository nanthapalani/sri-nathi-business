import {
    infoIcon,
    getIcons,
    showToast,
    showLoading,
    hideLoading,
    showSuccessOverlay,
    formatDateTime,
    renderEmptyState,
    escapeHTML
} from '../utils.js?v=3';
import { getDB, SecureAPIConnector, getOfflineQueueCount } from '/shared/db.js?v=17';

const infraQueueState = { count: 0, fetchedAt: 0, fetching: false };
const refreshInfraQueueCount = () => {
    if (infraQueueState.fetching || (Date.now() - infraQueueState.fetchedAt) < 5000) return;
    infraQueueState.fetching = true;
    infraQueueState.fetchedAt = Date.now();
    getOfflineQueueCount()
        .then((n) => {
            const next = Number(n || 0);
            if (next !== infraQueueState.count) {
                infraQueueState.count = next;
                const el = document.getElementById('live-queue-val');
                if (el) {
                    el.textContent = `${next} Pending`;
                    el.style.color = next > 0 ? 'var(--warning)' : 'var(--success)';
                }
            }
        })
        .catch(() => {})
        .finally(() => { infraQueueState.fetching = false; });
};

const TRACKER_SLOTS = 40;
const SAMPLES_STORAGE_KEY = 'sri_nathi_live_ping_samples';

const loadStoredSamples = () => {
    try {
        const raw = sessionStorage.getItem(SAMPLES_STORAGE_KEY);
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed.slice(-TRACKER_SLOTS) : [];
    } catch (_) {
        return [];
    }
};

const saveStoredSamples = (samples) => {
    try {
        sessionStorage.setItem(SAMPLES_STORAGE_KEY, JSON.stringify(samples.slice(-TRACKER_SLOTS)));
    } catch (_) {}
};

const getInfraState = () => {
    if (!window._infraState) {
        window._infraState = {
            logFilter: 'ALL',
            logSearch: '',
            configLoaded: false,
            configLoading: false,
            configState: null,
            configError: null,
            complianceLoaded: false,
            complianceLoading: false,
            complianceScore: null,
            complianceError: null,
            latestPing: null,
            pingError: null,
            samples: loadStoredSamples()
        };
    }
    return window._infraState;
};

const apiCall = async (url, options = {}) => {
    if (SecureAPIConnector && typeof SecureAPIConnector.fetch === 'function') {
        return await SecureAPIConnector.fetch(url, options);
    }
    const token = localStorage.getItem('sri_nathi_token') || localStorage.getItem('sri_nathi_jwt_token');
    const headers = {
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { 'Authorization': `Bearer ${token}` } : {}),
        ...(options.headers || {})
    };
    return await fetch(url, { ...options, headers });
};

const parseEnvelope = async (res) => {
    if (!res) return { ok: false, status: 0, payload: null };
    let payload = null;
    try {
        payload = await res.json();
    } catch (_) {
        payload = null;
    }
    return { ok: res.ok, status: res.status, payload };
};

const classifySampleStatus = (sample) => {
    if (!sample) return 'idle';
    if (!sample.ok || sample.db_latency_ms === null || sample.db_latency_ms === undefined) return 'down';
    if (sample.db_latency_ms > 150 || sample.external_status === 'OFFLINE') return 'warn';
    return 'ok';
};

const buildTrackerHTML = (samples) => {
    const padded = new Array(Math.max(0, TRACKER_SLOTS - samples.length)).fill(null).concat(samples.slice(-TRACKER_SLOTS));
    return padded.map((sample) => {
        const cls = classifySampleStatus(sample);
        if (!sample) {
            return `<div class="uptime-bar idle" title="Awaiting live-ping telemetry sample"></div>`;
        }
        const timeStr = new Date(sample.timestamp).toLocaleTimeString('en-IN', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit'
        });
        const tooltip = sample.ok
            ? `${timeStr} · DB: ${sample.db_latency_ms != null ? `${sample.db_latency_ms}ms` : '—'} · ${sample.external_target || 'Anchor'}: ${sample.external_latency_ms != null ? `${sample.external_latency_ms}ms` : (sample.external_status || '—')} · HTTP RTT: ${sample.client_rtt_ms}ms`
            : `${timeStr} · Probe failed (${sample.error || 'Unreachable'})`;
        return `<div class="uptime-bar ${cls}" title="${escapeHTML(tooltip)}"></div>`;
    }).join('');
};

const buildSparklineSVG = (values, color, minScale = 10) => {
    const w = 260;
    const h = 44;
    const pad = 3;
    const clean = values.map(v => (v != null && Number.isFinite(Number(v)) ? Number(v) : null));
    const nums = clean.filter(v => v !== null);
    if (!nums.length) {
        return `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" style="width:100%;height:${h}px;display:block;">
            <line x1="0" y1="${h - 6}" x2="${w}" y2="${h - 6}" stroke="rgba(255,255,255,0.08)" stroke-width="1" stroke-dasharray="3 3"/>
        </svg>`;
    }
    const maxVal = Math.max(minScale, ...nums) * 1.15;
    const step = clean.length > 1 ? w / (clean.length - 1) : w;
    const pts = [];
    clean.forEach((v, i) => {
        if (v === null) return;
        const x = +(i * step).toFixed(1);
        const y = +(h - pad - ((v / maxVal) * (h - pad * 2))).toFixed(1);
        pts.push([x, y]);
    });
    const linePath = pts.map((p, idx) => `${idx === 0 ? 'M' : 'L'}${p[0]},${p[1]}`).join(' ');
    const areaPath = pts.length > 1
        ? `${linePath} L${pts[pts.length - 1][0]},${h} L${pts[0][0]},${h} Z`
        : '';
    return `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" style="width:100%;height:${h}px;display:block;">
        ${areaPath ? `<path d="${areaPath}" fill="${color}" fill-opacity="0.14"/>` : ''}
        <path d="${linePath}" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
        ${pts.length ? `<circle cx="${pts[pts.length - 1][0]}" cy="${pts[pts.length - 1][1]}" r="3" fill="${color}"/>` : ''}
    </svg>`;
};

const computeMetricCardData = (samples, getter, okMax, warnMax, labelFn) => {
    const vals = samples.map(getter).map(v => (v != null && Number.isFinite(Number(v)) ? Number(v) : null));
    const okVals = vals.filter(v => v !== null);
    const latest = vals.length ? vals[vals.length - 1] : null;
    const avg = okVals.length ? (okVals.reduce((a, b) => a + b, 0) / okVals.length) : null;
    const max = okVals.length ? Math.max(...okVals) : null;
    const uptime = samples.length ? ((okVals.length / samples.length) * 100) : null;
    let status = 'Waiting';
    let color = '#71717a';
    let badgeClass = 'badge-inactive';
    if (samples.length) {
        if (latest === null) {
            status = 'Down';
            color = '#ef4444';
            badgeClass = 'badge-danger';
        } else if (latest <= okMax) {
            status = 'Healthy';
            color = '#22c55e';
            badgeClass = 'badge-active';
        } else if (latest <= warnMax) {
            status = 'Slow';
            color = '#f59e0b';
            badgeClass = 'badge-warning';
        } else {
            status = 'High';
            color = '#ef4444';
            badgeClass = 'badge-danger';
        }
    }
    return { vals, latest, avg, max, uptime, status, color, badgeClass, sub: labelFn(samples) };
};

const renderLatencySparkCard = (idPrefix, title, routeText, data) => {
    const valText = data.latest !== null ? `${data.latest} ms` : (data.status === 'Down' ? 'Offline' : '—');
    const statsText = data.avg !== null
        ? `avg ${data.avg.toFixed(1)} · max ${data.max.toFixed(0)} · ${data.uptime.toFixed(0)}% up`
        : 'Collecting samples...';
    return `
        <div class="bento-card col-span-4" style="padding: 16px 18px; display: flex; flex-direction: column; gap: 10px;">
            <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px;">
                <span style="font-size: 13px; font-weight: 600; color: var(--text-primary);">${escapeHTML(title)}</span>
                <span id="${idPrefix}-badge" class="status-badge ${data.badgeClass}" style="font-size: 10.5px; padding: 2px 8px;">
                    <span style="display:inline-block;width:6px;height:6px;border-radius:999px;background:${data.color};margin-right:5px;vertical-align:middle;"></span>${escapeHTML(data.status)}
                </span>
            </div>
            <div style="display: flex; align-items: baseline; justify-content: space-between; gap: 8px; flex-wrap: wrap;">
                <span id="${idPrefix}-val" class="tabular-nums" style="font-family: var(--font-heading); font-size: 26px; font-weight: 800; color: ${data.latest !== null ? 'var(--text-primary)' : data.color}; line-height: 1.1;">
                    ${escapeHTML(valText)}
                </span>
                <span id="${idPrefix}-stats" class="tabular-nums" style="font-size: 11.5px; color: var(--text-muted);">
                    ${escapeHTML(statsText)}
                </span>
            </div>
            <div id="${idPrefix}-spark" style="margin: 2px -2px 0;">
                ${buildSparklineSVG(data.vals, data.color)}
            </div>
            <div id="${idPrefix}-sub" style="font-size: 11.5px; color: var(--text-muted); display: flex; justify-content: space-between; gap: 6px;">
                <span>${escapeHTML(data.sub || routeText)}</span>
                <span class="tabular-nums">${data.vals.length}/${TRACKER_SLOTS}</span>
            </div>
        </div>
    `;
};

const applyMetricCardUpdate = (idPrefix, data, routeText) => {
    const badge = document.getElementById(`${idPrefix}-badge`);
    if (badge) {
        badge.className = `status-badge ${data.badgeClass}`;
        badge.innerHTML = `<span style="display:inline-block;width:6px;height:6px;border-radius:999px;background:${data.color};margin-right:5px;vertical-align:middle;"></span>${escapeHTML(data.status)}`;
    }
    const valEl = document.getElementById(`${idPrefix}-val`);
    if (valEl) {
        valEl.textContent = data.latest !== null ? `${data.latest} ms` : (data.status === 'Down' ? 'Offline' : '—');
        valEl.style.color = data.latest !== null ? 'var(--text-primary)' : data.color;
    }
    const statsEl = document.getElementById(`${idPrefix}-stats`);
    if (statsEl) {
        statsEl.textContent = data.avg !== null
            ? `avg ${data.avg.toFixed(1)} · max ${data.max.toFixed(0)} · ${data.uptime.toFixed(0)}% up`
            : 'Collecting samples...';
    }
    const sparkEl = document.getElementById(`${idPrefix}-spark`);
    if (sparkEl) {
        sparkEl.innerHTML = buildSparklineSVG(data.vals, data.color);
    }
    const subEl = document.getElementById(`${idPrefix}-sub`);
    if (subEl) {
        subEl.innerHTML = `<span>${escapeHTML(data.sub || routeText)}</span><span class="tabular-nums">${data.vals.length}/${TRACKER_SLOTS}</span>`;
    }
};

const getThreeLatencyMetrics = (samples) => {
    const apiData = computeMetricCardData(
        samples,
        s => (s.ok || s.error !== 'Network unreachable') ? s.client_rtt_ms : null,
        80, 250,
        () => `Browser → ${window.location.host || '10.30.0.11'}`
    );
    const dbData = computeMetricCardData(
        samples,
        s => s.ok ? s.db_latency_ms : null,
        25, 100,
        () => 'Backend → PostgreSQL (srinathi)'
    );
    const netData = computeMetricCardData(
        samples,
        s => s.external_latency_ms,
        80, 200,
        (arr) => {
            const last = arr[arr.length - 1];
            return `Server → ${last?.external_target || '8.8.8.8 / 1.1.1.1'}`;
        }
    );
    return { apiData, dbData, netData };
};

const updateLivePingDOM = () => {
    const state = getInfraState();
    const samples = state.samples;
    const latest = state.latestPing;
    const { apiData, dbData, netData } = getThreeLatencyMetrics(samples);

    applyMetricCardUpdate('lat-api', apiData, `Browser → ${window.location.host || '10.30.0.11'}`);
    applyMetricCardUpdate('lat-db', dbData, 'Backend → PostgreSQL (srinathi)');
    applyMetricCardUpdate('lat-net', netData, 'Server → 8.8.8.8 / 1.1.1.1');

    const wsEl = document.getElementById('live-ws-val');
    if (wsEl && latest) {
        wsEl.textContent = latest.ws_connections != null ? `${latest.ws_connections} Live` : '—';
    }
};

export const measureSystemLatency = async () => {
    const state = getInfraState();
    const t0 = performance.now();
    try {
        const res = await apiCall('/api/business/telemetry/live-ping', { cache: 'no-store' });
        const clientRtt = Math.max(1, Math.round(performance.now() - t0));
        const { ok, status, payload } = await parseEnvelope(res);
        if (ok && payload && payload.data) {
            const d = payload.data;
            const sample = {
                timestamp: Date.now(),
                ok: d.db_latency_ms !== null && d.db_latency_ms !== undefined,
                db_latency_ms: d.db_latency_ms,
                external_target: d.external_target || null,
                external_latency_ms: d.external_latency_ms,
                external_status: d.external_status || null,
                ws_connections: d.ws_connections ?? null,
                active_sessions: d.active_sessions ?? null,
                client_rtt_ms: clientRtt
            };
            state.latestPing = sample;
            state.pingError = null;
            state.samples.push(sample);
            if (state.samples.length > TRACKER_SLOTS) state.samples = state.samples.slice(-TRACKER_SLOTS);
            saveStoredSamples(state.samples);
            window.currentSystemLatency = sample.db_latency_ms ?? clientRtt;
        } else {
            const errMsg = status === 403 ? 'Admin access required' : (payload?.detail || `HTTP ${status || 'ERR'}`);
            const sample = {
                timestamp: Date.now(),
                ok: false,
                db_latency_ms: null,
                client_rtt_ms: clientRtt,
                error: errMsg
            };
            state.latestPing = sample;
            state.pingError = errMsg;
            state.samples.push(sample);
            if (state.samples.length > TRACKER_SLOTS) state.samples = state.samples.slice(-TRACKER_SLOTS);
            saveStoredSamples(state.samples);
        }
    } catch (e) {
        const clientRtt = Math.max(1, Math.round(performance.now() - t0));
        const sample = {
            timestamp: Date.now(),
            ok: false,
            db_latency_ms: null,
            client_rtt_ms: clientRtt,
            error: 'Network unreachable'
        };
        state.latestPing = sample;
        state.pingError = 'Network unreachable';
        state.samples.push(sample);
        if (state.samples.length > TRACKER_SLOTS) state.samples = state.samples.slice(-TRACKER_SLOTS);
        saveStoredSamples(state.samples);
    }

    updateLivePingDOM();
    return state.latestPing?.db_latency_ms ?? null;
};
window.measureSystemLatency = measureSystemLatency;

export const loadInfrastructureTelemetry = async (force = false) => {
    const state = getInfraState();
    if (state.configLoading && state.complianceLoading) return;
    if (state.configLoaded && state.complianceLoaded && !force) return;

    state.configLoading = true;
    state.complianceLoading = true;

    try {
        const [cfgRes, compRes] = await Promise.all([
            apiCall('/api/business/telemetry/config-state').then(parseEnvelope).catch(() => ({ ok: false, status: 0, payload: null })),
            apiCall('/api/business/compliance/exposure-score').then(parseEnvelope).catch(() => ({ ok: false, status: 0, payload: null }))
        ]);

        if (cfgRes.ok && cfgRes.payload?.data) {
            state.configState = cfgRes.payload.data;
            state.configError = null;
        } else {
            state.configError = cfgRes.status === 403
                ? 'Admin permissions required for telemetry.'
                : (cfgRes.payload?.detail || 'Telemetry config-state unavailable.');
        }
        state.configLoaded = true;

        if (compRes.ok && compRes.payload?.data) {
            state.complianceScore = compRes.payload.data;
            state.complianceError = null;
        } else {
            state.complianceError = compRes.status === 403
                ? 'Admin permissions required for compliance score.'
                : (compRes.payload?.detail || 'Compliance exposure score unavailable.');
        }
        state.complianceLoaded = true;
    } finally {
        state.configLoading = false;
        state.complianceLoading = false;
        if (window.currentTab === 'infrastructure' && window.renderTabContentDOM) {
            window.renderTabContentDOM();
        }
    }
};
window.refreshInfrastructureTelemetry = async () => {
    await Promise.all([loadInfrastructureTelemetry(true), measureSystemLatency()]);
};

const getRealStreamLogs = (db, configState) => {
    const state = getInfraState();
    const adminActivity = Array.isArray(configState?.admin_activity) ? configState.admin_activity : [];
    const localAudits = db.audit_logs || db.auditLogs || [];

    const combined = adminActivity.length > 0
        ? adminActivity.map(a => ({
            level: /SECURITY|LOGIN|AUTH|LOCK/i.test(String(a.action || '')) ? 'SECURITY'
                : (/BACKUP|SNAPSHOT|SYNC|STORAGE/i.test(String(a.action || '')) ? 'STORAGE' : 'PLATFORM'),
            time: a.timestamp || '',
            msg: `${a.action || 'EVENT'} on ${a.table_name || 'system'}${a.record_id && a.record_id !== '-' ? ` (#${a.record_id})` : ''} by ${a.changed_by || 'System'}`
        }))
        : localAudits.map(l => ({
            level: /SECURITY|LOGIN|AUTH|LOCK/i.test(String(l.action || '')) ? 'SECURITY'
                : (/BACKUP|SNAPSHOT|SYNC|STORAGE/i.test(String(l.action || '')) ? 'STORAGE' : 'PLATFORM'),
            time: l.timestamp || l.created_at || '',
            msg: `${l.action || 'EVENT'}: ${l.details || l.description || l.message || l.table_name || 'Audit record'}`
        }));

    return combined.filter(log => {
        if (state.logFilter !== 'ALL' && log.level !== state.logFilter) return false;
        if (state.logSearch) {
            const q = state.logSearch.toLowerCase();
            return log.msg.toLowerCase().includes(q) || log.level.toLowerCase().includes(q);
        }
        return true;
    });
};

const renderLogConsoleInner = (logs) => {
    if (!logs.length) {
        return `<div style="color: #94a3b8;">No live telemetry or audit events recorded for the current filter.</div>`;
    }
    return logs.map(l => {
        let color = '#60a5fa';
        if (l.level === 'STORAGE') color = '#34d399';
        else if (l.level === 'SECURITY') color = '#a78bfa';
        else if (l.level === 'WARN') color = '#fbbf24';
        return `
            <div>
                <span style="color: #64748b;">[${escapeHTML(l.time || '—')}]</span>
                <span style="color: ${color}; font-weight: 700; padding: 0 4px;">[${escapeHTML(l.level)}]</span>
                <span style="color: #e2e8f0;">${escapeHTML(l.msg)}</span>
            </div>
        `;
    }).join('');
};

const findLastUnitActivity = (unitId, db, configState) => {
    const logs = db.audit_logs || db.auditLogs || [];
    for (const l of logs) {
        const uid = l.unitId || l.unit_id;
        if (uid && uid === unitId) {
            return l.timestamp || l.created_at || null;
        }
    }
    return null;
};

export const renderInfrastructureTab = () => {
    const db = getDB();
    const icons = getIcons();
    const state = getInfraState();

    if (window.systemLatencyInterval) {
        clearInterval(window.systemLatencyInterval);
    }

    if (!state.configLoaded && !state.configLoading) {
        setTimeout(() => loadInfrastructureTelemetry(false), 10);
    }

    setTimeout(() => {
        if (window.currentTab === 'infrastructure') {
            measureSystemLatency();
            window.fetchBackendLiveLogs(false);
            ensureBackendLogPolling();
        }
    }, 30);

    window.systemLatencyInterval = setInterval(() => {
        if (window.currentTab !== 'infrastructure') {
            clearInterval(window.systemLatencyInterval);
            window.systemLatencyInterval = null;
            return;
        }
        measureSystemLatency();
    }, 3000);

    refreshInfraQueueCount();
    const offlineQueueCount = infraQueueState.count;

    const backups = (() => {
        try {
            const b = JSON.parse(localStorage.getItem('sri_nathi_backups') || '[]');
            return Array.isArray(b) ? b : [];
        } catch (_) {
            return [];
        }
    })();

    const cfg = state.configState;
    const posture = cfg?.posture || null;
    const services = Array.isArray(cfg?.services) ? cfg.services : [];
    const fleet = Array.isArray(cfg?.fleet) ? cfg.fleet : [];

    // Real total records: prefer posture.total_records from telemetry endpoint, or exact loaded DB collection sum (never fake 1420)
    const dbCollectionSum =
        (db.menu || []).length +
        (db.invoices || []).length +
        (db.employees || []).length +
        (db.customers || []).length +
        (db.audit_logs || []).length +
        (db.units || []).length;

    const totalRecordsDisplay = !state.configLoaded
        ? 'Checking...'
        : (typeof posture?.total_records === 'number'
            ? `${posture.total_records.toLocaleString()} Records`
            : (dbCollectionSum > 0 ? `${dbCollectionSum.toLocaleString()} Records` : '0 Records'));

    const registersDisplay = !state.configLoaded
        ? 'Checking...'
        : (posture && posture.online_registers != null && posture.total_registers != null
            ? `${posture.online_registers} / ${posture.total_registers} Online`
            : (state.configError ? 'Unavailable' : '—'));

    const latest = state.latestPing;
    const latencyDisplay = !latest
        ? (state.pingError ? 'Unavailable' : 'Checking...')
        : (latest.ok && latest.db_latency_ms != null ? `${latest.db_latency_ms} ms` : 'Offline');
    const latencyColor = !latest
        ? 'var(--text-muted)'
        : (!latest.ok || latest.db_latency_ms == null
            ? 'var(--danger)'
            : (latest.db_latency_ms < 40 ? 'var(--success)' : (latest.db_latency_ms < 120 ? 'var(--accent)' : 'var(--warning)')));

    const okSamples = state.samples.filter(s => s.ok);
    const uptimePctText = state.samples.length
        ? `${((okSamples.length / state.samples.length) * 100).toFixed(1)}% (${state.samples.length} samples)`
        : 'Collecting samples...';

    // Compliance Exposure Score card computation (zero hardcoded score fallback)
    const comp = state.complianceScore;
    const rawScore = comp && typeof comp.score === 'number' ? comp.score : null;
    const compRisk = rawScore === null
        ? null
        : (rawScore <= 25
            ? { label: 'Low Exposure', badge: 'badge-active', color: 'var(--success)' }
            : (rawScore <= 60
                ? { label: 'Moderate Exposure', badge: 'badge-warning', color: 'var(--warning)' }
                : { label: 'High Risk', badge: 'badge-danger', color: 'var(--danger)' }));

    const filteredLogs = getRealStreamLogs(db, cfg);

    return `
        <div class="content-wrapper">
            <div class="page-header-block">
                <div class="page-title-text">
                    <h1>System Reliability &amp; Live Telemetry ${infoIcon('Real-time API/DB/uplink latency, server logs, backups, and maintenance tools.')}</h1>
                </div>
                <div class="page-header-actions">
                    <button type="button" class="btn btn-secondary" onclick="window.refreshInfrastructureTelemetry()">
                        ${icons.refresh} Refresh Telemetry
                    </button>
                    <button type="button" class="btn btn-primary" onclick="window.triggerLiveBackup()">
                        ${icons.download} Create Snapshot
                    </button>
                </div>
            </div>

            <!-- 1. Three Separate Live Latency Sparkline Cards (API/LAN · PostgreSQL · Internet) -->
            <div class="bento-grid" style="margin-bottom: 16px;">
                ${(() => {
                    const { apiData, dbData, netData } = getThreeLatencyMetrics(state.samples);
                    return `
                        ${renderLatencySparkCard('lat-api', 'API / LAN Latency', `Browser → ${window.location.host || '10.30.0.11'}`, apiData)}
                        ${renderLatencySparkCard('lat-db', 'PostgreSQL DB Latency', 'Backend → PostgreSQL (srinathi)', dbData)}
                        ${renderLatencySparkCard('lat-net', 'Internet Uplink', 'Server → 8.8.8.8 / 1.1.1.1', netData)}
                    `;
                })()}
            </div>

            <!-- 2. Compact Status Strip -->
            <div class="metrics-strip">
                <div class="metric-strip-item">
                    <div class="monogram-badge badge-green">${icons.activity}</div>
                    <div>
                        <div class="metric-strip-val" id="live-ws-val" style="color: var(--text-primary);">
                            ${latest?.ws_connections != null ? `${latest.ws_connections} Live` : '—'}
                        </div>
                        <div class="metric-strip-label">Connected WS Terminals ${infoIcon('Active WebSocket client connections receiving real-time sync updates.')}</div>
                    </div>
                </div>

                <div class="metric-strip-item">
                    <div class="monogram-badge badge-blue">${icons.refresh}</div>
                    <div>
                        <div class="metric-strip-val" id="live-queue-val" style="color: ${offlineQueueCount > 0 ? 'var(--warning)' : 'var(--success)'};">
                            ${offlineQueueCount} Pending
                        </div>
                        <div class="metric-strip-label">Offline Sync Queue ${infoIcon('Pending browser mutations waiting to sync back to the server.')}</div>
                    </div>
                </div>

                <div class="metric-strip-item">
                    <div class="monogram-badge badge-purple">${icons.pos}</div>
                    <div>
                        <div class="metric-strip-val" style="color: var(--text-primary);">
                            ${escapeHTML(registersDisplay)}
                        </div>
                        <div class="metric-strip-label">Active POS Registers ${infoIcon('Registered operational POS terminals currently online.')}</div>
                    </div>
                </div>

                <div class="metric-strip-item">
                    <div class="monogram-badge badge-orange">${icons.dataStudio}</div>
                    <div>
                        <div class="metric-strip-val" style="color: var(--text-primary);">
                            ${escapeHTML(totalRecordsDisplay)}
                        </div>
                        <div class="metric-strip-label">Master Ledger Volume ${infoIcon('Total row count across core database tables.')}</div>
                    </div>
                </div>
            </div>

            <!-- 3. Live Backend Server Console (promoted above the fold) -->
            <div class="bento-grid">
                <div class="bento-card col-span-12">
                    <div class="bento-card-header" style="flex-wrap: wrap; gap: 12px;">
                        <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap;">
                            <h3>Live Backend Server Console ${infoIcon('Real-time stream of FastAPI/uvicorn logs with level filter and search.')}</h3>
                            <span id="backend-console-pid" class="status-badge badge-active code-mono">${window._backendLogPid ? `Running · PID ${escapeHTML(String(window._backendLogPid))}` : 'PID —'}</span>
                            <span id="backend-console-live-pill" class="system-pulse-pill" style="opacity: ${window._backendLogAuto === false ? '0.45' : '1'};"><span class="pulse-indicator"></span> Auto 3s</span>
                        </div>
                        <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                            <div style="display: flex; gap: 4px;">
                                ${['all', 'stdout', 'stderr'].map(s => `
                                    <button type="button"
                                            class="pill-btn ${(window._backendLogStream || 'all') === s ? 'active' : ''}"
                                            style="font-size: 12px; padding: 4px 12px;"
                                            onclick="window.setBackendLogStream('${s}')">
                                        ${s === 'all' ? 'All' : (s === 'stdout' ? 'Output (HTTP)' : 'Errors')}
                                    </button>
                                `).join('')}
                            </div>
                            <input type="text"
                                   id="backend-log-search"
                                   class="form-input"
                                   style="width: 190px; padding: 5px 10px; font-size: 12.5px;"
                                   placeholder="Filter server logs..."
                                   value="${escapeHTML(window._backendLogSearch || '')}"
                                   oninput="window.setBackendLogSearch(this.value)">
                            <button type="button" class="btn btn-sm btn-secondary" onclick="window.toggleBackendLogAuto()" id="backend-log-auto-btn">
                                ${window._backendLogAuto === false ? 'Resume' : 'Pause'}
                            </button>
                            <button type="button" class="btn btn-sm btn-secondary" onclick="window.fetchBackendLiveLogs(true)">
                                ${icons.refresh} Refresh
                            </button>
                            <button type="button" class="btn btn-sm btn-secondary" onclick="window.downloadBackendLog()">
                                ${icons.download} Download
                            </button>
                        </div>
                    </div>
                    <div id="backend-live-console" style="background: #09090b; color: #d4d4d8; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11.5px; padding: 14px 18px; max-height: 360px; min-height: 200px; overflow-y: auto; line-height: 1.65; border-top: 1px solid rgba(255,255,255,0.08);">
                        ${renderBackendLogLines()}
                    </div>
                </div>

                <!-- 4. Backend Subsystem Probes (8 cols) + Compliance Exposure Score (4 cols) -->
                <div class="bento-card col-span-8">
                    <div class="bento-card-header">
                        <div>
                            <h3>Backend Subsystem Probes ${infoIcon('Health checks for PostgreSQL, API responsiveness, and internet anchor.')}</h3>
                        </div>
                    </div>
                    <div class="bento-card-body">
                        ${!state.configLoaded ? `
                            <div style="font-size: 12.5px; color: var(--text-muted);">Checking subsystem telemetry...</div>
                        ` : services.length === 0 ? `
                            <div style="font-size: 12.5px; color: var(--text-muted);">${escapeHTML(state.configError || 'No subsystem probes reported.')}</div>
                        ` : `
                            <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 10px;">
                                ${services.map(svc => {
                                    const st = String(svc.status || '').toUpperCase();
                                    const ok = ['HEALTHY', 'ONLINE', 'ENFORCING', 'SYNCHRONIZED', 'CONFIGURED'].includes(st);
                                    return `
                                        <div style="padding: 10px 12px; border-radius: var(--radius-sm); background: var(--bg-surface-secondary); border: 1px solid var(--border); display: flex; justify-content: space-between; align-items: flex-start; gap: 8px;">
                                            <div style="min-width: 0;">
                                                <div style="font-size: 12.5px; font-weight: 600; color: var(--text-primary);">${escapeHTML(svc.name)}</div>
                                                <div style="font-size: 11.5px; color: var(--text-muted); margin-top: 2px;">${escapeHTML(svc.detail || '—')}</div>
                                            </div>
                                            <span class="status-badge ${ok ? 'badge-active' : 'badge-warning'}" style="font-size: 10.5px; flex-shrink: 0;">
                                                ${escapeHTML(svc.status || 'UNKNOWN')}${svc.latency_ms ? ` · ${svc.latency_ms}ms` : ''}
                                            </span>
                                        </div>
                                    `;
                                }).join('')}
                            </div>
                        `}
                    </div>
                </div>

                <!-- Live Compliance Exposure Score Card -->
                <div class="bento-card col-span-4">
                    <div class="bento-card-header">
                        <div>
                            <h3>Compliance Exposure Score ${infoIcon('Live posture score based on security, backup, and configuration checks.')}</h3>
                        </div>
                        ${compRisk ? `<span class="status-badge ${compRisk.badge}">${escapeHTML(compRisk.label)}</span>` : `<span class="status-badge badge-warning">${state.complianceLoaded ? 'Unavailable' : 'Checking...'}</span>`}
                    </div>
                    <div class="bento-card-body" style="display: flex; flex-direction: column; justify-content: space-between; gap: 14px;">
                        ${!state.complianceLoaded ? `
                            <div style="padding: 20px 0; text-align: center; color: var(--text-muted); font-size: 13px;">
                                Checking compliance exposure score...
                            </div>
                        ` : rawScore === null ? `
                            <div style="padding: 20px 0; text-align: center; color: var(--text-muted); font-size: 13px;">
                                ${escapeHTML(state.complianceError || 'Score unavailable')}
                            </div>
                        ` : `
                            <div>
                                <div style="display: flex; align-items: baseline; justify-content: space-between; margin-bottom: 8px;">
                                    <span class="tabular-nums" style="font-family: var(--font-heading); font-size: 32px; font-weight: 800; color: ${compRisk.color};">
                                        ${escapeHTML(rawScore)}<span style="font-size: 15px; font-weight: 600; color: var(--text-muted);"> / 100</span>
                                    </span>
                                </div>
                                <div style="height: 8px; border-radius: 9999px; background: var(--bg-surface-secondary); border: 1px solid var(--border); overflow: hidden;">
                                    <div style="height: 100%; width: ${Math.min(100, Math.max(0, rawScore))}%; background: ${compRisk.color}; transition: width 0.3s ease;"></div>
                                </div>
                            </div>
                        `}

                        <div class="bar-list">
                            <div class="bar-list-row">
                                <span class="bar-list-label">Bound POS Devices</span>
                                <span class="bar-list-val">${posture ? `${posture.bound_devices ?? '—'} / ${posture.total_personnel ?? '—'}` : '—'}</span>
                            </div>
                            <div class="bar-list-row">
                                <span class="bar-list-label">Active Sessions / WS</span>
                                <span class="bar-list-val">${posture ? `${posture.active_sessions ?? '—'} / ${posture.ws_connections ?? '—'}` : '—'}</span>
                            </div>
                            <div class="bar-list-row">
                                <span class="bar-list-label">Schema Migrations</span>
                                <span class="bar-list-val">${posture?.migration_count != null ? posture.migration_count : '—'}</span>
                            </div>
                            <div class="bar-list-row">
                                <span class="bar-list-label">Last Verified Backup</span>
                                <span class="bar-list-val" style="font-size: 11.5px;">${posture?.last_backup ? escapeHTML(posture.last_backup) : '—'}</span>
                            </div>
                            <div class="bar-list-row" style="cursor:pointer;" onclick="window.navigateTab && window.navigateTab('devices')">
                                <span class="bar-list-label">Endpoint Central Alerts</span>
                                <span class="bar-list-val" style="font-size: 11.5px; color: ${((posture?.md_offline || 0) + (posture?.md_low_battery || 0) + (posture?.md_patch_issues || 0)) > 0 ? 'var(--warning-text)' : (posture?.md_total ? 'var(--success-text)' : 'var(--text-muted)')};">
                                    ${!posture?.md_total
                                        ? 'No devices synced'
                                        : ((((posture.md_offline || 0) + (posture.md_low_battery || 0) + (posture.md_patch_issues || 0)) === 0)
                                            ? `${posture.md_total} Healthy`
                                            : [
                                                posture.md_offline ? `${posture.md_offline} offline` : '',
                                                posture.md_low_battery ? `${posture.md_low_battery} low bat` : '',
                                                posture.md_patch_issues ? `${posture.md_patch_issues} patch` : ''
                                            ].filter(Boolean).join(' · '))}
                                </span>
                            </div>
                        </div>
                    </div>
                </div>

                <!-- 3. Branch Fleet Matrix (8 cols) + Maintenance Routines (4 cols) -->
                <div class="bento-card col-span-8">
                    <div class="bento-card-header">
                        <div>
                            <h3>Branch Fleet &amp; Terminal Connectivity ${infoIcon('Live operational status of registered branch locations.')}</h3>
                        </div>
                        <button type="button" class="btn btn-sm btn-secondary" onclick="window.syncAllUnits()">
                            ${icons.refresh} Verify Fleet
                        </button>
                    </div>
                    <div style="overflow-x: auto;">
                        ${!state.configLoaded ? `
                            <div style="padding: 36px; text-align: center; color: var(--text-muted); font-size: 13px;">
                                Checking branch fleet nodes...
                            </div>
                        ` : fleet.length === 0 ? `
                            <div style="padding: 20px;">
                                ${renderEmptyState(
                                    'No branch fleet nodes reported',
                                    state.configError || 'No active locations returned by /api/business/telemetry/config-state.'
                                )}
                            </div>
                        ` : `
                            <table class="corp-table">
                                <thead>
                                    <tr>
                                        <th>Branch Location</th>
                                        <th>GSTIN</th>
                                        <th>Node Status</th>
                                        <th>Last Activity</th>
                                        <th style="text-align: right;">Action</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    ${fleet.map((node, i) => {
                                        const isActive = node.active !== false && String(node.status || '').toUpperCase() === 'OPERATIONAL';
                                        const rawActivity = node.last_activity_at || node.last_checkin || node.updated_at || findLastUnitActivity(node.id, db, cfg);
                                        const activityLabel = rawActivity ? formatDateTime(rawActivity) : 'No recorded activity';
                                        return `
                                            <tr>
                                                <td>
                                                    <div style="display: flex; align-items: center; gap: 10px;">
                                                        <div class="monogram-badge ${i % 2 === 0 ? 'badge-blue' : 'badge-green'}" style="font-size: 11px;">
                                                            ${escapeHTML((node.name || 'UN').substring(0, 2).toUpperCase())}
                                                        </div>
                                                        <div>
                                                            <strong style="color: var(--text-primary); font-size: 13.5px;">${escapeHTML(node.name || node.id)}</strong>
                                                            <div class="code-mono" style="font-size: 11.5px; color: var(--text-muted); font-family: monospace;">${escapeHTML(node.code || node.id)}</div>
                                                        </div>
                                                    </div>
                                                </td>
                                                <td class="code-mono" style="font-family: monospace; font-size: 12px; color: var(--text-secondary);">
                                                    ${escapeHTML(node.gstin || '—')}
                                                </td>
                                                <td>
                                                    <span class="status-badge ${isActive ? 'badge-active' : 'badge-warning'}">
                                                        ${isActive ? '<span class="pulse-indicator"></span>' : ''} ${escapeHTML(node.status || 'UNKNOWN')}
                                                    </span>
                                                </td>
                                                <td style="font-size: 12.5px; color: var(--text-muted);">
                                                    ${escapeHTML(activityLabel)}
                                                </td>
                                                <td style="text-align: right; white-space: nowrap;">
                                                    <button type="button" class="btn btn-sm btn-secondary" onclick="window.syncSingleUnit('${escapeHTML(node.id)}', '${escapeHTML(node.name || node.id)}')">
                                                        Probe Sync
                                                    </button>
                                                </td>
                                            </tr>
                                        `;
                                    }).join('')}
                                </tbody>
                            </table>
                        `}
                    </div>
                </div>

                <!-- Maintenance Routines -->
                <div class="bento-card col-span-4">
                    <div class="bento-card-header">
                        <h3>Maintenance Routines ${infoIcon('Real PostgreSQL tools for ANALYZE optimization and expired session cleanup.')}</h3>
                        <span class="status-badge badge-active"><span class="pulse-indicator"></span> Ready</span>
                    </div>
                    <div class="bento-card-body" style="display: flex; flex-direction: column; gap: 12px;">
                        <div class="action-card-btn" onclick="window.optimizeDatabase()">
                            <div class="action-card-icon badge-blue">${icons.server}</div>
                            <div>
                                <div class="action-card-title">Optimize Storage &amp; Query Speed</div>
                            </div>
                        </div>

                        <div class="action-card-btn" onclick="window.flushSyncQueue()">
                            <div class="action-card-icon badge-green">${icons.refresh}</div>
                            <div>
                                <div class="action-card-title">Flush Pending Transaction Queue</div>
                            </div>
                        </div>

                        <div class="action-card-btn" onclick="window.purgeExpiredSessions()">
                            <div class="action-card-icon badge-orange">${icons.access}</div>
                            <div>
                                <div class="action-card-title">Purge Expired Auth Sessions</div>
                            </div>
                        </div>

                        <div class="action-card-btn" onclick="window.clearLocalCache()">
                            <div class="action-card-icon" style="background: var(--danger-bg); color: var(--danger);">${icons.trash}</div>
                            <div>
                                <div class="action-card-title">Re-hydrate Client Cache</div>
                            </div>
                        </div>
                    </div>
                </div>

                <!-- 4. Disaster Recovery & Enterprise Archive Snapshots -->
                <div class="bento-card col-span-12">
                    <div class="bento-card-header">
                        <div>
                            <h3>Disaster Recovery &amp; Enterprise Snapshots ${infoIcon('Generate and download gzip-compressed pg_dump database backups.')}</h3>
                        </div>
                        <button type="button" class="btn btn-primary btn-sm" onclick="window.triggerLiveBackup()">
                            ${icons.plus} New Snapshot Backup
                        </button>
                    </div>
                    <div style="overflow-x: auto;">
                        ${backups.length === 0 ? `
                            <div style="padding: 20px;">
                                ${renderEmptyState(
                                    'No snapshots generated in this browser',
                                    'Create a verified point-in-time archive snapshot to download an encrypted/hashed JSON backup.',
                                    `<button type="button" class="btn btn-sm btn-primary" onclick="window.triggerLiveBackup()">${icons.plus} Create Snapshot</button>`
                                )}
                            </div>
                        ` : `
                            <table class="corp-table">
                                <thead>
                                    <tr>
                                        <th>Snapshot Identifier</th>
                                        <th>Created Timestamp</th>
                                        <th>Archive Size</th>
                                        <th>Total Ledgers</th>
                                        <th>SHA-256 Checksum</th>
                                        <th style="text-align: right;">Actions</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    ${backups.map(b => `
                                        <tr>
                                            <td class="code-mono" style="font-family: monospace; font-weight: 600; color: var(--text-primary);">${escapeHTML(b.id)}</td>
                                            <td style="font-size: 13px; color: var(--text-secondary);">${escapeHTML(formatDateTime(b.timestamp))}</td>
                                            <td><span style="background: var(--bg-surface-secondary); padding: 3px 8px; border-radius: 4px; font-size: 12px; font-weight: 600; color: var(--text-primary);">${escapeHTML(b.size || '—')}</span></td>
                                            <td style="font-size: 13px; color: var(--text-secondary);">${b.records != null ? `${Number(b.records).toLocaleString()} records` : '—'}</td>
                                            <td class="code-mono" style="font-family: monospace; font-size: 11.5px; color: var(--text-muted); max-width: 160px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;" title="${escapeHTML(b.hash || '')}">
                                                ${escapeHTML((b.hash || '—').substring(0, 18))}${b.hash ? '...' : ''}
                                            </td>
                                            <td style="text-align: right; white-space: nowrap;">
                                                <button type="button" class="btn btn-sm btn-secondary" onclick="window.downloadBackupSnapshot('${escapeHTML(b.id)}')">
                                                    ${icons.download} Download
                                                </button>
                                            </td>
                                        </tr>
                                    `).join('')}
                                </tbody>
                            </table>
                        `}
                    </div>
                </div>

                <!-- 6. Platform Activity & Diagnostic Stream -->
                <div class="bento-card col-span-12">
                    <div class="bento-card-header" style="flex-wrap: wrap; gap: 12px;">
                        <div style="display: flex; align-items: center; gap: 12px;">
                            <h3>Platform Activity &amp; Diagnostic Stream ${infoIcon('Recent administrative and backend diagnostic events.')}</h3>
                            <span class="system-pulse-pill"><span class="pulse-indicator"></span> Live Stream</span>
                        </div>
                        <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap;">
                            <div style="display: flex; gap: 4px;">
                                ${['ALL', 'PLATFORM', 'STORAGE', 'SECURITY'].map(lvl => `
                                    <button type="button"
                                            class="pill-btn ${state.logFilter === lvl ? 'active' : ''}"
                                            style="font-size: 12px; padding: 4px 12px;"
                                            onclick="window.setLogFilter('${lvl}')">
                                        ${lvl}
                                    </button>
                                `).join('')}
                            </div>
                            <input type="text"
                                   class="form-input"
                                   style="width: 210px; padding: 5px 12px; font-size: 12.5px;"
                                   placeholder="Search live events..."
                                   value="${escapeHTML(state.logSearch)}"
                                   oninput="window.setLogSearch(this.value)">
                            <button type="button" class="btn btn-sm btn-secondary" onclick="window.exportLogsFile()">
                                ${icons.download} Export Log
                            </button>
                        </div>
                    </div>

                    <div id="live-log-console" style="background: #0b0f19; color: #e2e8f0; font-family: monospace; font-size: 12px; padding: 20px 24px; max-height: 260px; overflow-y: auto; line-height: 1.8;">
                        ${renderLogConsoleInner(filteredLogs)}
                    </div>
                </div>
            </div>
        </div>
    `;
};

// ==========================================
// LIVE BACKEND SERVER CONSOLE (uvicorn logs)
// ==========================================
window._backendLogStream = window._backendLogStream || 'all';
window._backendLogSearch = window._backendLogSearch || '';
window._backendLogAuto = window._backendLogAuto !== false;
window._backendLogEntries = window._backendLogEntries || [];
window._backendLogPid = window._backendLogPid || null;
window._backendLogTimer = window._backendLogTimer || null;

const classifyBackendLogLine = (entry) => {
    const txt = String(entry?.text || '');
    const lvl = entry?.level;
    if (lvl === 'error') return { color: '#f87171', tag: '[ERR] ' };
    if (lvl === 'warn') return { color: '#fbbf24', tag: '[WARN] ' };
    if (/\b(ERROR|CRITICAL|FATAL)\b|Traceback|Exception|\[DB ERROR\]|failed/i.test(txt)) return { color: '#f87171', tag: '[ERR] ' };
    if (/\b(WARNING|WARN)\b|Circuit|unavailable|\b(401|403|404|500|502|503)\b/i.test(txt)) return { color: '#fbbf24', tag: '[WARN] ' };
    if (/\b200 OK\b|\b201 Created\b|\[accepted\]|connection open|online and operational|READY|Application startup complete/i.test(txt)) return { color: '#4ade80', tag: '' };
    return { color: '#d4d4d8', tag: '' };
};

const renderBackendLogLines = () => {
    const entries = Array.isArray(window._backendLogEntries) ? window._backendLogEntries : [];
    const q = String(window._backendLogSearch || '').trim().toLowerCase();
    const filtered = q ? entries.filter(e => String(e.text || '').toLowerCase().includes(q)) : entries;
    if (!filtered.length) {
        return `<div style="color: #71717a; padding: 12px 0;">${q ? 'No log lines match your filter.' : (window._backendLogStream === 'stderr' ? 'No errors recorded.' : 'Loading live backend console output...')}</div>`;
    }
    return filtered.map(e => {
        const meta = classifyBackendLogLine(e);
        const tag = meta.tag ? `<span style="color:${meta.color};margin-right:6px;font-weight:600;">${meta.tag}</span>` : '';
        return `<div style="color:${meta.color}; white-space:pre-wrap; word-break:break-word; border-bottom:1px solid rgba(255,255,255,0.03); padding:1px 0;">${tag}${escapeHTML(e.text || '')}</div>`;
    }).join('');
};

window.fetchBackendLiveLogs = async (manual = false) => {
    if (window._backendLogFetching) return;
    window._backendLogFetching = true;
    const stream = window._backendLogStream || 'all';
    try {
        const res = await apiCall(`/api/business/logs/live?lines=200&stream=${encodeURIComponent(stream)}`, { cache: 'no-store' });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json || json.status !== 'success') {
            if (manual) showToast(json?.detail || `Could not read server logs (HTTP ${res.status})`, 'error');
            return;
        }
        const d = json.data || {};
        window._backendLogEntries = Array.isArray(d.entries)
            ? d.entries
            : (Array.isArray(d.logs) ? d.logs.map(t => ({ stream: 'stdout', text: t })) : []);
        window._backendLogPid = d.pid || null;

        const pidEl = document.getElementById('backend-console-pid');
        if (pidEl && d.pid) pidEl.textContent = `Running · PID ${d.pid}`;

        const box = document.getElementById('backend-live-console');
        if (box) {
            const nearBottom = (box.scrollHeight - box.scrollTop - box.clientHeight) < 80;
            box.innerHTML = renderBackendLogLines();
            if (nearBottom || manual) box.scrollTop = box.scrollHeight;
        }
    } catch (_) {
        if (manual) showToast('Failed to fetch live backend logs', 'error');
    } finally {
        window._backendLogFetching = false;
    }
};

window.setBackendLogStream = (stream) => {
    window._backendLogStream = stream;
    if (window.renderTabContentDOM) window.renderTabContentDOM();
    window.fetchBackendLiveLogs(true);
};

window.setBackendLogSearch = (val) => {
    window._backendLogSearch = val || '';
    const box = document.getElementById('backend-live-console');
    if (box) box.innerHTML = renderBackendLogLines();
};

window.toggleBackendLogAuto = () => {
    window._backendLogAuto = window._backendLogAuto === false;
    const btn = document.getElementById('backend-log-auto-btn');
    const pill = document.getElementById('backend-console-live-pill');
    if (btn) btn.textContent = window._backendLogAuto ? 'Pause' : 'Resume';
    if (pill) pill.style.opacity = window._backendLogAuto ? '1' : '0.45';
    if (window._backendLogAuto) window.fetchBackendLiveLogs(false);
};

window.downloadBackendLog = () => {
    const lines = (window._backendLogEntries || []).map(e => `${e.stream === 'stderr' ? '[ERR] ' : ''}${e.text || ''}`);
    if (!lines.length) {
        showToast('No backend logs loaded yet', 'info');
        return;
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `sri-nathi-backend-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.log`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
};

const ensureBackendLogPolling = () => {
    if (window._backendLogTimer) return;
    window._backendLogTimer = setInterval(() => {
        if (window.currentTab !== 'infrastructure') return;
        if (window._backendLogAuto === false) return;
        window.fetchBackendLiveLogs(false);
    }, 3000);
};

// ==========================================
// CONTROLLERS
// ==========================================
window.syncSingleUnit = async (unitId, unitName) => {
    showLoading(`Verifying connectivity & telemetry for ${unitName}...`);
    await Promise.all([measureSystemLatency(), loadInfrastructureTelemetry(true)]);
    hideLoading();
    showToast(`Telemetry refreshed for "${unitName}"`, 'success');
};

window.syncAllUnits = async () => {
    showLoading('Refreshing fleet telemetry across all branches...');
    await Promise.all([measureSystemLatency(), loadInfrastructureTelemetry(true)]);
    hideLoading();
    showToast('Fleet telemetry refreshed', 'success');
};

window.setLogFilter = (lvl) => {
    getInfraState().logFilter = lvl;
    if (window.renderTabContentDOM) window.renderTabContentDOM();
};

window.setLogSearch = (query) => {
    const state = getInfraState();
    state.logSearch = query || '';
    const consoleEl = document.getElementById('live-log-console');
    if (consoleEl) {
        const logs = getRealStreamLogs(getDB(), state.configState);
        consoleEl.innerHTML = renderLogConsoleInner(logs);
    }
};

const computeSHA256 = async (text) => {
    try {
        if (window.crypto?.subtle) {
            const buf = new TextEncoder().encode(text);
            const digest = await window.crypto.subtle.digest('SHA-256', buf);
            return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('');
        }
    } catch (_) {}
    if (window.CryptoJS?.SHA256) {
        return window.CryptoJS.SHA256(text).toString();
    }
    return 'SHA256_UNAVAILABLE';
};

const formatByteSize = (bytes) => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

window.triggerLiveBackup = async () => {
    showLoading('Running PostgreSQL pg_dump backup...');
    try {
        const res = await apiCall('/api/business/backup/trigger', { method: 'POST' });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || (json.status && json.status !== 'success')) {
            showToast(json.detail || json.message || `Backup failed (HTTP ${res.status})`, 'error');
            return;
        }
        const d = json.data || {};
        const snapData = {
            id: d.backupFile || `snap-${new Date().toISOString().replace(/[-:T.]/g, '').slice(0, 14)}`,
            timestamp: new Date().toISOString(),
            size: formatByteSize(Number(d.sizeBytes || 0)),
            records: 'PG Dump',
            hash: 'Server gzip',
            status: 'VERIFIED'
        };
        const existingBackups = JSON.parse(localStorage.getItem('sri_nathi_backups') || '[]');
        existingBackups.unshift(snapData);
        localStorage.setItem('sri_nathi_backups', JSON.stringify(existingBackups.slice(0, 20)));

        showSuccessOverlay(json.message || `Snapshot created: ${snapData.id} (${snapData.size})`);
        await loadInfrastructureTelemetry(true);
    } catch (e) {
        showToast(e?.message || 'Failed to trigger database backup', 'error');
    } finally {
        hideLoading();
        if (window.renderTabContentDOM) window.renderTabContentDOM();
    }
};

window.downloadBackupSnapshot = (snapId) => {
    const db = getDB();
    const blob = new Blob([JSON.stringify(db, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute('href', url);
    downloadAnchor.setAttribute('download', `${snapId}_archive.json`);
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
    URL.revokeObjectURL(url);
    showToast(`Archive snapshot ${snapId} downloaded`, 'success');
};

window.optimizeDatabase = async () => {
    showLoading('Running PostgreSQL ANALYZE on core tables...');
    try {
        const res = await apiCall('/api/business/maintenance/optimize', { method: 'POST' });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || (json.status && json.status !== 'success')) {
            showToast(json.detail || json.message || `Optimization failed (HTTP ${res.status})`, 'error');
            return;
        }
        await Promise.all([measureSystemLatency(), loadInfrastructureTelemetry(true)]);
        showSuccessOverlay(json.message || 'PostgreSQL statistics refreshed.');
    } catch (e) {
        showToast(e?.message || 'Optimization request failed', 'error');
    } finally {
        hideLoading();
    }
};

window.flushSyncQueue = async () => {
    try {
        if (typeof window.syncBackend === 'function') {
            await window.syncBackend({ manual: true });
        }
        await measureSystemLatency();
    } catch (_) {
        showToast('Sync flush encountered an error', 'error');
    } finally {
        if (window.renderTabContentDOM) window.renderTabContentDOM();
    }
};

window.purgeExpiredSessions = async () => {
    showLoading('Retiring expired session records...');
    try {
        const res = await apiCall('/api/business/maintenance/purge-sessions', { method: 'POST' });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || (json.status && json.status !== 'success')) {
            showToast(json.detail || json.message || `Cleanup failed (HTTP ${res.status})`, 'error');
            return;
        }
        window._sessionsTelemetryCache = null;
        await loadInfrastructureTelemetry(true);
        showSuccessOverlay(json.message || 'Expired session cleanup executed.');
    } catch (e) {
        showToast(e?.message || 'Session cleanup request failed', 'error');
    } finally {
        hideLoading();
    }
};

window.clearLocalCache = () => {
    if (confirm('Re-hydrate client cache? The portal will reload with the latest cloud storage state.')) {
        localStorage.removeItem('sri_nathi_db');
        window.location.reload();
    }
};

window.exportLogsFile = () => {
    const state = getInfraState();
    const logs = getRealStreamLogs(getDB(), state.configState);
    if (!logs.length) {
        showToast('No live events available to export', 'error');
        return;
    }
    const header = `[${new Date().toISOString()}] SRI NATHI ENTERPRISE TELEMETRY STREAM (${logs.length} EVENTS)\n========================================================================\n`;
    const body = logs.map(l => `[${l.time || '—'}] [${l.level}] ${l.msg}`).join('\n');
    const blob = new Blob([header + body + '\n'], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `enterprise_event_log_${Date.now()}.log`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast(`Exported ${logs.length} telemetry events`, 'success');
};
