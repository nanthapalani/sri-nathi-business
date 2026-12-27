import { getDB, saveDB, SecureAPIConnector, logAudit } from '/shared/db.js?v=16';
import {
    API_BASE,
    getIcons,
    formatDateTime,
    showToast,
    showLoading,
    hideLoading,
    showSuccessOverlay,
    renderEmptyState,
    escapeHTML
} from '../utils.js';

const accessSessionState = {
    fetching: false,
    lastAttemptAt: 0
};

const ensureAccessSessionsTelemetry = () => {
    const cache = window._sessionsTelemetryCache;
    const now = Date.now();
    if (cache?.data && (now - Number(cache.fetchedAt || 0)) < 30000) {
        return;
    }
    if (accessSessionState.fetching || (now - accessSessionState.lastAttemptAt) < 15000) {
        return;
    }
    accessSessionState.fetching = true;
    accessSessionState.lastAttemptAt = now;

    const url = `${API_BASE}/api/business/sessions`;
    const token =
        (typeof window.SecureStorage !== 'undefined' && window.SecureStorage?.getItem
            ? window.SecureStorage.getItem('sri_nathi_jwt_token')
            : null) ||
        localStorage.getItem('sri_nathi_jwt_token') ||
        localStorage.getItem('sri_nathi_token') ||
        sessionStorage.getItem('sri_nathi_jwt_token') ||
        sessionStorage.getItem('sri_nathi_session_token') ||
        '';
    const headers = SecureAPIConnector?.getHeaders
        ? SecureAPIConnector.getHeaders('GET', url)
        : { ...(token ? { 'Authorization': `Bearer ${token}` } : {}) };
    if (!headers['Authorization'] && token) {
        headers['Authorization'] = `Bearer ${token}`;
    }

    fetch(url, { headers, cache: 'no-store' })
        .then(async (res) => {
            if (!res || !res.ok) return null;
            const json = await res.json().catch(() => null);
            if (!json) return null;
            const data = (json.data && typeof json.data === 'object' && !Array.isArray(json.data)) ? json.data : json;
            window._sessionsTelemetryCache = { data, fetchedAt: Date.now() };
            if (window.currentTab === 'access' && window.renderTabContentDOM) {
                window.renderTabContentDOM();
            }
            return data;
        })
        .catch(() => null)
        .finally(() => {
            accessSessionState.fetching = false;
        });
};

const buildEmployeeSessionLookup = () => {
    const cacheData = window._sessionsTelemetryCache?.data;
    const map = new Map();
    if (!cacheData) return map;

    const directory = Array.isArray(cacheData.user_directory_logins) ? cacheData.user_directory_logins : [];
    const active = Array.isArray(cacheData.active_sessions) ? cacheData.active_sessions : [];

    directory.forEach((u) => {
        const eid = String(u.employee_id || u.id || '').trim();
        if (!eid) return;
        map.set(eid.toLowerCase(), {
            isOnline: Boolean(u.is_online || Number(u.active_session_count || 0) > 0),
            activeCount: Number(u.active_session_count || 0),
            lastLoginAt: u.last_login_at || null,
            lastIp: u.last_login_ip || null,
            lastLocation: u.last_login_location || null,
            lastPortal: u.last_login_portal || null
        });
    });

    active.forEach((s) => {
        const eid = String(s.employee_id || '').trim();
        if (!eid) return;
        const key = eid.toLowerCase();
        const prev = map.get(key) || { isOnline: false, activeCount: 0, lastLoginAt: null, lastIp: null, lastLocation: null, lastPortal: null };
        map.set(key, {
            isOnline: true,
            activeCount: Math.max(1, prev.activeCount),
            lastLoginAt: prev.lastLoginAt || s.logged_in_at || s.last_seen_at || null,
            lastIp: prev.lastIp || s.ip_address || null,
            lastLocation: prev.lastLocation || s.location_label || null,
            lastPortal: prev.lastPortal || s.target_portal || null
        });
    });

    return map;
};

const isEmpLocked = (emp) => {
    if (!emp) return false;
    if (emp.isLocked || emp.is_locked) return true;
    const lu = Number(emp.lockedUntil ?? emp.locked_until ?? 0);
    return Number.isFinite(lu) && lu > (Date.now() / 1000);
};

