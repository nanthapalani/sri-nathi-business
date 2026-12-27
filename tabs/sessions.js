import { getDB, SecureAPIConnector } from '/shared/db.js?v=17';
import {
    infoIcon,
    API_BASE,
    escapeHTML,
    formatDateTime,
    getIcons,
    openSlideDrawer,
    renderEmptyState,
    showLoading,
    hideLoading,
    showToast
} from '../utils.js?v=2';

const PORTAL_META = {
    ALL: { label: 'All Portals', badgeClass: 'portal-badge-slate' },
    admin_console: { label: 'Admin Console', badgeClass: 'portal-badge-gold' },
    sales: { label: 'Sales', badgeClass: 'portal-badge-emerald' },
    hrms: { label: 'HRMS', badgeClass: 'portal-badge-blue' },
    fin: { label: 'Finance', badgeClass: 'portal-badge-purple' },
    customer: { label: 'Customer', badgeClass: 'portal-badge-blue' },
    desktop: { label: 'Desktop', badgeClass: 'portal-badge-slate' }
};

const PORTAL_FILTERS = ['ALL', 'admin_console', 'sales', 'hrms', 'fin', 'customer'];

const sessionsState = {
    loading: false,
    loaded: false,
    error: null,
    data: null,
    lastFetchedAt: 0,
    portalFilter: 'ALL',
    presenceFilter: 'ALL',
    directoryFilter: 'ALL',
    searchQuery: '',
    refreshTimer: null,
    revokingId: null,
    expandedEmpIds: {}
};

// Default to 'directory' (All Users) so IT admins immediately see session details of EVERY user
if (!window.sessionsViewTab) {
    window.sessionsViewTab = 'directory';
}

const getAuthToken = () => {
    try {
        if (window.SecureStorage?.getItem) {
            const t = window.SecureStorage.getItem('sri_nathi_jwt_token') || window.SecureStorage.getItem('sri_nathi_token');
            if (t) return t;
        }
    } catch (_) {}
    return (
        localStorage.getItem('sri_nathi_jwt_token') ||
        localStorage.getItem('sri_nathi_token') ||
        sessionStorage.getItem('sri_nathi_jwt_token') ||
        sessionStorage.getItem('sri_nathi_token') ||
        localStorage.getItem('sri_nathi_session_token') ||
        sessionStorage.getItem('sri_nathi_session_token') ||
        ''
    );
};

const getAuthHeaders = (method = 'GET', url = '', body = '') => {
    if (SecureAPIConnector && typeof SecureAPIConnector.getHeaders === 'function') {
        const hdrs = SecureAPIConnector.getHeaders(method, url, body);
        if (!hdrs['Authorization']) {
            const t = getAuthToken();
            if (t) hdrs['Authorization'] = `Bearer ${t}`;
        }
        return hdrs;
    }
    const token = getAuthToken();
    return {
        'Content-Type': 'application/json',
        ...(token ? { 'Authorization': `Bearer ${token}` } : {})
    };
};

const unwrapPayload = (json) => {
    if (!json || typeof json !== 'object') return {};
    if (json.data && typeof json.data === 'object' && !Array.isArray(json.data)) {
        return json.data;
    }
    return json;
};

const normalizePortalKey = (portal) => {
    const raw = String(portal || '').trim().toLowerCase();
    if (!raw) return 'admin_console';
    if (raw === 'admin' || raw === 'business' || raw === 'admin_console' || raw === 'business_console') return 'admin_console';
    if (raw === 'sales' || raw === 'pos' || raw === 'operations') return 'sales';
    if (raw === 'hrms' || raw === 'hr') return 'hrms';
    if (raw === 'fin' || raw === 'finance') return 'fin';
    if (raw === 'desktop' || raw === 'electron') return 'desktop';
    return raw;
};

const renderPortalBadge = (portal) => {
    const key = normalizePortalKey(portal);
    const meta = PORTAL_META[key] || { label: portal || 'Portal', badgeClass: 'portal-badge-slate' };
    return `<span class="portal-badge ${meta.badgeClass}">${escapeHTML(meta.label)}</span>`;
};

const renderZoneBadge = (zone) => {
    const z = String(zone || '').toUpperCase();
    if (!z) return '';
    if (z === 'LAN') return `<span class="zone-badge zone-lan">LAN</span>`;
    if (z === 'VPN') return `<span class="zone-badge zone-vpn">VPN</span>`;
    if (z === 'PUBLIC') return `<span class="zone-badge zone-public">PUBLIC</span>`;
    return `<span class="zone-badge">${escapeHTML(z)}</span>`;
};

