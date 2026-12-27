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

const prtState = {
    loaded: false,
    loading: false,
    printers: [],
    summary: { total: 0, online: 0, offline: 0, failed_jobs: 0 },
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

export const loadPrintersData = async (force = false) => {
    if (prtState.loading && !force) return;
    prtState.loading = true;
    try {
        const r = await apiReq('/api/business/printers');
        if (r.ok && r.data) {
            prtState.printers = Array.isArray(r.data.printers) ? r.data.printers : [];
            prtState.summary = r.data.summary || prtState.summary;
            prtState.loaded = true;
        }
    } finally {
        prtState.loading = false;
        rerender();
    }
};
window.refreshPrintersData = () => loadPrintersData(true);

export const renderPrintersSubTab = (unitFilter = 'ALL', statusFilter = 'ALL', search = '') => {
    if (!prtState.loaded && !prtState.loading) {
        setTimeout(() => loadPrintersData(false), 10);
    }
    const icons = getIcons();
    const q = String(search || '').trim().toLowerCase();
    const list = prtState.printers.filter(p => {
        if (unitFilter !== 'ALL' && unitFilter !== 'UNMAPPED' && String(p.unit_id || '').toLowerCase() !== String(unitFilter).toLowerCase()) return false;
        if (unitFilter === 'UNMAPPED' && p.unit_id) return false;
        if (statusFilter !== 'ALL' && String(p.status || '').toLowerCase() !== statusFilter.toLowerCase()) return false;
        if (q) {
            const hay = [p.name, p.ip_address, p.station_role, p.unit_code, p.unit_name].filter(Boolean).join(' ').toLowerCase();
            if (!hay.includes(q)) return false;
        }
        return true;
    });
    const s = prtState.summary || {};

    return `
        <div class="kpi-stamp-strip" style="margin-bottom:12px;">
            <div class="kpi-stamp-card"><div class="kpi-stamp-meta"><div class="kpi-stamp-val tabular-nums">${s.total || 0}</div><div class="kpi-stamp-label">Total Printers ${infoIcon('Branch-wise thermal receipt and KOT printers.')}</div></div></div>
            <div class="kpi-stamp-card"><div class="kpi-stamp-meta"><div class="kpi-stamp-val tabular-nums" style="color:#4ade80;">${s.online || 0}</div><div class="kpi-stamp-label">Online ${infoIcon('Printers passing TCP :9100 probe or test print.')}</div></div></div>
            <div class="kpi-stamp-card"><div class="kpi-stamp-meta"><div class="kpi-stamp-val tabular-nums" style="color:${(s.offline || 0) > 0 ? 'var(--danger)' : 'var(--text-primary)'};">${s.offline || 0}</div><div class="kpi-stamp-label">Offline ${infoIcon('Unreachable LAN thermal printers.')}</div></div></div>
            <div class="kpi-stamp-card"><div class="kpi-stamp-meta"><div class="kpi-stamp-val tabular-nums" style="color:${(s.failed_jobs || 0) > 0 ? '#f59e0b' : 'var(--text-primary)'};">${s.failed_jobs || 0}</div><div class="kpi-stamp-label">Failed Jobs (24h) ${infoIcon('Print jobs failing delivery in the last 24 hours.')}</div></div></div>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px;margin-bottom:10px;">
            <button type="button" class="btn btn-sm btn-secondary" onclick="window.openPrintJobsDrawer()">Print Queue</button>
            <button type="button" class="btn btn-sm btn-primary" onclick="window.openPrinterModal()">${icons.plus} Add Printer</button>
        </div>
        <div class="bento-card">
            ${list.length === 0 ? `<div style="padding:24px;">${renderEmptyState(prtState.loading ? 'Loading thermal printers...' : 'No thermal printers added yet', '', `<button type="button" class="btn btn-sm btn-primary" onclick="window.openPrinterModal()">Add Printer</button>`)}</div>` : `
                <div style="overflow-x:auto;">
                    <table class="corp-table">
                        <thead>
                            <tr>
                                <th>Printer</th>
                                <th>Branch</th>
                                <th>Station</th>
                                <th>Connection</th>
                                <th>Paper</th>
                                <th>Status</th>
                                <th>Latency</th>
                                <th style="text-align:right;">Actions</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${list.map(p => {
                                const sid = escapeHTML(p.id);
                                const sname = escapeHTML(p.name).replace(/'/g, "\\'");
                                return `
                                    <tr>
                                        <td><strong>${escapeHTML(p.name)}</strong>${p.fallback_printer_name ? `<div style="font-size:10.5px;color:var(--text-muted);">Fallback: ${escapeHTML(p.fallback_printer_name)}</div>` : ''}</td>
                                        <td>${p.unit_code ? `<span class="code-mono">${escapeHTML(p.unit_code)}</span>` : '<span style="color:var(--text-muted);">-</span>'}</td>
                                        <td><span class="status-badge badge-inactive">${escapeHTML(p.station_role)}</span></td>
                                        <td class="code-mono" style="font-size:11.5px;">${p.connection_type === 'lan_tcp' ? escapeHTML(`${p.ip_address || '-'}:${p.port || 9100}`) : escapeHTML(p.connection_type)}</td>
                                        <td>${escapeHTML(p.paper_width || '80mm')}</td>
                                        <td><span class="status-badge ${p.status === 'online' ? 'badge-active' : 'badge-danger'}">${escapeHTML(p.status || 'offline')}</span></td>
                                        <td class="code-mono" style="font-size:11.5px;color:var(--text-muted);">${p.last_latency_ms != null ? `${p.last_latency_ms}ms` : '-'}</td>
                                        <td style="text-align:right;white-space:nowrap;">
                                            <button type="button" class="btn btn-sm btn-secondary" onclick="window.testPrinter('${sid}')">Probe</button>
                                            <button type="button" class="btn btn-sm btn-primary" onclick="window.sendTestPrint('${sid}')">Test Print</button>
                                            <button type="button" class="btn btn-sm btn-secondary" onclick="window.openPrinterModal('${sid}')">Edit</button>
                                            <button type="button" class="btn btn-sm btn-secondary" style="color:var(--danger);" onclick="window.deletePrinter('${sid}','${sname}')">Delete</button>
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

window.openPrinterModal = (printerId = null) => {
    const p = printerId ? (prtState.printers.find(x => x.id === printerId) || {}) : {};
    const isEdit = Boolean(printerId && p.id);
    const db = getDB();
    const units = (db.units || []).filter(u => String(u.id || '').toLowerCase() !== 'mgmt' && String(u.code || '').toUpperCase() !== 'MGMT');
    const others = prtState.printers.filter(x => x.id !== p.id);
    openSlideDrawer(
        isEdit ? `Edit Printer · ${p.name}` : 'Add Thermal Printer',
        '',
        `
            <div class="form-group" style="margin-bottom:10px;">
                <label class="form-label">Printer Name *</label>
                <input id="prt-name" class="form-input" value="${escapeHTML(p.name || '')}">
            </div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:10px;">
                <div class="form-group">
                    <label class="form-label">Branch Location</label>
                    <select id="prt-unit" class="form-select">
                        <option value="">Unassigned</option>
                        ${units.map(u => `<option value="${escapeHTML(u.id)}" ${p.unit_id === u.id ? 'selected' : ''}>${escapeHTML(u.code || u.id)} · ${escapeHTML(u.name)}</option>`).join('')}
                    </select>
                </div>
                <div class="form-group">
                    <label class="form-label">Station Role</label>
                    <select id="prt-role" class="form-select">
                        ${['BILLING', 'KOT_KITCHEN', 'KUDAGU_COFFEE', 'CATERING', 'BAR'].map(r => `<option value="${r}" ${(p.station_role || 'BILLING') === r ? 'selected' : ''}>${r}</option>`).join('')}
                    </select>
                </div>
            </div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:10px;">
                <div class="form-group">
                    <label class="form-label">Connection Type</label>
                    <select id="prt-conn" class="form-select">
                        <option value="lan_tcp" ${(p.connection_type || 'lan_tcp') === 'lan_tcp' ? 'selected' : ''}>LAN Ethernet (TCP :9100)</option>
                        <option value="usb_agent" ${p.connection_type === 'usb_agent' ? 'selected' : ''}>USB via POS Terminal</option>
                        <option value="bluetooth_pos" ${p.connection_type === 'bluetooth_pos' ? 'selected' : ''}>Bluetooth POS</option>
                    </select>
                </div>
                <div class="form-group">
                    <label class="form-label">Paper Width</label>
                    <select id="prt-paper" class="form-select">
                        <option value="80mm" ${(p.paper_width || '80mm') === '80mm' ? 'selected' : ''}>80mm</option>
                        <option value="58mm" ${p.paper_width === '58mm' ? 'selected' : ''}>58mm</option>
                    </select>
                </div>
            </div>
            <div style="display:grid;grid-template-columns:2fr 1fr 1fr;gap:10px;margin-bottom:10px;">
                <div class="form-group"><label class="form-label">IP Address</label><input id="prt-ip" class="form-input code-mono" value="${escapeHTML(p.ip_address || '')}"></div>
                <div class="form-group"><label class="form-label">Port</label><input id="prt-port" type="number" class="form-input code-mono" value="${escapeHTML(p.port || 9100)}"></div>
                <div class="form-group"><label class="form-label">Copies</label><input id="prt-copies" type="number" min="1" max="5" class="form-input" value="${escapeHTML(p.copies || 1)}"></div>
            </div>
            <div class="form-group" style="margin-bottom:10px;">
                <label class="form-label">Fallback Printer ${infoIcon('Automatically receives jobs if this primary printer is offline.')}</label>
                <select id="prt-fallback" class="form-select">
                    <option value="">None</option>
                    ${others.map(o => `<option value="${escapeHTML(o.id)}" ${p.fallback_printer_id === o.id ? 'selected' : ''}>${escapeHTML(o.name)} (${escapeHTML(o.unit_code || '-')})</option>`).join('')}
                </select>
            </div>
            <div style="display:flex;gap:16px;font-size:12px;">
                <label style="display:flex;align-items:center;gap:6px;cursor:pointer;"><input id="prt-cut" type="checkbox" ${p.auto_cut !== false ? 'checked' : ''}> Auto-cut paper</label>
                <label style="display:flex;align-items:center;gap:6px;cursor:pointer;"><input id="prt-drawer" type="checkbox" ${p.cash_drawer_kick ? 'checked' : ''}> Kick cash drawer</label>
            </div>
        `,
        `
            <button type="button" class="btn btn-secondary" onclick="window.closeSlideDrawer()">Cancel</button>
            <button type="button" class="btn btn-primary" onclick="window.savePrinter(${isEdit ? `'${escapeHTML(p.id)}'` : 'null'})">Save Printer</button>
        `
    );
};

window.savePrinter = async (printerId) => {
    const bodyObj = {
        name: document.getElementById('prt-name')?.value.trim(),
        unit_id: document.getElementById('prt-unit')?.value || null,
        station_role: document.getElementById('prt-role')?.value || 'BILLING',
        connection_type: document.getElementById('prt-conn')?.value || 'lan_tcp',
        paper_width: document.getElementById('prt-paper')?.value || '80mm',
        ip_address: document.getElementById('prt-ip')?.value.trim() || null,
        port: Number(document.getElementById('prt-port')?.value) || 9100,
        copies: Number(document.getElementById('prt-copies')?.value) || 1,
        fallback_printer_id: document.getElementById('prt-fallback')?.value || null,
        auto_cut: Boolean(document.getElementById('prt-cut')?.checked),
        cash_drawer_kick: Boolean(document.getElementById('prt-drawer')?.checked),
    };
    if (!bodyObj.name) return showToast('Printer name is required', 'error');
    const url = printerId ? `/api/business/printers/${encodeURIComponent(printerId)}` : '/api/business/printers';
    const r = await apiReq(url, { method: printerId ? 'PUT' : 'POST', body: JSON.stringify(bodyObj) });
    if (!r.ok) return showToast(r.json?.detail || 'Save failed', 'error');
    closeSlideDrawer();
    showToast(r.json?.message || 'Saved', 'success');
    await loadPrintersData(true);
};

window.testPrinter = async (id) => {
    showLoading('Probing printer...');
    try {
        const r = await apiReq(`/api/business/printers/${encodeURIComponent(id)}/test`, { method: 'POST', body: '{}' });
        showToast(r.data?.message || r.json?.detail || 'Done', r.data?.status === 'HEALTHY' ? 'success' : 'error');
        await loadPrintersData(true);
    } finally { hideLoading(); }
};
window.sendTestPrint = async (id) => {
    showLoading('Sending ESC/POS test slip...');
    try {
        const r = await apiReq(`/api/business/printers/${encodeURIComponent(id)}/test-print`, { method: 'POST', body: '{}' });
        showToast(r.data?.message || r.json?.detail || 'Done', r.ok ? 'success' : 'error');
        await loadPrintersData(true);
    } finally { hideLoading(); }
};
window.deletePrinter = async (id, name) => {
    if (!confirm(`Remove printer "${name}"?`)) return;
    const r = await apiReq(`/api/business/printers/${encodeURIComponent(id)}`, { method: 'DELETE' });
    showToast(r.json?.message || r.json?.detail || 'Removed', r.ok ? 'success' : 'error');
    if (r.ok) await loadPrintersData(true);
};
window.openPrintJobsDrawer = async () => {
    openSlideDrawer('Print Job Queue', '', '<div style="padding:16px;color:var(--text-muted);">Loading...</div>', '<button type="button" class="btn btn-secondary" onclick="window.closeSlideDrawer()">Close</button>');
    const r = await apiReq('/api/business/printers/jobs?limit=100');
    const jobs = r.data?.jobs || [];
    const html = jobs.length ? `
        <table class="corp-table"><thead><tr><th>Time</th><th>Printer</th><th>Type</th><th>Status</th><th>Action</th></tr></thead>
        <tbody>${jobs.map(j => `<tr><td class="code-mono" style="font-size:11px;">${escapeHTML(formatDateTime(j.created_at))}</td><td>${escapeHTML(j.printer_name || j.printer_id || '-')}</td><td>${escapeHTML(j.job_type)}</td><td><span class="status-badge ${j.status === 'sent' ? 'badge-active' : 'badge-danger'}">${escapeHTML(j.status)}</span></td><td>${j.status === 'failed' ? `<button type="button" class="btn btn-sm btn-secondary" onclick="window.retryPrintJob(${j.id})">Retry</button>` : '-'}</td></tr>`).join('')}</tbody></table>
    ` : renderEmptyState('No print jobs yet', '');
    openSlideDrawer(`Print Job Queue (${jobs.length})`, '', html, '<button type="button" class="btn btn-secondary" onclick="window.closeSlideDrawer()">Close</button>');
};
window.retryPrintJob = async (jobId) => {
    const r = await apiReq(`/api/business/printers/jobs/${jobId}/retry`, { method: 'POST', body: '{}' });
    showToast(r.json?.message || r.json?.detail || 'Done', r.ok ? 'success' : 'error');
    if (r.ok) window.openPrintJobsDrawer();
};