const ensureRbacMatrixLoaded = () => {
    if (window._rbacMatrixLoaded || window._rbacMatrixFetching) return;
    window._rbacMatrixFetching = true;
    const url = `${API_BASE}/api/business/rbac`;
    const headers = SecureAPIConnector?.getHeaders ? SecureAPIConnector.getHeaders('GET', url) : {};
    if (!headers['Authorization']) {
        const token = localStorage.getItem('sri_nathi_jwt_token') || localStorage.getItem('sri_nathi_token');
        if (token) headers['Authorization'] = `Bearer ${token}`;
    }
    fetch(url, { headers, cache: 'no-store' })
        .then(r => (r.ok ? r.json() : null))
        .then(json => {
            const cfg = json?.data && typeof json.data === 'object' ? json.data : null;
            if (cfg && Object.keys(cfg).length > 0) {
                window.rbacMatrix = cfg;
                if (window.currentTab === 'access' && window.renderTabContentDOM) window.renderTabContentDOM();
            }
            window._rbacMatrixLoaded = true;
        })
        .catch(() => {})
        .finally(() => { window._rbacMatrixFetching = false; });
};

const getDefaultRbacMatrix = () => ({
    'Top Management': { pos: true, reports: true, menu: true, expenses: true, settings: true },
    'Branch Manager': { pos: true, reports: true, menu: true, expenses: true, settings: false },
    'Accountant': { pos: false, reports: true, menu: false, expenses: true, settings: false },
    'Cashier': { pos: true, reports: false, menu: false, expenses: false, settings: false },
    'Kitchen Staff': { pos: false, reports: false, menu: false, expenses: false, settings: false }
});

