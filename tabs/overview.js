import { getDB, SecureAPIConnector } from '/shared/db.js?v=14';
import {
    API_BASE,
    escapeHTML,
    formatINR,
    formatDateTime,
    getIcons,
    openSlideDrawer,
    renderEmptyState,
    showToast
} from '../utils.js';

const overviewState = {
    loading: false,
    loadingKey: null,
    loadedKey: null,
    error: null,
    telemetry: null,
    configState: null,
    configNotice: null,
    mixTab: 'channels',
    requestSeq: 0
};

const getAuthHeaders = (method = 'GET', url = '', body = '') => {
    const base = SecureAPIConnector?.getHeaders
        ? SecureAPIConnector.getHeaders(method, url, body)
        : { 'Content-Type': 'application/json' };

    if (!base['Authorization']) {
        const token =
            (typeof window.SecureStorage !== 'undefined' && window.SecureStorage?.getItem
                ? window.SecureStorage.getItem('sri_nathi_jwt_token')
                : null) ||
            localStorage.getItem('sri_nathi_jwt_token') ||
            sessionStorage.getItem('sri_nathi_jwt_token') ||
            localStorage.getItem('sri_nathi_token') ||
            sessionStorage.getItem('sri_nathi_token') ||
            localStorage.getItem('sri_nathi_session_token') ||
            sessionStorage.getItem('sri_nathi_session_token');
        if (token) {
            base['Authorization'] = `Bearer ${token}`;
        }
    }
    return base;
};

const getScopeParams = () => {
    const range = window.activeDateRange || 'today';
    const branchScope = window.activeBranchScope || 'ALL';
    const orgScope = window.activeOrgScope || 'ALL';

    if (branchScope !== 'ALL') {
        return { range, scopeType: 'UNIT', scopeId: branchScope };
    }
    if (orgScope !== 'ALL') {
        return { range, scopeType: 'ORG', scopeId: orgScope };
    }
    return { range, scopeType: 'ALL', scopeId: 'ALL' };
};

const getScopeKey = ({ range, scopeType, scopeId }) => `${range}|${scopeType}|${scopeId}`;

const getOfflineQueue = () => {
    try {
        const raw = localStorage.getItem('sri_nathi_offline_queue');
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed : [];
    } catch (e) {
        return [];
    }
};

const formatCompactINR = (val) => {
    const num = Number(val || 0);
    if (Math.abs(num) >= 10000000) return `₹${(num / 10000000).toFixed(1)}Cr`;
    if (Math.abs(num) >= 100000) return `₹${(num / 100000).toFixed(1)}L`;
    if (Math.abs(num) >= 1000) return `₹${(num / 1000).toFixed(1)}k`;
    return `₹${Math.round(num)}`;
};

const renderDeltaBadge = (delta) => {
    const d = delta || { pct: 0, text: '0% flat', dir: 'neutral' };
    const text = escapeHTML(d.text || '0% flat');
    if (d.dir === 'up') {
        return `<span class="status-badge badge-active tabular-nums">▲ ${text}</span>`;
    }
    if (d.dir === 'down') {
        return `<span class="status-badge badge-danger tabular-nums">▼ ${text}</span>`;
    }
    return `<span class="status-badge tabular-nums" style="background: var(--bg-surface-secondary); color: var(--text-muted); border: 1px solid var(--border);">${text}</span>`;
};

