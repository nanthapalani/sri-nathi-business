import { getDB, SecureAPIConnector } from '/shared/db.js?v=17';
import {
    infoIcon,
    API_BASE,
    getIcons,
    formatDateTime,
    showToast,
    showLoading,
    hideLoading,
    showSuccessOverlay,
    renderEmptyState,
    escapeHTML
} from '../utils.js?v=2';

// ==========================================
// MODULE STATE
// ==========================================
const aclState = {
    loading: false,
    loaded: false,
    catalog: [],
    actionLabels: { read: 'Read', write: 'Write', delete: 'Delete', approve: 'Approve', export: 'Export' },
    totalToggleSlots: 0,
    users: [],
    presets: [],
    viewMode: (() => { try { return localStorage.getItem('sri_nathi_acl_view') || 'list'; } catch (_) { return 'list'; } })(),
    search: '',
    hasPermissionFilter: '',
    sortField: 'name',
    sortDir: 'asc',
    colFilters: {
        group_name: new Set(),
        unit_name: new Set(),
        role: new Set(),
        access_level: new Set(),
        status: new Set(),
        portal: new Set(),
    },
    openPopover: null,
    selectedIds: new Set(),
    matrixGroup: 'portals',
    // Drawer state
    drawerUserId: null,
    drawerDraft: null, // { full_access, allowed_unit_ids, permissions, revoke_sessions }
    drawerSearch: '',
    drawerExpanded: new Set(['portals']),
    drawerDirtyCount: 0,
};

const PORTAL_SHORT = {
    business_console: 'Console',
    sales: 'Sales',
    catering: 'Catering',
    hrms: 'HRMS',
    finance: 'Finance',
};

