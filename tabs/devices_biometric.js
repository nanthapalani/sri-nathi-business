import { getDB, SecureAPIConnector } from '/shared/db.js?v=17';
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
} from '../utils.js?v=2';

const bioState = {
    loaded: false,
    loading: false,
    devices: [],
    vendors: [],
    summary: { total: 0, online: 0, offline: 0, drift: 0 },
};

const apiHeaders = (method = 'GET', url = '', body = '') => {
    const h = SecureAPIConnector?.getHeaders ? SecureAPIConnector.getHeaders(method, url, body) : { 'Content-Type': 'application/json' };
    if (!h['Authorization']) {
        const token = localStorage.getItem('sri_nathi_jwt_token') || localStorage.getItem('sri_nathi_token') || '';
        if (token) h['Authorization'] = `Bearer ${token}`;
    }
    return h;
};

const apiReq = async (path, opts = {}) => {
    const method = (opts.method || 'GET').toUpperCase();
    const url = `${API_BASE}${path}`;
    const body = opts.body || '';
    const res = await fetch(url, { ...opts, headers: { ...apiHeaders(method, url, body), ...(opts.headers || {}) }, cache: 'no-store' });
    const json = await res.json().catch(() => ({}));
    return { ok: res.ok && json.status !== 'error', status: res.status, json, data: json.data };
};

const rerender = () => {
    if (window.currentTab === 'devices' && window.renderTabContentDOM) window.renderTabContentDOM();
};

export const loadBiometricData = async (force = false) => {
    if (bioState.loading && !force) return;
    bioState.loading = true;
    try {
        const r = await apiReq('/api/business/biometric/devices');
        if (r.ok && r.data) {
            bioState.devices = Array.isArray(r.data.devices) ? r.data.devices : [];
            bioState.summary = r.data.summary || bioState.summary;
            bioState.vendors = Array.isArray(r.data.vendors) ? r.data.vendors : [];
            bioState.loaded = true;
        }
    } finally {
        bioState.loading = false;
        rerender();
    }
};
window.refreshBiometricData = () => loadBiometricData(true);

const driftBadge = (offset) => {
    if (offset === null || offset === undefined) return `<span style="color:var(--text-muted);">-</span>`;
    const abs = Math.abs(Number(offset));
    const sign = Number(offset) > 0 ? '+' : '';
    if (abs <= 60) return `<span style="color:#4ade80;" class="code-mono">${sign}${offset}s</span>`;
    const m = Math.round(abs / 60);
    return `<span style="color:#f59e0b;font-weight:600;" class="code-mono">${sign}${m}m</span>`;
};