const renderGeoLocationCell = (row) => {
    const source = String(row.geo_source || '').toUpperCase();
    const label = row.location_label || row.last_login_location || 'Unknown Location';
    const hasCoords = row.latitude !== null && row.latitude !== undefined && row.longitude !== null && row.longitude !== undefined && !Number.isNaN(Number(row.latitude)) && !Number.isNaN(Number(row.longitude));
    const coordsText = hasCoords ? `${Number(row.latitude).toFixed(5)}, ${Number(row.longitude).toFixed(5)}` : '';
    const tooltip = hasCoords ? `GPS Coordinates: ${coordsText}` : (source ? `Source: ${source}` : 'Location Telemetry');

    let sourceTag = 'IP';
    let sourceClass = 'geo-source-ip';
    if (source === 'GPS_EXACT') {
        sourceTag = 'GPS';
        sourceClass = 'geo-source-gps';
    } else if (source === 'LAN_UNIT') {
        sourceTag = 'BRANCH';
        sourceClass = 'geo-source-lan';
    }

    const pinSvg = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path><circle cx="12" cy="10" r="3"></circle></svg>`;

    return `
        <div class="session-location-cell" title="${escapeHTML(tooltip)}">
            <span class="geo-source-pill ${sourceClass}">${pinSvg} ${escapeHTML(sourceTag)}</span>
            <span class="session-location-text">${escapeHTML(label)}</span>
        </div>
    `;
};

const formatRelativeTime = (iso) => {
    if (!iso) return '-';
    const ms = new Date(iso).getTime();
    if (!Number.isFinite(ms)) return '-';
    const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
    if (diffSec < 15) return 'Just now';
    if (diffSec < 60) return `${diffSec}s ago`;
    const mins = Math.floor(diffSec / 60);
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    const days = Math.floor(hrs / 24);
    return `${days}d ago`;
};

const resolveBranchGroupLabel = (row, unitMap, groupMap) => {
    if (row.unit_display || row.branch_label || row.unit_label) {
        return row.unit_display || row.branch_label || row.unit_label;
    }
    const uid = row.unit_id || row.unitId || '';
    const gid = row.group_id || row.groupId || row.org_code || '';
    const parts = [];
    if (uid && uid !== 'ALL') {
        const u = unitMap.get(uid);
        parts.push(u ? (u.code ? `${u.code} · ${u.name}` : u.name) : uid);
    }
    if (gid && gid !== 'ALL') {
        const g = groupMap.get(gid);
        parts.push(g ? (g.name || g.code || gid) : gid);
    }
    return parts.join(' · ') || 'Enterprise Global';
};

const getLookupMaps = () => {
    const db = getDB();
    const units = db.units || [];
    const groups = typeof window.getDynamicBusinessGroups === 'function'
        ? window.getDynamicBusinessGroups(true)
        : (db.business_groups || []);
    return {
        unitMap: new Map(units.map(u => [u.id, u])),
        groupMap: new Map(groups.map(g => [g.id, g]))
    };
};

const isToday = (iso) => {
    if (!iso) return false;
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return false;
    const now = new Date();
    return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
};

const stopSessionsAutoRefresh = () => {
    if (sessionsState.refreshTimer) {
        clearInterval(sessionsState.refreshTimer);
        sessionsState.refreshTimer = null;
    }
};

const ensureSessionsAutoRefresh = () => {
    if (sessionsState.refreshTimer) return;
    sessionsState.refreshTimer = setInterval(() => {
        if (window.currentTab !== 'sessions') {
            stopSessionsAutoRefresh();
            return;
        }
        fetchSessionsTelemetry(true);
    }, 15000);
};

export const fetchSessionsTelemetry = async (silent = false) => {
    if (sessionsState.loading && silent) return;
    sessionsState.loading = true;
    if (!silent && !sessionsState.data && window.currentTab === 'sessions' && window.renderTabContentDOM) {
        window.renderTabContentDOM();
    }

    const url = `${API_BASE}/api/business/sessions`;
    try {
        const res = await fetch(url, {
            headers: getAuthHeaders('GET', url),
            cache: 'no-store'
        });
        if (res.status === 401) {
            if (typeof window.handleConsoleSignOut === 'function') {
                window.handleConsoleSignOut({ skipLogoutApi: true, reason: 'Session expired or revoked' });
            } else if (SecureAPIConnector?.handleAuthExpiry) {
                SecureAPIConnector.handleAuthExpiry();
            }
            return;
        }
        if (!res.ok) {
            const errBody = await res.json().catch(() => ({}));
            throw new Error(errBody.detail || `Failed to load session telemetry (${res.status})`);
        }
        const json = await res.json();
        const data = unwrapPayload(json);
        sessionsState.data = data;
        sessionsState.loaded = true;
        sessionsState.lastFetchedAt = Date.now();
        sessionsState.error = null;
        window._sessionsTelemetryCache = { data, fetchedAt: sessionsState.lastFetchedAt };
    } catch (err) {
        sessionsState.error = err?.message || 'Unable to fetch session telemetry';
        if (!silent) showToast(sessionsState.error, 'error');
    } finally {
        sessionsState.loading = false;
        if (window.currentTab === 'sessions') {
            updateSessionsDOM();
        }
    }
};
window.fetchSessionsTelemetry = fetchSessionsTelemetry;

const matchesSearch = (haystackParts, query) => {
    if (!query) return true;
    const text = haystackParts.filter(Boolean).join(' ').toLowerCase();
    return text.includes(query);
};

const computeViewCollections = () => {
    const data = sessionsState.data || {};
    const activeSessions = Array.isArray(data.active_sessions) ? data.active_sessions : [];
    const directory = Array.isArray(data.user_directory_logins) ? data.user_directory_logins : [];
    const events = Array.isArray(data.recent_auth_events) ? data.recent_auth_events : [];
    const summary = data.summary || {};

    const { unitMap, groupMap } = getLookupMaps();
    const query = (sessionsState.searchQuery || '').trim().toLowerCase();
    const portalFilter = sessionsState.portalFilter || 'ALL';
    const dirFilter = sessionsState.directoryFilter || 'ALL';

    const activeByEmp = new Map();
    activeSessions.forEach(s => {
        const key = String(s.employee_id || '');
        if (!key) return;
        if (!activeByEmp.has(key)) activeByEmp.set(key, []);
        activeByEmp.get(key).push(s);
    });

    const portalCounts = { ALL: activeSessions.length, admin_console: 0, sales: 0, hrms: 0, fin: 0, customer: 0 };
    activeSessions.forEach(s => {
        const key = normalizePortalKey(s.target_portal);
        if (key in portalCounts) portalCounts[key] += 1;
    });

    const filteredActive = activeSessions.filter(s => {
        const key = normalizePortalKey(s.target_portal);
        if (portalFilter !== 'ALL' && key !== portalFilter) return false;
        if (sessionsState.presenceFilter !== 'ALL' && String(s.presence || 'ONLINE').toUpperCase() !== sessionsState.presenceFilter) return false;
        const branchLabel = resolveBranchGroupLabel(s, unitMap, groupMap);
        return matchesSearch([
            s.employee_name,
            s.employee_id,
            s.role,
            s.ip_address,
            s.location_label,
            s.device_label,
            branchLabel,
            PORTAL_META[key]?.label || s.target_portal
        ], query);
    });

    const filteredDirectory = directory.filter(u => {
        const isOnline = Boolean(u.is_online || Number(u.active_session_count || 0) > 0);
        const pres = String(u.presence || (isOnline ? 'ONLINE' : (u.last_login_at ? 'OFFLINE' : 'NEVER'))).toUpperCase();
        const hasLogin = Boolean(u.last_login_at);
        const pKey = u.last_login_portal ? normalizePortalKey(u.last_login_portal) : '';

        if (portalFilter !== 'ALL') {
            const matchesActivePortal = Array.isArray(u.active_portals) && u.active_portals.some(p => normalizePortalKey(p) === portalFilter);
            if (!matchesActivePortal && pKey !== portalFilter) return false;
        }
        if (dirFilter === 'ONLINE' && pres !== 'ONLINE') return false;
        if (dirFilter === 'IDLE_STALE' && pres !== 'IDLE' && pres !== 'STALE') return false;
        if (dirFilter === 'OFFLINE' && isOnline) return false;
        if (dirFilter === 'NEVER' && hasLogin) return false;
        if (dirFilter === 'LOCKED' && !u.is_locked) return false;

        const branchLabel = resolveBranchGroupLabel(u, unitMap, groupMap);
        return matchesSearch([
            u.employee_name || u.name,
            u.employee_id || u.id,
            u.role,
            u.group_name,
            u.last_login_ip,
            u.last_login_location,
            u.last_device_label,
            branchLabel,
            pKey ? (PORTAL_META[pKey]?.label || u.last_login_portal) : ''
        ], query);
    });

    const filteredEvents = events.filter(ev => {
        const pKey = ev.target_portal || ev.portal ? normalizePortalKey(ev.target_portal || ev.portal) : '';
        if (portalFilter !== 'ALL' && pKey !== portalFilter) return false;
        return matchesSearch([
            ev.employee_name,
            ev.employee_id,
            ev.emp_id,
            ev.action,
            ev.event_type,
            ev.status,
            ev.ip_address,
            ev.location_label,
            ev.details
        ], query);
    });

    const computedLoggedToday = new Set([
        ...activeSessions.filter(s => isToday(s.logged_in_at)).map(s => s.employee_id),
        ...directory.filter(u => isToday(u.last_login_at)).map(u => u.employee_id || u.id)
    ].filter(Boolean)).size;

    const kpis = {
        activeSessions: summary.currently_online_sessions ?? activeSessions.length,
        onlineNow: summary.online_now_count ?? activeSessions.filter(s => s.presence === 'ONLINE').length,
        idleCount: summary.idle_count ?? activeSessions.filter(s => s.presence === 'IDLE').length,
        staleCount: summary.stale_count ?? activeSessions.filter(s => s.presence === 'STALE').length,
        uniqueOnline: summary.unique_users_online ?? new Set(activeSessions.map(s => s.employee_id).filter(Boolean)).size,
        loggedInToday: summary.logged_in_today ?? computedLoggedToday,
        externalSessions: summary.external_ip_sessions ?? activeSessions.filter(s => String(s.network_zone || '').toUpperCase() === 'PUBLIC').length,
        neverLoggedIn: summary.never_logged_in_count ?? directory.filter(u => !u.last_login_at).length,
        totalStaff: summary.total_staff ?? directory.length
    };

    return {
        activeSessions,
        activeByEmp,
        directory,
        events,
        filteredActive,
        filteredDirectory,
        filteredEvents,
        portalCounts,
        kpis,
        unitMap,
        groupMap
    };
};

const renderActiveSessionsTable = (collections, icons) => {
    const { filteredActive, unitMap, groupMap } = collections;

    if (sessionsState.loading && !sessionsState.loaded) {
        return `
            <div style="padding: 48px 20px; text-align: center; color: var(--text-muted); font-size: 13px;">
                Loading live session telemetry...
            </div>
        `;
    }

    if (!filteredActive.length) {
        return `
            <div style="padding: 20px;">
                ${renderEmptyState(
                    'No active sessions match',
                    sessionsState.portalFilter !== 'ALL' || sessionsState.searchQuery
                        ? 'Try selecting All Portals or clearing your search filter.'
                        : 'There are currently no active authenticated sessions recorded in PostgreSQL.',
                    sessionsState.portalFilter !== 'ALL' || sessionsState.searchQuery
                        ? `<button type="button" class="btn btn-sm btn-secondary" onclick="window.resetSessionsFilters()">Clear Filters</button>`
                        : ''
                )}
            </div>
        `;
    }

    return `
        <div style="overflow-x: auto;">
            <table class="corp-table">
                <thead>
                    <tr>
                        <th>User &amp; Role</th>
                        <th>Portal</th>
                        <th>Branch / Group</th>
                        <th>IP Address</th>
                        <th>Location</th>
                        <th>Device / Browser</th>
                        <th>Logged In At</th>
                        <th>Last Active</th>
                        <th style="text-align: right;">Action</th>
                    </tr>
                </thead>
                <tbody>
                    ${filteredActive.map(s => {
                        const empId = s.employee_id || '';
                        const empName = s.employee_name || empId || 'Unknown';
                        const branchLabel = resolveBranchGroupLabel(s, unitMap, groupMap);
                        const isRevoking = sessionsState.revokingId === s.id;
                        const safeId = escapeHTML(s.id || '');
                        const safeEmpId = escapeHTML(empId);
                        const safeEmpName = escapeHTML(empName);
                        const isCurrent = Boolean(s.is_current_session);
                        const initials = escapeHTML(String(empName).trim().split(/\s+/).map(p => p[0]).join('').slice(0, 2).toUpperCase() || 'SN');

                        return `
                            <tr class="${isCurrent ? 'session-row-current' : ''}">
                                <td>
                                    <div style="display: flex; align-items: center; gap: 10px;">
                                        <div class="monogram-badge ${isCurrent ? 'badge-orange' : 'badge-slate'}" style="width: 30px; height: 30px; font-size: 11px;">
                                            ${initials}
                                        </div>
                                        <div style="min-width: 0;">
                                            <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
                                                <button type="button" class="session-user-link" onclick="window.openUserSessionHistory('${safeEmpId}', '${escapeHTML(empName.replace(/'/g, "\\'"))}')" title="View session & login history">
                                                    ${safeEmpName}
                                                </button>
                                                ${isCurrent ? `<span class="this-session-pill">This Session</span>` : ''}
                                            </div>
                                            <div style="display: flex; align-items: center; gap: 6px; font-size: 11.5px; color: var(--text-muted); margin-top: 2px;">
                                                <span class="code-mono">${safeEmpId}</span>
                                                <span>&middot;</span>
                                                <span>${escapeHTML(s.role || 'Staff')}</span>
                                            </div>
                                        </div>
                                    </div>
                                </td>
                                <td>${renderPortalBadge(s.target_portal)}</td>
                                <td style="font-size: 12.5px; color: var(--text-secondary);">${escapeHTML(branchLabel)}</td>
                                <td>
                                    <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
                                        <code class="code-mono" style="font-size: 12px; font-weight: 600; color: var(--text-primary);">${escapeHTML(s.ip_address || '-')}</code>
                                        ${renderZoneBadge(s.network_zone)}
                                    </div>
                                </td>
                                <td>${renderGeoLocationCell(s)}</td>
                                <td>
                                    <span style="font-size: 12.5px; color: var(--text-secondary);" title="${escapeHTML(s.user_agent || '')}">
                                        ${escapeHTML(s.device_label || 'Browser Session')}
                                    </span>
                                </td>
                                <td class="tabular-nums" style="font-size: 12px; color: var(--text-muted); white-space: nowrap;">
                                    ${escapeHTML(formatDateTime(s.logged_in_at))}
                                </td>
                                <td class="tabular-nums" style="white-space: nowrap;" title="${escapeHTML(formatDateTime(s.last_seen_at))}">
                                    <div style="font-size: 12.5px; font-weight: 600; color: var(--text-primary);">${escapeHTML(formatRelativeTime(s.last_seen_at))}</div>
                                    <div style="font-size: 11px; color: var(--text-muted);">${escapeHTML(formatDateTime(s.last_seen_at))}</div>
                                </td>
                                <td style="text-align: right; white-space: nowrap;">
                                    <button type="button"
                                            class="btn btn-sm btn-secondary"
                                            style="color: var(--danger-text); border-color: var(--danger-border); background: var(--danger-bg);"
                                            ${isRevoking ? 'disabled' : ''}
                                            onclick="window.revokeActiveSession('${safeId}', '${escapeHTML(empName.replace(/'/g, "\\'"))}', ${isCurrent})">
                                        ${icons.cross} ${isRevoking ? 'Revoking...' : 'Revoke'}
                                    </button>
                                </td>
                            </tr>
                        `;
                    }).join('')}
                </tbody>
            </table>
        </div>
    `;
};

const cleanIpDisplay = (ip) => {
    const raw = String(ip || '').trim();
    if (!raw) return '';
    if (raw.startsWith('[') && raw.includes(']')) return raw.slice(1, raw.indexOf(']'));
    const parts = raw.split(':');
    if (parts.length === 2 && /^\d+$/.test(parts[1])) return parts[0];
    return raw;
};

const formatIdleAge = (sec) => {
    if (sec === null || sec === undefined || Number.isNaN(Number(sec))) return '';
    const s = Math.max(0, Math.floor(Number(sec)));
    if (s < 60) return `${s}s`;
    const m = Math.floor(s / 60);
    if (m < 60) return `${m}m`;
    const h = Math.floor(m / 60);
    return `${h}h ${m % 60}m`;
};

const renderPresenceBadge = (presence, opts = {}) => {
    const p = String(presence || 'OFFLINE').toUpperCase();
    const count = Number(opts.count || 0);
    const idleSec = opts.idleSeconds;
    const locked = Boolean(opts.isLocked);
    const suffix = count > 1 ? ` (${count})` : '';
    const idleHint = (idleSec != null && p !== 'ONLINE' && p !== 'OFFLINE' && p !== 'NEVER') ? ` · ${formatIdleAge(idleSec)}` : '';
    const lockedTag = locked ? `<span class="status-badge badge-danger" style="font-size:10px; padding:1px 6px; margin-left:4px;">Locked</span>` : '';

    if (p === 'ONLINE') {
        return `<span class="status-badge badge-active tabular-nums"><span class="session-dot online"></span>Online${suffix}</span>${lockedTag}`;
    }
    if (p === 'IDLE') {
        return `<span class="status-badge badge-warning tabular-nums"><span class="session-dot idle"></span>Idle${suffix}${idleHint}</span>${lockedTag}`;
    }
    if (p === 'STALE') {
        return `<span class="status-badge tabular-nums session-badge-stale"><span class="session-dot stale"></span>Stale${suffix}${idleHint}</span>${lockedTag}`;
    }
    if (p === 'NEVER') {
        return `<span class="status-badge session-badge-stale"><span class="session-dot offline"></span>Never Logged In</span>${lockedTag}`;
    }
    return `<span class="status-badge session-badge-offline"><span class="session-dot offline"></span>Offline</span>${lockedTag}`;
};

const renderIpWithCopy = (ip) => {
    const clean = cleanIpDisplay(ip);
    if (!clean) return '<span style="color: var(--text-muted);">-</span>';
    const safe = escapeHTML(clean);
    return `
        <span class="session-ip-wrap">
            <code class="code-mono" style="font-size: 12px; font-weight: 600; color: var(--text-primary);">${safe}</code>
            <button type="button" class="session-copy-btn" onclick="window.copySessionIp('${safe}')" title="Copy IP address" aria-label="Copy IP address">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>
            </button>
        </span>
    `;
};

const renderDirectoryTable = (collections, icons) => {
    const { filteredDirectory, activeByEmp, unitMap, groupMap } = collections;

    const filterPills = [
        { id: 'ALL', label: 'All Users' },
        { id: 'ONLINE', label: 'Online Now' },
        { id: 'IDLE_STALE', label: 'Idle / Stale' },
        { id: 'OFFLINE', label: 'Offline' },
        { id: 'NEVER', label: 'Never Logged In' },
        { id: 'LOCKED', label: 'Locked' }
    ];

    return `
        <div style="padding: 12px 20px; border-bottom: 1px solid var(--border-light); display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;">
            <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
                ${filterPills.map(p => `
                    <button type="button"
                            class="pill-btn ${sessionsState.directoryFilter === p.id ? 'active' : ''}"
                            style="padding: 4px 11px; font-size: 12px;"
                            onclick="window.setSessionsDirectoryFilter('${p.id}')">
                        ${escapeHTML(p.label)}
                    </button>
                `).join('')}
            </div>
            <span class="tabular-nums" style="font-size: 12px; color: var(--text-muted); font-weight: 600;">
                ${filteredDirectory.length} User Account${filteredDirectory.length === 1 ? '' : 's'}
            </span>
        </div>
        ${!filteredDirectory.length ? `
            <div style="padding: 20px;">
                ${renderEmptyState('No matching user session records', 'Adjust the status filter or search query to inspect user session posture.')}
            </div>
        ` : `
            <div style="overflow-x: auto;">
                <table class="corp-table">
                    <thead>
                        <tr>
                            <th>User / Group &amp; Location</th>
                            <th>Presence</th>
                            <th>Active Portals</th>
                            <th>Last Login &amp; Seen</th>
                            <th>IP Address</th>
                            <th>Location &amp; Device</th>
                            <th style="text-align: right;">Logins / Fails</th>
                            <th style="text-align: right;">Actions</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${filteredDirectory.map(u => {
                            const empId = u.employee_id || u.id || '';
                            const empName = u.employee_name || u.name || empId || 'Unknown';
                            const safeEmpId = escapeHTML(empId);
                            const safeEmpNameJs = escapeHTML(String(empName).replace(/'/g, "\\'"));
                            const empActive = activeByEmp.get(empId) || [];
                            const activeCount = Number(u.active_session_count || empActive.length || 0);
                            const activePortals = Array.isArray(u.active_portals) && u.active_portals.length
                                ? u.active_portals
                                : [...new Set(empActive.map(s => s.target_portal || 'sales'))];
                            const presence = u.presence || (activeCount > 0 ? 'ONLINE' : (u.last_login_at ? 'OFFLINE' : 'NEVER'));
                            const branchLabel = resolveBranchGroupLabel(u, unitMap, groupMap);
                            const isExpanded = Boolean(sessionsState.expandedEmpIds[empId]);
                            const hasCoords = u.latitude != null && u.longitude != null && !Number.isNaN(Number(u.latitude)) && !Number.isNaN(Number(u.longitude));
                            const mapUrl = hasCoords ? `https://maps.google.com/?q=${Number(u.latitude)},${Number(u.longitude)}` : '';
                            const fails = Number(u.failed_logins_24h || 0);

                            const mainRow = `
                                <tr>
                                    <td>
                                        <div style="display: flex; align-items: center; gap: 6px;">
                                            ${activeCount > 0 ? `
                                                <button type="button" class="session-expand-btn ${isExpanded ? 'open' : ''}" onclick="window.toggleUserSessionsExpand('${safeEmpId}')" title="${isExpanded ? 'Hide active sessions' : 'Expand active sessions'}">
                                                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="9 18 15 12 9 6"></polyline></svg>
                                                </button>
                                            ` : `<span style="width:20px; display:inline-block;"></span>`}
                                            <div>
                                                <button type="button" class="session-user-link" onclick="window.openUserSessionHistory('${safeEmpId}', '${safeEmpNameJs}')" title="Open full session history">
                                                    ${escapeHTML(empName)}
                                                </button>
                                                <div style="font-size: 11.5px; color: var(--text-muted); margin-top: 2px;">
                                                    <span class="code-mono">${safeEmpId}</span> &middot; ${escapeHTML(u.role || 'Staff')} &middot; ${escapeHTML(u.group_name || branchLabel)}
                                                </div>
                                            </div>
                                        </div>
                                    </td>
                                    <td style="white-space: nowrap;">
                                        ${renderPresenceBadge(presence, { count: activeCount, idleSeconds: u.idle_seconds, isLocked: u.is_locked })}
                                    </td>
                                    <td>
                                        <div style="display: flex; gap: 4px; flex-wrap: wrap;">
                                            ${activePortals.length > 0
                                                ? activePortals.map(p => renderPortalBadge(p)).join('')
                                                : (u.last_login_portal ? `<span style="opacity:0.65;" title="Last portal used">${renderPortalBadge(u.last_login_portal)}</span>` : '<span style="color:var(--text-muted);">-</span>')}
                                        </div>
                                    </td>
                                    <td class="tabular-nums" style="font-size: 12px; white-space: nowrap;">
                                        <div style="color: ${u.last_login_at ? 'var(--text-primary)' : 'var(--text-muted)'}; font-weight: 600;">
                                            ${u.last_login_at ? escapeHTML(formatRelativeTime(u.last_login_at)) : 'Never'}
                                        </div>
                                        <div style="font-size: 11px; color: var(--text-muted);">
                                            ${u.last_login_at ? escapeHTML(formatDateTime(u.last_login_at)) : '-'}
                                        </div>
                                    </td>
                                    <td style="white-space: nowrap;">
                                        <div style="display:flex; align-items:center; gap:5px; flex-wrap:wrap;">
                                            ${renderIpWithCopy(u.last_login_ip)}
                                            ${renderZoneBadge(u.network_zone)}
                                        </div>
                                    </td>
                                    <td style="font-size: 12px; color: var(--text-secondary);">
                                        <div style="display:flex; align-items:center; gap:5px; flex-wrap:wrap;">
                                            <span>${escapeHTML(u.last_login_location || '-')}</span>
                                            ${mapUrl ? `<a href="${mapUrl}" target="_blank" rel="noopener noreferrer" style="font-size:11px; color:var(--accent); font-weight:600;">Map</a>` : ''}
                                        </div>
                                        ${u.last_device_label ? `<div style="font-size:11px; color:var(--text-muted); margin-top:2px;">${escapeHTML(u.last_device_label)}</div>` : ''}
                                    </td>
                                    <td class="tabular-nums" style="text-align: right; font-size: 12px; white-space: nowrap;">
                                        <span style="font-weight: 600; color: var(--text-primary);">${Number(u.total_logins || 0)}</span>
                                        <span style="color: var(--text-muted);"> / </span>
                                        <span style="font-weight: 700; color: ${fails > 0 ? 'var(--danger)' : 'var(--text-muted)'};">${fails}</span>
                                    </td>
                                    <td style="text-align: right; white-space: nowrap;">
                                        <button type="button" class="btn btn-sm btn-secondary" onclick="window.openUserSessionHistory('${safeEmpId}', '${safeEmpNameJs}')" title="View complete session history">
                                            ${icons.activity} History
                                        </button>
                                        ${activeCount > 0 ? `
                                            <button type="button" class="btn btn-sm btn-secondary" style="color: var(--danger); border-color: var(--danger-border); background: var(--danger-bg); margin-left: 4px;" onclick="window.revokeAllUserSessions('${safeEmpId}', '${safeEmpNameJs}', ${activeCount})" title="Revoke active sessions (keeps your own current session)">
                                                Revoke All
                                            </button>
                                        ` : ''}
                                    </td>
                                </tr>
                            `;

                            if (!isExpanded || empActive.length === 0) return mainRow;

                            const subRow = `
                                <tr class="session-expand-row">
                                    <td colspan="8" style="padding: 10px 18px 14px 44px;">
                                        <div class="session-subtable-wrap">
                                            <div style="font-size:11px; font-weight:700; text-transform:uppercase; letter-spacing:0.4px; color:var(--text-muted); margin-bottom:8px;">
                                                ${empActive.length} Active Session Token${empActive.length === 1 ? '' : 's'} for ${escapeHTML(empName)}
                                            </div>
                                            <table class="corp-table" style="font-size:12px;">
                                                <thead>
                                                    <tr>
                                                        <th>Presence</th>
                                                        <th>Portal</th>
                                                        <th>IP / Zone</th>
                                                        <th>Location</th>
                                                        <th>Device</th>
                                                        <th>Logged In</th>
                                                        <th>Last Seen</th>
                                                        <th style="text-align:right;">Action</th>
                                                    </tr>
                                                </thead>
                                                <tbody>
                                                    ${empActive.map(s => `
                                                        <tr>
                                                            <td>${renderPresenceBadge(s.presence || 'ONLINE', { idleSeconds: s.idle_seconds })} ${s.is_current_session ? '<span class="status-badge badge-active" style="font-size:10px; margin-left:4px;">You</span>' : ''}</td>
                                                            <td>${renderPortalBadge(s.target_portal)}</td>
                                                            <td><div style="display:flex; align-items:center; gap:5px;">${renderIpWithCopy(s.ip_address)} ${renderZoneBadge(s.network_zone)}</div></td>
                                                            <td>${escapeHTML(s.location_label || '-')}</td>
                                                            <td>${escapeHTML(s.device_label || '-')}</td>
                                                            <td class="tabular-nums">${escapeHTML(formatDateTime(s.logged_in_at))}</td>
                                                            <td class="tabular-nums">${escapeHTML(formatRelativeTime(s.last_seen_at))}</td>
                                                            <td style="text-align:right;">
                                                                <button type="button" class="btn btn-sm btn-secondary" style="color:var(--danger); border-color:var(--danger-border);" onclick="window.revokeActiveSession('${escapeHTML(s.id)}', '${safeEmpNameJs}', ${Boolean(s.is_current_session)})">
                                                                    Revoke
                                                                </button>
                                                            </td>
                                                        </tr>
                                                    `).join('')}
                                                </tbody>
                                            </table>
                                        </div>
                                    </td>
                                </tr>
                            `;
                            return mainRow + subRow;
                        }).join('')}
                    </tbody>
                </table>
            </div>
        `}
    `;
};