export const renderAccessTab = () => {
    const db = getDB();
    const icons = getIcons();
    const rawEmployees = db.employees || [];

    ensureAccessSessionsTelemetry();
    ensureRbacMatrixLoaded();
    const sessionLookup = buildEmployeeSessionLookup();
    const hasSessionData = Boolean(window._sessionsTelemetryCache?.data);

    // Deduplicate employees by ID
    const uniqueEmployeesMap = new Map();
    rawEmployees.forEach(emp => {
        const id = emp.id || emp.empId;
        if (id && !uniqueEmployeesMap.has(id)) {
            uniqueEmployeesMap.set(id, emp);
        }
    });
    const employees = Array.from(uniqueEmployeesMap.values());

    const staffSearch = (window.accessStaffSearch || '').trim().toLowerCase();
    const filteredEmployees = staffSearch
        ? employees.filter(emp => {
            const empId = String(emp.id || emp.empId || '').toLowerCase();
            const name = String(emp.name || '').toLowerCase();
            const role = String(emp.role || '').toLowerCase();
            return empId.includes(staffSearch) || name.includes(staffSearch) || role.includes(staffSearch);
        })
        : employees;

    const boundCount = employees.filter(e => e.allowedDeviceId || e.allowed_device_id).length;
    const lockedCount = employees.filter(isEmpLocked).length;
    const activeCount = employees.length - lockedCount;

    // Matrix definitions
    const roles = ['Top Management', 'Branch Manager', 'Accountant', 'Cashier', 'Kitchen Staff'];
    const modules = [
        { key: 'pos', label: 'Point of Sale & Billing' },
        { key: 'reports', label: 'Financial & Sales Analytics' },
        { key: 'menu', label: 'Catalog & Price Editing' },
        { key: 'expenses', label: 'Expense & Petty Cash Entry' },
        { key: 'settings', label: 'Global Administration & Settings' }
    ];

    const matrix = (window.rbacMatrix && Object.keys(window.rbacMatrix).length > 0)
        ? window.rbacMatrix
        : getDefaultRbacMatrix();

    return `
        <div class="content-wrapper">
            <div class="page-header-block">
                <div class="page-title-text">
                    <h1>User Roles &amp; Access Permissions</h1>
                    <p>Role-based access matrix, terminal device bindings, and staff account lifecycle management.</p>
                </div>
                <div class="page-header-actions">
                    <button type="button" class="btn btn-secondary" onclick="window.navigateTab('sessions')">
                        ${icons.activity} Sessions &amp; Logins
                    </button>
                    <button type="button" class="btn btn-secondary" onclick="window.openAddStaffModal()">
                        ${icons.plus} Add Staff Member
                    </button>
                    <button type="button" class="btn btn-primary" onclick="window.saveRbacMatrix()">
                        ${icons.check} Save Permissions Matrix
                    </button>
                </div>
            </div>

            <!-- 4-Col Pembra Access KPI Stamp Strip -->
            <div class="kpi-stamp-strip">
                <div class="kpi-stamp-card">
                    <div class="kpi-stamp-icon">${icons.users}</div>
                    <div class="kpi-stamp-meta">
                        <div class="kpi-stamp-val tabular-nums">${employees.length}</div>
                        <div class="kpi-stamp-label">Authorized Personnel</div>
                    </div>
                </div>
                <div class="kpi-stamp-card">
                    <div class="kpi-stamp-icon" style="background: var(--success-bg); color: var(--success); border-color: var(--success-border);">${icons.shield}</div>
                    <div class="kpi-stamp-meta">
                        <div class="kpi-stamp-val tabular-nums" style="color: var(--success-text);">${activeCount}</div>
                        <div class="kpi-stamp-label">Active Accounts</div>
                    </div>
                </div>
                <div class="kpi-stamp-card">
                    <div class="kpi-stamp-icon">${icons.lock}</div>
                    <div class="kpi-stamp-meta">
                        <div class="kpi-stamp-val tabular-nums">${boundCount}</div>
                        <div class="kpi-stamp-label">Bound Terminal Devices</div>
                    </div>
                </div>
                <div class="kpi-stamp-card">
                    <div class="kpi-stamp-icon" style="background: var(--danger-bg); color: var(--danger); border-color: var(--danger-border);">${icons.access}</div>
                    <div class="kpi-stamp-meta">
                        <div class="kpi-stamp-val tabular-nums" style="color: ${lockedCount > 0 ? 'var(--danger-text)' : 'var(--text-primary)'};">${lockedCount}</div>
                        <div class="kpi-stamp-label">Locked Credentials</div>
                    </div>
                </div>
            </div>

            <!-- Visual Permissions Matrix Bento Card -->
            <div class="bento-card" style="margin-bottom: 24px;">
                <div class="bento-card-header">
                    <div>
                        <h3>Role-Based Access Control (RBAC) Matrix</h3>
                        <div class="bento-card-subtitle">
                            Control module accessibility per organizational role. Changes apply across all branch terminals upon synchronization.
                        </div>
                    </div>
                    <button type="button" class="btn btn-sm btn-primary" onclick="window.saveRbacMatrix()">
                        ${icons.check} Save Matrix
                    </button>
                </div>
                <div class="bento-card-body" style="padding: 0; overflow-x: auto;">
                    <table class="corp-table">
                        <thead>
                            <tr>
                                <th>Organizational Role</th>
                                ${modules.map(m => `<th style="text-align: center;">${escapeHTML(m.label)}</th>`).join('')}
                            </tr>
                        </thead>
                        <tbody>
                            ${roles.map(role => `
                                <tr>
                                    <td style="font-weight: 600; color: var(--text-primary);">${escapeHTML(role)}</td>
                                    ${modules.map(m => {
                                        const allowed = matrix[role] ? matrix[role][m.key] : false;
                                        return `
                                            <td style="text-align: center;">
                                                <input type="checkbox" style="width: 16px; height: 16px; accent-color: var(--accent); cursor: pointer;"
                                                       ${allowed ? 'checked' : ''}
                                                       ${role === 'Top Management' ? 'disabled' : ''}
                                                       onchange="window.updateMatrixCell('${escapeHTML(role)}', '${escapeHTML(m.key)}', this.checked)">
                                            </td>
                                        `;
                                    }).join('')}
                                </tr>
                            `).join('')}
                        </tbody>
                    </table>
                </div>
            </div>

            <!-- Staff Credentials & Terminal Binding Bento Card -->
            <div class="bento-card">
                <div class="bento-card-header" style="flex-wrap: wrap;">
                    <div>
                        <h3>Authorized Staff &amp; Terminal Device Bindings</h3>
                        <div class="bento-card-subtitle">
                            Reset hardware terminal device bindings, lock or unlock credentials, or remove staff accounts.
                        </div>
                    </div>
                    <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap;">
                        <div style="position: relative; width: 220px;">
                            <span style="position: absolute; left: 10px; top: 50%; transform: translateY(-50%); color: var(--text-muted); display: inline-flex; pointer-events: none;">${icons.search}</span>
                            <input type="text" class="form-input" style="padding-left: 32px; padding-top: 6px; padding-bottom: 6px; font-size: 12.5px;" placeholder="Search staff or ID..." value="${escapeHTML(window.accessStaffSearch || '')}" oninput="window.setAccessStaffSearch(this.value)">
                        </div>
                        <span class="status-badge tabular-nums" style="background: var(--bg-surface-secondary); color: var(--text-secondary); border: 1px solid var(--border);">
                            ${filteredEmployees.length} of ${employees.length} Accounts
                        </span>
                    </div>
                </div>

                <div class="bento-card-body" style="padding: 0; overflow-x: auto;">
                    <table class="corp-table">
                        <thead>
                            <tr>
                                <th style="width: 48px;"></th>
                                <th>Employee ID</th>
                                <th>Full Name</th>
                                <th>Role</th>
                                <th>Branch Location</th>
                                <th>Session Status</th>
                                <th>Last Logged In</th>
                                <th>Last IP / Location</th>
                                <th>Terminal Binding</th>
                                <th>Account Status</th>
                                <th style="text-align: right;">Actions</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${filteredEmployees.length === 0 ? `
                                <tr>
                                    <td colspan="11" style="padding: 24px;">
                                        ${renderEmptyState(
                                            employees.length === 0 ? 'No staff accounts configured' : 'No staff match your search',
                                            employees.length === 0
                                                ? 'Register personnel accounts to issue POS credentials and bind hardware terminals.'
                                                : 'Try clearing the staff search input.',
                                            `<button type="button" class="btn btn-sm btn-primary" onclick="window.openAddStaffModal()">${icons.plus} Add Staff Member</button>`
                                        )}
                                    </td>
                                </tr>
                            ` : filteredEmployees.map(emp => {
                                const empId = emp.id || emp.empId || '';
                                const safeEmpId = escapeHTML(empId);
                                const safeEmpName = escapeHTML(emp.name || empId);
                                const isLocked = isEmpLocked(emp);
                                const boundDeviceId = emp.allowedDeviceId || emp.allowed_device_id;
                                const sessInfo = sessionLookup.get(String(empId).trim().toLowerCase());
                                const isOnline = Boolean(sessInfo?.isOnline);
                                const lastLoginRaw = sessInfo?.lastLoginAt || emp.last_login_at || emp.lastLoginAt || null;
                                const lastIp = sessInfo?.lastIp || emp.last_login_ip || emp.lastLoginIp || '';
                                const lastLoc = sessInfo?.lastLocation || emp.last_login_location || emp.lastLoginLocation || '';
                                return `
                                    <tr>
                                        <td>
                                            <div class="monogram-badge badge-purple" style="font-size: 11px;">
                                                ${escapeHTML((emp.name || 'EM').substring(0, 2).toUpperCase())}
                                            </div>
                                        </td>
                                        <td class="code-mono" style="font-family: monospace; font-weight: 600; color: var(--text-primary);">${safeEmpId}</td>
                                        <td style="font-weight: 600; color: var(--text-primary);">${safeEmpName}</td>
                                        <td>
                                            <span style="background: var(--bg-surface-secondary); color: var(--text-secondary); border: 1px solid var(--border); padding: 3px 8px; border-radius: 4px; font-size: 12px; font-weight: 500;">
                                                ${escapeHTML(emp.role || 'Staff')}
                                            </span>
                                        </td>
                                        <td style="color: var(--text-muted);">${escapeHTML(emp.assignedUnitId || emp.assigned_unit_id || 'All Locations')}</td>
                                        <td>
                                            ${!hasSessionData && !sessInfo ? `
                                                <span style="font-size: 12px; color: var(--text-muted);">—</span>
                                            ` : isOnline ? `
                                                <span class="status-badge badge-active" style="cursor: pointer;" onclick="window.navigateTab('sessions')" title="View live session">
                                                    <span class="session-dot online"></span> Online
                                                </span>
                                            ` : `
                                                <span class="status-badge" style="background: var(--bg-surface-secondary); color: var(--text-muted); border: 1px solid var(--border);">
                                                    <span class="session-dot offline"></span> Offline
                                                </span>
                                            `}
                                        </td>
                                        <td class="tabular-nums" style="font-size: 12px; color: ${lastLoginRaw ? 'var(--text-secondary)' : 'var(--text-muted)'}; white-space: nowrap;">
                                            ${lastLoginRaw ? escapeHTML(formatDateTime(lastLoginRaw)) : (hasSessionData ? 'Never' : '—')}
                                        </td>
                                        <td style="font-size: 12px;">
                                            ${lastIp || lastLoc ? `
                                                <div style="display: flex; flex-direction: column; gap: 2px;">
                                                    ${lastIp ? `<code class="code-mono" style="font-size: 11.5px; font-weight: 600; color: var(--text-primary);">${escapeHTML(lastIp)}</code>` : ''}
                                                    ${lastLoc ? `<span style="font-size: 11px; color: var(--text-muted);">${escapeHTML(lastLoc)}</span>` : ''}
                                                </div>
                                            ` : `<span style="color: var(--text-muted);">—</span>`}
                                        </td>
                                        <td>
                                            ${boundDeviceId ? `
                                                <span class="status-badge" style="background: rgba(37, 99, 235, 0.12); color: #3b82f6; border: 1px solid rgba(37, 99, 235, 0.28);">
                                                    ${icons.lock} Bound: ${escapeHTML(String(boundDeviceId).substring(0, 10))}...
                                                </span>
                                            ` : `
                                                <span class="status-badge" style="background: var(--bg-surface-secondary); color: var(--text-muted); border: 1px solid var(--border);">
                                                    ${icons.unlock} Unbound
                                                </span>
                                            `}
                                        </td>
                                        <td>
                                            <span class="status-badge ${isLocked ? 'badge-danger' : 'badge-active'}">
                                                ${isLocked ? 'Locked' : 'Active'}
                                            </span>
                                        </td>
                                        <td style="text-align: right; white-space: nowrap;">
                                            <button type="button" class="btn btn-sm btn-secondary" onclick="window.openUserSessionHistory && window.openUserSessionHistory('${safeEmpId}', '${escapeHTML(String(emp.name || empId).replace(/'/g, "\\'"))}')" title="Inspect session & login history">
                                                ${icons.shield} Sessions
                                            </button>
                                            <button type="button" class="btn btn-sm btn-secondary" style="margin-left: 4px;" onclick="window.resetStaffDevice('${safeEmpId}')" title="Unbind hardware terminal device">
                                                ${icons.refresh} Reset Device Binding
                                            </button>
                                            <button type="button" class="btn btn-sm btn-secondary" style="color: ${isLocked ? 'var(--success-text)' : 'var(--warning-text)'}; margin-left: 4px;" onclick="window.toggleStaffLock('${safeEmpId}', ${!isLocked})">
                                                ${isLocked ? `${icons.unlock} Unlock` : `${icons.lock} Lock`}
                                            </button>
                                            <button type="button" class="btn btn-sm btn-secondary" style="color: var(--danger); border-color: var(--danger-border); background: var(--danger-bg); margin-left: 6px;" onclick="window.deleteStaffUser('${safeEmpId}', '${escapeHTML(String(emp.name || empId).replace(/'/g, "\\'"))}')" title="Delete staff account">
                                                ${icons.trash} Delete
                                            </button>
                                        </td>
                                    </tr>
                                `;
                            }).join('')}
                        </tbody>
                    </table>
                </div>
            </div>
        </div>
    `;
};

