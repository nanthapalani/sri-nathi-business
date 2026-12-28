import { getDB, SecureAPIConnector } from '/shared/db.js?v=17';
import { renderBiometricSubTab, loadBiometricData } from './devices_biometric.js?v=1';
import { renderPrintersSubTab, loadPrintersData } from './devices_printers.js?v=1';
import {
    infoIcon,
    API_BASE,
    getIcons,
    formatDateTime,
    showToast,
    showLoading,
    hideLoading,
    openSlideDrawer,
    closeSlideDrawer,
    renderEmptyState,
    escapeHTML
} from '../utils.js?v=3';

const devState = {
    loading: false,
    loaded: false,
    devices: [],
    summary: { total: 0, online: 0, desktop_count: 0, mobile_count: 0, patch_issues: 0, low_battery: 0 },
    integration: { configured: false, enabled: false, base_url: 'https://127.0.0.1:8383' },
    actions: [],
    actionsLoaded: false,
    subTab: 'all', // all | desktop | mdm | actions
    unitFilter: 'ALL',
    statusFilter: 'ALL',
    search: '',
    viewMode: (() => { try { return localStorage.getItem('sri_nathi_devices_view') || 'list'; } catch (_) { return 'list'; } })(),
};

const apiHeaders = (method = 'GET', url = '', body = '') => {
    const h = SecureAPIConnector?.getHeaders ? SecureAPIConnector.getHeaders(method, url, body) : { 'Content-Type': 'application/json' };
    if (!h['Authorization']) {
        const token =
            localStorage.getItem('sri_nathi_jwt_token') ||
            localStorage.getItem('sri_nathi_token') ||
            sessionStorage.getItem('sri_nathi_jwt_token') ||
            '';
        if (token) h['Authorization'] = `Bearer ${token}`;
    }
    return h;
};

const toPathId = (id) => encodeURIComponent(String(id || '').replace(':', '-'));

const apiReq = async (path, opts = {}) => {
    const method = (opts.method || 'GET').toUpperCase();
    const url = `${API_BASE}${path}`;
    const body = opts.body || '';
    const res = await fetch(url, { ...opts, headers: { ...apiHeaders(method, url, body), ...(opts.headers || {}) }, cache: 'no-store' });
    const json = await res.json().catch(() => ({}));
    return { ok: res.ok && json.status !== 'error', status: res.status, json, data: json.data };
};

const rerender = () => {
    if (window.currentTab === 'devices' && window.renderTabContentDOM) {
        window.renderTabContentDOM();
    }
};

const loadDevicesData = async (force = false) => {
    if (devState.loading && !force) return;
    devState.loading = true;
    try {
        const r = await apiReq('/api/business/devices');
        if (r.ok && r.data) {
            devState.devices = Array.isArray(r.data.devices) ? r.data.devices : [];
            devState.summary = r.data.summary || devState.summary;
            devState.integration = r.data.integration || devState.integration;
            devState.loaded = true;
        }
        if (devState.subTab === 'actions' || !devState.actionsLoaded) {
            const ar = await apiReq('/api/business/devices/actions?limit=100');
            if (ar.ok && ar.data) {
                devState.actions = Array.isArray(ar.data.actions) ? ar.data.actions : [];
                devState.actionsLoaded = true;
            }
        }
    } finally {
        devState.loading = false;
        rerender();
    }
};

const statusBadge = (st) => {
    const s = String(st || 'unknown').toLowerCase();
    if (s === 'online') return `<span class="status-badge badge-active">Online</span>`;
    if (s === 'offline') return `<span class="status-badge badge-danger">Offline</span>`;
    if (s === 'lost_mode') return `<span class="status-badge badge-warning">Lost Mode</span>`;
    if (s === 'retired') return `<span class="status-badge badge-inactive">Retired</span>`;
    return `<span class="status-badge badge-inactive">Unknown</span>`;
};