const mountRevenueChart = () => {
    const canvas = document.getElementById('overview-revenue-chart');
    if (!canvas || typeof window.Chart !== 'function') return;

    const existing = window.Chart.getChart(canvas);
    if (existing) existing.destroy();

    const buckets = overviewState.telemetry?.timeline?.buckets || [];
    if (!buckets.length) return;

    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    const currColor = isDark ? '#f59e0b' : '#b45309';
    const currFill = isDark ? 'rgba(245, 158, 11, 0.16)' : 'rgba(180, 83, 9, 0.10)';
    const prevColor = isDark ? '#64748b' : '#94a3b8';
    const gridColor = isDark ? 'rgba(148, 163, 184, 0.12)' : 'rgba(15, 23, 42, 0.06)';
    const tickColor = isDark ? '#94a3b8' : '#64748b';

    const rangeCfg = overviewState.telemetry?.rangeCfg || {};
    const currLabel = rangeCfg.label || 'Current Period';
    const prevLabel = rangeCfg.compareLabel
        ? `Prior (${String(rangeCfg.compareLabel).replace(/^vs\s+/i, '')})`
        : 'Prior Period';

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    new window.Chart(ctx, {
        type: 'line',
        data: {
            labels: buckets.map(b => b.label || ''),
            datasets: [
                {
                    label: currLabel,
                    data: buckets.map(b => Number(b.currRev || 0)),
                    borderColor: currColor,
                    backgroundColor: currFill,
                    fill: true,
                    tension: 0.35,
                    borderWidth: 2.5,
                    pointRadius: 3,
                    pointHoverRadius: 5,
                    pointBackgroundColor: currColor
                },
                {
                    label: prevLabel,
                    data: buckets.map(b => Number(b.prevRev || 0)),
                    borderColor: prevColor,
                    backgroundColor: 'transparent',
                    borderDash: [6, 4],
                    fill: false,
                    tension: 0.35,
                    borderWidth: 2,
                    pointRadius: 2,
                    pointHoverRadius: 4,
                    pointBackgroundColor: prevColor
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            interaction: {
                mode: 'index',
                intersect: false
            },
            plugins: {
                legend: {
                    display: true,
                    position: 'top',
                    align: 'end',
                    labels: {
                        color: tickColor,
                        usePointStyle: true,
                        boxWidth: 8,
                        font: { size: 11.5, weight: '600' }
                    }
                },
                tooltip: {
                    callbacks: {
                        label: (context) => `${context.dataset.label}: ${formatINR(context.parsed.y || 0)}`,
                        afterBody: (items) => {
                            if (!items.length) return '';
                            const idx = items[0].dataIndex;
                            const b = buckets[idx];
                            if (!b) return '';
                            const mealPart = b.meal ? `${b.meal} · ` : '';
                            return `${mealPart}${Number(b.currCnt || 0)} invoice${Number(b.currCnt || 0) === 1 ? '' : 's'}`;
                        }
                    }
                }
            },
            scales: {
                x: {
                    grid: { display: false },
                    ticks: { color: tickColor, font: { size: 11 } }
                },
                y: {
                    beginAtZero: true,
                    grid: { color: gridColor },
                    ticks: {
                        color: tickColor,
                        font: { size: 11 },
                        callback: (value) => formatCompactINR(value)
                    }
                }
            }
        }
    });
};

export const refreshOverviewTelemetry = async (force = false) => {
    const scope = getScopeParams();
    const scopeKey = getScopeKey(scope);

    if (!force && overviewState.loading && overviewState.loadingKey === scopeKey) {
        return;
    }

    const seq = ++overviewState.requestSeq;
    overviewState.loading = true;
    overviewState.loadingKey = scopeKey;
    overviewState.error = null;

    if (window.currentTab === 'overview' && !overviewState.telemetry && window.renderTabContentDOM) {
        window.renderTabContentDOM();
    }

    const salesUrl = `${API_BASE}/api/analytics/sales-telemetry?rangeKey=${encodeURIComponent(scope.range)}&scopeType=${encodeURIComponent(scope.scopeType)}&scopeId=${encodeURIComponent(scope.scopeId)}`;
    const configUrl = `${API_BASE}/api/business/telemetry/config-state`;

    try {
        const [salesSettled, configSettled] = await Promise.allSettled([
            fetch(salesUrl, { headers: getAuthHeaders('GET', salesUrl), cache: 'no-store' }),
            fetch(configUrl, { headers: getAuthHeaders('GET', configUrl), cache: 'no-store' })
        ]);

        if (seq !== overviewState.requestSeq) return;

        if (salesSettled.status === 'fulfilled') {
            const res = salesSettled.value;
            if (res.status === 401 && SecureAPIConnector?.handleAuthExpiry) {
                SecureAPIConnector.handleAuthExpiry();
                return;
            }
            if (!res.ok) {
                const errBody = await res.json().catch(() => ({}));
                throw new Error(errBody.detail || `Sales telemetry error (${res.status})`);
            }
            overviewState.telemetry = await res.json();
        } else {
            throw salesSettled.reason || new Error('Failed to load sales telemetry');
        }

        if (configSettled.status === 'fulfilled') {
            const cfgRes = configSettled.value;
            if (cfgRes.ok) {
                const cfgJson = await cfgRes.json().catch(() => null);
                overviewState.configState = cfgJson?.data || cfgJson || null;
                overviewState.configNotice = null;
            } else if (cfgRes.status === 403) {
                overviewState.configState = null;
                overviewState.configNotice = 'Executive posture restricted to admin roles';
            }
        }

        overviewState.loadedKey = scopeKey;
        overviewState.error = null;
    } catch (err) {
        if (seq !== overviewState.requestSeq) return;
        overviewState.error = err?.message || 'Unable to load executive telemetry';
        overviewState.loadedKey = scopeKey;
        showToast(overviewState.error, 'error');
    } finally {
        if (seq === overviewState.requestSeq) {
            overviewState.loading = false;
            if (window.currentTab === 'overview' && window.renderTabContentDOM) {
                window.renderTabContentDOM();
            }
        }
    }
};
window.refreshOverviewTelemetry = refreshOverviewTelemetry;

window.setOverviewMixTab = (tab) => {
    if (!['channels', 'branches', 'topItems'].includes(tab)) return;
    overviewState.mixTab = tab;
    if (window.renderTabContentDOM) window.renderTabContentDOM();
};

window.inspectTelemetryTransaction = (index) => {
    const feed = overviewState.telemetry?.recentFeed || [];
    const tx = feed[index];
    if (!tx) return;

    const units = overviewState.telemetry?.units || getDB().units || [];
    const unitObj = units.find(u => u.id === tx.unitId);
    const unitLabel = unitObj ? `${unitObj.name} (${unitObj.code || unitObj.id})` : (tx.unitId || '-');
    const items = Array.isArray(tx.items) ? tx.items : [];

    const itemsHTML = items.length > 0
        ? `
            <div style="margin-top: 18px;">
                <div class="form-label" style="margin-bottom: 8px;">Line Items (${items.length})</div>
                <div style="border: 1px solid var(--border); border-radius: var(--radius-sm); overflow: hidden;">
                    <table class="corp-table">
                        <thead>
                            <tr>
                                <th>Item</th>
                                <th style="text-align: right;">Qty</th>
                                <th style="text-align: right;">Rate</th>
                                <th style="text-align: right;">Subtotal</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${items.map(it => {
                                const name = it.name || it.itemName || 'Item';
                                const qty = Number(it.quantity ?? it.qty ?? 1);
                                const price = Number(it.price ?? it.rate ?? 0);
                                const sub = Number(it.total ?? it.subtotal ?? (price * qty));
                                return `
                                    <tr>
                                        <td style="font-weight: 600; color: var(--text-primary);">${escapeHTML(name)}</td>
                                        <td class="tabular-nums" style="text-align: right;">${qty}</td>
                                        <td class="tabular-nums" style="text-align: right;">${formatINR(price)}</td>
                                        <td class="tabular-nums" style="text-align: right; font-weight: 600;">${formatINR(sub)}</td>
                                    </tr>
                                `;
                            }).join('')}
                        </tbody>
                    </table>
                </div>
            </div>
        `
        : `
            <div style="margin-top: 18px; padding: 14px; border-radius: var(--radius-sm); background: var(--bg-surface-secondary); border: 1px solid var(--border); font-size: 12.5px; color: var(--text-muted);">
                No itemized line-item payload attached to this ledger record.
            </div>
        `;

    const bodyHTML = `
        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 16px;">
            <div style="padding: 12px; background: var(--bg-surface-secondary); border: 1px solid var(--border); border-radius: var(--radius-sm);">
                <div style="font-size: 11px; color: var(--text-muted); text-transform: uppercase; font-weight: 700;">Total Amount</div>
                <div class="tabular-nums" style="font-size: 20px; font-weight: 800; color: var(--text-primary); margin-top: 4px;">${formatINR(tx.amount || 0)}</div>
            </div>
            <div style="padding: 12px; background: var(--bg-surface-secondary); border: 1px solid var(--border); border-radius: var(--radius-sm);">
                <div style="font-size: 11px; color: var(--text-muted); text-transform: uppercase; font-weight: 700;">Status & Type</div>
                <div style="margin-top: 6px; display: flex; gap: 6px; flex-wrap: wrap;">
                    <span class="status-badge badge-active">${escapeHTML(tx.status || 'Settled')}</span>
                    <span class="status-badge badge-warning">${escapeHTML(tx.type || 'POS')}</span>
                </div>
            </div>
        </div>

        <div class="timeline-diff">
            <div class="timeline-diff-item">
                <span class="timeline-diff-dot"></span>
                <div class="timeline-diff-meta">
                    <strong>${escapeHTML(tx.channel || 'POS Counter')}</strong>
                    <span class="tabular-nums">${escapeHTML(formatDateTime(tx.ms))}</span>
                </div>
                <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px; font-size: 12.5px; margin-top: 6px;">
                    <div>Customer: <strong style="color: var(--text-primary);">${escapeHTML(tx.customer || 'Walk-in Guest')}</strong></div>
                    <div>Branch: <strong style="color: var(--text-primary);">${escapeHTML(unitLabel)}</strong></div>
                    <div>Record ID: <code class="code-mono">${escapeHTML(tx.id || '-')}</code></div>
                    <div>Privacy Mode: <strong style="color: var(--text-primary);">${tx.isMasked ? 'Masked (Perimeter)' : 'Full Access'}</strong></div>
                </div>
            </div>
        </div>
        ${itemsHTML}
    `;

    const footerHTML = `
        <button type="button" class="btn btn-secondary" onclick="window.closeSlideDrawer()">Close</button>
        <button type="button" class="btn btn-primary" onclick="window.closeSlideDrawer(); window.navigateTab('data_studio'); setTimeout(() => window.selectStudioTable && window.selectStudioTable('${tx.type === 'Catering' ? 'catering_orders' : 'invoices'}'), 150);">
            Open in Data Explorer
        </button>
    `;

    openSlideDrawer(
        `Transaction ${tx.id || ''}`,
        `${tx.type || 'POS'} · ${tx.channel || 'POS Counter'}`,
        bodyHTML,
        footerHTML
    );
};

const renderMixCardContent = (telemetry) => {
    const mixTab = overviewState.mixTab;

    if (mixTab === 'channels') {
        const channelTotals = telemetry?.channelTotals || {};
        const entries = Object.entries(channelTotals);
        if (!entries.length) {
            return renderEmptyState('No channel breakdown', 'Channel telemetry will populate once transactions are recorded.');
        }
        return `
            <div class="bar-list">
                ${entries.map(([name, info]) => {
                    const share = Math.max(0, Math.min(100, Number(info?.sharePct || 0)));
                    const rev = Number(info?.rev || 0);
                    const cnt = Number(info?.cnt || 0);
                    return `
                        <div class="bar-list-row">
                            <div class="bar-list-fill" style="width: ${share}%;"></div>
                            <span class="bar-list-label">
                                ${escapeHTML(name)}
                                <span class="tabular-nums" style="font-size: 11px; color: var(--text-muted); font-weight: 500; margin-left: 6px;">${cnt} inv · ${share}%</span>
                            </span>
                            <span class="bar-list-val">${formatINR(rev)}</span>
                        </div>
                    `;
                }).join('')}
            </div>
        `;
    }

    if (mixTab === 'branches') {
        const scorecards = [...(telemetry?.unitScorecards || [])].sort((a, b) => Number(b.currRev || 0) - Number(a.currRev || 0));
        if (!scorecards.length) {
            return renderEmptyState('No active branches', 'Add business locations to compare branch revenue pacing.');
        }
        const maxRev = Math.max(1, ...scorecards.map(u => Number(u.currRev || 0)));
        return `
            <div class="bar-list">
                ${scorecards.map(u => {
                    const rev = Number(u.currRev || 0);
                    const cnt = Number(u.currCnt || 0);
                    const widthPct = rev > 0 ? Math.max(6, Math.round((rev / maxRev) * 100)) : 0;
                    return `
                        <div class="bar-list-row" style="cursor: pointer;" onclick="window.setBranchScope('${escapeHTML(u.id)}')" title="Filter console to ${escapeHTML(u.name || u.id)}">
                            <div class="bar-list-fill" style="width: ${widthPct}%;"></div>
                            <span class="bar-list-label">
                                ${escapeHTML(u.name || u.id)}
                                <span class="tabular-nums" style="font-size: 11px; color: var(--text-muted); font-weight: 500; margin-left: 6px;">${cnt} inv</span>
                            </span>
                            <span class="bar-list-val">${formatINR(rev)}</span>
                        </div>
                    `;
                }).join('')}
            </div>
        `;
    }

    const topItems = telemetry?.topItems || [];
    if (!topItems.length) {
        return renderEmptyState(
            'No item sales recorded',
            'Top selling dishes will appear once invoices with itemized order lines exist for this scope and period.'
        );
    }

    return `
        <div class="bar-list">
            ${topItems.map(it => {
                const share = Math.max(0, Math.min(100, Number(it.sharePct || 0)));
                return `
                    <div class="bar-list-row">
                        <div class="bar-list-fill" style="width: ${share}%;"></div>
                        <span class="bar-list-label">
                            ${escapeHTML(it.name || 'Item')}
                            <span class="tabular-nums" style="font-size: 11px; color: var(--text-muted); font-weight: 500; margin-left: 6px;">${Number(it.qty || 0)} sold</span>
                        </span>
                        <span class="bar-list-val">${formatINR(it.rev || 0)}</span>
                    </div>
                `;
            }).join('')}
        </div>
    `;
};

const renderNeedsYouInbox = (alerts, offlineQueue, unsyncedCount, icons) => {
    const items = [
        {
            count: Number(alerts.lowStockCount || 0),
            title: 'Low-Stock Inventory Items',
            desc: `${Number(alerts.lowStockCount || 0)} SKU${Number(alerts.lowStockCount || 0) === 1 ? '' : 's'} at or below safety reserve`,
            severity: 'warn',
            btnLabel: 'Inspect Stock',
            action: "window.navigateTab('data_studio'); setTimeout(() => window.selectStudioTable && window.selectStudioTable('inventory'), 150);"
        },
        {
            count: Number(alerts.failedWebhooks || 0),
            title: 'Failed Webhook Deliveries',
            desc: `${Number(alerts.failedWebhooks || 0)} gateway/webhook event${Number(alerts.failedWebhooks || 0) === 1 ? '' : 's'} require review`,
            severity: 'danger',
            btnLabel: 'Integrations',
            action: "window.navigateTab('integrations');"
        },
        {
            count: Number(alerts.lockedEmployees || 0),
            title: 'Locked Staff Accounts',
            desc: `${Number(alerts.lockedEmployees || 0)} employee account${Number(alerts.lockedEmployees || 0) === 1 ? '' : 's'} currently locked`,
            severity: 'danger',
            btnLabel: 'Access Control',
            action: "window.navigateTab('access');"
        },
        {
            count: Number(alerts.activeCatering || 0),
            title: 'Active Catering Events',
            desc: `${Number(alerts.activeCatering || 0)} confirmed event${Number(alerts.activeCatering || 0) === 1 ? '' : 's'} · ${formatINR(alerts.pendingDues || 0)} dues pending`,
            severity: 'warn',
            btnLabel: 'View Catering',
            action: "window.navigateTab('data_studio'); setTimeout(() => window.selectStudioTable && window.selectStudioTable('catering_orders'), 150);"
        },
        {
            count: offlineQueue.length,
            title: 'Offline Mutation Queue',
            desc: `${offlineQueue.length} local queued operation${offlineQueue.length === 1 ? '' : 's'} awaiting replay`,
            severity: 'warn',
            btnLabel: 'Reliability',
            action: "window.navigateTab('infrastructure');"
        },
        {
            count: unsyncedCount,
            title: 'Unsynced Local Records',
            desc: `${unsyncedCount} local dataset change${unsyncedCount === 1 ? '' : 's'} pending cloud push`,
            severity: 'warn',
            btnLabel: 'Sync Now',
            action: 'window.syncBackend();'
        }
    ];

    const activeItems = items.filter(it => it.count > 0);

    if (!activeItems.length) {
        return renderEmptyState(
            'All Operational Checks Clear',
            '0 low-stock alerts, 0 failed webhooks, 0 locked staff, 0 active catering dues, and 0 unsynced local changes.',
            `<button type="button" class="btn btn-sm btn-secondary" onclick="window.navigateTab('reports')">${icons.reports} Open Reports Studio</button>`
        );
    }

    return `
        <div style="display: flex; flex-direction: column;">
            ${activeItems.map(it => {
                const badgeClass = it.severity === 'danger' ? 'badge-danger' : 'badge-warning';
                return `
                    <div class="property-row" style="padding: 12px 0;">
                        <div style="min-width: 0; padding-right: 12px;">
                            <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                                <span class="property-label" style="font-size: 13px;">${escapeHTML(it.title)}</span>
                                <span class="status-badge ${badgeClass} tabular-nums">${it.count}</span>
                            </div>
                            <div class="property-desc" style="font-size: 12px;">${escapeHTML(it.desc)}</div>
                        </div>
                        <div class="property-actions" style="flex-shrink: 0;">
                            <button type="button" class="btn btn-sm btn-secondary" onclick="${it.action}">
                                ${escapeHTML(it.btnLabel)}
                            </button>
                        </div>
                    </div>
                `;
            }).join('')}
        </div>
    `;
};

export const renderOverviewTab = () => {
    const icons = getIcons();
    const scope = getScopeParams();
    const scopeKey = getScopeKey(scope);

    if (overviewState.loadedKey !== scopeKey && !overviewState.loading) {
        setTimeout(() => {
            refreshOverviewTelemetry(false);
        }, 0);
    }

    const telemetry = overviewState.telemetry;
    const configState = overviewState.configState;
    const isInitialLoad = overviewState.loading && !telemetry;

    const kpis = telemetry?.kpis || {
        currRevenue: 0,
        prevRevenue: 0,
        currOrders: 0,
        prevOrders: 0,
        currAvg: 0,
        prevAvg: 0,
        revDelta: { pct: 0, text: '0% flat', dir: 'neutral' },
        ordDelta: { pct: 0, text: '0% flat', dir: 'neutral' },
        avgDelta: { pct: 0, text: '0% flat', dir: 'neutral' }
    };
    const alerts = telemetry?.alerts || {
        lowStockCount: 0,
        activeCatering: 0,
        pendingDues: 0,
        failedWebhooks: 0,
        lockedEmployees: 0,
        branchMonthlyTarget: 0
    };
    const rangeCfg = telemetry?.rangeCfg || { label: scope.range.toUpperCase(), compareLabel: 'vs prior period' };

    const offlineQueue = getOfflineQueue();
    const unsyncedCount = typeof window.getUnsyncedCount === 'function' ? Number(window.getUnsyncedCount() || 0) : 0;
    const totalSyncPending = offlineQueue.length + unsyncedCount;

    const lockedCount = Number(alerts.lockedEmployees || 0);
    const failedWhCount = Number(alerts.failedWebhooks || 0);

    const posture = configState?.posture || null;
    const cachedSessionsSummary = window._sessionsTelemetryCache?.data?.summary;
    const activeSessionsCount = cachedSessionsSummary?.currently_online_sessions ?? posture?.active_sessions ?? null;
    const activeSessionsBadgeText = activeSessionsCount !== null
        ? `${Number(activeSessionsCount)} Active Session${Number(activeSessionsCount) === 1 ? '' : 's'}`
        : 'Sessions & Logins';
    const postureLabel = posture
        ? `DB ${posture.db_latency_ms ?? '-'}ms · ${posture.online_registers ?? 0}/${posture.total_registers ?? 0} Registers`
        : (overviewState.configNotice ? 'Sales Telemetry Active' : 'Telemetry Sync');

    const target = Number(alerts.branchMonthlyTarget || 0);
    const targetPct = target > 0 ? Math.min(999, Math.round((Number(kpis.currRevenue || 0) / target) * 100)) : 0;

    const unitsList = telemetry?.units || getDB().units || [];
    const unitNameMap = new Map(unitsList.map(u => [u.id, u.name || u.id]));
    const recentFeed = telemetry?.recentFeed || [];

    if (telemetry?.timeline?.buckets?.length) {
        requestAnimationFrame(() => {
            mountRevenueChart();
        });
    }

    return `
        <div class="content-wrapper">
            <div class="page-header-block">
                <div class="page-title-text">
                    <h1>Executive Administration Overview</h1>
                    <p>${escapeHTML(telemetry?.scopeTitle || 'Consolidated Enterprise')} · ${escapeHTML(telemetry?.scopeSubtitle || 'Real-time PostgreSQL revenue, pacing, and operational telemetry.')}</p>
                </div>
                <div class="page-header-actions">
                    <span class="system-pulse-pill" title="PostgreSQL & register telemetry">
                        <span class="pulse-indicator"></span>
                        <span class="tabular-nums">${escapeHTML(postureLabel)}</span>
                    </span>
                    <button type="button" class="system-pulse-pill" onclick="window.navigateTab('sessions')" title="View currently logged-in users, client IPs, and location telemetry">
                        <span class="pulse-indicator"></span>
                        <span class="tabular-nums">${escapeHTML(activeSessionsBadgeText)}</span>
                    </button>
                    <button type="button" class="btn btn-secondary" onclick="window.refreshOverviewTelemetry(true)" ${overviewState.loading ? 'disabled' : ''}>
                        ${icons.refresh} ${overviewState.loading ? 'Refreshing...' : 'Refresh'}
                    </button>
                    <button type="button" class="btn btn-primary" onclick="window.navigateTab('reports')">
                        ${icons.reports} Reports Studio
                    </button>
                </div>
            </div>

            ${overviewState.error && !telemetry ? `
                <div style="margin-bottom: 24px;">
                    ${renderEmptyState(
                        'Unable to Load Live Telemetry',
                        overviewState.error,
                        `<button type="button" class="btn btn-primary" onclick="window.refreshOverviewTelemetry(true)">${icons.refresh} Retry Connection</button>`
                    )}
                </div>
            ` : ''}

            <!-- 4-Column Tabler Micro-Status KPI Strip -->
            <div class="kpi-stamp-strip">
                <div class="kpi-stamp-card">
                    <div class="kpi-stamp-icon">${icons.creditCard}</div>
                    <div class="kpi-stamp-meta">
                        <div class="kpi-stamp-val">${isInitialLoad ? '—' : formatINR(alerts.pendingDues || 0)}</div>
                        <div class="kpi-stamp-label">Pending Catering Dues</div>
                    </div>
                </div>

                <div class="kpi-stamp-card">
                    <div class="kpi-stamp-icon">${icons.truck}</div>
                    <div class="kpi-stamp-meta">
                        <div class="kpi-stamp-val">${isInitialLoad ? '—' : Number(alerts.activeCatering || 0)}</div>
                        <div class="kpi-stamp-label">Active Catering Events</div>
                    </div>
                </div>

                <div class="kpi-stamp-card">
                    <div class="kpi-stamp-icon" style="${(lockedCount + failedWhCount) > 0 ? 'background: var(--danger-bg); color: var(--danger); border-color: var(--danger-border);' : ''}">
                        ${icons.shield}
                    </div>
                    <div class="kpi-stamp-meta">
                        <div class="kpi-stamp-val">${isInitialLoad ? '—' : `${lockedCount} / ${failedWhCount}`}</div>
                        <div class="kpi-stamp-label">
                            Locked Staff / Failed Webhooks
                            <button type="button"
                                    onclick="window.navigateTab('sessions')"
                                    style="border: none; background: transparent; padding: 0; margin-left: 6px; font-family: inherit; font-size: 11.5px; font-weight: 600; color: var(--accent); cursor: pointer;"
                                    title="Open Sessions & Logins workspace">
                                ${escapeHTML(activeSessionsBadgeText)} &rarr;
                            </button>
                        </div>
                    </div>
                </div>

                <div class="kpi-stamp-card">
                    <div class="kpi-stamp-icon" style="${totalSyncPending > 0 ? 'background: var(--warning-bg); color: var(--warning); border-color: var(--warning-border);' : ''}">
                        ${icons.cloud}
                    </div>
                    <div class="kpi-stamp-meta">
                        <div class="kpi-stamp-val">${totalSyncPending} Pending</div>
                        <div class="kpi-stamp-label">Offline Sync Queue (${offlineQueue.length} Q · ${unsyncedCount} Local)</div>
                    </div>
                </div>
            </div>

            <!-- 12-Column Executive Bento Grid -->
            <div class="bento-grid">
                <!-- Hero Revenue & Pacing Card (col-span-8) -->
                <div class="bento-card col-span-8">
                    <div class="bento-card-header">
                        <div>
                            <h3>Revenue & Pacing</h3>
                            <div class="bento-card-subtitle">${escapeHTML(rangeCfg.label || '')} · ${escapeHTML(telemetry?.scopeTitle || 'Enterprise Scope')}</div>
                        </div>
                        <span class="status-badge ${overviewState.loading ? 'badge-warning' : 'badge-active'}">
                            ${overviewState.loading ? 'Syncing...' : 'Live Ledger'}
                        </span>
                    </div>
                    <div class="bento-card-body">
                        <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 16px; padding-bottom: 16px; border-bottom: 1px solid var(--border-light);">
                            <div>
                                <div style="font-size: 11.5px; font-weight: 600; color: var(--text-muted); text-transform: uppercase; letter-spacing: 0.5px;">Gross Revenue</div>
                                <div class="tabular-nums" style="font-family: var(--font-heading); font-size: 24px; font-weight: 800; color: var(--text-primary); margin: 4px 0 6px;">
                                    ${isInitialLoad ? '—' : formatINR(kpis.currRevenue || 0)}
                                </div>
                                ${renderDeltaBadge(kpis.revDelta)}
                            </div>

                            <div>
                                <div style="font-size: 11.5px; font-weight: 600; color: var(--text-muted); text-transform: uppercase; letter-spacing: 0.5px;">Invoices</div>
                                <div class="tabular-nums" style="font-family: var(--font-heading); font-size: 24px; font-weight: 800; color: var(--text-primary); margin: 4px 0 6px;">
                                    ${isInitialLoad ? '—' : Number(kpis.currOrders || 0).toLocaleString('en-IN')}
                                </div>
                                ${renderDeltaBadge(kpis.ordDelta)}
                            </div>

                            <div>
                                <div style="font-size: 11.5px; font-weight: 600; color: var(--text-muted); text-transform: uppercase; letter-spacing: 0.5px;">Avg Ticket</div>
                                <div class="tabular-nums" style="font-family: var(--font-heading); font-size: 24px; font-weight: 800; color: var(--text-primary); margin: 4px 0 6px;">
                                    ${isInitialLoad ? '—' : formatINR(kpis.currAvg || 0)}
                                </div>
                                ${renderDeltaBadge(kpis.avgDelta)}
                            </div>
                        </div>

                        <div style="position: relative; height: 240px; width: 100%; margin-top: 16px;">
                            ${isInitialLoad
                                ? `<div style="height: 100%; display: flex; align-items: center; justify-content: center; color: var(--text-muted); font-size: 13px;">Loading sales timeline...</div>`
                                : (telemetry?.timeline?.buckets?.length
                                    ? `<canvas id="overview-revenue-chart"></canvas>`
                                    : renderEmptyState('No timeline buckets', 'Revenue comparison curve will render when telemetry buckets load.'))}
                        </div>

                        <div style="margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--border-light); font-size: 12px; color: var(--text-muted); line-height: 1.55;">
                            <div class="tabular-nums">
                                Prior comparison (${escapeHTML(rangeCfg.compareLabel || 'vs prior period')}):
                                <strong style="color: var(--text-secondary);">${formatINR(kpis.prevRevenue || 0)}</strong>
                                across <strong style="color: var(--text-secondary);">${Number(kpis.prevOrders || 0)}</strong> invoices
                                (Avg <strong style="color: var(--text-secondary);">${formatINR(kpis.prevAvg || 0)}</strong>).
                            </div>
                            <div class="tabular-nums">
                                Monthly target pacing:
                                <strong style="color: var(--text-secondary);">${target > 0 ? `${targetPct}% of ${formatINR(target)}` : 'No target configured for scope'}</strong>
                                · Active network total: <strong style="color: var(--text-secondary);">${formatINR(telemetry?.totalNetworkRev || 0)}</strong>.
                            </div>
                        </div>
                    </div>
                </div>

                <!-- Division & Branch Mix Card (col-span-4) -->
                <div class="bento-card col-span-4">
                    <div class="bento-card-header" style="flex-wrap: wrap;">
                        <div>
                            <h3>Division & Branch Mix</h3>
                            <div class="bento-card-subtitle">Proportional revenue share</div>
                        </div>
                        <div style="display: flex; gap: 6px; flex-wrap: wrap;">
                            <button type="button" class="pill-btn ${overviewState.mixTab === 'channels' ? 'active' : ''}" style="padding: 4px 10px; font-size: 11.5px;" onclick="window.setOverviewMixTab('channels')">Channels</button>
                            <button type="button" class="pill-btn ${overviewState.mixTab === 'branches' ? 'active' : ''}" style="padding: 4px 10px; font-size: 11.5px;" onclick="window.setOverviewMixTab('branches')">Branches</button>
                            <button type="button" class="pill-btn ${overviewState.mixTab === 'topItems' ? 'active' : ''}" style="padding: 4px 10px; font-size: 11.5px;" onclick="window.setOverviewMixTab('topItems')">Top Items</button>
                        </div>
                    </div>
                    <div class="bento-card-body">
                        ${isInitialLoad
                            ? `<div style="padding: 36px 0; text-align: center; color: var(--text-muted); font-size: 13px;">Loading mix telemetry...</div>`
                            : renderMixCardContent(telemetry)}
                    </div>
                </div>

                <!-- "Needs You" Manager Action Inbox (col-span-5) -->
                <div class="bento-card col-span-5">
                    <div class="bento-card-header">
                        <div>
                            <h3>Needs You</h3>
                            <div class="bento-card-subtitle">Live operational exceptions & sync backlog</div>
                        </div>
                        <span class="status-badge badge-warning tabular-nums">Action Inbox</span>
                    </div>
                    <div class="bento-card-body">
                        ${isInitialLoad
                            ? `<div style="padding: 32px 0; text-align: center; color: var(--text-muted); font-size: 13px;">Checking live alerts...</div>`
                            : renderNeedsYouInbox(alerts, offlineQueue, unsyncedCount, icons)}
                    </div>
                </div>

                <!-- Live Sales & Catering Stream (col-span-7) -->
                <div class="bento-card col-span-7">
                    <div class="bento-card-header">
                        <div>
                            <h3>Live Sales & Catering Stream</h3>
                            <div class="bento-card-subtitle">Click any transaction to inspect full breakdown</div>
                        </div>
                        <span class="tabular-nums" style="font-size: 12px; color: var(--text-muted); font-weight: 600;">
                            ${recentFeed.length} Recent
                        </span>
                    </div>
                    <div class="bento-card-body" style="padding: 0;">
                        ${isInitialLoad ? `
                            <div style="padding: 40px 20px; text-align: center; color: var(--text-muted); font-size: 13px;">Loading recent transactions...</div>
                        ` : recentFeed.length === 0 ? `
                            <div style="padding: 18px 20px;">
                                ${renderEmptyState('No Recent Transactions', 'No invoices or catering bookings were recorded in this scope and period.')}
                            </div>
                        ` : `
                            <div style="overflow-x: auto;">
                                <table class="corp-table">
                                    <thead>
                                        <tr>
                                            <th>Customer / Channel</th>
                                            <th>Branch</th>
                                            <th>Time</th>
                                            <th>Status</th>
                                            <th style="text-align: right;">Amount</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        ${recentFeed.map((tx, idx) => {
                                            const unitLabel = unitNameMap.get(tx.unitId) || tx.unitId || '-';
                                            const isCatering = tx.type === 'Catering';
                                            return `
                                                <tr style="cursor: pointer;" onclick="window.inspectTelemetryTransaction(${idx})" title="Click to inspect transaction details">
                                                    <td>
                                                        <div style="font-weight: 600; color: var(--text-primary);">${escapeHTML(tx.customer || 'Walk-in Guest')}</div>
                                                        <div style="font-size: 11.5px; color: var(--text-muted);">${escapeHTML(tx.channel || 'POS Counter')} · <span class="code-mono">${escapeHTML(tx.id || '')}</span></div>
                                                    </td>
                                                    <td style="font-size: 12.5px;">${escapeHTML(unitLabel)}</td>
                                                    <td class="tabular-nums" style="font-size: 12px; color: var(--text-muted); white-space: nowrap;">${escapeHTML(formatDateTime(tx.ms))}</td>
                                                    <td>
                                                        <span class="status-badge ${isCatering ? 'badge-warning' : 'badge-active'}">${escapeHTML(tx.status || 'Settled')}</span>
                                                    </td>
                                                    <td class="tabular-nums" style="text-align: right; font-weight: 700; color: var(--text-primary);">${formatINR(tx.amount || 0)}</td>
                                                </tr>
                                            `;
                                        }).join('')}
                                    </tbody>
                                </table>
                            </div>
                        `}
                    </div>
                </div>
            </div>
        </div>
    `;
};