// ==========================================
// CONTROLLERS
// ==========================================
window.setAccessStaffSearch = (val) => {
    window.accessStaffSearch = val || '';
    if (window.renderTabContentDOM) window.renderTabContentDOM();
};

window.updateMatrixCell = (role, modKey, val) => {
    if (!window.rbacMatrix || Object.keys(window.rbacMatrix).length === 0) {
        window.rbacMatrix = JSON.parse(JSON.stringify(getDefaultRbacMatrix()));
    }
    window.rbacMatrix[role] = window.rbacMatrix[role] || {};
    window.rbacMatrix[role][modKey] = val;
};

window.saveRbacMatrix = async () => {
    showLoading('Saving permissions matrix...');
    const payload = JSON.stringify({ config: window.rbacMatrix || getDefaultRbacMatrix() });
    const url = `${API_BASE}/api/business/rbac`;
    const headers = SecureAPIConnector?.getHeaders ? SecureAPIConnector.getHeaders('POST', url, payload) : { 'Content-Type': 'application/json' };
    if (!headers['Authorization']) {
        const token = localStorage.getItem('sri_nathi_jwt_token') || localStorage.getItem('sri_nathi_token');
        if (token) headers['Authorization'] = `Bearer ${token}`;
    }

    try {
        const res = await fetch(url, { method: 'POST', headers, body: payload });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.status === 'success') {
            showSuccessOverlay('Access permissions matrix saved & active');
        } else {
            showToast(data.detail || data.message || `Failed to save permissions matrix (HTTP ${res.status})`, 'error');
        }
    } catch (e) {
        showToast('Communication error during save', 'error');
    } finally {
        hideLoading();
    }
};