const getFilteredDevices = () => {
    const q = devState.search.trim().toLowerCase();
    return devState.devices.filter(d => {
        if (devState.subTab === 'desktop' && d.source !== 'desktop') return false;
        if (devState.subTab === 'mdm' && d.source !== 'mdm') return false;
        if (devState.unitFilter === 'UNMAPPED' && d.unit_id) return false;
        if (devState.unitFilter !== 'ALL' && devState.unitFilter !== 'UNMAPPED' && String(d.unit_id || '').toLowerCase() !== String(devState.unitFilter).toLowerCase()) return false;
        if (devState.statusFilter !== 'ALL' && String(d.status || '').toLowerCase() !== devState.statusFilter.toLowerCase()) return false;
        if (q) {
            const hay = [d.device_name, d.serial_number, d.imei, d.ip_address, d.model, d.os_name, d.unit_code, d.unit_name, d.employee_name].filter(Boolean).join(' ').toLowerCase();
            if (!hay.includes(q)) return false;
        }
        return true;
    });
};

const renderActionButtons = (d) => {
    const safeId = escapeHTML(d.id);
    const safeName = escapeHTML(d.device_name || d.id).replace(/'/g, "\\'");
    if (d.source === 'desktop') {
        const viewerTpl = devState.integration?.remote_control_url_template || '';
        const viewerUrl = viewerTpl ? viewerTpl.replace('{resource_id}', encodeURIComponent(d.external_id || '')) : '';
        return `
            <button type="button" class="btn btn-sm btn-secondary" onclick="window.openDeviceMappingDrawer('${safeId}')">Map</button>
            <button type="button" class="btn btn-sm btn-secondary" onclick="window.openDeviceSoftwareDrawer('${safeId}','${safeName}')">Apps</button>
            <button type="button" class="btn btn-sm btn-secondary" onclick="window.runDeviceAction('${safeId}','${safeName}','scan',false)">Scan</button>
            <button type="button" class="btn btn-sm btn-secondary" style="color:var(--warning-text);" onclick="window.runDeviceAction('${safeId}','${safeName}','restart',true)">Restart</button>
            ${viewerUrl ? `<a class="btn btn-sm btn-secondary" href="${escapeHTML(viewerUrl)}" target="_blank" rel="noopener noreferrer">Remote</a>` : ''}
        `;
    }
    return `
        <button type="button" class="btn btn-sm btn-secondary" onclick="window.openDeviceMappingDrawer('${safeId}')">Map</button>
        <button type="button" class="btn btn-sm btn-secondary" onclick="window.openDeviceSoftwareDrawer('${safeId}','${safeName}')">Apps</button>
        <button type="button" class="btn btn-sm btn-secondary" onclick="window.runDeviceAction('${safeId}','${safeName}','sync',false)">Sync</button>
        <button type="button" class="btn btn-sm btn-secondary" style="color:var(--warning-text);" onclick="window.runDeviceAction('${safeId}','${safeName}','lock',true)">Lock</button>
        <button type="button" class="btn btn-sm btn-secondary" style="color:var(--danger);" onclick="window.runDeviceAction('${safeId}','${safeName}','wipe',true)">Wipe</button>
    `;
};

export const renderDevicesTab = () => {
    if (!devState.loaded && !devState.loading) {
        setTimeout(() => loadDevicesData(false), 10);
    }
    const icons = getIcons();
    const db = getDB();
    const units = (db.units || []).filter(u => String(u.id || '').toLowerCase() !== 'mgmt' && String(u.code || '').toUpperCase() !== 'MGMT');
    const s = devState.summary || {};
    const filtered = getFilteredDevices();
    const isConfigured = Boolean(devState.integration?.configured);

    const bodyHTML = devState.subTab === 'biometric'
        ? renderBiometricSubTab(devState.unitFilter, devState.statusFilter, devState.search)
        : (devState.subTab === 'printers'
            ? renderPrintersSubTab(devState.unitFilter, devState.statusFilter, devState.search)
            : (!isConfigured && devState.loaded && devState.devices.length === 0 ? `
        <div class="bento-card" style="padding: 36px 24px; text-align: center;">
            ${renderEmptyState(
                'ManageEngine Endpoint Central not connected',
                '',
                `<button type="button" class="btn btn-primary" onclick="window.navigateTab('integrations')">Configure in Connected Services</button>`
            )}
        </div>
    ` : (devState.subTab === 'actions' ? `
        <div class="bento-card">
            <div style="overflow-x:auto;">
                <table class="corp-table">
                    <thead>
                        <tr>
                            <th>Time</th>
                            <th>Device</th>
                            <th>Action</th>
                            <th>Requested By</th>
                            <th>Status</th>
                            <th>Details</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${devState.actions.length ? devState.actions.map(a => `
                            <tr>
                                <td style="white-space:nowrap;font-size:11.5px;color:var(--text-muted);">${escapeHTML(a.created_at ? formatDateTime(a.created_at) : '-')}</td>
                                <td><strong>${escapeHTML(a.device_name || a.device_id)}</strong></td>
                                <td><span class="status-badge badge-inactive" style="text-transform:uppercase;">${escapeHTML(a.action)}</span></td>
                                <td>${escapeHTML(a.requested_by || '-')}</td>
                                <td><span class="status-badge ${a.status === 'succeeded' ? 'badge-active' : 'badge-danger'}">${escapeHTML(a.status)}</span></td>
                                <td style="font-size:11.5px;color:var(--text-secondary);">${escapeHTML(a.response_summary || a.reason || '-')}</td>
                            </tr>
                        `).join('') : `<tr><td colspan="6" style="padding:20px;">${renderEmptyState('No device actions recorded yet', '')}</td></tr>`}
                    </tbody>
                </table>
            </div>
        </div>
    ` : (filtered.length === 0 ? `
        <div class="bento-card" style="padding: 28px;">
            ${renderEmptyState(devState.loading ? 'Loading devices...' : 'No devices found', '', isConfigured ? `<button type="button" class="btn btn-sm btn-primary" onclick="window.syncEndpointCentralDevices()">Sync Now</button>` : '')}
        </div>
    ` : (devState.viewMode === 'grid' ? `
        <div style="display:grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 14px;">
            ${filtered.map(d => `
                <div class="bento-card" style="padding:16px; display:flex; flex-direction:column; gap:10px;">
                    <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px;">
                        <div style="min-width:0;">
                            <div style="font-weight:700; font-size:13.5px; color:var(--text-primary);">${escapeHTML(d.device_name || d.id)}</div>
                            <div style="font-size:11.5px; color:var(--text-muted); margin-top:2px;">${escapeHTML(d.source === 'mdm' ? 'Mobile / MDM' : 'POS / Desktop')} · ${escapeHTML(d.os_name || '')} ${escapeHTML(d.os_version || '')}</div>
                        </div>
                        ${statusBadge(d.status)}
                    </div>
                    <div style="display:grid; grid-template-columns: 1fr 1fr; gap:6px; font-size:11.5px; background:var(--bg-surface-secondary); padding:9px 10px; border-radius:6px; border:1px solid var(--border);">
                        <div><span style="color:var(--text-muted);display:block;font-size:10px;">Location</span><strong>${escapeHTML(d.unit_code || d.unit_name || 'Unmapped')}</strong></div>
                        <div><span style="color:var(--text-muted);display:block;font-size:10px;">Assigned</span><strong>${escapeHTML(d.employee_name || '-')}</strong></div>
                        <div><span style="color:var(--text-muted);display:block;font-size:10px;">IP / Serial</span><span class="code-mono">${escapeHTML(d.ip_address || d.serial_number || '-')}</span></div>
                        <div><span style="color:var(--text-muted);display:block;font-size:10px;">${d.source === 'mdm' ? 'Battery / Kiosk' : 'Patches / Disk'}</span><strong>${d.source === 'mdm' ? `${d.battery_pct != null ? `${d.battery_pct}%` : '-'}${d.is_kiosk_mode ? ' · Kiosk' : ''}` : `${Number(d.missing_patches || 0)} missing${d.disk_free_gb != null ? ` · ${d.disk_free_gb} GB` : ''}`}</strong></div>
                    </div>
                    <div style="display:flex; gap:5px; flex-wrap:wrap; justify-content:flex-end;">
                        ${renderActionButtons(d)}
                    </div>
                </div>
            `).join('')}
        </div>
    ` : `
        <div class="bento-card">
            <div style="overflow-x:auto;">
                <table class="corp-table">
                    <thead>
                        <tr>
                            <th>Device</th>
                            <th>Type</th>
                            <th>Location</th>
                            <th>Assigned</th>
                            <th>IP / Serial</th>
                            <th>Health</th>
                            <th>Status</th>
                            <th>Last Seen</th>
                            <th style="text-align:right;">Actions</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${filtered.map(d => `
                            <tr>
                                <td>
                                    <div style="font-weight:700; color:var(--text-primary);">${escapeHTML(d.device_name || d.id)}</div>
                                    <div style="font-size:11px; color:var(--text-muted);">${escapeHTML(d.os_name || '')} ${escapeHTML(d.os_version || '')}</div>
                                </td>
                                <td><span class="status-badge badge-inactive">${d.source === 'mdm' ? 'Mobile' : 'Desktop'}</span></td>
                                <td>${d.unit_code ? `<span class="code-mono" style="font-weight:600;">${escapeHTML(d.unit_code)}</span>` : '<span style="color:var(--text-muted);">Unmapped</span>'}</td>
                                <td>${escapeHTML(d.employee_name || '-')}</td>
                                <td><span class="code-mono" style="font-size:11.5px;">${escapeHTML(d.ip_address || d.serial_number || d.imei || '-')}</span></td>
                                <td style="font-size:11.5px;">
                                    ${d.source === 'mdm'
                                        ? `${d.battery_pct != null ? `${d.battery_pct}%` : '-'}${d.is_kiosk_mode ? ' · <span style="color:#4ade80;">Kiosk</span>' : ''}`
                                        : `${Number(d.missing_patches || 0) > 0 ? `<span style="color:#f59e0b;">${d.missing_patches} missing</span>` : '<span style="color:#4ade80;">Patched</span>'}${d.disk_free_gb != null ? ` · ${d.disk_free_gb} GB` : ''}`}
                                </td>
                                <td>${statusBadge(d.status)}</td>
                                <td style="font-size:11.5px;color:var(--text-muted);white-space:nowrap;">${escapeHTML(d.last_contact_at ? formatDateTime(d.last_contact_at) : '-')}</td>
                                <td style="text-align:right;white-space:nowrap;">${renderActionButtons(d)}</td>
                            </tr>
                        `).join('')}
                    </tbody>
                </table>
            </div>
        </div>
    `)))));

    return `
        <div class="content-wrapper">
            <div class="page-header-block">
                <div class="page-title-text">
                    <h1>Devices &amp; MDM ${infoIcon('Managed POS desktops, phones, and tablets synced from ManageEngine Endpoint Central.')}</h1>
                </div>
                <div class="page-header-actions">
                    <button type="button" class="btn btn-secondary" onclick="window.navigateTab('integrations')">Settings</button>
                    <button type="button" class="btn btn-secondary" onclick="window.refreshDevicesData()">${icons.refresh} Refresh</button>
                    <button type="button" class="btn btn-primary" onclick="window.syncEndpointCentralDevices()">${icons.refresh} Sync Now</button>
                </div>
            </div>

            <div class="kpi-stamp-strip">
                <div class="kpi-stamp-card">
                    <div class="kpi-stamp-icon">${icons.server || icons.overview}</div>
                    <div class="kpi-stamp-meta">
                        <div class="kpi-stamp-val tabular-nums">${s.total || 0}</div>
                        <div class="kpi-stamp-label">Total Managed ${infoIcon('All desktop and mobile devices currently synced into Sri Nathi.')}</div>
                    </div>
                </div>
                <div class="kpi-stamp-card">
                    <div class="kpi-stamp-icon" style="background:var(--success-bg);color:var(--success);border-color:var(--success-border);">${icons.check}</div>
                    <div class="kpi-stamp-meta">
                        <div class="kpi-stamp-val tabular-nums">${s.online || 0}</div>
                        <div class="kpi-stamp-label">Online Now ${infoIcon('Devices actively checking in as online or enrolled.')}</div>
                    </div>
                </div>
                <div class="kpi-stamp-card">
                    <div class="kpi-stamp-icon">${icons.shield}</div>
                    <div class="kpi-stamp-meta">
                        <div class="kpi-stamp-val tabular-nums" style="color:${(s.patch_issues || 0) > 0 ? 'var(--warning-text)' : 'var(--text-primary)'};">${s.patch_issues || 0}</div>
                        <div class="kpi-stamp-label">Patch Issues ${infoIcon('Managed desktops reporting one or more missing OS/security patches.')}</div>
                    </div>
                </div>
                <div class="kpi-stamp-card">
                    <div class="kpi-stamp-icon">${icons.branch}</div>
                    <div class="kpi-stamp-meta">
                        <div class="kpi-stamp-val tabular-nums">${s.mobile_count || 0}</div>
                        <div class="kpi-stamp-label">Mobile &amp; Tablets ${infoIcon('Android and iOS devices managed through Endpoint Central MDM.')}</div>
                    </div>
                </div>
            </div>

            <div class="filter-bar" style="margin-bottom:12px; gap:8px; flex-wrap:wrap;">
                <div class="filter-bar-left" style="gap:6px; flex-wrap:wrap;">
                    ${['all', 'desktop', 'mdm', 'biometric', 'printers', 'actions'].map(t => `
                        <button type="button" class="pill-btn ${devState.subTab === t ? 'active' : ''}" onclick="window.setDevicesSubTab('${t}')">
                            ${t === 'all' ? 'All Endpoints' : t === 'desktop' ? 'POS & Desktops' : t === 'mdm' ? 'Mobile & Tablets' : t === 'biometric' ? 'Punch Clocks' : t === 'printers' ? 'Thermal Printers' : 'Action Log'}
                        </button>
                    `).join('')}
                </div>
                <div class="filter-bar-right" style="gap:8px; flex-wrap:wrap;">
                    ${devState.subTab !== 'actions' ? `
                        <input type="text" class="form-input" style="width:190px;padding:6px 10px;font-size:12px;" placeholder="Search device..." value="${escapeHTML(devState.search)}" oninput="window.setDevicesSearch(this.value)">
                        <select class="form-select" style="width:auto;padding:6px 8px;font-size:12px;" onchange="window.setDevicesUnitFilter(this.value)">
                            <option value="ALL" ${devState.unitFilter === 'ALL' ? 'selected' : ''}>All Locations</option>
                            <option value="UNMAPPED" ${devState.unitFilter === 'UNMAPPED' ? 'selected' : ''}>Unmapped</option>
                            ${units.map(u => `<option value="${escapeHTML(u.id)}" ${devState.unitFilter === u.id ? 'selected' : ''}>${escapeHTML(u.code || u.id)} · ${escapeHTML(u.name)}</option>`).join('')}
                        </select>
                        <select class="form-select" style="width:auto;padding:6px 8px;font-size:12px;" onchange="window.setDevicesStatusFilter(this.value)">
                            <option value="ALL" ${devState.statusFilter === 'ALL' ? 'selected' : ''}>All Status</option>
                            <option value="online" ${devState.statusFilter === 'online' ? 'selected' : ''}>Online</option>
                            <option value="offline" ${devState.statusFilter === 'offline' ? 'selected' : ''}>Offline</option>
                            <option value="lost_mode" ${devState.statusFilter === 'lost_mode' ? 'selected' : ''}>Lost Mode</option>
                        </select>
                        <div class="view-mode-toggle" role="group">
                            <button type="button" class="view-mode-btn ${devState.viewMode === 'grid' ? 'active' : ''}" onclick="window.setDevicesViewMode('grid')">Grid</button>
                            <button type="button" class="view-mode-btn ${devState.viewMode === 'list' ? 'active' : ''}" onclick="window.setDevicesViewMode('list')">List</button>
                        </div>
                    ` : ''}
                </div>
            </div>

            ${bodyHTML}
        </div>
    `;
};

window.setDevicesSubTab = (t) => {
    devState.subTab = t;
    if (t === 'actions' && !devState.actionsLoaded) loadDevicesData(true);
    else if (t === 'biometric') loadBiometricData(true);
    else if (t === 'printers') loadPrintersData(true);
    else rerender();
};
window.setDevicesSearch = (v) => { devState.search = v || ''; rerender(); };
window.setDevicesUnitFilter = (v) => { devState.unitFilter = v || 'ALL'; rerender(); };
window.setDevicesStatusFilter = (v) => { devState.statusFilter = v || 'ALL'; rerender(); };
window.setDevicesViewMode = (m) => { devState.viewMode = m; try { localStorage.setItem('sri_nathi_devices_view', m); } catch (_) {} rerender(); };
window.refreshDevicesData = () => loadDevicesData(true);

window.syncEndpointCentralDevices = async () => {
    showLoading('Syncing from Endpoint Central...');
    try {
        const r = await apiReq('/api/business/devices/sync', { method: 'POST', body: '{}' });
        if (r.ok && r.data) {
            showToast(`Synced ${r.data.synced_total || 0} devices (${r.data.desktop_count || 0} desktop, ${r.data.mobile_count || 0} MDM)`, 'success');
            await loadDevicesData(true);
        } else {
            showToast(r.json?.detail || r.json?.message || 'Sync failed', 'error');
        }
    } finally {
        hideLoading();
    }
};

window.openDeviceMappingDrawer = (deviceId) => {
    const d = devState.devices.find(x => x.id === deviceId);
    if (!d) return;
    const db = getDB();
    const units = (db.units || []).filter(u => String(u.id || '').toLowerCase() !== 'mgmt' && String(u.code || '').toUpperCase() !== 'MGMT');
    const emps = db.employees || [];
    openSlideDrawer(
        `Map ${d.device_name || d.id}`,
        '',
        `
            <div class="form-group" style="margin-bottom:12px;">
                <label class="form-label">Location / Unit Code ${infoIcon('Physical Sri Nathi branch where this device is stationed.')}</label>
                <select id="dev-map-unit" class="form-select">
                    <option value="">Unmapped</option>
                    ${units.map(u => `<option value="${escapeHTML(u.id)}" ${d.unit_id === u.id ? 'selected' : ''}>${escapeHTML(u.code || u.id)} · ${escapeHTML(u.name)}</option>`).join('')}
                </select>
            </div>
            <div class="form-group" style="margin-bottom:12px;">
                <label class="form-label">Assigned Staff ID ${infoIcon('Employee responsible for this device (used for offboarding lock prompts).')}</label>
                <input type="text" id="dev-map-emp" class="form-input code-mono" list="dev-emp-list" value="${escapeHTML(d.employee_id || '')}">
                <datalist id="dev-emp-list">
                    ${emps.map(e => `<option value="${escapeHTML(e.id)}">${escapeHTML(e.name || e.id)}</option>`).join('')}
                </datalist>
            </div>
            <div class="form-group">
                <label class="form-label">Notes ${infoIcon('Internal IT notes such as counter label, rack slot, or replacement status.')}</label>
                <input type="text" id="dev-map-notes" class="form-input" value="${escapeHTML(d.notes || '')}">
            </div>
        `,
        `
            <button type="button" class="btn btn-secondary" onclick="window.closeSlideDrawer()">Cancel</button>
            <button type="button" class="btn btn-primary" onclick="window.saveDeviceMapping('${escapeHTML(d.id)}')">Save Mapping</button>
        `
    );
};

window.saveDeviceMapping = async (deviceId) => {
    const bodyStr = JSON.stringify({
        unit_id: document.getElementById('dev-map-unit')?.value || null,
        employee_id: document.getElementById('dev-map-emp')?.value.trim() || null,
        notes: document.getElementById('dev-map-notes')?.value.trim() || null,
    });
    const r = await apiReq(`/api/business/devices/${toPathId(deviceId)}/mapping`, { method: 'PUT', body: bodyStr });
    if (r.ok) {
        closeSlideDrawer();
        showToast('Device mapping saved', 'success');
        await loadDevicesData(true);
    } else {
        showToast(r.json?.detail || r.json?.message || 'Save failed', 'error');
    }
};

window.runDeviceAction = async (deviceId, deviceName, action, isDestructive) => {
    let reason = '';
    if (isDestructive) {
        const resp = prompt(`Confirm '${action.toUpperCase()}' on ${deviceName}.\nEnter reason:`);
        if (resp === null) return;
        reason = resp.trim();
    }
    showLoading(`Sending '${action}' to ${deviceName}...`);
    try {
        const bodyStr = JSON.stringify({ action, reason, confirm: Boolean(isDestructive) });
        const r = await apiReq(`/api/business/devices/${toPathId(deviceId)}/action`, { method: 'POST', body: bodyStr });
        if (r.ok) {
            showToast(r.data?.message || `Action '${action}' sent`, 'success');
            devState.actionsLoaded = false;
            await loadDevicesData(true);
        } else {
            showToast(r.json?.detail || r.json?.message || 'Action failed', 'error');
        }
    } finally {
        hideLoading();
    }
};

window.openDeviceSoftwareDrawer = async (deviceId, deviceName) => {
    openSlideDrawer(
        `Software / Apps · ${deviceName}`,
        '',
        `<div style="padding:18px;color:var(--text-muted);font-size:12.5px;">Loading installed software from Endpoint Central...</div>`,
        `<button type="button" class="btn btn-secondary" onclick="window.closeSlideDrawer()">Close</button>`
    );
    const r = await apiReq(`/api/business/devices/${toPathId(deviceId)}/software`);
    if (!r.ok || !r.data) {
        openSlideDrawer(
            `Software / Apps · ${deviceName}`,
            '',
            renderEmptyState('Unable to load software inventory', r.json?.detail || r.json?.message || ''),
            `<button type="button" class="btn btn-secondary" onclick="window.closeSlideDrawer()">Close</button>`
        );
        return;
    }
    const items = Array.isArray(r.data.items) ? r.data.items : [];
    const snApps = Array.isArray(r.data.sri_nathi_apps) ? r.data.sri_nathi_apps : [];
    const snHTML = snApps.length ? `
        <div style="margin-bottom:14px;padding:10px 12px;border-radius:8px;background:rgba(34,197,94,0.1);border:1px solid rgba(34,197,94,0.3);">
            <div style="font-size:11px;font-weight:700;text-transform:uppercase;color:#4ade80;margin-bottom:6px;">Sri Nathi Apps Detected (${snApps.length})</div>
            ${snApps.map(a => `<div style="display:flex;justify-content:space-between;font-size:12.5px;"><strong>${escapeHTML(a.name)}</strong><span class="code-mono">${escapeHTML(a.version || '-')}</span></div>`).join('')}
        </div>
    ` : '';
    const tableHTML = items.length ? `
        <div style="overflow-x:auto;">
            <table class="corp-table">
                <thead><tr><th>App / Software</th><th>Version</th><th>Publisher / ID</th></tr></thead>
                <tbody>
                    ${items.map(it => `
                        <tr>
                            <td style="font-weight:${it.name.toLowerCase().includes('nathi') ? '700' : '500'};color:${it.name.toLowerCase().includes('nathi') ? '#4ade80' : 'var(--text-primary)'};">${escapeHTML(it.name)}</td>
                            <td class="code-mono" style="font-size:11.5px;">${escapeHTML(it.version || '-')}</td>
                            <td style="font-size:11px;color:var(--text-muted);">${escapeHTML(it.vendor || '-')}</td>
                        </tr>
                    `).join('')}
                </tbody>
            </table>
        </div>
    ` : renderEmptyState('No software / app entries returned', '');
    openSlideDrawer(
        `Software / Apps · ${deviceName} (${items.length})`,
        '',
        `${snHTML}${tableHTML}`,
        `<button type="button" class="btn btn-secondary" onclick="window.closeSlideDrawer()">Close</button>`
    );
};