const renderEventsTable = (collections) => {
    const { filteredEvents } = collections;

    if (!filteredEvents.length) {
        return `
            <div style="padding: 20px;">
                ${renderEmptyState('No authentication events recorded', 'Recent sign-ins, failed attempts, logouts, and revocations will appear here.')}
            </div>
        `;
    }

    return `
        <div style="overflow-x: auto;">
            <table class="corp-table">
                <thead>
                    <tr>
                        <th>Timestamp</th>
                        <th>User</th>
                        <th>Event</th>
                        <th>Portal</th>
                        <th>IP Address</th>
                        <th>Location / Details</th>
                    </tr>
                </thead>
                <tbody>
                    ${filteredEvents.map(ev => {
                        const action = String(ev.action || ev.event_type || ev.status || 'AUTH_EVENT').toUpperCase();
                        const isDanger = /FAIL|REVOKE|LOCK|DENIED|BLOCK|EXPIRED/.test(action);
                        const isWarn = /LOGOUT|OTP|WARN/.test(action);
                        const badgeClass = isDanger ? 'badge-danger' : (isWarn ? 'badge-warning' : 'badge-active');
                        const empId = ev.employee_id || ev.emp_id || '-';
                        const empName = ev.employee_name || empId;

                        return `
                            <tr>
                                <td class="tabular-nums" style="font-size: 12px; color: var(--text-muted); white-space: nowrap;">
                                    ${escapeHTML(formatDateTime(ev.timestamp || ev.created_at || ev.logged_in_at))}
                                </td>
                                <td>
                                    <div style="font-weight: 600; color: var(--text-primary);">${escapeHTML(empName)}</div>
                                    <div class="code-mono" style="font-size: 11px; color: var(--text-muted);">${escapeHTML(empId)}</div>
                                </td>
                                <td>
                                    <span class="status-badge ${badgeClass} code-mono" style="font-size: 11px;">${escapeHTML(action)}</span>
                                </td>
                                <td>
                                    ${(ev.target_portal || ev.portal) ? renderPortalBadge(ev.target_portal || ev.portal) : '<span style="color: var(--text-muted);">-</span>'}
                                </td>
                                <td>
                                    ${ev.ip_address ? `<code class="code-mono" style="font-size: 12px;">${escapeHTML(ev.ip_address)}</code>` : '<span style="color: var(--text-muted);">-</span>'}
                                </td>
                                <td style="font-size: 12.5px; color: var(--text-secondary);">
                                    ${escapeHTML(ev.location_label || ev.details || ev.device_label || '-')}
                                </td>
                            </tr>
                        `;
                    }).join('')}
                </tbody>
            </table>
        </div>
    `;
};