window.deleteStaffUser = async (empId, empName) => {
    if (!confirm(`Are you sure you want to delete staff account "${empName || empId}"?\n\nThis will remove their login access and terminal binding permanently.`)) {
        return;
    }

    showLoading(`Deleting staff account ${empId}...`);
    try {
        const db = getDB();
        const emp = (db.employees || []).find(e => (e.id === empId || e.empId === empId));
        const unitId = emp ? (emp.unit_id || emp.unitId || emp.assignedUnitId || emp.assigned_unit_id || 'unit-1') : 'unit-1';

        const res = await SecureAPIConnector.delete('employees', empId, unitId);
        const body = await res.json().catch(() => ({}));
        if (!res.ok) {
            showToast(body?.detail || body?.message || `Delete failed (HTTP ${res.status})`, 'error');
            return;
        }

        db.employees = (db.employees || []).filter(e => (e.id !== empId && e.empId !== empId));
        if (typeof window.syncLastStateKey === 'function') {
            window.syncLastStateKey('employees', db.employees);
        }
        window._sessionsTelemetryCache = null;

        showSuccessOverlay(`Staff member "${empName || empId}" deleted from database`);
    } catch (e) {
        console.error('Delete employee error:', e);
        showToast(e?.message || 'Failed to delete staff account', 'error');
    } finally {
        hideLoading();
        if (window.renderTabContentDOM) window.renderTabContentDOM();
    }
};