export const renderBiometricSubTab = (unitFilter = 'ALL', statusFilter = 'ALL', search = '') => {
    if (!bioState.loaded && !bioState.loading) {
        setTimeout(() => loadBiometricData(false), 10);
    }
    const icons = getIcons();
    const q = String(search || '').trim().toLowerCase();
    const list = bioState.devices.filter(d => {
        if (unitFilter !== 'ALL' && unitFilter !== 'UNMAPPED' && String(d.unit_id || '').toLowerCase() !== String(unitFilter).toLowerCase()) return false;
        if (unitFilter === 'UNMAPPED' && d.unit_id) return false;
        if (statusFilter !== 'ALL' && String(d.status || '').toLowerCase() !== statusFilter.toLowerCase()) return false;
        if (q) {
            const hay = [d.name, d.serial_number, d.ip_address, d.vendor_label, d.unit_code, d.unit_name].filter(Boolean).join(' ').toLowerCase();
            if (!hay.includes(q)) return false;
        }
        return true;
    });
    const s = bioState.summary || {};

    return `
        <div class="kpi-stamp-strip" style="margin-bottom:12px;">
            <div class="kpi-stamp-card"><div class="kpi-stamp-meta"><div class="kpi-stamp-val tabular-nums">${s.total || 0}</div><div class="kpi-stamp-label">Total Clocks ${infoIcon('Registered biometric punching machines across branches.')}</div></div></div>
            <div class="kpi-stamp-card"><div class="kpi-stamp-meta"><div class="kpi-stamp-val tabular-nums" style="color:#4ade80;">${s.online || 0}</div><div class="kpi-stamp-label">Online ${infoIcon('Clocks passing recent API/TCP probe or ADMS heartbeat.')}</div></div></div>
            <div class="kpi-stamp-card"><div class="kpi-stamp-meta"><div class="kpi-stamp-val tabular-nums" style="color:${(s.drift || 0) > 0 ? '#f59e0b' : 'var(--text-primary)'};">${s.drift || 0}</div><div class="kpi-stamp-label">Clock Drift ${infoIcon('Devices whose clock differs from server time by over 60 seconds.')}</div></div></div>
            <div class="kpi-stamp-card"><div class="kpi-stamp-meta"><div class="kpi-stamp-val tabular-nums" style="color:${(s.offline || 0) > 0 ? 'var(--danger)' : 'var(--text-primary)'};">${s.offline || 0}</div><div class="kpi-stamp-label">Offline ${infoIcon('Clocks unreachable or missing recent heartbeats.')}</div></div></div>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px;margin-bottom:10px;">
            <button type="button" class="btn btn-sm btn-secondary" onclick="window.openBiometricPunchesDrawer()">Recent Punches</button>
            <button type="button" class="btn btn-sm btn-secondary" onclick="window.navigateTab('integrations')">Vendor API Keys</button>
            <button type="button" class="btn btn-sm btn-primary" onclick="window.openBiometricModal()">${icons.plus} Add Punch Clock</button>
        </div>
        <div class="bento-card">
            ${list.length === 0 ? `<div style="padding:24px;">${renderEmptyState(bioState.loading ? 'Loading punching clocks...' : 'No punching clocks added yet', '', `<button type="button" class="btn btn-sm btn-primary" onclick="window.openBiometricModal()">Add Punch Clock</button>`)}</div>` : `
                <div style="overflow-x:auto;">
                    <table class="corp-table">
                        <thead>
                            <tr>
                                <th>Clock</th>
                                <th>Branch</th>
                                <th>Vendor / Mode</th>
                                <th>SN / IP</th>
                                <th>Drift</th>
                                <th>Status</th>
                                <th>Last Seen</th>
                                <th style="text-align:right;">Actions</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${list.map(d => {
                                const sid = escapeHTML(d.id);
                                const sname = escapeHTML(d.name).replace(/'/g, "\\'");
                                return `
                                    <tr>
                                        <td><strong>${escapeHTML(d.name)}</strong>${d.has_api_key ? ' <span class="status-badge badge-active" style="font-size:9px;">Key</span>' : ''}</td>
                                        <td>${d.unit_code ? `<span class="code-mono">${escapeHTML(d.unit_code)}</span>` : '<span style="color:var(--text-muted);">-</span>'}</td>
                                        <td style="font-size:11.5px;">${escapeHTML(d.vendor_label || d.vendor)} · <span style="color:var(--text-muted);">${escapeHTML(d.protocol)}</span></td>
                                        <td class="code-mono" style="font-size:11.5px;">${escapeHTML(d.serial_number || d.ip_address || '-')}</td>
                                        <td>${driftBadge(d.clock_offset_sec)}</td>
                                        <td><span class="status-badge ${d.status === 'online' ? 'badge-active' : 'badge-danger'}">${escapeHTML(d.status || 'offline')}</span></td>
                                        <td style="font-size:11.5px;color:var(--text-muted);white-space:nowrap;">${escapeHTML(d.last_seen_at ? formatDateTime(d.last_seen_at) : '-')}</td>
                                        <td style="text-align:right;white-space:nowrap;">
                                            <button type="button" class="btn btn-sm btn-secondary" onclick="window.testBioClock('${sid}')">Test</button>
                                            <button type="button" class="btn btn-sm btn-secondary" onclick="window.syncBioClockTime('${sid}')">Sync Time</button>
                                            <button type="button" class="btn btn-sm btn-secondary" onclick="window.pullBioPunches('${sid}')">Pull</button>
                                            <button type="button" class="btn btn-sm btn-secondary" onclick="window.openBiometricModal('${sid}')">Edit</button>
                                            <button type="button" class="btn btn-sm btn-secondary" style="color:var(--warning-text);" onclick="window.rebootBioClock('${sid}','${sname}')">Reboot</button>
                                            <button type="button" class="btn btn-sm btn-secondary" style="color:var(--danger);" onclick="window.deleteBioClock('${sid}','${sname}')">Delete</button>
                                        </td>
                                    </tr>
                                `;
                            }).join('')}
                        </tbody>
                    </table>
                </div>
            `}
        </div>
    `;
};

window.openBiometricModal = (deviceId = null) => {
    const d = deviceId ? (bioState.devices.find(x => x.id === deviceId) || {}) : {};
    const isEdit = Boolean(deviceId && d.id);
    const db = getDB();
    const units = (db.units || []).filter(u => String(u.id || '').toLowerCase() !== 'mgmt' && String(u.code || '').toUpperCase() !== 'MGMT');
    const vendors = bioState.vendors.length ? bioState.vendors : [
        { key: 'matrix_cosec', label: 'Matrix COSEC' },
        { key: 'timewatch', label: 'TimeWatch' },
        { key: 'essl_zkteco', label: 'eSSL / ZKTeco' },
        { key: 'hikvision', label: 'Hikvision MinMoe' },
        { key: 'realtime', label: 'Realtime Biometrics' },
        { key: 'biomax', label: 'BioMax' },
        { key: 'generic_adms', label: 'Generic ADMS / iClock' },
        { key: 'custom_rest', label: 'Custom REST API' },
    ];
    openSlideDrawer(
        isEdit ? `Edit Clock · ${d.name}` : 'Add Punch Clock',
        '',
        `
            <div class="form-group" style="margin-bottom:10px;">
                <label class="form-label">Clock Name *</label>
                <input id="bio-name" class="form-input" value="${escapeHTML(d.name || '')}">
            </div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:10px;">
                <div class="form-group">
                    <label class="form-label">Branch Location</label>
                    <select id="bio-unit" class="form-select">
                        <option value="">Unassigned</option>
                        ${units.map(u => `<option value="${escapeHTML(u.id)}" ${d.unit_id === u.id ? 'selected' : ''}>${escapeHTML(u.code || u.id)} · ${escapeHTML(u.name)}</option>`).join('')}
                    </select>
                </div>
                <div class="form-group">
                    <label class="form-label">Vendor</label>
                    <select id="bio-vendor" class="form-select">
                        ${vendors.map(v => `<option value="${escapeHTML(v.key)}" ${d.vendor === v.key ? 'selected' : ''}>${escapeHTML(v.label)}</option>`).join('')}
                    </select>
                </div>
            </div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:10px;">
                <div class="form-group">
                    <label class="form-label">Protocol</label>
                    <select id="bio-protocol" class="form-select">
                        <option value="adms_push" ${(d.protocol || 'adms_push') === 'adms_push' ? 'selected' : ''}>ADMS Push (/iclock)</option>
                        <option value="vendor_api" ${d.protocol === 'vendor_api' ? 'selected' : ''}>Vendor API Key Pull</option>
                        <option value="zk_tcp" ${d.protocol === 'zk_tcp' ? 'selected' : ''}>LAN TCP (:4370)</option>
                    </select>
                </div>
                <div class="form-group">
                    <label class="form-label">Serial Number ${infoIcon('Required for ADMS push clocks to authenticate against /iclock/cdata.')}</label>
                    <input id="bio-sn" class="form-input code-mono" value="${escapeHTML(d.serial_number || '')}">
                </div>
            </div>
            <div style="display:grid;grid-template-columns:2fr 1fr;gap:10px;margin-bottom:10px;">
                <div class="form-group">
                    <label class="form-label">LAN / VPN IP</label>
                    <input id="bio-ip" class="form-input code-mono" value="${escapeHTML(d.ip_address || '')}">
                </div>
                <div class="form-group">
                    <label class="form-label">Port</label>
                    <input id="bio-port" type="number" class="form-input code-mono" value="${escapeHTML(d.port || 4370)}">
                </div>
            </div>
            <div class="form-group" style="margin-bottom:10px;">
                <label class="form-label">Vendor API Base URL ${infoIcon('Optional per-clock API URL; falls back to Connected Services vendor tile.')}</label>
                <input id="bio-api-url" class="form-input code-mono" value="${escapeHTML(d.api_base_url || '')}">
            </div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:10px;">
                <div class="form-group">
                    <label class="form-label">Auth Mode</label>
                    <select id="bio-auth-mode" class="form-select">
                        <option value="api_key_header" ${(d.auth_mode || 'api_key_header') === 'api_key_header' ? 'selected' : ''}>API Key Header</option>
                        <option value="bearer" ${d.auth_mode === 'bearer' ? 'selected' : ''}>Bearer Token</option>
                        <option value="basic" ${d.auth_mode === 'basic' ? 'selected' : ''}>Basic Auth</option>
                        <option value="query_token" ${d.auth_mode === 'query_token' ? 'selected' : ''}>Query Token</option>
                        <option value="none" ${d.auth_mode === 'none' ? 'selected' : ''}>None (ADMS)</option>
                    </select>
                </div>
                <div class="form-group">
                    <label class="form-label">API Key Override ${infoIcon('Encrypted with MultiFernet; leave blank to inherit from Connected Services.')}</label>
                    <input id="bio-api-key" type="password" class="form-input" placeholder="${d.has_api_key ? 'Stored (leave blank to keep)' : ''}">
                </div>
            </div>
            <label style="display:flex;align-items:center;gap:8px;font-size:12px;cursor:pointer;">
                <input id="bio-auto-time" type="checkbox" ${d.auto_sync_time !== false ? 'checked' : ''}>
                Auto-sync clock time on drift
            </label>
        `,
        `
            <button type="button" class="btn btn-secondary" onclick="window.closeSlideDrawer()">Cancel</button>
            <button type="button" class="btn btn-primary" onclick="window.saveBioClock(${isEdit ? `'${escapeHTML(d.id)}'` : 'null'})">Save Clock</button>
        `
    );
};

window.saveBioClock = async (deviceId) => {
    const bodyObj = {
        name: document.getElementById('bio-name')?.value.trim(),
        unit_id: document.getElementById('bio-unit')?.value || null,
        vendor: document.getElementById('bio-vendor')?.value || 'essl_zkteco',
        protocol: document.getElementById('bio-protocol')?.value || 'adms_push',
        serial_number: document.getElementById('bio-sn')?.value.trim() || null,
        ip_address: document.getElementById('bio-ip')?.value.trim() || null,
        port: Number(document.getElementById('bio-port')?.value) || 4370,
        api_base_url: document.getElementById('bio-api-url')?.value.trim() || null,
        auth_mode: document.getElementById('bio-auth-mode')?.value || 'api_key_header',
        api_key: document.getElementById('bio-api-key')?.value.trim() || null,
        auto_sync_time: Boolean(document.getElementById('bio-auto-time')?.checked),
    };
    if (!bodyObj.name) return showToast('Clock name is required', 'error');
    const url = deviceId ? `/api/business/biometric/devices/${encodeURIComponent(deviceId)}` : '/api/business/biometric/devices';
    const r = await apiReq(url, { method: deviceId ? 'PUT' : 'POST', body: JSON.stringify(bodyObj) });
    if (!r.ok) return showToast(r.json?.detail || 'Save failed', 'error');
    closeSlideDrawer();
    showToast(r.json?.message || 'Saved', 'success');
    await loadBiometricData(true);
};

window.testBioClock = async (id) => {
    showLoading('Testing punch clock...');
    try {
        const r = await apiReq(`/api/business/biometric/devices/${encodeURIComponent(id)}/test`, { method: 'POST', body: '{}' });
        showToast(r.data?.message || r.json?.detail || 'Probe completed', r.data?.status === 'HEALTHY' ? 'success' : 'error');
        await loadBiometricData(true);
    } finally { hideLoading(); }
};
window.syncBioClockTime = async (id) => {
    const r = await apiReq(`/api/business/biometric/devices/${encodeURIComponent(id)}/sync-time`, { method: 'POST', body: '{}' });
    showToast(r.json?.message || r.json?.detail || 'Done', r.ok ? 'success' : 'error');
};
window.pullBioPunches = async (id) => {
    showLoading('Pulling punches...');
    try {
        const r = await apiReq(`/api/business/biometric/devices/${encodeURIComponent(id)}/pull-punches`, { method: 'POST', body: '{}' });
        showToast(r.json?.message || r.json?.detail || 'Done', r.ok ? 'success' : 'error');
        await loadBiometricData(true);
    } finally { hideLoading(); }
};
window.rebootBioClock = async (id, name) => {
    if (!confirm(`Queue REBOOT command for "${name}"?`)) return;
    const r = await apiReq(`/api/business/biometric/devices/${encodeURIComponent(id)}/reboot`, { method: 'POST', body: JSON.stringify({ confirm: true }) });
    showToast(r.json?.message || r.json?.detail || 'Done', r.ok ? 'success' : 'error');
};
window.deleteBioClock = async (id, name) => {
    if (!confirm(`Remove punch clock "${name}"?`)) return;
    const r = await apiReq(`/api/business/biometric/devices/${encodeURIComponent(id)}`, { method: 'DELETE' });
    showToast(r.json?.message || r.json?.detail || 'Removed', r.ok ? 'success' : 'error');
    if (r.ok) await loadBiometricData(true);
};
window.openBiometricPunchesDrawer = async () => {
    openSlideDrawer('Recent Attendance Punches', '', '<div style="padding:16px;color:var(--text-muted);">Loading...</div>', '<button type="button" class="btn btn-secondary" onclick="window.closeSlideDrawer()">Close</button>');
    const r = await apiReq('/api/business/biometric/punches?limit=100');
    const rows = r.data?.punches || [];
    const html = rows.length ? `
        <table class="corp-table"><thead><tr><th>Time</th><th>Employee</th><th>Type</th><th>Branch</th><th>Clock</th></tr></thead>
        <tbody>${rows.map(p => `<tr><td class="code-mono" style="font-size:11px;">${escapeHTML(formatDateTime(p.timestamp))}</td><td><strong>${escapeHTML(p.employee_name || p.employee_id)}</strong></td><td><span class="status-badge ${p.type === 'IN' ? 'badge-active' : 'badge-inactive'}">${escapeHTML(p.type)}</span></td><td>${escapeHTML(p.unit_id || '-')}</td><td class="code-mono" style="font-size:11px;">${escapeHTML(p.device_id || '-')}</td></tr>`).join('')}</tbody></table>
    ` : renderEmptyState('No punches recorded yet', '');
    openSlideDrawer(`Recent Attendance Punches (${rows.length})`, '', html, '<button type="button" class="btn btn-secondary" onclick="window.closeSlideDrawer()">Close</button>');
};