const renderWorkspaceInnerHTML = () => {
    const icons = getIcons();
    const collections = computeViewCollections();
    const { kpis, portalCounts, filteredActive, filteredDirectory, filteredEvents } = collections;
    const viewTab = window.sessionsViewTab || 'active';

    let activeCardTitle = 'Currently Logged In Sessions';
    let activeCardSub = 'Real-time authenticated sessions across all enterprise portals (auto-refreshes every 15s).';
    let tableHTML = '';

    if (viewTab === 'directory') {
        activeCardTitle = 'All Users — Last Login Posture';
        activeCardSub = 'Complete staff login posture across branches. Click View History to inspect chronological sessions.';
        tableHTML = renderDirectoryTable(collections, icons);
    } else if (viewTab === 'events') {
        activeCardTitle = 'Recent Authentication & Session Events';
        activeCardSub = 'Chronological login successes, logouts, revocations, and security alerts.';
        tableHTML = renderEventsTable(collections);
    } else {
        tableHTML = renderActiveSessionsTable(collections, icons);
    }

    return `
        <!-- 4-Col KPI Stamp Strip -->
        <div class="kpi-stamp-strip">
            <div class="kpi-stamp-card">
                <div class="kpi-stamp-icon" style="background: var(--success-bg); color: var(--success); border-color: var(--success-border);">
                    ${icons.shield}
                </div>
                <div class="kpi-stamp-meta">
                    <div class="kpi-stamp-val tabular-nums">${sessionsState.loading && !sessionsState.loaded ? '—' : `${kpis.onlineNow} Live`}</div>
                    <div class="kpi-stamp-label">${kpis.activeSessions} token${kpis.activeSessions === 1 ? '' : 's'} (${kpis.idleCount} idle · ${kpis.staleCount} stale · ${kpis.uniqueOnline} user${kpis.uniqueOnline === 1 ? '' : 's'})</div>
                </div>
            </div>

            <div class="kpi-stamp-card">
                <div class="kpi-stamp-icon">${icons.users}</div>
                <div class="kpi-stamp-meta">
                    <div class="kpi-stamp-val tabular-nums">${sessionsState.loading && !sessionsState.loaded ? '—' : kpis.loggedInToday}</div>
                    <div class="kpi-stamp-label">Logged In Today ${infoIcon('Distinct users who authenticated at least once today.')}</div>
                </div>
            </div>

            <div class="kpi-stamp-card">
                <div class="kpi-stamp-icon" style="${kpis.externalSessions > 0 ? 'background: var(--warning-bg); color: var(--warning); border-color: var(--warning-border);' : ''}">
                    ${icons.cloud}
                </div>
                <div class="kpi-stamp-meta">
                    <div class="kpi-stamp-val tabular-nums">${sessionsState.loading && !sessionsState.loaded ? '—' : kpis.externalSessions}</div>
                    <div class="kpi-stamp-label">External Network Sessions ${infoIcon('Active logins originating outside your private LAN subnet.')}</div>
                </div>
            </div>

            <div class="kpi-stamp-card">
                <div class="kpi-stamp-icon" style="background: var(--bg-surface-secondary); color: var(--text-secondary); border-color: var(--border);">
                    ${icons.user}
                </div>
                <div class="kpi-stamp-meta">
                    <div class="kpi-stamp-val tabular-nums">${sessionsState.loading && !sessionsState.loaded ? '—' : kpis.neverLoggedIn}</div>
                    <div class="kpi-stamp-label">Never Logged In (${kpis.totalStaff} total staff)</div>
                </div>
            </div>
        </div>

        ${sessionsState.error && !sessionsState.loaded ? `
            <div style="margin-bottom: 20px;">
                ${renderEmptyState(
                    'Unable to Load Session Telemetry',
                    sessionsState.error,
                    `<button type="button" class="btn btn-primary" onclick="window.fetchSessionsTelemetry(false)">${icons.refresh} Retry</button>`
                )}
            </div>
        ` : ''}

        <!-- View Switcher + Portal Filter Bar -->
        <div class="filter-bar">
            <div class="filter-bar-left" style="gap: 10px;">
                <div class="view-mode-toggle" role="tablist" aria-label="Session telemetry views">
                    <button type="button" class="view-mode-btn ${viewTab === 'directory' ? 'active' : ''}" onclick="window.setSessionsViewTab('directory')">
                        All Users <span class="tabular-nums" style="opacity: 0.75;">(${filteredDirectory.length})</span>
                    </button>
                    <button type="button" class="view-mode-btn ${viewTab === 'active' ? 'active' : ''}" onclick="window.setSessionsViewTab('active')">
                        Active Tokens <span class="tabular-nums" style="opacity: 0.75;">(${filteredActive.length})</span>
                    </button>
                    <button type="button" class="view-mode-btn ${viewTab === 'events' ? 'active' : ''}" onclick="window.setSessionsViewTab('events')">
                        Auth Events <span class="tabular-nums" style="opacity: 0.75;">(${filteredEvents.length})</span>
                    </button>
                </div>

                <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
                    ${PORTAL_FILTERS.map(pKey => {
                        const meta = PORTAL_META[pKey];
                        const cnt = portalCounts[pKey] ?? 0;
                        return `
                            <button type="button"
                                    class="pill-btn ${sessionsState.portalFilter === pKey ? 'active' : ''}"
                                    style="padding: 5px 11px; font-size: 12px;"
                                    onclick="window.setSessionsPortalFilter('${pKey}')">
                                ${escapeHTML(meta.label)} <span class="tabular-nums" style="opacity: 0.75; margin-left: 3px;">(${cnt})</span>
                            </button>
                        `;
                    }).join('')}
                </div>
            </div>

            <div class="filter-bar-right">
                <div style="position: relative; width: 260px;">
                    <span style="position: absolute; left: 10px; top: 50%; transform: translateY(-50%); color: var(--text-muted); display: inline-flex; pointer-events: none;">${icons.search}</span>
                    <input type="text"
                           id="sessions-search-input"
                           class="form-input"
                           style="padding-left: 32px; padding-top: 6px; padding-bottom: 6px; font-size: 12.5px;"
                           placeholder="Search user, ID, IP, location, branch..."
                           value="${escapeHTML(sessionsState.searchQuery)}"
                           oninput="window.setSessionsSearchQuery(this.value)">
                </div>
            </div>
        </div>

        <!-- Primary Sessions Table Card -->
        <div class="bento-card">
            <div class="bento-card-header" style="flex-wrap: wrap;">
                <div>
                    <h3>${escapeHTML(activeCardTitle)}</h3>
                    <div class="bento-card-subtitle">${escapeHTML(activeCardSub)}</div>
                </div>
                <div style="display: flex; align-items: center; gap: 8px;">
                    <span class="system-pulse-pill" title="Auto-refresh active while viewing Sessions & Logins">
                        <span class="pulse-indicator"></span>
                        <span class="tabular-nums">${sessionsState.lastFetchedAt ? `Updated ${formatRelativeTime(new Date(sessionsState.lastFetchedAt).toISOString())}` : 'Live 15s Sync'}</span>
                    </span>
                </div>
            </div>
            <div class="bento-card-body" style="padding: 0;">
                ${tableHTML}
            </div>
        </div>
    `;
};