window.resetStaffDevice = async (empId) => {
    if (!confirm(`Unbind hardware device for employee "${empId}"? They will be able to bind a new terminal on next login.`)) return;
    showLoading('Resetting device binding...');
    const url = `${API_BASE}/api/business/employee/device-reset`;
    const bodyStr = JSON.stringify({ employee_id: empId });
    const headers = SecureAPIConnector?.getHeaders ? SecureAPIConnector.getHeaders('POST', url, bodyStr) : { 'Content-Type': 'application/json' };
    if (!headers['Authorization']) {
        const token = localStorage.getItem('sri_nathi_jwt_token') || localStorage.getItem('sri_nathi_token');
        if (token) headers['Authorization'] = `Bearer ${token}`;
    }

    try {
        const res = await fetch(url, { method: 'POST', headers, body: bodyStr });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.status === 'success') {
            showToast('Device binding reset successfully', 'success');
            const db = getDB();
            if (db.employees) {
                const emp = db.employees.find(e => (e.id === empId || e.empId === empId));
                if (emp) { emp.allowedDeviceId = null; emp.allowed_device_id = null; }
                if (typeof window.syncLastStateKey === 'function') window.syncLastStateKey('employees', db.employees);
            }
            if (window.renderTabContentDOM) window.renderTabContentDOM();
        } else {
            showToast(data.detail || data.message || `Failed to reset device (HTTP ${res.status})`, 'error');
        }
    } catch (e) {
        showToast('Communication error', 'error');
    } finally {
        hideLoading();
    }
};

window.toggleStaffLock = async (empId, newLockStatus) => {
    const actionLabel = newLockStatus ? 'lock' : 'unlock';
    if (!confirm(`Are you sure you want to ${actionLabel} account "${empId}"?`)) return;

    showLoading(`${newLockStatus ? 'Locking' : 'Unlocking'} user account...`);
    const url = `${API_BASE}/api/business/employee/lock-toggle`;
    const bodyStr = JSON.stringify({ employee_id: empId, lock: Boolean(newLockStatus) });
    const headers = SecureAPIConnector?.getHeaders ? SecureAPIConnector.getHeaders('POST', url, bodyStr) : { 'Content-Type': 'application/json' };
    if (!headers['Authorization']) {
        const token = localStorage.getItem('sri_nathi_jwt_token') || localStorage.getItem('sri_nathi_token');
        if (token) headers['Authorization'] = `Bearer ${token}`;
    }

    try {
        const res = await fetch(url, { method: 'POST', headers, body: bodyStr });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.status === 'success') {
            showToast(`User account ${newLockStatus ? 'locked' : 'unlocked'} successfully`, 'success');
            const db = getDB();
            if (db.employees) {
                const emp = db.employees.find(e => (e.id === empId || e.empId === empId));
                if (emp) {
                    const nextLockedUntil = newLockStatus ? Math.floor(Date.now() / 1000) + 86400 * 365 : 0;
                    emp.lockedUntil = nextLockedUntil;
                    emp.locked_until = nextLockedUntil;
                    emp.isLocked = Boolean(newLockStatus);
                    emp.is_locked = Boolean(newLockStatus);
                }
                if (typeof window.syncLastStateKey === 'function') window.syncLastStateKey('employees', db.employees);
            }
            window._sessionsTelemetryCache = null;
            if (window.renderTabContentDOM) window.renderTabContentDOM();
        } else {
            showToast(data.detail || data.message || `Failed to update account status (HTTP ${res.status})`, 'error');
        }
    } catch (e) {
        showToast('Communication error', 'error');
    } finally {
        hideLoading();
    }
};

const isMgmtGroupObj = (g) => {
    if (!g) return false;
    if (g.is_management === true || g.isManagement === true) return true;
    const code = String(g.code || '').trim().toUpperCase();
    const id = String(g.id || '').trim().toUpperCase();
    const name = String(g.name || g.legal_entity || '').trim().toLowerCase();
    return code === 'MGMT' || id === 'ORG_MGMT' || name.includes('nantha ventures');
};

