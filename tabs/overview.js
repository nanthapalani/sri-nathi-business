import { SecureAPIConnector, getOfflineQueueCount } from '/shared/db.js?v=16';
import {
    API_BASE,
    escapeHTML,
    formatDateTime,
    getIcons,
    renderEmptyState,
    showToast
} from '../utils.js';

const overviewState = {
    loading: false,
    loaded: false,
    error: null,
    configState: null,
    configNotice: null,
    sessionsSummary: null,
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

const overviewQueueState = { count: 0, fetchedAt: 0, fetching: false };
const refreshOverviewQueueCount = () => {
    if (overviewQueueState.fetching || (Date.now() - overviewQueueState.fetchedAt) < 5000) return;
    overviewQueueState.fetching = true;
    overviewQueueState.fetchedAt = Date.now();
    getOfflineQueueCount()
        .then((n) => {
            const next = Number(n || 0);
            if (next !== overviewQueueState.count) {
                overviewQueueState.count = next;
                if (window.currentTab === 'overview' && window.renderTabContentDOM) {
                    window.renderTabContentDOM();
                }
            }
        })
        .catch(() => {})
        .finally(() => { overviewQueueState.fetching = false; });
};
const getOfflineQueue = () => {
    refreshOverviewQueueCount();
    return new Array(overviewQueueState.count);
};

const serviceBadgeClass = (status) => {
    const s = String(status || '').toUpperCase();
    if (['HEALTHY', 'ONLINE', 'ENFORCING', 'SYNCHRONIZED', 'CONFIGURED', 'OPERATIONAL', 'PROTECTED'].includes(s)) {
        return 'badge-active';
    }
    if (['STANDBY', 'WARNING', 'DEGRADED', 'PENDING'].includes(s)) {
        return 'badge-warning';
    }
    return 'badge-danger';
};

export const refreshOverviewTelemetry = async (force = false) => {
    if (!force && overviewState.loading) return;

    const seq = ++overviewState.requestSeq;
    overviewState.loading = true;
    overviewState.error = null;

    if (window.currentTab === 'overview' && !overviewState.configState && window.renderTabContentDOM) {
        window.renderTabContentDOM();
    }

    const configUrl = `${API_BASE}/api/business/telemetry/config-state`;
    const sessionsUrl = `${API_BASE}/api/business/sessions`;

    try {
        const [configSettled, sessionsSettled] = await Promise.allSettled([
            fetch(configUrl, { headers: getAuthHeaders('GET', configUrl), cache: 'no-store' }),
            fetch(sessionsUrl, { headers: getAuthHeaders('GET', sessionsUrl), cache: 'no-store' })
        ]);

        if (seq !== overviewState.requestSeq) return;

        if (configSettled.status === 'fulfilled') {
            const cfgRes = configSettled.value;
            if (cfgRes.status === 401 && SecureAPIConnector?.handleAuthExpiry) {
                SecureAPIConnector.handleAuthExpiry();
                return;
            }
            if (cfgRes.ok) {
                const cfgJson = await cfgRes.json().catch(() => null);
                overviewState.configState = cfgJson?.data || cfgJson || null;
                overviewState.configNotice = null;
            } else if (cfgRes.status === 403) {
                overviewState.configState = null;
                overviewState.configNotice = 'System telemetry restricted to admin roles.';
            } else {
                const errBody = await cfgRes.json().catch(() => ({}));
                throw new Error(errBody.detail || `System telemetry error (${cfgRes.status})`);
            }
        } else {
            throw configSettled.reason || new Error('Failed to load system telemetry');
        }

        if (sessionsSettled.status === 'fulfilled' && sessionsSettled.value.ok) {
            const sessJson = await sessionsSettled.value.json().catch(() => null);
            const sessData = sessJson?.data || sessJson || null;
            overviewState.sessionsSummary = sessData?.summary || null;
            if (sessData) {
                window._sessionsTelemetryCache = { data: sessData, fetchedAt: Date.now() };
            }
        }

        overviewState.loaded = true;
        overviewState.error = null;
    } catch (err) {
        if (seq !== overviewState.requestSeq) return;
        overviewState.error = err?.message || 'Unable to load IT system telemetry';
        overviewState.loaded = true;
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

const renderITAlerts = (offlineQueue, unsyncedCount, inactiveUnitsCount, icons) => {
    const items = [
        {
            count: offlineQueue.length,
            title: 'Offline Mutation Queue',
            desc: `${offlineQueue.length} local queued operation${offlineQueue.length === 1 ? '' : 's'} awaiting backend replay`,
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
            isSyncBtn: true,
            action: 'window.syncBackend({ manual: true });'
        },
        {
            count: inactiveUnitsCount,
            title: 'Inactive Location Nodes',
            desc: `${inactiveUnitsCount} configured location${inactiveUnitsCount === 1 ? '' : 's'} currently marked inactive`,
            severity: 'warn',
            btnLabel: 'Locations',
            action: "window.navigateTab('branches');"
        }
    ];

    const activeItems = items.filter(it => it.count > 0);
    if (!activeItems.length) {
        return renderEmptyState(
            'All IT Checks Clear',
            '0 queued offline mutations, 0 unsynced local records, and all configured locations are active.',
            `<button type="button" class="btn btn-sm btn-secondary" onclick="window.navigateTab('infrastructure')">${icons.infrastructure} Open System Reliability</button>`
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
                            ${it.isSyncBtn ? `
                                <button type="button"
                                        class="btn btn-sm btn-secondary sync-trigger-btn ${window._syncUIState?.status === 'syncing' ? 'is-syncing' : ''}"
                                        data-sync-trigger="true"
                                        data-sync-popover="true"
                                        onclick="${it.action}">
                                    <span class="sync-btn-fill"></span>
                                    ${icons.refresh}
                                    <span class="sync-btn-label" data-idle-label="${escapeHTML(it.btnLabel)}">${escapeHTML(it.btnLabel)}</span>
                                </button>
                            ` : `
                                <button type="button" class="btn btn-sm btn-secondary" onclick="${it.action}">
                                    ${escapeHTML(it.btnLabel)}
                                </button>
                            `}
                        </div>
                    </div>
                `;
            }).join('')}
        </div>
    `;
};

export const renderOverviewTab = () => {
    const icons = getIcons();

    if (!overviewState.loaded && !overviewState.loading) {
        setTimeout(() => {
            refreshOverviewTelemetry(false);
        }, 0);
    }

    const configState = overviewState.configState;
    const isInitialLoad = overviewState.loading && !configState;
    const posture = configState?.posture || {};
    const services = Array.isArray(configState?.services) ? configState.services : [];
    const fleet = Array.isArray(configState?.fleet) ? configState.fleet : [];
    const adminActivity = Array.isArray(configState?.admin_activity) ? configState.admin_activity : [];

    const offlineQueue = getOfflineQueue();
    const unsyncedCount = typeof window.getUnsyncedCount === 'function' ? Number(window.getUnsyncedCount() || 0) : 0;
    const totalSyncPending = offlineQueue.length + unsyncedCount;

    const cachedSessionsData = window._sessionsTelemetryCache?.data || {};
    const userSessionRows = Array.isArray(cachedSessionsData.user_directory_logins) ? cachedSessionsData.user_directory_logins : [];
    const cachedSessionsSummary = overviewState.sessionsSummary || cachedSessionsData.summary;
    const activeSessionsCount = cachedSessionsSummary?.currently_online_sessions ?? posture.active_sessions ?? null;
    const activeSessionsLabel = activeSessionsCount !== null ? `${Number(activeSessionsCount)}` : '—';
    const activeUnits = Number(posture.active_units ?? fleet.filter(f => f.active).length);
    const totalUnits = Number(posture.total_units ?? fleet.length);
    const totalGroups = Number(posture.total_groups ?? 0);
    const inactiveUnitsCount = Math.max(0, totalUnits - activeUnits);
    const onlineRegisters = Number(posture.online_registers ?? 0);
    const totalRegisters = Number(posture.total_registers ?? 0);
    const dbLatencyText = posture.db_latency_ms !== undefined && posture.db_latency_ms !== null
        ? `${posture.db_latency_ms} ms`
        : '—';
    const migrationsCount = posture.migration_count !== undefined && posture.migration_count !== null
        ? Number(posture.migration_count)
        : null;
    const wsConns = Number(posture.ws_connections ?? 0);

    const postureLabel = posture.db_latency_ms !== undefined
        ? `DB ${posture.db_latency_ms}ms · ${wsConns} WS Node${wsConns === 1 ? '' : 's'}`
        : (overviewState.configNotice ? 'Restricted' : 'Telemetry Sync');

    const quickWorkspaces = [
        { tab: 'branches', title: 'Business Group & Location', desc: `${totalGroups} groups · ${activeUnits}/${totalUnits} active locations`, icon: icons.branch },
        { tab: 'access', title: 'User Roles & Permissions', desc: `${Number(posture.total_personnel ?? 0)} staff · ${Number(posture.bound_devices ?? 0)} bound devices`, icon: icons.access },
        { tab: 'sessions', title: 'Sessions & Logins', desc: `${activeSessionsLabel} active session(s) · IP & revoke controls`, icon: icons.shield },
        { tab: 'integrations', title: 'Connected Services', desc: 'Razorpay/UPI, Pine Labs, M365, Webhooks, OneDrive', icon: icons.integrations },
        { tab: 'data_studio', title: 'Master Data Explorer', desc: 'Groups, locations, change history & audit logs', icon: icons.dataStudio },
        { tab: 'infrastructure', title: 'System Reliability', desc: `Migrations: ${migrationsCount ?? '—'} · Backups: ${posture.backup_status || '—'}`, icon: icons.infrastructure }
    ];

    return `
        <div class="content-wrapper">
            <div class="page-header-block">
                <div class="page-title-text">
                    <h1>IT Operations Overview</h1>
                    <p>Live PostgreSQL health, active sessions, location nodes, connected services, and governance audit telemetry.</p>
                </div>
                <div class="page-header-actions">
                    <span class="system-pulse-pill" title="PostgreSQL & WebSocket sync status">
                        <span class="pulse-indicator"></span>
                        <span class="tabular-nums">${escapeHTML(postureLabel)}</span>
                    </span>
                    <button type="button" class="system-pulse-pill" onclick="window.navigateTab('sessions')" title="Inspect active user sessions, IPs, and locations">
                        <span class="pulse-indicator"></span>
                        <span class="tabular-nums">${activeSessionsCount !== null ? `${activeSessionsLabel} Active Session${Number(activeSessionsCount) === 1 ? '' : 's'}` : 'Sessions & Logins'}</span>
                    </button>
                    <button type="button" class="btn btn-secondary" onclick="window.refreshOverviewTelemetry(true)" ${overviewState.loading ? 'disabled' : ''}>
                        ${icons.refresh} ${overviewState.loading ? 'Refreshing...' : 'Refresh'}
                    </button>
                    <button type="button" class="btn btn-primary" onclick="window.navigateTab('integrations')">
                        ${icons.integrations} Connected Services
                    </button>
                </div>
            </div>

            ${overviewState.error && !configState ? `
                <div style="margin-bottom: 24px;">
                    ${renderEmptyState(
                        'Unable to Load System Telemetry',
                        overviewState.error,
                        `<button type="button" class="btn btn-primary" onclick="window.refreshOverviewTelemetry(true)">${icons.refresh} Retry Connection</button>`
                    )}
                </div>
            ` : ''}

            ${overviewState.configNotice && !configState ? `
                <div style="margin-bottom: 24px;">
                    ${renderEmptyState('Admin Privileges Required', overviewState.configNotice)}
                </div>
            ` : ''}

            <!-- 4-Column IT Micro-Status KPI Strip -->
            <div class="kpi-stamp-strip">
                <div class="kpi-stamp-card" style="cursor: pointer;" onclick="window.navigateTab('sessions')">
                    <div class="kpi-stamp-icon">${icons.shield}</div>
                    <div class="kpi-stamp-meta">
                        <div class="kpi-stamp-val tabular-nums">${isInitialLoad ? '—' : activeSessionsLabel}</div>
                        <div class="kpi-stamp-label">Active Sessions (${wsConns} WS node${wsConns === 1 ? '' : 's'})</div>
                    </div>
                </div>

                <div class="kpi-stamp-card" style="cursor: pointer;" onclick="window.navigateTab('branches')">
                    <div class="kpi-stamp-icon">${icons.branch}</div>
                    <div class="kpi-stamp-meta">
                        <div class="kpi-stamp-val tabular-nums">${isInitialLoad ? '—' : `${activeUnits} / ${totalUnits}`}</div>
                        <div class="kpi-stamp-label">Active Locations (${totalGroups} groups · ${onlineRegisters}/${totalRegisters} reg)</div>
                    </div>
                </div>

                <div class="kpi-stamp-card" style="cursor: pointer;" onclick="window.navigateTab('infrastructure')">
                    <div class="kpi-stamp-icon">${icons.infrastructure}</div>
                    <div class="kpi-stamp-meta">
                        <div class="kpi-stamp-val tabular-nums">${isInitialLoad ? '—' : escapeHTML(dbLatencyText)}</div>
                        <div class="kpi-stamp-label">PostgreSQL Probe (${migrationsCount ?? '—'} migrations)</div>
                    </div>
                </div>

                <div class="kpi-stamp-card" style="cursor: pointer;" onclick="window.navigateTab('infrastructure')">
                    <div class="kpi-stamp-icon" style="${totalSyncPending > 0 ? 'background: var(--warning-bg); color: var(--warning); border-color: var(--warning-border);' : ''}">
                        ${icons.cloud}
                    </div>
                    <div class="kpi-stamp-meta">
                        <div class="kpi-stamp-val tabular-nums">${totalSyncPending} Pending</div>
                        <div class="kpi-stamp-label">Offline Sync Queue (${offlineQueue.length} Q · ${unsyncedCount} Local)</div>
                    </div>
                </div>
            </div>

            <!-- 12-Column IT Governance Bento Grid -->
            <div class="bento-grid">
                <!-- Core Services Health (col-span-7) -->
                <div class="bento-card col-span-7">
                    <div class="bento-card-header">
                        <div>
                            <h3>Platform Services Health</h3>
                            <div class="bento-card-subtitle">Live status probes from PostgreSQL &amp; FastAPI runtime</div>
                        </div>
                        <span class="status-badge ${overviewState.loading ? 'badge-warning' : 'badge-active'}">
                            ${overviewState.loading ? 'Probing...' : `${services.length} Service${services.length === 1 ? '' : 's'}`}
                        </span>
                    </div>
                    <div class="bento-card-body">
                        ${isInitialLoad ? `
                            <div style="padding: 32px 0; text-align: center; color: var(--text-muted); font-size: 13px;">Checking platform services...</div>
                        ` : services.length === 0 ? `
                            ${renderEmptyState('No Service Telemetry', 'Service health probes will appear once telemetry responds.')}
                        ` : `
                            <div style="display: flex; flex-direction: column;">
                                ${services.map(svc => `
                                    <div class="property-row" style="padding: 12px 0;">
                                        <div style="min-width: 0; padding-right: 12px;">
                                            <div class="property-label" style="font-size: 13px;">${escapeHTML(svc.name || 'Service')}</div>
                                            <div class="property-desc" style="font-size: 12px;">${escapeHTML(svc.detail || '')}</div>
                                        </div>
                                        <div style="display: flex; align-items: center; gap: 10px; flex-shrink: 0;">
                                            ${svc.latency_ms !== undefined && svc.latency_ms !== null ? `<span class="tabular-nums" style="font-size: 12px; color: var(--text-muted);">${escapeHTML(String(svc.latency_ms))} ms</span>` : ''}
                                            <span class="status-badge ${serviceBadgeClass(svc.status)}">${escapeHTML(svc.status || 'UNKNOWN')}</span>
                                        </div>
                                    </div>
                                `).join('')}
                            </div>
                        `}
                    </div>
                </div>

                <!-- Needs You IT Action Inbox (col-span-5) -->
                <div class="bento-card col-span-5">
                    <div class="bento-card-header">
                        <div>
                            <h3>Action Queue</h3>
                            <div class="bento-card-subtitle">Sync backlog &amp; inactive node checks</div>
                        </div>
                        <span class="status-badge ${totalSyncPending + inactiveUnitsCount > 0 ? 'badge-warning' : 'badge-active'} tabular-nums">
                            ${totalSyncPending + inactiveUnitsCount > 0 ? 'Review' : 'Clear'}
                        </span>
                    </div>
                    <div class="bento-card-body">
                        ${isInitialLoad
                            ? `<div style="padding: 32px 0; text-align: center; color: var(--text-muted); font-size: 13px;">Checking IT queues...</div>`
                            : renderITAlerts(offlineQueue, unsyncedCount, inactiveUnitsCount, icons)}
                    </div>
                </div>

                <!-- IT Workspaces Quick Launch (col-span-12) -->
                <div class="bento-card col-span-12">
                    <div class="bento-card-header">
                        <div>
                            <h3>IT Administration Modules</h3>
                            <div class="bento-card-subtitle">Direct access to infrastructure, identity, gateways, and governance</div>
                        </div>
                    </div>
                    <div class="bento-card-body">
                        <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 12px;">
                            ${quickWorkspaces.map(w => `
                                <button type="button"
                                        onclick="window.navigateTab('${w.tab}')"
                                        style="text-align: left; padding: 14px 16px; border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--bg-surface-secondary); cursor: pointer; display: flex; align-items: flex-start; gap: 12px; color: inherit;">
                                    <div style="color: var(--accent); flex-shrink: 0; margin-top: 2px;">${w.icon}</div>
                                    <div style="min-width: 0;">
                                        <div style="font-size: 13px; font-weight: 700; color: var(--text-primary);">${escapeHTML(w.title)}</div>
                                        <div style="font-size: 12px; color: var(--text-muted); margin-top: 3px;">${escapeHTML(w.desc)}</div>
                                    </div>
                                </button>
                            `).join('')}
                        </div>
                    </div>
                </div>

                <!-- Users & Session Posture (col-span-12) -->
                <div class="bento-card col-span-12">
                    <div class="bento-card-header">
                        <div>
                            <h3>Users &amp; Last Login Posture</h3>
                            <div class="bento-card-subtitle">Live presence, active portals, IP address, and location for every user</div>
                        </div>
                        <button type="button" class="btn btn-sm btn-secondary" onclick="window.navigateTab('sessions')">
                            ${icons.shield} Manage All Sessions &rarr;
                        </button>
                    </div>
                    <div class="bento-card-body" style="padding: 0;">
                        ${isInitialLoad ? `
                            <div style="padding: 32px 20px; text-align: center; color: var(--text-muted); font-size: 13px;">Loading user sessions...</div>
                        ` : userSessionRows.length === 0 ? `
                            <div style="padding: 18px 20px;">
                                ${renderEmptyState('No User Session Data', 'User login telemetry will appear once accounts authenticate.')}
                            </div>
                        ` : `
                            <div style="overflow-x: auto;">
                                <table class="corp-table">
                                    <thead>
                                        <tr>
                                            <th>User</th>
                                            <th>Presence</th>
                                            <th>Active Portals</th>
                                            <th>Last IP &amp; Location</th>
                                            <th>Last Logged In</th>
                                            <th style="text-align: right;">History</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        ${userSessionRows.slice(0, 8).map(u => {
                                            const empId = u.employee_id || u.id || '';
                                            const empName = u.employee_name || u.name || empId;
                                            const pres = String(u.presence || (u.is_online ? 'ONLINE' : (u.last_login_at ? 'OFFLINE' : 'NEVER'))).toUpperCase();
                                            const badgeCls = pres === 'ONLINE' ? 'badge-active' : (pres === 'IDLE' ? 'badge-warning' : 'session-badge-stale');
                                            const portals = Array.isArray(u.active_portals) && u.active_portals.length ? u.active_portals.join(', ') : (u.last_login_portal || '-');
                                            return `
                                                <tr>
                                                    <td>
                                                        <div style="font-weight: 600; color: var(--text-primary);">${escapeHTML(empName)}</div>
                                                        <div style="font-size: 11px; color: var(--text-muted);"><span class="code-mono">${escapeHTML(empId)}</span> &middot; ${escapeHTML(u.group_name || u.unit_display || u.role || '')}</div>
                                                    </td>
                                                    <td>
                                                        <span class="status-badge ${badgeCls} tabular-nums">
                                                            ${escapeHTML(pres)}${u.active_session_count > 1 ? ` (${u.active_session_count})` : ''}
                                                        </span>
                                                    </td>
                                                    <td style="font-size: 12px; color: var(--text-secondary);">${escapeHTML(portals)}</td>
                                                    <td style="font-size: 12px;">
                                                        <code class="code-mono" style="font-weight: 600;">${escapeHTML(u.last_login_ip || '-')}</code>
                                                        <div style="font-size: 11px; color: var(--text-muted);">${escapeHTML(u.last_login_location || '-')}</div>
                                                    </td>
                                                    <td class="tabular-nums" style="font-size: 12px; color: var(--text-muted); white-space: nowrap;">${u.last_login_at ? escapeHTML(formatDateTime(u.last_login_at)) : 'Never'}</td>
                                                    <td style="text-align: right;">
                                                        <button type="button" class="btn btn-sm btn-secondary" onclick="window.openUserSessionHistory && window.openUserSessionHistory('${escapeHTML(empId)}', '${escapeHTML(String(empName).replace(/'/g, "\\'"))}')">
                                                            Details
                                                        </button>
                                                    </td>
                                                </tr>
                                            `;
                                        }).join('')}
                                    </tbody>
                                </table>
                            </div>
                        `}
                    </div>
                </div>

                <!-- Recent Audit Trail Events (col-span-12) -->
                <div class="bento-card col-span-12">
                    <div class="bento-card-header">
                        <div>
                            <h3>Recent Audit Events</h3>
                            <div class="bento-card-subtitle">Latest configuration &amp; security mutations from PostgreSQL</div>
                        </div>
                        <button type="button" class="btn btn-sm btn-secondary" onclick="window.navigateTab('activity')">
                            ${icons.activity} Full Audit Trail
                        </button>
                    </div>
                    <div class="bento-card-body" style="padding: 0;">
                        ${isInitialLoad ? `
                            <div style="padding: 36px 20px; text-align: center; color: var(--text-muted); font-size: 13px;">Loading audit stream...</div>
                        ` : adminActivity.length === 0 ? `
                            <div style="padding: 18px 20px;">
                                ${renderEmptyState('No Recent Audit Events', 'No configuration or administrative events have been logged yet.')}
                            </div>
                        ` : `
                            <div style="overflow-x: auto;">
                                <table class="corp-table">
                                    <thead>
                                        <tr>
                                            <th>Action</th>
                                            <th>Table / Record</th>
                                            <th>Changed By</th>
                                            <th>Timestamp</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        ${adminActivity.map(a => `
                                            <tr>
                                                <td><span class="status-badge badge-active">${escapeHTML(a.action || 'MUTATION')}</span></td>
                                                <td>
                                                    <span class="code-mono" style="font-weight: 600;">${escapeHTML(a.table_name || 'system')}</span>
                                                    <span style="color: var(--text-muted); margin-left: 6px; font-size: 12px;">${escapeHTML(a.record_id || '-')}</span>
                                                </td>
                                                <td style="font-size: 12.5px;">${escapeHTML(a.changed_by || 'System')}</td>
                                                <td class="tabular-nums" style="font-size: 12px; color: var(--text-muted); white-space: nowrap;">${escapeHTML(formatDateTime(a.timestamp))}</td>
                                            </tr>
                                        `).join('')}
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