const updateSessionsDOM = () => {
    const container = document.getElementById('sessions-workspace-body');
    if (!container) return;

    const searchInput = document.getElementById('sessions-search-input');
    const wasFocused = searchInput && document.activeElement === searchInput;
    const selStart = wasFocused ? searchInput.selectionStart : null;
    const selEnd = wasFocused ? searchInput.selectionEnd : null;

    container.innerHTML = renderWorkspaceInnerHTML();

    if (wasFocused) {
        const nextInput = document.getElementById('sessions-search-input');
        if (nextInput) {
            nextInput.focus();
            if (typeof selStart === 'number' && typeof selEnd === 'number') {
                try { nextInput.setSelectionRange(selStart, selEnd); } catch (_) {}
            }
        }
    }
};

export const renderSessionsTab = () => {
    const icons = getIcons();

    ensureSessionsAutoRefresh();
    if (!sessionsState.loaded && !sessionsState.loading) {
        setTimeout(() => {
            fetchSessionsTelemetry(false);
        }, 0);
    }

    return `
        <div class="content-wrapper">
            <div class="page-header-block">
                <div class="page-title-text">
                    <h1>Sessions &amp; Logins Telemetry ${infoIcon('Live user presence, active JWT tokens, login IP/location, and revocation controls.')}</h1>
                </div>
                <div class="page-header-actions">
                    <button type="button" class="btn btn-secondary" onclick="window.exportSessionsCSV()">
                        ${icons.download} Export CSV
                    </button>
                    <button type="button" class="btn btn-secondary" onclick="window.navigateTab('access')">
                        ${icons.access} Roles &amp; Access
                    </button>
                    <button type="button" class="btn btn-primary" onclick="window.fetchSessionsTelemetry(false)">
                        ${icons.refresh} Refresh Now
                    </button>
                </div>
            </div>

            <div id="sessions-workspace-body">
                ${renderWorkspaceInnerHTML()}
            </div>
        </div>
    `;
};
window.renderSessionsTab = renderSessionsTab;