window.onStaffOrgChange = () => {
    const orgSel = document.getElementById('staff-modal-org');
    const roleSel = document.getElementById('staff-modal-role');
    const unitSel = document.getElementById('staff-modal-unit');
    const noteEl = document.getElementById('staff-modal-mgmt-note');
    if (!orgSel || !roleSel || !unitSel) return;

    const opt = orgSel.options[orgSel.selectedIndex];
    const isMgmt = Boolean(opt && opt.dataset.isMgmt === '1');
    const db = getDB();
    const branchUnits = (db.units || []).filter(u => String(u.id || '').toLowerCase() !== 'mgmt' && String(u.code || '').toUpperCase() !== 'MGMT');

    if (isMgmt) {
        if (roleSel.value !== 'admin') roleSel.value = 'Top Management';
        unitSel.innerHTML = `<option value="mgmt" selected>Corporate Management (MGMT)</option>`;
        unitSel.value = 'mgmt';
        unitSel.disabled = true;
        if (noteEl) noteEl.style.display = 'block';
    } else {
        unitSel.disabled = false;
        unitSel.innerHTML = branchUnits.length > 0
            ? branchUnits.map(u => `<option value="${escapeHTML(u.id)}">${escapeHTML(u.name)}</option>`).join('')
            : `<option value="">No branch locations created yet</option>`;
        if (noteEl) noteEl.style.display = 'none';
    }
};

window.openAddStaffModal = () => {
    const db = getDB();
    const allUnits = db.units || [];
    const groups = (
        Array.isArray(window.businessGroupsList) && window.businessGroupsList.length > 0
            ? window.businessGroupsList
            : (db.business_groups || [])
    ).filter(g => g && g.active !== false && !g.deleted_at);
    const orgOptionsHtml = groups.length > 0
        ? groups.map(g => {
            const val = g.id || g.code || '';
            const label = g.legal_entity || g.name || g.code || g.id;
            const mgmtFlag = isMgmtGroupObj(g) ? '1' : '0';
            return `<option value="${escapeHTML(val)}" data-is-mgmt="${mgmtFlag}">${escapeHTML(label)}</option>`;
        }).join('')
        : `<option value="" data-is-mgmt="0">No business groups created yet</option>`;
    const branchUnits = allUnits.filter(u => String(u.id || '').toLowerCase() !== 'mgmt' && String(u.code || '').toUpperCase() !== 'MGMT');
    let modalEl = document.getElementById('business-modal');
    if (!modalEl) {
        modalEl = document.createElement('div');
        modalEl.id = 'business-modal';
        modalEl.className = 'modal-overlay';
        modalEl.onclick = (e) => { if (e.target === modalEl) window.closeModal(); };
        document.body.appendChild(modalEl);
    }

    modalEl.innerHTML = `
        <div class="modal-card" onclick="event.stopPropagation()">
            <div class="modal-header">
                <h3>Add Staff Member</h3>
                <button type="button" class="close-btn" onclick="window.closeModal()" title="Close dialog">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
                </button>
            </div>
            <div class="modal-body" style="padding: 24px;">
                <div class="form-group" style="margin-bottom: 14px;">
                    <label class="form-label">Full Name *</label>
                    <input type="text" id="staff-modal-name" class="form-input" placeholder="e.g. Ramesh Kumar">
                </div>
                <div class="form-group" style="margin-bottom: 14px;">
                    <label class="form-label">Payroll Legal Entity / Business Entity *</label>
                    <select id="staff-modal-org" class="form-select" onchange="window.onStaffOrgChange()">
                        ${orgOptionsHtml}
                    </select>
                    <div id="staff-modal-mgmt-note" style="display: none; margin-top: 6px; padding: 7px 10px; border-radius: 6px; background: rgba(34,197,94,0.10); border: 1px solid rgba(34,197,94,0.28); color: #4ade80; font-size: 12px;">
                        Corporate Management selected — defaults to <strong>Corporate Management (MGMT)</strong> with <strong>full access to all modules &amp; portals</strong>.
                    </div>
                </div>
                <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-bottom: 14px;">
                    <div class="form-group">
                        <label class="form-label">Role *</label>
                        <select id="staff-modal-role" class="form-select">
                            <option value="Cashier">Cashier (Sales / POS)</option>
                            <option value="Branch Manager">Branch Manager (Sales / HRMS)</option>
                            <option value="Accountant">Accountant (Finance)</option>
                            <option value="Kitchen Staff">Kitchen Staff (Sales / KDS)</option>
                            <option value="Top Management">Top Management (All Portals + Console)</option>
                            <option value="admin">Admin (All Portals + Console)</option>
                        </select>
                    </div>
                    <div class="form-group">
                        <label class="form-label">Assigned Location *</label>
                        <select id="staff-modal-unit" class="form-select">
                            ${branchUnits.length > 0 ? branchUnits.map(u => `<option value="${escapeHTML(u.id)}">${escapeHTML(u.name)}</option>`).join('') : `<option value="">No branch locations created yet</option>`}
                        </select>
                    </div>
                </div>
                <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-bottom: 14px;">
                    <div class="form-group">
                        <label class="form-label">Employee ID *</label>
                        <input type="text" id="staff-modal-id" class="form-input code-mono" value="sn-${Date.now().toString().slice(-4)}" placeholder="e.g. sn-101">
                    </div>
                    <div class="form-group">
                        <label class="form-label">Login Password / PIN *</label>
                        <input type="password" id="staff-modal-pass" class="form-input" value="" placeholder="Enter initial password">
                    </div>
                </div>
                <div style="display: flex; justify-content: flex-end; gap: 10px; margin-top: 24px;">
                    <button type="button" class="btn btn-secondary" onclick="window.closeModal()">Cancel</button>
                    <button type="button" class="btn btn-primary" onclick="window.saveNewStaff()">Create Account</button>
                </div>
            </div>
        </div>
    `;
    modalEl.classList.add('open');
    window.onStaffOrgChange();
};