const apiHeaders = (method = 'GET', url = '', body = '') => {
    const h = SecureAPIConnector?.getHeaders ? SecureAPIConnector.getHeaders(method, url, body) : { 'Content-Type': 'application/json' };
    if (!h['Authorization']) {
        const token =
            (typeof window.SecureStorage !== 'undefined' && window.SecureStorage?.getItem ? window.SecureStorage.getItem('sri_nathi_jwt_token') : null) ||
            localStorage.getItem('sri_nathi_jwt_token') ||
            localStorage.getItem('sri_nathi_token') ||
            sessionStorage.getItem('sri_nathi_jwt_token') ||
            '';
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

const statusLabelForUser = (u) => {
    if (u.is_locked) return 'Locked';
    if (u.is_online) return 'Online';
    return 'Active';
};

const ensurePopoverCloser = () => {
    if (window._aclPopoverBound) return;
    window._aclPopoverBound = true;
    document.addEventListener('click', (e) => {
        if (!aclState.openPopover) return;
        if (e.target.closest('.acl-filter-popover') || e.target.closest('.acl-th-filter-btn')) return;
        aclState.openPopover = null;
        rerender();
    });
};

const getDrawerPortalEl = () => {
    let el = document.getElementById('acl-drawer-portal');
    if (!el) {
        el = document.createElement('div');
        el.id = 'acl-drawer-portal';
        document.body.appendChild(el);
    }
    return el;
};

const syncPermissionsDrawerPortal = () => {
    const portal = getDrawerPortalEl();
    if (window.currentTab !== 'access' || !aclState.drawerUserId || !aclState.drawerDraft) {
        if (portal.innerHTML) portal.innerHTML = '';
        return;
    }
    const bodyEl = portal.querySelector('.acl-drawer-body');
    const prevScroll = bodyEl ? bodyEl.scrollTop : 0;
    const activeEl = document.activeElement;
    const wasSearch = activeEl && activeEl.id === 'acl-drawer-search-input';
    const selStart = wasSearch ? activeEl.selectionStart : null;
    const selEnd = wasSearch ? activeEl.selectionEnd : null;

    portal.innerHTML = renderPermissionsDrawerHTML();

    const nextBody = portal.querySelector('.acl-drawer-body');
    if (nextBody && prevScroll > 0) nextBody.scrollTop = prevScroll;
    if (wasSearch) {
        const nextSearch = document.getElementById('acl-drawer-search-input');
        if (nextSearch) {
            nextSearch.focus();
            try { nextSearch.setSelectionRange(selStart, selEnd); } catch (_) {}
        }
    }
};
window.syncPermissionsDrawerPortal = syncPermissionsDrawerPortal;

const rerenderDrawer = () => {
    if (window.currentTab === 'access') {
        syncPermissionsDrawerPortal();
    }
};

const rerender = () => {
    if (window.currentTab === 'access' && window.renderTabContentDOM) {
        window.renderTabContentDOM();
        syncPermissionsDrawerPortal();
    }
};

export const loadPermissionsData = async (force = false) => {
    if (aclState.loading && !force) return;
    aclState.loading = true;
    if (!aclState.loaded) rerender();
    try {
        const [catRes, usersRes, presetsRes] = await Promise.all([
            apiReq('/api/business/permissions/catalog'),
            apiReq('/api/business/permissions/users'),
            apiReq('/api/business/permissions/presets'),
        ]);
        if (catRes.ok && catRes.data) {
            aclState.catalog = catRes.data.groups || [];
            aclState.actionLabels = catRes.data.action_labels || aclState.actionLabels;
            aclState.totalToggleSlots = Number(catRes.data.total_toggle_slots || 0);
        }
        if (usersRes.ok && usersRes.data) {
            aclState.users = Array.isArray(usersRes.data.users) ? usersRes.data.users : [];
            if (usersRes.data.total_toggle_slots) aclState.totalToggleSlots = Number(usersRes.data.total_toggle_slots);
        } else if (!usersRes.ok) {
            showToast(usersRes.json?.detail || 'Failed to load user permissions', 'error');
        }
        if (presetsRes.ok && presetsRes.data) {
            aclState.presets = Array.isArray(presetsRes.data.presets) ? presetsRes.data.presets : [];
        }
        aclState.loaded = true;
    } catch (e) {
        showToast(e?.message || 'Failed to load permissions', 'error');
    } finally {
        aclState.loading = false;
        rerender();
    }
};
window.refreshPermissionsData = () => loadPermissionsData(true);

const getFilteredUsers = () => {
    const q = aclState.search.trim().toLowerCase();
    const cf = aclState.colFilters;
    const hp = aclState.hasPermissionFilter;

    let list = aclState.users.filter(u => {
        if (q) {
            const hay = `${u.id} ${u.name} ${u.role} ${u.group_name} ${u.unit_name} ${u.email || ''}`.toLowerCase();
            if (!hay.includes(q)) return false;
        }
        if (cf.group_name.size && !cf.group_name.has(u.group_name)) return false;
        if (cf.unit_name.size && !cf.unit_name.has(u.unit_name)) return false;
        if (cf.role.size && !cf.role.has(u.role)) return false;
        if (cf.access_level.size && !cf.access_level.has(u.access_level)) return false;
        if (cf.status.size && !cf.status.has(statusLabelForUser(u))) return false;
        if (cf.portal.size) {
            const hasAny = Array.from(cf.portal).some(pk => (u.allowed_portals || []).includes(pk));
            if (!hasAny) return false;
        }
        if (hp) {
            const [rkey, act] = hp.split('|');
            if (!u.permissions?.[rkey]?.[`can_${act || 'read'}`]) return false;
        }
        return true;
    });

    const dir = aclState.sortDir === 'desc' ? -1 : 1;
    list.sort((a, b) => {
        const f = aclState.sortField;
        if (f === 'enabled_count') return (Number(a.enabled_count) - Number(b.enabled_count)) * dir;
        if (f === 'last_login_at') return ((a.last_login_at ? new Date(a.last_login_at).getTime() : 0) - (b.last_login_at ? new Date(b.last_login_at).getTime() : 0)) * dir;
        return String(a[f] || '').localeCompare(String(b[f] || '')) * dir;
    });
    return list;
};

const getActiveFilterCount = () => {
    let n = aclState.search.trim() ? 1 : 0;
    if (aclState.hasPermissionFilter) n += 1;
    Object.values(aclState.colFilters).forEach(s => { if (s.size) n += 1; });
    return n;
};

const renderFilterHeaderCell = (colKey, label, options, isSortable = false) => {
    const active = aclState.colFilters[colKey]?.size > 0;
    const isOpen = aclState.openPopover === colKey;
    const counts = new Map();
    options.forEach(opt => counts.set(opt, (counts.get(opt) || 0) + 1));
    const uniqueOpts = Array.from(counts.keys()).sort((a, b) => String(a).localeCompare(String(b)));
    const sortIcon = isSortable && aclState.sortField === colKey ? (aclState.sortDir === 'asc' ? ' ↑' : ' ↓') : '';

    return `
        <th style="position: relative; white-space: nowrap;">
            <div style="display: inline-flex; align-items: center; gap: 4px;">
                ${isSortable
                    ? `<button type="button" class="acl-sort-btn" onclick="window.toggleAclSort('${colKey}')">${escapeHTML(label)}${sortIcon}</button>`
                    : `<span>${escapeHTML(label)}</span>`}
                <button type="button"
                        class="acl-th-filter-btn ${active ? 'active' : ''}"
                        onclick="event.stopPropagation(); window.toggleAclColPopover('${colKey}')"
                        title="Filter ${escapeHTML(label)}">
                    ▾${active ? `<span>${aclState.colFilters[colKey].size}</span>` : ''}
                </button>
            </div>
            ${isOpen ? `
                <div class="acl-filter-popover" onclick="event.stopPropagation()">
                    <div class="acl-filter-pop-head">
                        <span>${escapeHTML(label)}</span>
                        <div style="display:flex; gap:6px;">
                            <button type="button" onclick="window.aclSelectAllFilter('${colKey}', ${escapeHTML(JSON.stringify(uniqueOpts))})">All</button>
                            <button type="button" onclick="window.aclClearFilter('${colKey}')">Clear</button>
                        </div>
                    </div>
                    <div class="acl-filter-pop-list">
                        ${uniqueOpts.length === 0 ? `<div style="padding:8px;color:var(--text-muted);font-size:11.5px;">No values</div>` : uniqueOpts.map(val => {
                            const checked = aclState.colFilters[colKey].has(val);
                            return `
                                <label class="acl-filter-opt">
                                    <input type="checkbox" ${checked ? 'checked' : ''} onchange="window.toggleAclFilterValue('${colKey}', ${escapeHTML(JSON.stringify(val))}, this.checked)">
                                    <span class="acl-filter-opt-lbl">${escapeHTML(PORTAL_SHORT[val] || val || '(Empty)')}</span>
                                    <span class="acl-filter-opt-cnt tabular-nums">${counts.get(val)}</span>
                                </label>
                            `;
                        }).join('')}
                    </div>
                </div>
            ` : ''}
        </th>
    `;
};

const renderPermissionSelectOptions = (selectedVal = '') => {
    return aclState.catalog.map(grp => `
        <optgroup label="${escapeHTML(grp.label)}">
            ${grp.items.map(it => it.actions.map(act => {
                const v = `${it.key}|${act}`;
                return `<option value="${escapeHTML(v)}" ${selectedVal === v ? 'selected' : ''}>${escapeHTML(it.label)} — ${escapeHTML(aclState.actionLabels[act] || act)}</option>`;
            }).join('')).join('')}
        </optgroup>
    `).join('');
};

const renderUserTableView = (filtered, allUsers, icons) => {
    const allChecked = filtered.length > 0 && filtered.every(u => aclState.selectedIds.has(u.id));
    return `
        <div class="bento-card">
            <div style="overflow-x: auto;">
                <table class="corp-table acl-table">
                    <thead>
                        <tr>
                            <th style="width: 34px; text-align: center;">
                                <input type="checkbox" ${allChecked ? 'checked' : ''} onchange="window.toggleAclSelectAllVisible(this.checked)">
                            </th>
                            <th>
                                <button type="button" class="acl-sort-btn" onclick="window.toggleAclSort('name')">
                                    User${aclState.sortField === 'name' ? (aclState.sortDir === 'asc' ? ' ↑' : ' ↓') : ''}
                                </button>
                            </th>
                            ${renderFilterHeaderCell('group_name', 'Business Group', allUsers.map(u => u.group_name))}
                            ${renderFilterHeaderCell('unit_name', 'Location', allUsers.map(u => u.unit_name))}
                            ${renderFilterHeaderCell('role', 'Designation', allUsers.map(u => u.role))}
                            ${renderFilterHeaderCell('portal', 'Portals', allUsers.flatMap(u => u.allowed_portals || []))}
                            ${renderFilterHeaderCell('access_level', 'Access', allUsers.map(u => u.access_level))}
                            <th>
                                <button type="button" class="acl-sort-btn" onclick="window.toggleAclSort('enabled_count')">
                                    Toggles${aclState.sortField === 'enabled_count' ? (aclState.sortDir === 'asc' ? ' ↑' : ' ↓') : ''}
                                </button>
                            </th>
                            ${renderFilterHeaderCell('status', 'Status', allUsers.map(statusLabelForUser))}
                            <th style="text-align: right;">Actions</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${!aclState.loaded && aclState.loading ? `
                            <tr><td colspan="10" style="padding: 32px; text-align: center; color: var(--text-muted);">Loading user permissions...</td></tr>
                        ` : filtered.length === 0 ? `
                            <tr>
                                <td colspan="10" style="padding: 28px;">
                                    ${renderEmptyState(
                                        allUsers.length === 0 ? 'No users found' : 'No users match active filters',
                                        allUsers.length === 0 ? 'Add a staff member to configure permissions.' : 'Clear filters to view all users.',
                                        allUsers.length === 0
                                            ? `<button type="button" class="btn btn-sm btn-primary" onclick="window.openAddStaffModal()">${icons.plus} Add Staff Member</button>`
                                            : `<button type="button" class="btn btn-sm btn-secondary" onclick="window.clearAllAclFilters()">Clear Filters</button>`
                                    )}
                                </td>
                            </tr>
                        ` : filtered.map(u => {
                            const safeId = escapeHTML(u.id);
                            const safeName = escapeHTML(u.name);
                            const stLbl = statusLabelForUser(u);
                            const stCls = u.is_locked ? 'badge-danger' : (u.is_online ? 'badge-active' : 'badge-inactive');
                            const accCls = u.access_level === 'FULL' ? 'badge-active' : (u.access_level === 'CUSTOM' ? 'badge-warning' : 'badge-inactive');
                            const pct = u.total_count > 0 ? Math.round((u.enabled_count / u.total_count) * 100) : 0;
                            return `
                                <tr>
                                    <td style="text-align: center;">
                                        <input type="checkbox" ${aclState.selectedIds.has(u.id) ? 'checked' : ''} onchange="window.toggleAclSelectOne('${safeId}', this.checked)">
                                    </td>
                                    <td>
                                        <div style="display:flex; align-items:center; gap:9px;">
                                            <div class="monogram-badge badge-purple" style="width:28px;height:28px;font-size:10px;flex-shrink:0;">
                                                ${escapeHTML((u.name || u.id).slice(0, 2).toUpperCase())}
                                            </div>
                                            <div style="min-width:0;">
                                                <div style="font-weight:600; color:var(--text-primary);">${safeName}</div>
                                                <div class="code-mono" style="font-size:11px; color:var(--text-muted);">${safeId}</div>
                                            </div>
                                        </div>
                                    </td>
                                    <td style="font-size:12px; color:var(--text-secondary);">${escapeHTML(u.group_name)}</td>
                                    <td style="font-size:12px; color:var(--text-secondary);">${escapeHTML(u.unit_name)}</td>
                                    <td><span class="status-badge" style="background:var(--bg-surface-secondary);color:var(--text-secondary);border:1px solid var(--border);">${escapeHTML(u.role)}</span></td>
                                    <td>
                                        <div style="display:flex; gap:4px; flex-wrap:wrap;">
                                            ${(u.allowed_portals || []).length === 0
                                                ? `<span style="color:var(--text-muted); font-size:11.5px;">None</span>`
                                                : (u.allowed_portals || []).map(pk => `<span class="acl-portal-pill">${escapeHTML(PORTAL_SHORT[pk] || pk)}</span>`).join('')}
                                        </div>
                                    </td>
                                    <td>
                                        <span class="status-badge ${accCls}">${escapeHTML(u.access_level === 'FULL' ? 'Full Access' : (u.access_level === 'CUSTOM' ? 'Custom' : 'No Access'))}</span>
                                    </td>
                                    <td style="min-width:110px;">
                                        <div style="display:flex; align-items:center; gap:7px;">
                                            <span class="tabular-nums code-mono" style="font-size:11.5px; color:var(--text-primary);">${u.enabled_count}/${u.total_count}</span>
                                            <div class="acl-mini-bar"><div style="width:${pct}%;"></div></div>
                                        </div>
                                    </td>
                                    <td>
                                        <span class="status-badge ${stCls}">${stLbl}</span>
                                        ${u.must_change_password ? '<span class="status-badge badge-warning" style="font-size:9.5px;margin-left:4px;" title="Password change required on next sign-in">Reset PWD</span>' : ''}
                                    </td>
                                    <td style="text-align:right; white-space:nowrap;">
                                        <div style="display:inline-flex; gap:5px; align-items:center;">
                                            <button type="button" class="btn btn-sm btn-primary" onclick="window.openUserPermissionsDrawer('${safeId}')">Permissions</button>
                                            <button type="button" class="btn btn-sm btn-secondary" onclick="window.resetStaffDevice('${safeId}')" title="Unbind device">Reset</button>
                                            <button type="button" class="btn btn-sm btn-secondary" onclick="window.toggleStaffLock('${safeId}', ${!u.is_locked})">${u.is_locked ? 'Unlock' : 'Lock'}</button>
                                            <button type="button" class="btn btn-sm btn-secondary" onclick="window.openUserSessionsFromAccess && window.openUserSessionsFromAccess('${safeId}')" title="Sessions">${icons.sessions || 'Log'}</button>
                                            ${String(u.id || '').trim().toLowerCase() === '102'
                                                ? `<button type="button" class="btn btn-sm btn-secondary" disabled style="opacity:0.35;cursor:not-allowed;" title="Primary Admin (102) cannot be deleted">${icons.trash}</button>`
                                                : `<button type="button" class="btn btn-sm btn-secondary" style="color:var(--danger);" onclick="window.deleteStaffUser('${safeId}', '${safeName}')" title="Delete">${icons.trash}</button>`}
                                        </div>
                                    </td>
                                </tr>
                            `;
                        }).join('')}
                    </tbody>
                </table>
            </div>
        </div>
    `;
};

const renderMatrixView = (filtered) => {
    const grp = aclState.catalog.find(g => g.group_key === aclState.matrixGroup) || aclState.catalog[0];
    if (!grp) return `<div class="bento-card" style="padding:24px;color:var(--text-muted);">Loading permission catalog...</div>`;
    const cols = filtered.slice(0, 20);
    return `
        <div class="bento-card">
            <div class="bento-card-header" style="flex-wrap:wrap; gap:8px;">
                <div style="display:flex; gap:4px; flex-wrap:wrap;">
                    ${aclState.catalog.map(g => `
                        <button type="button" class="pill-btn ${g.group_key === grp.group_key ? 'active' : ''}" onclick="window.setAclMatrixGroup('${escapeHTML(g.group_key)}')">
                            ${escapeHTML(g.label)}
                        </button>
                    `).join('')}
                </div>
                <span class="status-badge" style="background:var(--bg-surface-secondary);color:var(--text-muted);border:1px solid var(--border);">
                    ${cols.length}${filtered.length > 20 ? ` of ${filtered.length}` : ''} users
                </span>
            </div>
            <div style="overflow-x:auto;">
                <table class="corp-table acl-matrix-table">
                    <thead>
                        <tr>
                            <th style="min-width:220px; position:sticky; left:0; background:var(--bg-surface); z-index:2;">Permission</th>
                            ${cols.map(u => `<th style="text-align:center; min-width:92px;"><div style="font-weight:600;">${escapeHTML(u.name)}</div><div class="code-mono" style="font-size:10px;color:var(--text-muted);">${escapeHTML(u.id)}</div></th>`).join('')}
                        </tr>
                    </thead>
                    <tbody>
                        ${grp.items.flatMap(it => it.actions.map(act => `
                            <tr>
                                <td style="position:sticky; left:0; background:var(--bg-surface); z-index:1; font-size:12px;">
                                    <span style="font-weight:600;color:var(--text-primary);">${escapeHTML(it.label)}</span>
                                    <span class="acl-act-chip">${escapeHTML(aclState.actionLabels[act] || act)}</span>
                                </td>
                                ${cols.map(u => {
                                    const on = Boolean(u.full_access || u.permissions?.[it.key]?.[`can_${act}`]);
                                    const locked = Boolean(u.is_mgmt_locked);
                                    return `
                                        <td style="text-align:center;">
                                            <label class="int-switch" style="transform:scale(0.85);">
                                                <input type="checkbox" ${on ? 'checked' : ''} ${locked ? 'disabled' : ''} onchange="window.toggleMatrixUserPerm('${escapeHTML(u.id)}', '${escapeHTML(it.key)}', '${escapeHTML(act)}', this.checked)">
                                                <span class="int-switch-slider"></span>
                                            </label>
                                        </td>
                                    `;
                                }).join('')}
                            </tr>
                        `)).join('')}
                    </tbody>
                </table>
            </div>
        </div>
    `;
};

const PORTAL_CHILD_GROUPS_FALLBACK = {
    'portal:business_console': ['console', 'actions'],
    'portal:sales': ['sales', 'inventory'],
    'portal:catering': ['catering'],
    'portal:hrms': ['hrms'],
    'portal:finance': ['finance'],
};

const getPortalItemsFromCatalog = () => {
    const portalsGrp = aclState.catalog.find(g => g.group_key === 'portals');
    return portalsGrp ? portalsGrp.items : [];
};

const getChildGroupsForPortal = (portalItem) => {
    const keys = Array.isArray(portalItem.child_groups) && portalItem.child_groups.length
        ? portalItem.child_groups
        : (PORTAL_CHILD_GROUPS_FALLBACK[portalItem.key] || []);
    return keys
        .map(k => aclState.catalog.find(g => g.group_key === k))
        .filter(Boolean);
};

const renderPermissionsDrawerHTML = () => {
    if (!aclState.drawerUserId || !aclState.drawerDraft) return '';
    const u = aclState.users.find(x => String(x.id).toLowerCase() === String(aclState.drawerUserId).toLowerCase());
    if (!u) return '';
    const draft = aclState.drawerDraft;
    const isMgmtLocked = Boolean(u.is_mgmt_locked);
    const db = getDB();
    const branchUnits = (db.units || []).filter(un => String(un.id || '').toLowerCase() !== 'mgmt' && String(un.code || '').toUpperCase() !== 'MGMT');
    const q = aclState.drawerSearch.trim().toLowerCase();
    const portalItems = getPortalItemsFromCatalog();
    const isAllLocked = isMgmtLocked;

    return `
        <div class="acl-drawer-backdrop" onclick="window.closeUserPermissionsDrawer()">
            <aside class="acl-drawer" onclick="event.stopPropagation()">
                <div class="acl-drawer-head">
                    <div>
                        <h3 style="margin:0; font-size:15.5px; font-weight:700; color:var(--text-primary);">${escapeHTML(u.name)} <span class="code-mono" style="font-size:12px;color:var(--text-muted);">${escapeHTML(u.id)}</span></h3>
                        <div style="font-size:12px;color:var(--text-muted);margin-top:2px;">${escapeHTML(u.group_name)} · ${escapeHTML(u.unit_name)} · ${escapeHTML(u.role)}</div>
                    </div>
                    <button type="button" class="close-btn" onclick="window.closeUserPermissionsDrawer()">✕</button>
                </div>

                <div class="acl-drawer-toolbar">
                    <label style="display:inline-flex; align-items:center; gap:8px; cursor:${isMgmtLocked ? 'not-allowed' : 'pointer'}; font-weight:600; font-size:12.5px;">
                        <span class="int-switch">
                            <input type="checkbox" ${draft.full_access ? 'checked' : ''} ${isMgmtLocked ? 'disabled' : ''} onchange="window.setDrawerFullAccess(this.checked)">
                            <span class="int-switch-slider"></span>
                        </span>
                        Full Access ${isMgmtLocked ? '<span class="status-badge badge-active" style="font-size:10px;">Admin Locked</span>' : ''}
                    </label>
                    <label style="display:inline-flex; align-items:center; gap:8px; cursor:pointer; font-weight:500; font-size:12px; color:var(--text-secondary);" title="Require this user to change their password on their next sign-in">
                        <span class="int-switch" style="transform:scale(0.88);">
                            <input type="checkbox" ${u.must_change_password ? 'checked' : ''} onchange="window.toggleUserMustChangePassword('${escapeHTML(u.id)}', this.checked)">
                            <span class="int-switch-slider"></span>
                        </span>
                        Change PWD on Sign-In
                    </label>
                    <div style="display:flex; gap:6px; flex-wrap:wrap;">
                        ${!isMgmtLocked ? `
                            <button type="button" class="btn btn-sm btn-secondary" onclick="window.drawerSetAll(true)">Grant All</button>
                            <button type="button" class="btn btn-sm btn-secondary" onclick="window.drawerSetAll(false)">Revoke All</button>
                            <select class="form-select" style="width:auto;padding:4px 8px;font-size:11.5px;" onchange="if(this.value){window.drawerCopyFrom(this.value); this.value='';}">
                                <option value="">Copy from user...</option>
                                ${aclState.users.filter(x => x.id !== u.id).map(x => `<option value="${escapeHTML(x.id)}">${escapeHTML(x.name)} (${escapeHTML(x.id)})</option>`).join('')}
                            </select>
                            ${aclState.presets.length ? `
                                <select class="form-select" style="width:auto;padding:4px 8px;font-size:11.5px;" onchange="if(this.value){window.drawerApplyPreset(this.value); this.value='';}">
                                    <option value="">Apply preset...</option>
                                    ${aclState.presets.map(p => `<option value="${escapeHTML(p.id)}">${escapeHTML(p.name)}</option>`).join('')}
                                </select>
                            ` : ''}
                        ` : ''}
                        <button type="button" class="btn btn-sm btn-secondary" onclick="window.drawerSaveAsPreset()">Save Preset</button>
                    </div>
                </div>

                <div class="acl-drawer-searchbar">
                    <input id="acl-drawer-search-input" type="text" class="form-input" style="flex:1;min-width:160px;padding:6px 10px;font-size:12px;" placeholder="Filter options..." value="${escapeHTML(aclState.drawerSearch)}" oninput="window.setDrawerSearch(this.value)">
                    <button type="button" class="acl-mini-btn" style="padding:5px 10px;" onclick="window.drawerExpandAll(true)">Expand All</button>
                    <button type="button" class="acl-mini-btn" style="padding:5px 10px;" onclick="window.drawerExpandAll(false)">Collapse All</button>
                </div>

                <div class="acl-drawer-body">
                    ${!isMgmtLocked ? `
                        <div class="acl-sec">
                            <div class="acl-sec-head" style="cursor:default;">
                                <span>Location Scope</span>
                                <span class="acl-sec-count">${draft.allowed_unit_ids.includes('*') ? 'All Locations' : `${draft.allowed_unit_ids.length} selected`}</span>
                            </div>
                            <div style="padding:10px 14px; display:flex; flex-direction:column; gap:10px; border-top:1px solid var(--border);">
                                <label style="display:flex; align-items:center; justify-content:space-between; gap:10px; padding:7px 10px; border-radius:6px; background:var(--bg-surface-secondary); border:1px solid var(--border); cursor:${isMgmtLocked ? 'not-allowed' : 'pointer'}; font-size:12px;">
                                    <span>All Branches on Company Network &amp; Asset ${infoIcon('When ON, this user can access all branches while connected inside a trusted company subnet on an Endpoint Central managed device, keeping their assigned portal toggles unchanged.')}</span>
                                    <span class="int-switch" style="transform:scale(0.88);">
                                        <input type="checkbox" ${draft.allow_all_branches_on_corp_network !== false ? 'checked' : ''} ${isMgmtLocked ? 'disabled' : ''} onchange="window.toggleDrawerCorpNetworkAccess(this.checked)">
                                        <span class="int-switch-slider"></span>
                                    </span>
                                </label>
                                <div style="display:flex; gap:8px; flex-wrap:wrap;">
                                    <label class="acl-scope-chip">
                                        <input type="checkbox" ${draft.allowed_unit_ids.includes('*') ? 'checked' : ''} onchange="window.toggleDrawerUnitScope('*', this.checked)">
                                        All Locations
                                    </label>
                                    ${branchUnits.map(un => `
                                        <label class="acl-scope-chip">
                                            <input type="checkbox" ${draft.allowed_unit_ids.includes(un.id) ? 'checked' : ''} ${draft.allowed_unit_ids.includes('*') ? 'disabled' : ''} onchange="window.toggleDrawerUnitScope('${escapeHTML(un.id)}', this.checked)">
                                            ${escapeHTML(un.code || un.id)} · ${escapeHTML(un.name)}
                                        </label>
                                    `).join('')}
                                </div>
                            </div>
                        </div>
                    ` : ''}

                    ${portalItems.map(portalItem => {
                        const pKey = portalItem.key;
                        const portalOn = Boolean(draft.full_access || draft.permissions[pKey]?.can_read);
                        const childGroups = getChildGroupsForPortal(portalItem);
                        const childGroupsFiltered = childGroups.map(grp => ({
                            grp,
                            items: grp.items.filter(it => !q || it.label.toLowerCase().includes(q) || it.key.toLowerCase().includes(q) || grp.label.toLowerCase().includes(q) || portalItem.label.toLowerCase().includes(q)),
                        })).filter(x => x.items.length > 0);
                        const portalMatchesSelf = !q || portalItem.label.toLowerCase().includes(q) || pKey.toLowerCase().includes(q);
                        const hasSearchMatch = childGroupsFiltered.length > 0;
                        if (q && !portalMatchesSelf && !hasSearchMatch) return '';

                        const secTotal = childGroups.reduce((s, grp) => s + grp.items.reduce((is, it) => is + it.actions.length, 0), 0);
                        const secOn = childGroups.reduce((s, grp) => s + grp.items.reduce((is, it) => is + it.actions.filter(a => draft.full_access || draft.permissions[it.key]?.[`can_${a}`]).length, 0), 0);
                        const pct = portalOn && secTotal > 0 ? Math.round((secOn / secTotal) * 100) : 0;
                        const expanded = portalOn && (q ? hasSearchMatch : aclState.drawerExpanded.has(pKey));

                        return `
                            <div class="acl-portal-card ${portalOn ? 'is-on' : 'is-off'}">
                                <div class="acl-portal-head ${expanded ? 'is-open' : ''}" onclick="${portalOn ? `window.toggleDrawerSection('${escapeHTML(pKey)}')` : ''}">
                                    <div style="display:flex;align-items:center;gap:10px;min-width:0;">
                                        <label class="int-switch" style="cursor:${isAllLocked ? 'not-allowed' : 'pointer'};" onclick="event.stopPropagation()">
                                            <input type="checkbox" ${portalOn ? 'checked' : ''} ${isAllLocked ? 'disabled' : ''} onchange="window.toggleDrawerPortal('${escapeHTML(pKey)}', this.checked)">
                                            <span class="int-switch-slider"></span>
                                        </label>
                                        ${portalOn ? `<span class="acl-sec-chevron">▸</span>` : `<span class="acl-sec-chevron" style="opacity:0.25;">▸</span>`}
                                        <span class="acl-portal-title">${escapeHTML(portalItem.label)}</span>
                                        ${!portalOn && q && hasSearchMatch ? `<span class="acl-portal-hint">Enable portal to configure</span>` : ''}
                                    </div>
                                    <div style="display:flex;align-items:center;gap:8px;flex-shrink:0;" onclick="event.stopPropagation()">
                                        ${portalOn ? `
                                            <div class="acl-sec-meter" title="${pct}%"><div style="width:${pct}%;"></div></div>
                                            <span class="acl-sec-count tabular-nums ${secOn === secTotal && secTotal > 0 ? 'is-full' : ''}">${secOn}/${secTotal}</span>
                                            ${!isAllLocked ? `
                                                <button type="button" class="acl-mini-btn" onclick="window.drawerSetPortal('${escapeHTML(pKey)}', 'all')">All On</button>
                                                <button type="button" class="acl-mini-btn" onclick="window.drawerSetPortal('${escapeHTML(pKey)}', 'read')">Read Only</button>
                                                <button type="button" class="acl-mini-btn" onclick="window.drawerSetPortal('${escapeHTML(pKey)}', 'off')">All Off</button>
                                            ` : ''}
                                        ` : `
                                            <span class="acl-sec-count">Off</span>
                                        `}
                                    </div>
                                </div>
                                ${expanded ? `
                                    <div class="acl-portal-children">
                                        ${(q ? childGroupsFiltered : childGroups.map(grp => ({ grp, items: grp.items }))).map(({ grp, items }) => `
                                            <div class="acl-subgrp">
                                                ${childGroups.length > 1 ? `
                                                    <div class="acl-subgrp-head">
                                                        <span>${escapeHTML(grp.label)}</span>
                                                        ${!isAllLocked ? `
                                                            <div style="display:flex;gap:4px;">
                                                                <button type="button" class="acl-mini-btn" onclick="window.drawerSetSection('${escapeHTML(grp.group_key)}', true)">On</button>
                                                                <button type="button" class="acl-mini-btn" onclick="window.drawerSetSection('${escapeHTML(grp.group_key)}', false)">Off</button>
                                                            </div>
                                                        ` : ''}
                                                    </div>
                                                ` : ''}
                                                <div class="acl-sec-items">
                                                    ${items.map(it => {
                                                        const row = draft.permissions[it.key] || {};
                                                        const expVal = row.expires_at ? String(row.expires_at).slice(0, 10) : '';
                                                        return `
                                                            <div class="acl-item-row" title="${escapeHTML(it.key)}">
                                                                <div class="acl-item-label">${escapeHTML(it.label)}</div>
                                                                <div class="acl-item-actions">
                                                                    ${it.actions.map(act => {
                                                                        const checked = Boolean(draft.full_access || row[`can_${act}`]);
                                                                        return `
                                                                            <label class="acl-toggle-pill ${checked ? 'is-on' : ''} ${isAllLocked ? 'is-locked' : ''}">
                                                                                <input type="checkbox" ${checked ? 'checked' : ''} ${isAllLocked ? 'disabled' : ''} onchange="window.toggleDrawerPerm('${escapeHTML(it.key)}', '${escapeHTML(act)}', this.checked)">
                                                                                <span>${escapeHTML(aclState.actionLabels[act] || act)}</span>
                                                                            </label>
                                                                        `;
                                                                    }).join('')}
                                                                    ${!isAllLocked ? `
                                                                        <input type="date" class="acl-expiry-input" value="${escapeHTML(expVal)}" title="Optional expiry date" onchange="window.setDrawerPermExpiry('${escapeHTML(it.key)}', this.value)">
                                                                    ` : ''}
                                                                </div>
                                                            </div>
                                                        `;
                                                    }).join('')}
                                                </div>
                                            </div>
                                        `).join('')}
                                    </div>
                                ` : ''}
                            </div>
                        `;
                    }).join('')}
                </div>

                <div class="acl-drawer-foot">
                    ${isMgmtLocked ? `
                        <span style="font-size:12px;color:var(--text-muted);">Primary Admin (102) always holds Full Access.</span>
                        <button type="button" class="btn btn-secondary" onclick="window.closeUserPermissionsDrawer()">Close</button>
                    ` : `
                        <div style="display:flex; align-items:center; gap:12px; flex-wrap:wrap;">
                            <span class="status-badge ${aclState.drawerDirtyCount > 0 ? 'badge-warning' : 'badge-inactive'}">
                                ${aclState.drawerDirtyCount} pending change${aclState.drawerDirtyCount === 1 ? '' : 's'}
                            </span>
                            <label style="display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--text-secondary);cursor:pointer;">
                                <input type="checkbox" ${draft.revoke_sessions ? 'checked' : ''} onchange="window.setDrawerRevokeSessions(this.checked)">
                                Revoke active sessions
                            </label>
                        </div>
                        <div style="display:flex; gap:8px;">
                            <button type="button" class="btn btn-secondary" onclick="window.closeUserPermissionsDrawer()">Discard</button>
                            <button type="button" class="btn btn-primary" onclick="window.saveDrawerPermissions()">Save &amp; Apply Live</button>
                        </div>
                    `}
                </div>
            </aside>
        </div>
    `;
};

export const renderAccessTab = () => {
    ensurePopoverCloser();
    if (!aclState.loaded && !aclState.loading) {
        setTimeout(() => loadPermissionsData(false), 10);
    }
    const icons = getIcons();
    const allUsers = aclState.users;
    const filtered = getFilteredUsers();
    const activeFilters = getActiveFilterCount();

    const fullCnt = allUsers.filter(u => u.access_level === 'FULL').length;
    const customCnt = allUsers.filter(u => u.access_level === 'CUSTOM').length;
    const noneCnt = allUsers.filter(u => u.access_level === 'NONE').length;

    return `
        <div class="content-wrapper">
            <div class="page-header-block">
                <div class="page-title-text">
                    <h1>Users &amp; Permissions ${infoIcon('Manage staff accounts and granular per-user portal, module, and action toggles.')}</h1>
                </div>
                <div class="page-header-actions">
                    <button type="button" class="btn btn-secondary" onclick="window.exportAclFilteredCSV()">
                        ${icons.download} Export CSV
                    </button>
                    <button type="button" class="btn btn-secondary" onclick="window.refreshPermissionsData()">
                        ${icons.refresh} Refresh
                    </button>
                    <button type="button" class="btn btn-primary" onclick="window.openAddStaffModal()">
                        ${icons.plus} Add Staff Member
                    </button>
                </div>
            </div>

            <div class="metrics-strip">
                <div class="metric-strip-item">
                    <div class="monogram-badge badge-blue">${icons.access}</div>
                    <div>
                        <div class="metric-strip-val tabular-nums">${allUsers.length}</div>
                        <div class="metric-strip-label">Total Users ${infoIcon('All active employee accounts registered in PostgreSQL.')}</div>
                    </div>
                </div>
                <div class="metric-strip-item">
                    <div class="monogram-badge badge-green">${icons.check}</div>
                    <div>
                        <div class="metric-strip-val tabular-nums" style="color:var(--success);">${fullCnt}</div>
                        <div class="metric-strip-label">Full Access ${infoIcon('Users with unrestricted access across all portals and locations.')}</div>
                    </div>
                </div>
                <div class="metric-strip-item">
                    <div class="monogram-badge badge-orange">${icons.shield || icons.access}</div>
                    <div>
                        <div class="metric-strip-val tabular-nums">${customCnt}</div>
                        <div class="metric-strip-label">Custom ${infoIcon('Users granted specific portal or module toggles instead of full access.')}</div>
                    </div>
                </div>
                <div class="metric-strip-item">
                    <div class="monogram-badge badge-purple">${icons.lock}</div>
                    <div>
                        <div class="metric-strip-val tabular-nums">${noneCnt}</div>
                        <div class="metric-strip-label">No Access ${infoIcon('Users currently blocked from every portal and module.')}</div>
                    </div>
                </div>
                <div class="metric-strip-item">
                    <div class="monogram-badge badge-blue">${icons.filter}</div>
                    <div>
                        <div class="metric-strip-val tabular-nums">${filtered.length} / ${allUsers.length}</div>
                        <div class="metric-strip-label">Showing ${infoIcon('Number of users matching the active search and column filters.')}</div>
                    </div>
                </div>
            </div>

            <div class="filter-bar" style="margin-bottom:12px; gap:8px; flex-wrap:wrap;">
                <div class="filter-bar-left" style="gap:8px; flex-wrap:wrap; flex:1;">
                    <input type="text" class="form-input" style="width:220px;padding:6px 10px;font-size:12px;" placeholder="Search ID, name, group, unit..." value="${escapeHTML(aclState.search)}" oninput="window.setAclSearch(this.value)">
                    <select class="form-select" style="width:auto;min-width:220px;padding:6px 10px;font-size:12px;" onchange="window.setAclHasPermission(this.value)">
                        <option value="">Has permission: Any</option>
                        ${renderPermissionSelectOptions(aclState.hasPermissionFilter)}
                    </select>
                    ${activeFilters > 0 ? `<button type="button" class="btn btn-sm btn-secondary" onclick="window.clearAllAclFilters()">Clear Filters (${activeFilters})</button>` : ''}
                </div>
                <div class="filter-bar-right" style="gap:8px;">
                    <div class="view-mode-toggle" role="group">
                        <button type="button" class="view-mode-btn ${aclState.viewMode === 'list' ? 'active' : ''}" onclick="window.setAclViewMode('list')">${icons.columns} User List</button>
                        <button type="button" class="view-mode-btn ${aclState.viewMode === 'matrix' ? 'active' : ''}" onclick="window.setAclViewMode('matrix')">${icons.overview} Matrix</button>
                    </div>
                </div>
            </div>

            ${aclState.selectedIds.size > 0 ? `
                <div class="acl-bulk-bar">
                    <strong>${aclState.selectedIds.size} selected</strong>
                    <select id="acl-bulk-perm" class="form-select" style="width:auto;min-width:230px;padding:5px 9px;font-size:12px;">
                        ${renderPermissionSelectOptions('')}
                    </select>
                    <button type="button" class="btn btn-sm btn-primary" onclick="window.runAclBulkUpdate(true)">Enable</button>
                    <button type="button" class="btn btn-sm btn-secondary" onclick="window.runAclBulkUpdate(false)">Disable</button>
                    <button type="button" class="btn btn-sm btn-secondary" onclick="window.clearAclSelection()">Cancel</button>
                </div>
            ` : ''}

            ${aclState.viewMode === 'matrix'
                ? renderMatrixView(filtered)
                : renderUserTableView(filtered, allUsers, icons)}
        </div>
    `;
};

// ==========================================
// FILTER / SORT / BULK CONTROLLERS
// ==========================================
window.setAclSearch = (v) => { aclState.search = v || ''; rerender(); };
window.setAclHasPermission = (v) => { aclState.hasPermissionFilter = v || ''; rerender(); };
window.setAclViewMode = (m) => {
    aclState.viewMode = m === 'matrix' ? 'matrix' : 'list';
    try { localStorage.setItem('sri_nathi_acl_view', aclState.viewMode); } catch (_) {}
    rerender();
};
window.setAclMatrixGroup = (g) => { aclState.matrixGroup = g; rerender(); };
window.toggleAclColPopover = (col) => { aclState.openPopover = aclState.openPopover === col ? null : col; rerender(); };
window.toggleAclFilterValue = (col, val, checked) => {
    if (checked) aclState.colFilters[col].add(val);
    else aclState.colFilters[col].delete(val);
    rerender();
};
window.aclSelectAllFilter = (col, vals) => { vals.forEach(v => aclState.colFilters[col].add(v)); rerender(); };
window.aclClearFilter = (col) => { aclState.colFilters[col].clear(); rerender(); };
window.clearAllAclFilters = () => {
    aclState.search = '';
    aclState.hasPermissionFilter = '';
    Object.values(aclState.colFilters).forEach(s => s.clear());
    aclState.openPopover = null;
    rerender();
};
window.toggleAclSort = (field) => {
    if (aclState.sortField === field) aclState.sortDir = aclState.sortDir === 'asc' ? 'desc' : 'asc';
    else { aclState.sortField = field; aclState.sortDir = 'asc'; }
    rerender();
};
window.toggleAclSelectOne = (id, checked) => {
    if (checked) aclState.selectedIds.add(id);
    else aclState.selectedIds.delete(id);
    rerender();
};
window.toggleAclSelectAllVisible = (checked) => {
    getFilteredUsers().forEach(u => {
        if (checked) aclState.selectedIds.add(u.id);
        else aclState.selectedIds.delete(u.id);
    });
    rerender();
};
window.clearAclSelection = () => { aclState.selectedIds.clear(); rerender(); };

window.runAclBulkUpdate = async (value) => {
    const sel = document.getElementById('acl-bulk-perm');
    if (!sel || !sel.value) return;
    const [resource_name, action] = sel.value.split('|');
    const employee_ids = Array.from(aclState.selectedIds);
    showLoading(`Updating ${employee_ids.length} user(s)...`);
    const res = await apiReq('/api/business/permissions/bulk', {
        method: 'POST',
        body: JSON.stringify({ employee_ids, resource_name, action, value }),
    });
    hideLoading();
    if (!res.ok) {
        showToast(res.json?.detail || 'Bulk update failed', 'error');
        return;
    }
    showToast(res.json?.message || 'Bulk permissions updated', 'success');
    aclState.selectedIds.clear();
    await loadPermissionsData(true);
};

window.toggleMatrixUserPerm = async (empId, rkey, action, val) => {
    const u = aclState.users.find(x => x.id === empId);
    if (!u) return;
    let bodyObj;
    if (u.full_access && !val) {
        const nextPerms = JSON.parse(JSON.stringify(u.permissions || {}));
        nextPerms[rkey] = { ...(nextPerms[rkey] || {}), [`can_${action}`]: false };
        bodyObj = { full_access: false, permissions: nextPerms };
    } else {
        const nextRow = { ...(u.permissions?.[rkey] || {}), [`can_${action}`]: val };
        bodyObj = { permissions: { [rkey]: nextRow } };
    }
    const res = await apiReq(`/api/business/permissions/users/${encodeURIComponent(empId)}`, {
        method: 'PUT',
        body: JSON.stringify(bodyObj),
    });
    if (!res.ok) {
        showToast(res.json?.detail || 'Failed to update permission', 'error');
        rerender();
        return;
    }
    showToast('Updated live', 'success');
    await loadPermissionsData(true);
};

window.exportAclFilteredCSV = () => {
    const rows = getFilteredUsers();
    if (!rows.length) return showToast('No users to export', 'info');
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const header = ['Employee ID', 'Name', 'Business Group', 'Location', 'Designation', 'Access Level', 'Enabled Toggles', 'Total Toggles', 'Portals', 'Status', 'Last Login'];
    const lines = [header.map(esc).join(',')];
    rows.forEach(u => {
        lines.push([u.id, u.name, u.group_name, u.unit_name, u.role, u.access_level, u.enabled_count, u.total_count, (u.allowed_portals || []).join('; '), statusLabelForUser(u), u.last_login_at || ''].map(esc).join(','));
    });
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `sri-nathi-user-permissions-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
};

// ==========================================
// DRAWER CONTROLLERS
// ==========================================
window.openUserPermissionsDrawer = async (empId) => {
    const u = aclState.users.find(x => String(x.id).toLowerCase() === String(empId).toLowerCase());
    if (!u) return;
    aclState.drawerUserId = u.id;
    aclState.drawerSearch = '';
    aclState.drawerDirtyCount = 0;
    aclState.drawerExpanded = new Set();
    if (u.full_access) {
        aclState.drawerExpanded.add('portal:business_console');
    } else {
        getPortalItemsFromCatalog().forEach(p => {
            if (u.permissions?.[p.key]?.can_read) aclState.drawerExpanded.add(p.key);
        });
    }
    aclState.drawerDraft = {
        full_access: Boolean(u.full_access),
        allowed_unit_ids: [...(u.allowed_unit_ids || [])],
        allow_all_branches_on_corp_network: u.allow_all_branches_on_corp_network !== false,
        permissions: JSON.parse(JSON.stringify(u.permissions || {})),
        revoke_sessions: false,
    };
    rerenderDrawer();
};
window.drawerExpandAll = (open) => {
    if (open && aclState.drawerDraft) {
        const enabledKeys = getPortalItemsFromCatalog()
            .filter(p => aclState.drawerDraft.full_access || aclState.drawerDraft.permissions?.[p.key]?.can_read)
            .map(p => p.key);
        aclState.drawerExpanded = new Set(enabledKeys);
    } else {
        aclState.drawerExpanded = new Set();
    }
    rerenderDrawer();
};
const ensureDraftCustomMode = () => {
    if (!aclState.drawerDraft || !aclState.drawerDraft.full_access) return;
    aclState.catalog.forEach(grp => grp.items.forEach(it => {
        const cur = aclState.drawerDraft.permissions[it.key] || {};
        const seeded = { ...cur };
        it.actions.forEach(a => { seeded[`can_${a}`] = true; });
        aclState.drawerDraft.permissions[it.key] = seeded;
    }));
    aclState.drawerDraft.full_access = false;
};

window.toggleDrawerPortal = (portalKey, enabled) => {
    if (!aclState.drawerDraft) return;
    if (!enabled) ensureDraftCustomMode();
    aclState.drawerDraft.permissions[portalKey] = {
        ...(aclState.drawerDraft.permissions[portalKey] || {}),
        can_read: Boolean(enabled),
    };
    if (enabled) {
        aclState.drawerExpanded.add(portalKey);
    } else {
        aclState.drawerExpanded.delete(portalKey);
    }
    aclState.drawerDirtyCount += 1;
    rerenderDrawer();
};
window.drawerSetPortal = (portalKey, mode) => {
    if (!aclState.drawerDraft) return;
    if (mode !== 'all') ensureDraftCustomMode();
    const portalItem = getPortalItemsFromCatalog().find(p => p.key === portalKey);
    if (!portalItem) return;
    const childGroups = getChildGroupsForPortal(portalItem);
    let count = 0;
    childGroups.forEach(grp => {
        grp.items.forEach(it => {
            const next = { ...(aclState.drawerDraft.permissions[it.key] || {}) };
            it.actions.forEach(a => {
                if (mode === 'all') next[`can_${a}`] = true;
                else if (mode === 'read') next[`can_${a}`] = (a === 'read');
                else next[`can_${a}`] = false;
            });
            aclState.drawerDraft.permissions[it.key] = next;
            count += 1;
        });
    });
    aclState.drawerDirtyCount += Math.max(1, count);
    rerenderDrawer();
};
window.closeUserPermissionsDrawer = () => {
    aclState.drawerUserId = null;
    aclState.drawerDraft = null;
    aclState.drawerDirtyCount = 0;
    syncPermissionsDrawerPortal();
};
window.setDrawerSearch = (q) => { aclState.drawerSearch = q || ''; rerenderDrawer(); };
window.toggleDrawerSection = (gk) => {
    if (aclState.drawerExpanded.has(gk)) aclState.drawerExpanded.delete(gk);
    else aclState.drawerExpanded.add(gk);
    rerenderDrawer();
};
window.setDrawerFullAccess = (val) => {
    if (!aclState.drawerDraft) return;
    if (val) {
        aclState.drawerDraft.full_access = true;
        aclState.catalog.forEach(grp => grp.items.forEach(it => {
            const next = { ...(aclState.drawerDraft.permissions[it.key] || {}) };
            it.actions.forEach(a => { next[`can_${a}`] = true; });
            aclState.drawerDraft.permissions[it.key] = next;
        }));
    } else {
        ensureDraftCustomMode();
    }
    aclState.drawerDirtyCount += 1;
    rerenderDrawer();
};
window.setDrawerRevokeSessions = (val) => {
    if (!aclState.drawerDraft) return;
    aclState.drawerDraft.revoke_sessions = Boolean(val);
};
window.toggleDrawerPerm = (rkey, act, val) => {
    if (!aclState.drawerDraft) return;
    if (!val) ensureDraftCustomMode();
    aclState.drawerDraft.permissions[rkey] = {
        ...(aclState.drawerDraft.permissions[rkey] || {}),
        [`can_${act}`]: Boolean(val),
    };
    aclState.drawerDirtyCount += 1;
    rerenderDrawer();
};
window.setDrawerPermExpiry = (rkey, dateStr) => {
    if (!aclState.drawerDraft) return;
    aclState.drawerDraft.permissions[rkey] = {
        ...(aclState.drawerDraft.permissions[rkey] || {}),
        expires_at: dateStr ? `${dateStr}T23:59:59Z` : null,
    };
    aclState.drawerDirtyCount += 1;
};
window.toggleDrawerCorpNetworkAccess = (enabled) => {
    if (!aclState.drawerDraft) return;
    aclState.drawerDraft.allow_all_branches_on_corp_network = Boolean(enabled);
    aclState.drawerDirtyCount += 1;
    rerenderDrawer();
};
window.toggleDrawerUnitScope = (unitId, checked) => {
    if (!aclState.drawerDraft) return;
    let list = [...aclState.drawerDraft.allowed_unit_ids];
    if (unitId === '*') {
        list = checked ? ['*'] : [];
    } else {
        list = list.filter(x => x !== '*');
        if (checked && !list.includes(unitId)) list.push(unitId);
        if (!checked) list = list.filter(x => x !== unitId);
    }
    aclState.drawerDraft.allowed_unit_ids = list;
    aclState.drawerDirtyCount += 1;
    rerenderDrawer();
};
window.drawerSetSection = (gk, val) => {
    const grp = aclState.catalog.find(g => g.group_key === gk);
    if (!grp || !aclState.drawerDraft) return;
    if (!val) ensureDraftCustomMode();
    grp.items.forEach(it => {
        const next = { ...(aclState.drawerDraft.permissions[it.key] || {}) };
        it.actions.forEach(a => { next[`can_${a}`] = val; });
        aclState.drawerDraft.permissions[it.key] = next;
    });
    aclState.drawerDirtyCount += grp.items.length;
    rerenderDrawer();
};
window.drawerSetAll = (val) => {
    if (!aclState.drawerDraft) return;
    aclState.drawerDraft.full_access = Boolean(val);
    aclState.catalog.forEach(grp => grp.items.forEach(it => {
        const next = { can_read: false, can_write: false, can_delete: false, can_approve: false, can_export: false, expires_at: null };
        it.actions.forEach(a => { next[`can_${a}`] = val; });
        aclState.drawerDraft.permissions[it.key] = next;
    }));
    aclState.drawerDirtyCount += 1;
    rerenderDrawer();
};
window.drawerCopyFrom = (srcEmpId) => {
    const src = aclState.users.find(x => x.id === srcEmpId);
    if (!src || !aclState.drawerDraft) return;
    aclState.drawerDraft.full_access = Boolean(src.full_access);
    aclState.drawerDraft.allowed_unit_ids = [...(src.allowed_unit_ids || [])];
    aclState.drawerDraft.permissions = JSON.parse(JSON.stringify(src.permissions || {}));
    aclState.drawerDirtyCount += 1;
    showToast(`Copied permissions from ${src.name} — click Save & Apply Live`, 'info');
    rerenderDrawer();
};
window.drawerApplyPreset = (presetId) => {
    const p = aclState.presets.find(x => x.id === presetId);
    if (!p || !aclState.drawerDraft) return;
    aclState.drawerDraft.full_access = Boolean(p.full_access);
    aclState.drawerDraft.permissions = JSON.parse(JSON.stringify(p.permissions || {}));
    aclState.drawerDirtyCount += 1;
    showToast(`Applied preset "${p.name}" — click Save & Apply Live`, 'info');
    rerenderDrawer();
};
window.drawerSaveAsPreset = async () => {
    const name = prompt('Preset name:');
    if (!name || !name.trim() || !aclState.drawerDraft) return;
    const res = await apiReq('/api/business/permissions/presets', {
        method: 'POST',
        body: JSON.stringify({
            name: name.trim(),
            full_access: aclState.drawerDraft.full_access,
            permissions: aclState.drawerDraft.permissions,
        }),
    });
    if (!res.ok) return showToast(res.json?.detail || 'Failed to save preset', 'error');
    showToast(`Preset "${name.trim()}" saved`, 'success');
    await loadPermissionsData(true);
};
window.toggleUserMustChangePassword = async (empId, enabled) => {
    const res = await apiReq(`/api/business/permissions/users/${encodeURIComponent(empId)}/must-change-password`, {
        method: 'POST',
        body: JSON.stringify({ must_change_password: Boolean(enabled) }),
    });
    if (!res.ok) {
        showToast(res.json?.detail || 'Failed to update password requirement', 'error');
        rerenderDrawer();
        return;
    }
    const target = aclState.users.find(x => String(x.id).toLowerCase() === String(empId).toLowerCase());
    if (target) target.must_change_password = Boolean(enabled);
    showToast(res.json?.message || 'Updated', 'success');
    rerender();
};

window.saveDrawerPermissions = async () => {
    if (!aclState.drawerUserId || !aclState.drawerDraft) return;
    showLoading('Applying permissions live...');
    const res = await apiReq(`/api/business/permissions/users/${encodeURIComponent(aclState.drawerUserId)}`, {
        method: 'PUT',
        body: JSON.stringify(aclState.drawerDraft),
    });
    hideLoading();
    if (!res.ok) {
        showToast(res.json?.detail || 'Failed to save permissions', 'error');
        return;
    }
    aclState.drawerUserId = null;
    aclState.drawerDraft = null;
    aclState.drawerDirtyCount = 0;
    showSuccessOverlay('Permissions updated & applied live');
    await loadPermissionsData(true);
};

// ==========================================
// ACCOUNT LIFECYCLE CONTROLLERS (PRESERVED)
// ==========================================
window.deleteStaffUser = async (empId, empName) => {
    if (String(empId || '').trim().toLowerCase() === '102') {
        showToast('Primary Admin (102) is protected and cannot be deleted.', 'error');
        return;
    }
    if (!confirm(`Delete staff account "${empName || empId}"?`)) return;
    showLoading(`Deleting ${empId}...`);
    try {
        const db = getDB();
        const emp = (db.employees || []).find(e => (e.id === empId || e.empId === empId));
        const unitId = emp ? (emp.unit_id || emp.unitId || emp.assignedUnitId || emp.assigned_unit_id || 'mgmt') : 'mgmt';
        const res = await SecureAPIConnector.delete('employees', empId, unitId);
        const body = await res.json().catch(() => ({}));
        if (!res.ok) return showToast(body?.detail || `Delete failed (HTTP ${res.status})`, 'error');
        db.employees = (db.employees || []).filter(e => (e.id !== empId && e.empId !== empId));
        if (typeof window.syncLastStateKey === 'function') window.syncLastStateKey('employees', db.employees);
        window._sessionsTelemetryCache = null;
        showSuccessOverlay(`Deleted "${empName || empId}"`);
        await loadPermissionsData(true);
    } catch (e) {
        showToast(e?.message || 'Delete failed', 'error');
    } finally {
        hideLoading();
        rerender();
    }
};

window.resetStaffDevice = async (empId) => {
    if (!confirm(`Unbind hardware device for "${empId}"?`)) return;
    showLoading('Resetting device binding...');
    try {
        const res = await apiReq('/api/business/employee/device-reset', { method: 'POST', body: JSON.stringify({ employee_id: empId }) });
        if (!res.ok) return showToast(res.json?.detail || 'Reset failed', 'error');
        showToast('Device binding reset', 'success');
        await loadPermissionsData(true);
    } finally {
        hideLoading();
    }
};

window.toggleStaffLock = async (empId, newLockStatus) => {
    if (!confirm(`${newLockStatus ? 'Lock' : 'Unlock'} account "${empId}"?`)) return;
    showLoading(`${newLockStatus ? 'Locking' : 'Unlocking'}...`);
    try {
        const res = await apiReq('/api/business/employee/lock-toggle', { method: 'POST', body: JSON.stringify({ employee_id: empId, lock: Boolean(newLockStatus) }) });
        if (!res.ok) return showToast(res.json?.detail || 'Lock update failed', 'error');
        showToast(`Account ${newLockStatus ? 'locked' : 'unlocked'}`, 'success');
        window._sessionsTelemetryCache = null;
        await loadPermissionsData(true);
    } finally {
        hideLoading();
    }
};

// ==========================================
// ADD STAFF MEMBER MODAL (Nantha Ventures MGMT auto-full-access preserved)
// ==========================================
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
    const groups = (Array.isArray(window.businessGroupsList) && window.businessGroupsList.length > 0 ? window.businessGroupsList : (db.business_groups || []))
        .filter(g => g && g.active !== false && !g.deleted_at);
    const orgOptionsHtml = groups.length > 0
        ? groups.map(g => `<option value="${escapeHTML(g.id || g.code || '')}" data-is-mgmt="${isMgmtGroupObj(g) ? '1' : '0'}">${escapeHTML(g.legal_entity || g.name || g.code || g.id)}</option>`).join('')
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
                <h3>Add Staff Member ${infoIcon('Creates a real employee account in PostgreSQL with hashed login credentials.')}</h3>
                <button type="button" class="close-btn" onclick="window.closeModal()">✕</button>
            </div>
            <div class="modal-body" style="padding: 24px;">
                <div class="form-group" style="margin-bottom: 14px;">
                    <label class="form-label">Full Name * ${infoIcon('Employee display name shown in headers, bills, and audit logs.')}</label>
                    <input type="text" id="staff-modal-name" class="form-input" placeholder="">
                </div>
                <div class="form-group" style="margin-bottom: 14px;">
                    <label class="form-label">Business Entity * ${infoIcon('Parent Business Group for this user; Corporate Management locks full access.')}</label>
                    <select id="staff-modal-org" class="form-select" onchange="window.onStaffOrgChange()">
                        ${orgOptionsHtml}
                    </select>
                    <div id="staff-modal-mgmt-note" style="display: none; margin-top: 6px; padding: 6px 10px; border-radius: 6px; background: rgba(34,197,94,0.10); border: 1px solid rgba(34,197,94,0.28); color: #4ade80; font-size: 11.5px;">
                        Corporate Management (MGMT) · Full Access
                    </div>
                </div>
                <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-bottom: 14px;">
                    <div class="form-group">
                        <label class="form-label">Designation * ${infoIcon('Job title label stored on the employee record.')}</label>
                        <select id="staff-modal-role" class="form-select">
                            <option value="Cashier">Cashier</option>
                            <option value="Branch Manager">Branch Manager</option>
                            <option value="Accountant">Accountant</option>
                            <option value="Kitchen Staff">Kitchen Staff</option>
                            <option value="Top Management">Top Management</option>
                            <option value="admin">Admin</option>
                        </select>
                    </div>
                    <div class="form-group">
                        <label class="form-label">Assigned Location * ${infoIcon('Default branch this staff member logs in under.')}</label>
                        <select id="staff-modal-unit" class="form-select">
                            ${branchUnits.length > 0 ? branchUnits.map(u => `<option value="${escapeHTML(u.id)}">${escapeHTML(u.name)}</option>`).join('') : `<option value="">No branch locations created yet</option>`}
                        </select>
                    </div>
                </div>
                <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-bottom: 14px;">
                    <div class="form-group">
                        <label class="form-label">Employee ID * ${infoIcon('Unique login ID used on the sign-in screen.')}</label>
                        <input type="text" id="staff-modal-id" class="form-input code-mono" value="sn-${Date.now().toString().slice(-4)}">
                    </div>
                    <div class="form-group">
                        <label class="form-label">Password * ${infoIcon('Initial sign-in password, stored securely using PBKDF2-SHA256 hashing.')}</label>
                        <input type="password" id="staff-modal-pass" class="form-input" value="" placeholder="Initial password">
                    </div>
                </div>
                <label style="display:flex; align-items:center; justify-content:space-between; gap:10px; padding:10px 12px; border-radius:8px; background:var(--bg-surface-secondary); border:1px solid var(--border); cursor:pointer; font-size:12.5px; color:var(--text-primary);">
                    <span>Require password change on first sign-in ${infoIcon('When enabled, this user must set a new password immediately after logging in.')}</span>
                    <span class="int-switch">
                        <input type="checkbox" id="staff-modal-must-change" checked>
                        <span class="int-switch-slider"></span>
                    </span>
                </label>
                <div style="display: flex; justify-content: flex-end; gap: 10px; margin-top: 20px;">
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
    const mustChangePassword = Boolean(document.getElementById('staff-modal-must-change')?.checked);

    if (isMgmtEntity) {
        selectedUnitId = 'mgmt';
        if (role !== 'admin') role = 'Top Management';
    }
    if (!name || !empId || !pass) return showToast('Name, Employee ID, and Password required', 'error');
    if (!selectedUnitId) return showToast('Select an Assigned Location', 'error');

    showLoading('Creating account...');
    try {
        const db = getDB();
        const isMgmt = isMgmtEntity || ['top management', 'admin'].includes(role.toLowerCase());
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
            allowed_device_id: null,
            must_change_password: mustChangePassword,
        };
        const res = await SecureAPIConnector.upsert('employees', dbUnitId, [apiPayload]);
        const body = await res.json().catch(() => ({}));
        if (!res.ok || !body || Number(body.upserted || 0) < 1) {
            return showToast(body?.detail || `Failed (HTTP ${res.status})`, 'error');
        }
        db.employees = (db.employees || []).filter(e => String(e.id || e.empId || '').toLowerCase() !== empId.toLowerCase());
        db.employees.push({ ...apiPayload, empId });
        if (typeof window.syncLastStateKey === 'function') window.syncLastStateKey('employees', db.employees);
        window.closeModal();
        showSuccessOverlay(`"${name}" (${empId}) created`);
        await loadPermissionsData(true);
        if (!isMgmt) {
            window.openUserPermissionsDrawer(empId);
        }
    } catch (e) {
        showToast(e?.message || 'Failed to save staff member', 'error');
    } finally {
        hideLoading();
    }
};