window.setSessionsViewTab = (tab) => {
    if (!['active', 'directory', 'events'].includes(tab)) return;
    window.sessionsViewTab = tab;
    updateSessionsDOM();
};

window.setSessionsPortalFilter = (portal) => {
    sessionsState.portalFilter = portal || 'ALL';
    updateSessionsDOM();
};

window.setSessionsDirectoryFilter = (filter) => {
    sessionsState.directoryFilter = filter || 'ALL';
    updateSessionsDOM();
};

window.setSessionsSearchQuery = (val) => {
    sessionsState.searchQuery = val || '';
    updateSessionsDOM();
};

window.toggleUserSessionsExpand = (empId) => {
    if (!empId) return;
    sessionsState.expandedEmpIds[empId] = !sessionsState.expandedEmpIds[empId];
    updateSessionsDOM();
};

window.copySessionIp = async (ip) => {
    if (!ip) return;
    try {
        await navigator.clipboard.writeText(ip);
        showToast(`Copied ${ip}`, 'success');
    } catch (_) {
        showToast(ip, 'info');
    }
};

window.revokeAllUserSessions = async (employeeId, empName, count = 0) => {
    if (!employeeId) return;
    const msg = `Revoke all other active sessions for "${empName}" (${count} active)?\n\nYour own current console session will be preserved. All other JWT tokens will be blacklisted immediately.`;
    if (!confirm(msg)) return;

    showLoading(`Revoking sessions for ${empName}...`);
    const url = `${API_BASE}/api/business/sessions/user/${encodeURIComponent(employeeId)}/revoke-all`;
    const bodyStr = JSON.stringify({ keep_current: true, reason: 'Admin bulk revoke' });
    try {
        const res = await fetch(url, {
            method: 'POST',
            headers: getAuthHeaders('POST', url, bodyStr),
            body: bodyStr
        });
        const payload = await res.json().catch(() => ({}));
        if (!res.ok) {
            showToast(payload.detail || 'Failed to revoke sessions', 'error');
            return;
        }
        const revoked = payload?.data?.revoked_count ?? payload?.revoked_count ?? 0;
        const kept = payload?.data?.kept_current ?? false;
        showToast(`Revoked ${revoked} session${revoked === 1 ? '' : 's'} for ${empName}${kept ? ' (kept your current session)' : ''}`, 'success');

        // Offboarding tie-in: offer to lock any bound MDM device in Endpoint Central
        try {
            const devUrl = `${API_BASE}/api/business/devices?source=mdm`;
            const devRes = await fetch(devUrl, { headers: getAuthHeaders('GET', devUrl), cache: 'no-store' });
            if (devRes.ok) {
                const devJson = await devRes.json().catch(() => ({}));
                const allMdm = devJson?.data?.devices || [];
                const bound = allMdm.filter(d => String(d.employee_id || '').toLowerCase() === String(employeeId).toLowerCase() && d.status !== 'retired');
                if (bound.length > 0 && confirm(`Also lock ${bound.length} bound mobile device(s) for "${empName}" in Endpoint Central?\n\n${bound.map(b => b.device_name || b.id).join('\n')}`)) {
                    for (const dev of bound) {
                        const lockUrl = `${API_BASE}/api/business/devices/${encodeURIComponent(String(dev.id || '').replace(':', '-'))}/action`;
                        const lockBody = JSON.stringify({ action: 'lock', confirm: true, reason: `User sessions revoked for ${empName}` });
                        await fetch(lockUrl, { method: 'POST', headers: getAuthHeaders('POST', lockUrl, lockBody), body: lockBody });
                    }
                    showToast(`Lock command sent to ${bound.length} device(s)`, 'success');
                }
            }
        } catch (_) {}

        await fetchSessionsTelemetry(true);
    } catch (_) {
        showToast('Network error while revoking sessions', 'error');
    } finally {
        hideLoading();
        if (window.currentTab === 'sessions') updateSessionsDOM();
    }
};