window.saveNewStaff = async () => {
    const name = document.getElementById('staff-modal-name').value.trim();
    const orgSel = document.getElementById('staff-modal-org');
    const orgCode = orgSel ? orgSel.value : '';
    const isMgmtEntity = Boolean(orgSel && orgSel.options[orgSel.selectedIndex]?.dataset?.isMgmt === '1');
    let role = document.getElementById('staff-modal-role').value;
    let selectedUnitId = document.getElementById('staff-modal-unit').value;
    const empId = document.getElementById('staff-modal-id').value.trim();
    const pass = document.getElementById('staff-modal-pass').value.trim();

    if (isMgmtEntity) {
        selectedUnitId = 'mgmt';
        if (role !== 'admin') role = 'Top Management';
    }
    if (!name || !empId || !pass) {
        showToast('Please enter full name, employee ID, and password', 'error');
        return;
    }
    if (!selectedUnitId) {
        showToast('Please select an Assigned Location (or create one first)', 'error');
        return;
    }

    showLoading('Creating staff account...');
    try {
        const db = getDB();
        const roleLc = role.toLowerCase();
        const isMgmt = isMgmtEntity || (roleLc === 'top management' || roleLc === 'admin');
        const dbUnitId = isMgmt ? 'mgmt' : selectedUnitId;

        const apiPayload = {
            id: empId,
            unit_id: dbUnitId,
            name,
            role,
            org_code: orgCode,
            payroll_org_code: orgCode,
            assigned_unit_id: selectedUnitId,
            can_switch_outlets: isMgmt,
            password: pass,
            allowed_device_id: null
        };

        const res = await SecureAPIConnector.upsert('employees', dbUnitId, [apiPayload]);
        const body = await res.json().catch(() => ({}));
        if (!res.ok || !body || Number(body.upserted || 0) < 1) {
            const msg = body?.detail || body?.message || `Server rejected request (HTTP ${res.status})`;
            showToast(`Failed to create staff member: ${msg}`, 'error');
            return;
        }

        const localEmp = {
            id: empId,
            empId,
            unit_id: dbUnitId,
            name,
            role,
            org_code: orgCode,
            payroll_org_code: orgCode,
            assignedUnitId: selectedUnitId,
            assigned_unit_id: selectedUnitId,
            can_switch_outlets: isMgmt,
            isLocked: false,
            is_locked: false,
            allowedDeviceId: null,
            allowed_device_id: null
        };
        db.employees = (db.employees || []).filter(e => String(e.id || e.empId || '').toLowerCase() !== empId.toLowerCase());
        db.employees.push(localEmp);
        window._sessionsTelemetryCache = null;

        if (typeof window.syncLastStateKey === 'function') {
            window.syncLastStateKey('employees', db.employees);
        }
        window.closeModal();
        showSuccessOverlay(`Staff member "${name}" (${empId}) saved to database`);
        if (typeof window.fetchDatabaseState === 'function') {
            window.fetchDatabaseState().catch(() => {});
        }
    } catch (e) {
        showToast(e?.message || 'Failed to save staff member', 'error');
    } finally {
        hideLoading();
        if (window.renderTabContentDOM) window.renderTabContentDOM();
    }
};