window.exportSessionsCSV = () => {
    const { filteredDirectory } = computeViewCollections();
    if (!filteredDirectory.length) {
        showToast('No user session rows to export', 'info');
        return;
    }
    const headers = ['Employee ID', 'Name', 'Role', 'Group', 'Location', 'Presence', 'Active Sessions', 'Active Portals', 'Last Login', 'Last Seen', 'Last IP', 'Network Zone', 'Last Location', 'Device', 'Total Logins', 'Failed 24h', 'Locked'];
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = filteredDirectory.map(u => [
        u.employee_id, u.employee_name, u.role, u.group_name || '', u.unit_display || '',
        u.presence || '', u.active_session_count || 0, (u.active_portals || []).join(' | '),
        u.last_login_at || '', u.last_seen_at || '', cleanIpDisplay(u.last_login_ip),
        u.network_zone || '', u.last_login_location || '', u.last_device_label || '',
        u.total_logins || 0, u.failed_logins_24h || 0, u.is_locked ? 'YES' : 'NO'
    ].map(esc).join(','));
    const csv = [headers.map(esc).join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `sri-nathi-user-sessions-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    showToast(`Exported ${filteredDirectory.length} user session record(s)`, 'success');
};

window.resetSessionsFilters = () => {
    sessionsState.portalFilter = 'ALL';
    sessionsState.directoryFilter = 'ALL';
    sessionsState.searchQuery = '';
    updateSessionsDOM();
};

window.revokeActiveSession = async (sessionId, empName, isCurrent = false) => {
    if (!sessionId) return;
    const msg = isCurrent
        ? `WARNING: "${empName}" is YOUR current active session!\n\nRevoking it will immediately terminate this console session and sign you out. Continue?`
        : `Revoke active session for "${empName}"?\n\nTheir JWT token will be blacklisted immediately and they will be forced to re-authenticate.`;

    if (!confirm(msg)) return;

    sessionsState.revokingId = sessionId;
    updateSessionsDOM();
    showLoading('Revoking session...');

    const qs = isCurrent ? '?force=true' : '';
    const url = `${API_BASE}/api/business/sessions/${encodeURIComponent(sessionId)}/revoke${qs}`;
    try {
        const res = await fetch(url, {
            method: 'POST',
            headers: getAuthHeaders('POST', url, '{}'),
            body: JSON.stringify({})
        });

        if (res.status === 401) {
            if (typeof window.handleConsoleSignOut === 'function') {
                window.handleConsoleSignOut({ skipLogoutApi: true, reason: 'Session revoked' });
            }
            return;
        }

        const payload = await res.json().catch(() => ({}));
        if (!res.ok) {
            showToast(payload.detail || 'Failed to revoke session', 'error');
            return;
        }

        showToast(`Session revoked for ${empName}`, 'success');
        if (isCurrent && typeof window.handleConsoleSignOut === 'function') {
            window.handleConsoleSignOut({ skipLogoutApi: true });
            return;
        }
        await fetchSessionsTelemetry(true);
    } catch (err) {
        showToast('Network error while revoking session', 'error');
    } finally {
        sessionsState.revokingId = null;
        hideLoading();
        if (window.currentTab === 'sessions') updateSessionsDOM();
    }
};

window.openUserSessionHistory = async (employeeId, employeeName = '') => {
    if (!employeeId) return;
    const displayName = employeeName || employeeId;

    openSlideDrawer(
        `${displayName} — Session History`,
        `Employee ID: ${employeeId} · Chronological session & login telemetry`,
        `<div style="padding: 36px 12px; text-align: center; color: var(--text-muted); font-size: 13px;">Loading session history from PostgreSQL...</div>`,
        `<button type="button" class="btn btn-secondary" onclick="window.closeSlideDrawer()">Close</button>`
    );

    const url = `${API_BASE}/api/business/sessions/user/${encodeURIComponent(employeeId)}`;
    try {
        const res = await fetch(url, {
            headers: getAuthHeaders('GET', url),
            cache: 'no-store'
        });

        if (res.status === 401) {
            if (typeof window.handleConsoleSignOut === 'function') {
                window.handleConsoleSignOut({ skipLogoutApi: true, reason: 'Session expired' });
            }
            return;
        }

        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
            openSlideDrawer(
                `${displayName} — Session History`,
                `Employee ID: ${employeeId}`,
                renderEmptyState('Unable to Load History', json.detail || `Server returned ${res.status}`),
                `<button type="button" class="btn btn-secondary" onclick="window.closeSlideDrawer()">Close</button>`
            );
            return;
        }

        const data = unwrapPayload(json);
        const emp = data.employee || {};
        const sessions = Array.isArray(data.sessions)
            ? data.sessions
            : (Array.isArray(data) ? data : []);
        const authEvents = Array.isArray(data.auth_events) ? data.auth_events : [];

        const summaryHTML = `
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-bottom: 18px;">
                <div style="padding: 12px; background: var(--bg-surface-secondary); border: 1px solid var(--border); border-radius: var(--radius-sm);">
                    <div style="font-size: 11px; color: var(--text-muted); text-transform: uppercase; font-weight: 700;">Last Logged In</div>
                    <div class="tabular-nums" style="font-size: 13px; font-weight: 700; color: var(--text-primary); margin-top: 4px;">
                        ${emp.last_login_at ? escapeHTML(formatDateTime(emp.last_login_at)) : (sessions[0]?.logged_in_at ? escapeHTML(formatDateTime(sessions[0].logged_in_at)) : 'Never')}
                    </div>
                </div>
                <div style="padding: 12px; background: var(--bg-surface-secondary); border: 1px solid var(--border); border-radius: var(--radius-sm);">
                    <div style="font-size: 11px; color: var(--text-muted); text-transform: uppercase; font-weight: 700;">Last IP &amp; Location</div>
                    <div class="code-mono" style="font-size: 12px; font-weight: 700; color: var(--text-primary); margin-top: 4px;">
                        ${escapeHTML(emp.last_login_ip || sessions[0]?.ip_address || '-')}
                    </div>
                    <div style="font-size: 11.5px; color: var(--text-muted); margin-top: 2px;">
                        ${escapeHTML(emp.last_login_location || sessions[0]?.location_label || '-')}
                    </div>
                </div>
            </div>
        `;

        const sessionsTimelineHTML = sessions.length === 0
            ? renderEmptyState('No Session Records', 'No login sessions have been recorded for this user yet.')
            : `
                <div class="form-label" style="margin-bottom: 10px;">Recorded Sessions (${sessions.length})</div>
                <div class="timeline-diff" style="margin-bottom: 20px;">
                    ${sessions.map(s => {
                        const st = String(s.status || 'ACTIVE').toUpperCase();
                        const stClass = st === 'ACTIVE' ? 'badge-active' : (st === 'REVOKED' ? 'badge-danger' : 'badge-warning');
                        const hasCoords = s.latitude != null && s.longitude != null;
                        return `
                            <div class="timeline-diff-item">
                                <span class="timeline-diff-dot" style="background: ${st === 'ACTIVE' ? 'var(--success)' : (st === 'REVOKED' ? 'var(--danger)' : 'var(--accent)')};"></span>
                                <div class="timeline-diff-meta">
                                    <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
                                        <span class="status-badge ${stClass}" style="font-size: 10.5px;">${escapeHTML(st)}</span>
                                        ${renderPortalBadge(s.target_portal)}
                                    </div>
                                    <span class="tabular-nums">${escapeHTML(formatDateTime(s.logged_in_at))}</span>
                                </div>
                                <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px; font-size: 12px; color: var(--text-secondary); margin-top: 8px;">
                                    <div>
                                        <span style="color: var(--text-muted);">IP:</span>
                                        <code class="code-mono" style="font-weight: 600;">${escapeHTML(s.ip_address || '-')}</code>
                                        ${renderZoneBadge(s.network_zone)}
                                    </div>
                                    <div>
                                        <span style="color: var(--text-muted);">Device:</span>
                                        <strong>${escapeHTML(s.device_label || '-')}</strong>
                                    </div>
                                    <div style="grid-column: span 2;">
                                        <span style="color: var(--text-muted);">Location:</span>
                                        <strong>${escapeHTML(s.location_label || '-')}</strong>
                                        ${hasCoords ? `<span class="code-mono" style="font-size: 11px; color: var(--text-muted); margin-left: 6px;">(${Number(s.latitude).toFixed(4)}, ${Number(s.longitude).toFixed(4)})</span>` : ''}
                                    </div>
                                    <div>
                                        <span style="color: var(--text-muted);">Last Seen:</span>
                                        <span class="tabular-nums">${escapeHTML(formatDateTime(s.last_seen_at))}</span>
                                    </div>
                                    <div>
                                        <span style="color: var(--text-muted);">${s.logged_out_at ? 'Ended:' : 'Expires:'}</span>
                                        <span class="tabular-nums">${escapeHTML(formatDateTime(s.logged_out_at || s.expires_at))}</span>
                                    </div>
                                </div>
                                ${s.revoked_by ? `<div style="font-size: 11px; color: var(--danger-text); margin-top: 6px;">Revoked by ${escapeHTML(s.revoked_by)}</div>` : ''}
                            </div>
                        `;
                    }).join('')}
                </div>
            `;

        const eventsHTML = authEvents.length > 0 ? `
            <div class="form-label" style="margin-bottom: 10px;">Security &amp; Audit Events (${authEvents.length})</div>
            <div class="timeline-diff">
                ${authEvents.map(ev => `
                    <div class="timeline-diff-item">
                        <span class="timeline-diff-dot"></span>
                        <div class="timeline-diff-meta">
                            <strong class="code-mono" style="color: var(--text-primary);">${escapeHTML(ev.action || ev.event_type || 'AUTH')}</strong>
                            <span class="tabular-nums">${escapeHTML(formatDateTime(ev.timestamp || ev.created_at))}</span>
                        </div>
                        <div style="font-size: 12px; color: var(--text-secondary);">
                            ${escapeHTML(ev.details || ev.location_label || '-')}
                            ${ev.ip_address ? ` · <code class="code-mono">${escapeHTML(ev.ip_address)}</code>` : ''}
                        </div>
                    </div>
                `).join('')}
            </div>
        ` : '';

        openSlideDrawer(
            `${emp.name || displayName} — Session History`,
            `${emp.role || 'Staff'} · ID: ${employeeId}`,
            `${summaryHTML}${sessionsTimelineHTML}${eventsHTML}`,
            `<button type="button" class="btn btn-secondary" onclick="window.closeSlideDrawer()">Close</button>`
        );
    } catch (err) {
        openSlideDrawer(
            `${displayName} — Session History`,
            `Employee ID: ${employeeId}`,
            renderEmptyState('Error Loading History', err?.message || 'Network failure while querying session history.'),
            `<button type="button" class="btn btn-secondary" onclick="window.closeSlideDrawer()">Close</button>`
        );
    }
};
