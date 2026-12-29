import { getDB, saveDB, SecureAPIConnector, logAudit, syncLastStateKey, ensureCollections } from '/shared/db.js?v=17';
import {
    getIcons,
    showToast,
    showLoading,
    hideLoading,
    formatINR,
    formatDateTime,
    showSuccessOverlay,
    openSlideDrawer,
    closeSlideDrawer,
    renderEmptyState,
    escapeHTML
} from './utils.js?v=3';
import { initAuth } from './auth.js?v=5';
import { initSync, syncBackend } from './sync.js?v=4';
import { initSyncUI } from './sync_ui.js?v=1';

// Module Tab Imports
import { renderOverviewTab } from './tabs/overview.js?v=39';
import { renderBranchesTab } from './tabs/branches.js?v=49';
import { renderDevicesTab } from './tabs/devices.js?v=5';
import { renderDataStudioTab } from './tabs/data_studio.js?v=36';
import { renderAccessTab } from './tabs/access.js?v=51';
import { renderSessionsTab } from './tabs/sessions.js?v=40';
import { renderIntegrationsTab } from './tabs/integrations.js?v=49';
import { renderMarketingAITab } from './tabs/marketing_ai.js?v=1';
import { renderBrandingTab } from './tabs/branding.js?v=37';
import { renderActivityTab } from './tabs/activity.js?v=36';
import { renderInfrastructureTab } from './tabs/infrastructure.js?v=40';
import { renderArchiveTab } from './tabs/archive.js?v=36';

// ==========================================
// GLOBAL SHELL & EXECUTIVE BENTO STATE
// ==========================================
const FALLBACK_BUSINESS_GROUPS = [];

const isRealLocation = (u) => {
    if (!u || typeof u !== 'object') return false;
    const uid = String(u.id || '').trim().toLowerCase();
    const ucode = String(u.code || '').trim().toUpperCase();
    return uid !== 'mgmt' && ucode !== 'MGMT';
};

const formatLocationLabel = (u) => {
    if (!u) return '';
    const code = String(u.code || '').trim().toUpperCase();
    const name = String(u.name || u.id || '').trim();
    if (!code) return name;
    if (name.toUpperCase().startsWith(`${code} ·`) || name.toUpperCase().startsWith(`${code} -`) || name.toUpperCase() === code) {
        return name;
    }
    return `${code} · ${name}`;
};

const getDynamicBusinessGroups = (includeInactive = false) => {
    const db = getDB();
    const live = Array.isArray(window.businessGroupsList)
        ? window.businessGroupsList
        : (Array.isArray(db.business_groups) ? db.business_groups : []);
    return live.filter(g => g && !g.deleted_at && (includeInactive || g.active !== false));
};
window.getDynamicBusinessGroups = getDynamicBusinessGroups;
window.isRealLocation = isRealLocation;
window.formatLocationLabel = formatLocationLabel;

const getOrgScopeOptions = () => {
    const groups = getDynamicBusinessGroups(false);
    return [
        { code: 'ALL', id: 'ALL', label: 'All Business Groups', short: 'All Groups', groupCode: 'ALL' },
        ...groups.map(g => ({
            code: g.id,
            id: g.id,
            groupCode: g.code || g.id,
            label: g.name || g.id,
            short: g.short_name || g.name || g.code || g.id,
            is_management: Boolean(g.is_management)
        }))
    ];
};

const resolveUnitGroupId = (u) => {
    if (!u) return 'ORG_RESTAURANT';
    return u.group_id || u.groupId || u.org_code || u.orgCode || 'ORG_RESTAURANT';
};

const unitMatchesGroupScope = (u, scopeCode) => {
    if (!scopeCode || scopeCode === 'ALL') return true;
    const gId = resolveUnitGroupId(u);
    const uOrg = u.org_code || u.orgCode || '';
    const uGroupCode = u.group_code || u.groupCode || '';
    if (gId === scopeCode || uOrg === scopeCode || uGroupCode === scopeCode) return true;
    const grp = getDynamicBusinessGroups(true).find(g => g.id === scopeCode || g.code === scopeCode);
    if (!grp) return false;
    return gId === grp.id || uOrg === grp.id || uGroupCode === grp.code;
};

window.fetchBusinessGroupsList = async (silent = true) => {
    try {
        const token = localStorage.getItem('sri_nathi_token') || localStorage.getItem('sri_nathi_jwt_token') || sessionStorage.getItem('sri_nathi_session_token') || '';
        const res = await fetch('/api/business/groups', {
            headers: token ? { 'Authorization': `Bearer ${token}` } : {}
        });
        if (res.ok) {
            const json = await res.json();
            const list = Array.isArray(json.data) ? json.data : (Array.isArray(json.groups) ? json.groups : (Array.isArray(json) ? json : null));
            if (Array.isArray(list)) {
                window.businessGroupsList = list;
                syncLastStateKey('business_groups', list);
                if (!silent && window.render) window.render();
            }
        }
    } catch (e) {
        if (!silent) console.warn('Failed to fetch business groups:', e);
    }
};

window.currentTab = 'overview';
window.searchQuery = '';

window.activeOrgScope = localStorage.getItem('sri_nathi_org_scope') || 'ALL';
window.activeBranchScope = localStorage.getItem('sri_nathi_branch_scope') || 'ALL';
window.consoleTheme = localStorage.getItem('sri_nathi_console_theme') === 'dark' ? 'dark' : 'light';
window.sidebarCollapsed = localStorage.getItem('sri_nathi_sidebar_collapsed') === 'true';
window.tableDensity = localStorage.getItem('sri_nathi_table_density') === 'compact' ? 'compact' : 'default';

document.documentElement.setAttribute('data-theme', window.consoleTheme);

const tabTitles = {
    overview: 'IT Operations Overview',
    branches: 'Business Group & Location',
    devices: 'Devices & MDM',
    data_studio: 'Master Data Explorer',
    access: 'User Roles & Access Permissions',
    sessions: 'Sessions & Logins Telemetry',
    integrations: 'Connected Services & Payment Gateways',
    marketing_ai: 'AI Marketing Insights',
    branding: 'Corporate Brand & Legal Profile',
    activity: 'System Audit & Activity Trail',
    infrastructure: 'System Administration & Reliability Studio',
    archive: 'Data Archive & Recycle Bin'
};

const getActiveUserSummary = () => {
    try {
        if (window.state?.currentUser) return window.state.currentUser;
        const raw = localStorage.getItem('sri_nathi_session_user');
        if (raw) return JSON.parse(raw);
    } catch (e) {}
    return null;
};

const getUserInitials = (user) => {
    const name = user?.name || user?.empName || user?.empId || 'SN';
    const parts = String(name).trim().split(/\s+/);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return String(name).slice(0, 2).toUpperCase();
};

const closeTopbarPopovers = () => {
    document.querySelectorAll('.scope-popover.open, .notif-popover.open, .filter-popover.open, .popover-menu.open').forEach(el => {
        el.classList.remove('open');
    });
};

// ==========================================
// GLOBAL SCOPE, THEME, SIDEBAR & DENSITY ACTIONS
// ==========================================
const refreshActiveTelemetryTab = () => {
    if (window.currentTab === 'overview' && window.refreshOverviewTelemetry) {
        window.refreshOverviewTelemetry(true);
    } else if (window.currentTab === 'sessions' && window.fetchSessionsTelemetry) {
        window.fetchSessionsTelemetry(true);
    } else if (window.currentTab === 'integrations' && window.refreshIntegrationsData) {
        window.refreshIntegrationsData();
    } else if (window.currentTab === 'marketing_ai' && window.refreshMarketingAIData) {
        window.refreshMarketingAIData();
    }
};

export const navigateTab = (tabName) => {
    window.currentTab = tabTitles[tabName] ? tabName : 'overview';
    if (window.currentTab !== 'access' && typeof window.syncPermissionsDrawerPortal === 'function') {
        window.syncPermissionsDrawerPortal();
    }
    window.searchQuery = '';
    closeTopbarPopovers();
    render();
    if (window.currentTab === 'data_studio' && window.fetchStudioTable) {
        window.fetchStudioTable(window.activeStudioTable || 'business_groups');
    } else if (window.currentTab === 'branding') {
        ensureCollections(['business_settings']).then(() => { if (window.currentTab === 'branding') render(); });
    } else if (window.currentTab === 'activity') {
        ensureCollections(['audit_logs']).then(() => { if (window.currentTab === 'activity') render(); });
    } else {
        refreshActiveTelemetryTab();
    }
};
window.navigateTab = navigateTab;

export const setSearchQuery = (query) => {
    window.searchQuery = query;
    if (window.renderTabContentDOM) window.renderTabContentDOM();
};
window.setSearchQuery = setSearchQuery;

window.setOrgScope = (orgCode) => {
    window.activeOrgScope = orgCode || 'ALL';
    localStorage.setItem('sri_nathi_org_scope', window.activeOrgScope);

    // Reset branch scope if the currently selected branch belongs to a different group
    if (window.activeBranchScope !== 'ALL' && window.activeOrgScope !== 'ALL') {
        const units = (getDB().units || []).filter(isRealLocation);
        const unit = units.find(u => u.id === window.activeBranchScope);
        if (unit && !unitMatchesGroupScope(unit, window.activeOrgScope)) {
            window.activeBranchScope = 'ALL';
            localStorage.setItem('sri_nathi_branch_scope', 'ALL');
        }
    }
    closeTopbarPopovers();
    render();
    refreshActiveTelemetryTab();
};

window.setBranchScope = (unitId) => {
    window.activeBranchScope = unitId || 'ALL';
    localStorage.setItem('sri_nathi_branch_scope', window.activeBranchScope);
    closeTopbarPopovers();
    render();
    refreshActiveTelemetryTab();
};

window.toggleConsoleTheme = () => {
    window.consoleTheme = window.consoleTheme === 'dark' ? 'light' : 'dark';
    localStorage.setItem('sri_nathi_console_theme', window.consoleTheme);
    document.documentElement.setAttribute('data-theme', window.consoleTheme);
    render();
};

window.toggleSidebarCollapse = () => {
    window.sidebarCollapsed = !window.sidebarCollapsed;
    localStorage.setItem('sri_nathi_sidebar_collapsed', String(window.sidebarCollapsed));
    const sidebar = document.querySelector('.portal-sidebar');
    if (sidebar) {
        sidebar.classList.toggle('collapsed', window.sidebarCollapsed);
    } else {
        render();
    }
};

window.toggleMobileSidebar = (forceState) => {
    const sidebar = document.querySelector('.portal-sidebar');
    const backdrop = document.getElementById('sidebar-mobile-backdrop');
    if (!sidebar) return;
    const next = typeof forceState === 'boolean' ? forceState : !sidebar.classList.contains('mobile-open');
    sidebar.classList.toggle('mobile-open', next);
    if (backdrop) backdrop.classList.toggle('open', next);
};

window.toggleTableDensity = () => {
    window.tableDensity = window.tableDensity === 'compact' ? 'default' : 'compact';
    localStorage.setItem('sri_nathi_table_density', window.tableDensity);
    const layout = document.querySelector('.portal-layout');
    if (layout) {
        layout.classList.toggle('density-compact', window.tableDensity === 'compact');
    } else {
        render();
    }
    showToast(`Table density: ${window.tableDensity === 'compact' ? 'Compact' : 'Default'}`, 'info');
};

window.toggleTopbarPopover = (popoverId, event) => {
    if (event) event.stopPropagation();
    const target = document.getElementById(popoverId);
    if (!target) return;
    const wasOpen = target.classList.contains('open');
    closeTopbarPopovers();
    if (!wasOpen) {
        target.classList.add('open');
    }
};

// Close popovers when clicking outside
document.addEventListener('click', (e) => {
    if (!e.target.closest('.topbar-popover-anchor') && !e.target.closest('.filter-popover-wrap')) {
        closeTopbarPopovers();
    }
});

// ==========================================
// REAL TELEMETRY NOTIFICATIONS (NO FAKE ALERTS)
// ==========================================
const getRealNotifications = () => {
    const db = getDB();
    const items = [];
    const readTs = parseInt(localStorage.getItem('sri_nathi_notif_read_ts') || '0', 10);

    // 1. Real unsynced records check
    const unsynced = typeof window.getUnsyncedCount === 'function' ? window.getUnsyncedCount() : 0;
    if (unsynced > 0) {
        items.push({
            id: 'sys-unsynced',
            severity: 'warn',
            title: `${unsynced} local change${unsynced === 1 ? '' : 's'} pending cloud synchronization`,
            meta: 'Sync Engine · Local Cache',
            timestamp: Date.now(),
            unread: true,
            action: "window.syncBackend();"
        });
    }

    // 2. Real system status alert (only if degraded/non-operational)
    const sys = window.systemStatus || {};
    if (sys.status && sys.status !== 'OPERATIONAL' && sys.status !== 'ok') {
        items.push({
            id: 'sys-health',
            severity: 'danger',
            title: `System status reported: ${sys.status}`,
            meta: 'Infrastructure Monitor',
            timestamp: Date.now(),
            unread: true,
            action: "window.navigateTab('infrastructure');"
        });
    }

    // 3. Real pending HR / access requests
    const pendingHr = (db.hr_requests || []).filter(r => String(r.status || '').toUpperCase() === 'PENDING');
    pendingHr.slice(0, 4).forEach(req => {
        const ts = new Date(req.created_at || req.timestamp || Date.now()).getTime();
        items.push({
            id: `hr-${req.id}`,
            severity: 'warn',
            title: `Pending HR request: ${req.request_type || req.type || 'Staff Update'}`,
            meta: `${req.empId || req.emp_id || 'Staff'} · ${formatDateTime(req.created_at || req.timestamp)}`,
            timestamp: ts,
            unread: true,
            action: "window.navigateTab('access');"
        });
    });

    // 4. Real recent audit logs
    const rawLogs = (window.auditLogs && window.auditLogs.length)
        ? window.auditLogs
        : (db.audit_logs || db.auditLogs || []);

    const sortedLogs = [...rawLogs]
        .sort((a, b) => new Date(b.timestamp || b.created_at || 0) - new Date(a.timestamp || a.created_at || 0))
        .slice(0, 10);

    sortedLogs.forEach((log, idx) => {
        const rawTs = log.timestamp || log.created_at;
        const ts = rawTs ? new Date(rawTs).getTime() : 0;
        const actionType = log.action || log.event_type || 'AUDIT';
        const isCritical = /DELETE|REVOKE|VOID|LOCK|FAIL|ERROR/i.test(actionType);
        items.push({
            id: `audit-${log.id || idx}`,
            severity: isCritical ? 'danger' : 'ok',
            title: log.details || log.description || log.message || actionType,
            meta: `${log.empId || log.emp_id || log.userId || 'SYSTEM'} · ${formatDateTime(rawTs)}`,
            timestamp: ts,
            unread: ts > readTs,
            logPayload: log
        });
    });

    return items;
};

window.inspectNotificationAudit = (idx) => {
    const items = getRealNotifications();
    const item = items[idx];
    if (!item) return;
    closeTopbarPopovers();

    if (item.action) {
        try {
            // Execute structured navigation/sync action
            if (item.id === 'sys-unsynced') window.syncBackend();
            else if (item.id === 'sys-health') window.navigateTab('infrastructure');
            else if (item.id.startsWith('hr-')) window.navigateTab('access');
        } catch (e) {}
        return;
    }

    if (item.logPayload) {
        const log = item.logPayload;
        const body = `
            <div class="timeline-diff">
                <div class="timeline-diff-item">
                    <span class="timeline-diff-dot"></span>
                    <div class="timeline-diff-meta">
                        <strong>${escapeHTML(log.action || log.event_type || 'AUDIT EVENT')}</strong>
                        <span class="tabular-nums">${escapeHTML(formatDateTime(log.timestamp || log.created_at))}</span>
                    </div>
                    <div style="font-size: 13px; color: var(--text-primary); line-height: 1.5; margin-bottom: 10px;">
                        ${escapeHTML(log.details || log.description || log.message || 'No additional description.')}
                    </div>
                    <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px; font-size: 12px; color: var(--text-muted);">
                        <div>Actor: <strong style="color: var(--text-primary);">${escapeHTML(log.empId || log.emp_id || log.userId || 'SYSTEM')}</strong></div>
                        <div>Unit: <strong style="color: var(--text-primary);">${escapeHTML(log.unitId || log.unit_id || 'All Units')}</strong></div>
                    </div>
                </div>
            </div>
        `;
        const footer = `<button class="btn btn-secondary" onclick="window.closeSlideDrawer()">Close</button><button class="btn btn-primary" onclick="window.closeSlideDrawer(); window.navigateTab('activity');">Open Full Audit Trail</button>`;
        openSlideDrawer('Audit Event Inspector', 'Real-time cryptographic ledger telemetry', body, footer);
    }
};

window.markNotificationsRead = () => {
    localStorage.setItem('sri_nathi_notif_read_ts', String(Date.now()));
    updateShellTelemetry();
    const notifList = document.getElementById('topbar-notif-list');
    if (notifList) {
        notifList.innerHTML = renderNotificationItemsHTML(getRealNotifications());
    }
};

const renderNotificationItemsHTML = (items) => {
    if (!items.length) {
        return `<div style="padding: 28px 16px; text-align: center; font-size: 12.5px; color: var(--text-muted);">No telemetry events or pending alerts recorded.</div>`;
    }
    return items.map((item, idx) => `
        <div class="notif-item" onclick="window.inspectNotificationAudit(${idx})">
            <span class="notif-item-dot ${item.unread ? item.severity : 'read'}"></span>
            <div style="min-width: 0; flex: 1;">
                <div class="notif-item-title">${escapeHTML(item.title)}</div>
                <div class="notif-item-meta">${escapeHTML(item.meta)}</div>
            </div>
        </div>
    `).join('');
};

// ==========================================
// TAB CONTENT RENDERING
// ==========================================
const renderTabContent = () => {
    switch (window.currentTab) {
        case 'overview': return renderOverviewTab();
        case 'branches': return renderBranchesTab();
        case 'devices': return renderDevicesTab();
        case 'data_studio': return renderDataStudioTab();
        case 'access': return renderAccessTab();
        case 'sessions': return renderSessionsTab();
        case 'integrations': return renderIntegrationsTab();
        case 'marketing_ai': return renderMarketingAITab();
        case 'branding': return renderBrandingTab();
        case 'activity': return renderActivityTab();
        case 'infrastructure': return renderInfrastructureTab();
        case 'archive': return renderArchiveTab();
        default: return renderOverviewTab();
    }
};

// ==========================================
// MODALS (PRESERVED HOOKS)
// ==========================================
export const closeModal = () => {
    const modalEl = document.getElementById('business-modal');
    if (modalEl) modalEl.classList.remove('open');
    const govEl = document.getElementById('governance-modal');
    if (govEl) govEl.classList.remove('open');
    const cp = document.getElementById('command-palette-modal');
    if (cp) cp.classList.remove('open');
};
window.closeModal = closeModal;

export const openModal = (type, mode = 'add', data = null) => {
    let modalEl = document.getElementById('business-modal');
    if (!modalEl) {
        modalEl = document.createElement('div');
        modalEl.id = 'business-modal';
        modalEl.className = 'modal-overlay';
        modalEl.onclick = (e) => {
            if (e.target === modalEl) window.closeModal();
        };
        document.body.appendChild(modalEl);
    }

    let title = 'Record Editor';
    let bodyHTML = '';
    let saveFunc = '';

    if (type === 'menu') {
        title = mode === 'add' ? 'Add Product Item' : 'Edit Product Item';
        const item = data || {};
        const orgVal = item.orgCode || item.org_code || item.billingEntity || item.billing_entity || item.orgScope || item.org_scope || 'ORG_RESTAURANT';
        const dynamicGroups = getDynamicBusinessGroups(false).filter(g => !g.is_management);
        const menuGroupOptions = [
            ...dynamicGroups.map(g => ({ value: g.id, label: `${g.name}${g.code ? ` (${g.code})` : ''}` })),
            { value: 'ORG_HYBRID_REST_CAT', label: 'Both Restaurant & Catering Services (Hybrid)' }
        ];
        if (orgVal && !menuGroupOptions.some(o => o.value === orgVal)) {
            menuGroupOptions.push({ value: orgVal, label: orgVal });
        }
        bodyHTML = `
            <div class="form-group" style="margin-bottom: 14px;">
                <label class="form-label" style="font-weight: 600;">Organization & Service Scope *</label>
                <select id="modal-menu-org" class="form-select" style="font-weight: 500;">
                    ${menuGroupOptions.map(opt => `<option value="${escapeHTML(opt.value)}" ${orgVal === opt.value ? 'selected' : ''}>${escapeHTML(opt.label)}</option>`).join('')}
                </select>
            </div>
            <div class="form-group" style="margin-bottom: 14px;">
                <label class="form-label">Product Name *</label>
                <input type="text" id="modal-menu-name" class="form-input" value="${escapeHTML(item.name || '')}" placeholder="">
            </div>
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-bottom: 14px;">
                <div class="form-group">
                    <label class="form-label">Category *</label>
                    <select id="modal-menu-category" class="form-select">
                        <option value="Tiffins" ${item.category === 'Tiffins' ? 'selected' : ''}>Tiffins</option>
                        <option value="Meals" ${item.category === 'Meals' ? 'selected' : ''}>Meals</option>
                        <option value="Beverages" ${item.category === 'Beverages' ? 'selected' : ''}>Beverages</option>
                        <option value="Snacks" ${item.category === 'Snacks' ? 'selected' : ''}>Snacks</option>
                        <option value="Desserts" ${item.category === 'Desserts' ? 'selected' : ''}>Desserts</option>
                    </select>
                </div>
                <div class="form-group">
                    <label class="form-label">Unit Price (₹) *</label>
                    <input type="number" id="modal-menu-price" class="form-input" value="${escapeHTML(item.price || '')}" placeholder="0.00" step="1">
                </div>
            </div>
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-bottom: 14px;">
                <div class="form-group">
                    <label class="form-label">GST Tax Rate (%)</label>
                    <input type="number" id="modal-menu-gst" class="form-input" value="${escapeHTML(item.gstRate || item.gst_rate || 5)}" step="0.5">
                </div>
                <div class="form-group">
                    <label class="form-label">Item Code (Numerical Only) *</label>
                    <input type="text" id="modal-menu-code" class="form-input code-mono" value="${escapeHTML(item.itemCode || item.item_number || item.id || '')}" placeholder="" oninput="window.validateItemCode(this.value, '${escapeHTML(item.id || '')}')">
                </div>
            </div>
        `;
        saveFunc = `window.saveMenuItemModal('${mode}', '${escapeHTML(item.id || '')}')`;
    }

    modalEl.innerHTML = `
        <div class="modal-card" onclick="event.stopPropagation()">
            <div class="modal-header">
                <h3>${escapeHTML(title)}</h3>
                <button class="close-btn" onclick="window.closeModal()" title="Close dialog">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
                </button>
            </div>
            <div class="modal-body" style="padding: 24px;">
                ${bodyHTML}
                <div style="display: flex; justify-content: flex-end; gap: 10px; margin-top: 24px;">
                    <button class="btn btn-secondary" onclick="window.closeModal()">Cancel</button>
                    <button class="btn btn-primary" onclick="${saveFunc}">Save Record</button>
                </div>
            </div>
        </div>
    `;
    modalEl.classList.add('open');
};
window.openModal = openModal;

window.validateItemCode = async (code, excludeId) => {
    const msgEl = document.getElementById('modal-menu-code-msg');
    if (!msgEl) return;
    
    if (!code) {
        msgEl.innerText = 'Item code is required.';
        msgEl.style.color = '#ef4444';
        return;
    }
    
    if (!/^\d+$/.test(code)) {
        msgEl.innerText = 'Code must be strictly numerical.';
        msgEl.style.color = '#ef4444';
        return;
    }
    
    msgEl.innerText = 'Checking availability...';
    msgEl.style.color = 'var(--text-muted)';
    
    try {
        const token = localStorage.getItem('sri_nathi_token') || localStorage.getItem('sri_nathi_jwt_token');
        const url = `/api/validate-code?code=${encodeURIComponent(code)}${excludeId ? '&exclude_id=' + encodeURIComponent(excludeId) : ''}`;
        const res = await fetch(url, {
            headers: token ? { 'Authorization': `Bearer ${token}` } : {}
        });
        const data = await res.json();
        
        if (data.valid) {
            msgEl.innerText = '✓ ' + data.message;
            msgEl.style.color = '#10b981';
        } else {
            msgEl.innerText = '✗ ' + data.message;
            msgEl.style.color = '#ef4444';
        }
    } catch (e) {
        msgEl.innerText = 'Validation failed.';
        msgEl.style.color = '#ef4444';
    }
};

window.saveMenuItemModal = async (mode, existingId) => {
    const orgCode = document.getElementById('modal-menu-org')?.value || 'ORG_RESTAURANT';
    const name = document.getElementById('modal-menu-name').value.trim();
    const category = document.getElementById('modal-menu-category').value;
    const price = parseFloat(document.getElementById('modal-menu-price').value || 0);
    const gstRate = parseFloat(document.getElementById('modal-menu-gst').value || 5);
    const itemCode = document.getElementById('modal-menu-code').value.trim();

    if (!name || price <= 0) {
        showToast('Please enter a valid product name and price', 'error');
        return;
    }
    
    if (!itemCode || !/^\d+$/.test(itemCode)) {
        showToast('Item Code is required and must be strictly numerical.', 'error');
        return;
    }

    const id = mode === 'add' ? `item-${Date.now()}` : existingId;
    const itemData = {
        id,
        name,
        category,
        price,
        gstRate,
        gst_rate: gstRate,
        itemCode: itemCode || id,
        item_number: itemCode || id,
        orgCode,
        org_scope: orgCode,
        billing_entity: orgCode,
        active: true,
        isAvailableSwiggy: true,
        isAvailableZomato: true,
        unitId: 'unit-1'
    };

    showLoading('Saving product item in database...');
    try {
        const db = getDB();
        db.menu = db.menu || [];
        const idx = db.menu.findIndex(m => m.id === id);
        if (idx >= 0) db.menu[idx] = { ...db.menu[idx], ...itemData };
        else db.menu.push(itemData);

        await SecureAPIConnector.upsert('menu', id, [itemData]);
        await saveDB(db);
        window.closeModal();
        showSuccessOverlay('Product item saved successfully');
    } catch (e) {
        showToast('Failed to save product item', 'error');
    } finally {
        hideLoading();
        if (window.renderTabContentDOM) window.renderTabContentDOM();
    }
};

// ==========================================
// LIVE SHELL TELEMETRY UPDATER
// ==========================================
const updateShellTelemetry = () => {
    const unsynced = typeof window.getUnsyncedCount === 'function' ? window.getUnsyncedCount() : 0;
    const syncDot = document.getElementById('sidebar-sync-dot');
    const syncTitle = document.getElementById('sidebar-sync-status-text');
    const syncTime = document.getElementById('sidebar-sync-time-text');
    const syncCount = document.getElementById('sidebar-sync-unsynced-text');

    if (syncDot) syncDot.classList.toggle('pending', unsynced > 0);
    if (syncTitle) syncTitle.textContent = unsynced > 0 ? 'Sync Pending' : 'Cloud Synchronized';
    if (syncTime) {
        syncTime.textContent = window.lastSyncTimestamp
            ? `Last sync: ${formatDateTime(window.lastSyncTimestamp)}`
            : 'Initial sync in progress';
    }
    if (syncCount) {
        syncCount.textContent = unsynced > 0
            ? `${unsynced} unsynced record${unsynced === 1 ? '' : 's'}`
            : '0 pending local changes';
    }

    const notifications = getRealNotifications();
    const unreadCount = notifications.filter(n => n.unread).length;
    const badgeEl = document.getElementById('topbar-notif-badge');
    if (badgeEl) {
        badgeEl.textContent = unreadCount > 99 ? '99+' : String(unreadCount);
        badgeEl.style.display = unreadCount > 0 ? 'inline-flex' : 'none';
    }
    const notifList = document.getElementById('topbar-notif-list');
    if (notifList) {
        notifList.innerHTML = renderNotificationItemsHTML(notifications);
    }
};
window.updateShellTelemetry = updateShellTelemetry;

export const renderTabContentDOM = () => {
    const mainEl = document.getElementById('main-content-view');
    if (mainEl) {
        mainEl.innerHTML = renderTabContent();
    }
    updateShellTelemetry();
};
window.renderTabContentDOM = renderTabContentDOM;

// ==========================================
// SHELL RENDER (TOPBAR + COLLAPSIBLE SIDEBAR + MAIN)
// ==========================================
export const render = () => {
    const root = document.getElementById('app');
    const icons = getIcons();
    const db = getDB();
    const units = (db.units || []).filter(isRealLocation);
    const activeUser = getActiveUserSummary();
    const userInitials = getUserInitials(activeUser);
    const userLabel = activeUser?.name || activeUser?.empName || activeUser?.empId || 'Executive Admin';

    const orgScopeOptions = getOrgScopeOptions();
    const activeOrgObj = orgScopeOptions.find(o => o.code === window.activeOrgScope || o.groupCode === window.activeOrgScope) || orgScopeOptions[0];
    const filteredUnits = window.activeOrgScope === 'ALL'
        ? units
        : units.filter(u => unitMatchesGroupScope(u, window.activeOrgScope));
    const activeUnitObj = window.activeBranchScope === 'ALL'
        ? null
        : units.find(u => u.id === window.activeBranchScope);
    const scopeSummaryLabel = `${activeOrgObj.short} · ${activeUnitObj ? formatLocationLabel(activeUnitObj) : 'All Locations'}`;

    const unsyncedCount = typeof window.getUnsyncedCount === 'function' ? window.getUnsyncedCount() : 0;
    const notifications = getRealNotifications();
    const unreadCount = notifications.filter(n => n.unread).length;
    const sys = window.systemStatus || {};
    const isOperational = !sys.status || sys.status === 'OPERATIONAL' || sys.status === 'ok';
    const isDark = window.consoleTheme === 'dark';

    const navGroups = [
        {
            title: null,
            items: [
                { id: 'overview', label: 'Overview', icon: icons.overview }
            ]
        },
        {
            title: 'Organization & Fleet',
            items: [
                { id: 'branches', label: 'Business Group & Location', icon: icons.branch },
                { id: 'devices', label: 'Devices & MDM', icon: icons.server || icons.shield || icons.branch }
            ]
        },
        {
            title: 'Governance & Data',
            items: [
                { id: 'data_studio', label: 'Master Data Explorer', icon: icons.dataStudio },
                { id: 'access', label: 'User Roles & Permissions', icon: icons.access },
                { id: 'sessions', label: 'Sessions & Logins', icon: icons.shield },
                { id: 'integrations', label: 'Connected Services', icon: icons.integrations },
                { id: 'marketing_ai', label: 'AI Insights', icon: icons.activity || icons.integrations }
            ]
        },
        {
            title: 'Administration',
            items: [
                { id: 'branding', label: 'Brand & Profile', icon: icons.branding },
                { id: 'activity', label: 'Audit Trail', icon: icons.activity },
                { id: 'infrastructure', label: 'System Reliability', icon: icons.infrastructure },
                { id: 'archive', label: 'Data Archive', icon: icons.archive }
            ]
        }
    ];

    root.innerHTML = `
        <div class="portal-layout ${window.tableDensity === 'compact' ? 'density-compact' : ''}">
            <!-- Top Executive Bento App Bar -->
            <header class="portal-topbar">
                <div class="topbar-left">
                    <button type="button" class="mobile-menu-btn" onclick="window.toggleMobileSidebar()" title="Toggle navigation">
                        ${icons.sidebar}
                    </button>

                    <div class="brand-badge-lockup" onclick="window.navigateTab('overview')">
                        <div class="brand-icon-square">SN</div>
                        <div class="brand-title-text">Sri Nathi Enterprise</div>
                        <span class="brand-tag-pill">CONSOLE</span>
                    </div>

                    <!-- Global Org / Branch Scope Dropdown -->
                    <div class="topbar-popover-anchor">
                        <button type="button" class="scope-dropdown-pill" onclick="window.toggleTopbarPopover('topbar-scope-popover', event)" title="Switch Organization & Branch Scope">
                            <span class="scope-dot"></span>
                            <span>${escapeHTML(scopeSummaryLabel)}</span>
                            ${icons.chevronDown}
                        </button>

                        <div id="topbar-scope-popover" class="scope-popover" onclick="event.stopPropagation()">
                            <div class="scope-section-label">Business Groups (${orgScopeOptions.length - 1})</div>
                            <div style="max-height: 170px; overflow-y: auto;">
                                ${orgScopeOptions.map(org => `
                                    <button type="button" class="scope-option-btn ${window.activeOrgScope === org.code ? 'active' : ''}" onclick="window.setOrgScope('${escapeHTML(org.code)}')">
                                        <span style="display:flex; align-items:center; gap:6px; min-width:0; overflow:hidden;">
                                            ${org.code !== 'ALL' && org.groupCode ? `<span class="group-code-badge" style="font-size:10px; padding:1px 6px;">${escapeHTML(org.groupCode)}</span>` : ''}
                                            <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHTML(org.label)}</span>
                                        </span>
                                        ${window.activeOrgScope === org.code ? icons.check : ''}
                                    </button>
                                `).join('')}
                            </div>

                            <div class="popover-divider"></div>
                            <div class="scope-section-label">Locations &amp; Unit Codes (${filteredUnits.length})</div>
                            <div style="max-height: 170px; overflow-y: auto;">
                                <button type="button" class="scope-option-btn ${window.activeBranchScope === 'ALL' ? 'active' : ''}" onclick="window.setBranchScope('ALL')">
                                    <span>All Business Locations</span>
                                    ${window.activeBranchScope === 'ALL' ? icons.check : ''}
                                </button>
                                ${filteredUnits.map(u => `
                                    <button type="button" class="scope-option-btn ${window.activeBranchScope === u.id ? 'active' : ''}" onclick="window.setBranchScope('${escapeHTML(u.id)}')">
                                        <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHTML(formatLocationLabel(u))}</span>
                                        ${window.activeBranchScope === u.id ? icons.check : ''}
                                    </button>
                                `).join('')}
                            </div>

                            <div class="popover-divider"></div>
                            <button type="button" class="scope-option-btn" style="color: var(--accent); font-weight: 600;" onclick="window.navigateTab('branches')">
                                <span>Manage Business Groups &amp; Locations</span>
                                ${icons.externalLink}
                            </button>
                        </div>
                    </div>
                </div>

                <div class="topbar-right">
                    <button type="button" class="search-bar-trigger" onclick="window.openCommandPalette()" title="Open Command Palette (Cmd+K)">
                        ${icons.search}
                        <span style="flex: 1; text-align: left;">Search console...</span>
                        <kbd class="search-bar-kbd">⌘K</kbd>
                    </button>

                    <div class="system-pulse-pill" title="Backend telemetry status">
                        <span class="pulse-indicator"></span>
                        <span>${isOperational ? 'Operational' : escapeHTML(sys.status)}</span>
                    </div>

                    <!-- Notification Center Bell -->
                    <div class="topbar-popover-anchor">
                        <button type="button" class="topbar-icon-btn" onclick="window.toggleTopbarPopover('topbar-notif-popover', event)" title="Telemetry & Audit Notifications" aria-label="Notifications">
                            ${icons.bell}
                            <span id="topbar-notif-badge" class="notif-badge" style="display: ${unreadCount > 0 ? 'inline-flex' : 'none'};">
                                ${unreadCount > 99 ? '99+' : unreadCount}
                            </span>
                        </button>

                        <div id="topbar-notif-popover" class="notif-popover" onclick="event.stopPropagation()">
                            <div class="notif-popover-header">
                                <h4>Telemetry & Alerts</h4>
                                <button type="button" class="btn btn-sm btn-secondary" onclick="window.markNotificationsRead()">Mark Read</button>
                            </div>
                            <div id="topbar-notif-list" class="notif-popover-list">
                                ${renderNotificationItemsHTML(notifications)}
                            </div>
                            <div class="notif-popover-footer">
                                <span style="font-size: 11px; color: var(--text-muted);">Live Audit & Sync Feed</span>
                                <button type="button" class="btn btn-sm btn-secondary" onclick="window.navigateTab('activity')">View Audit Trail</button>
                            </div>
                        </div>
                    </div>

                    <!-- Dark / Light Theme Toggle -->
                    <button type="button" class="topbar-icon-btn" onclick="window.toggleConsoleTheme()" title="${isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}" aria-label="Toggle theme">
                        ${isDark ? icons.sun : icons.moon}
                    </button>

                    <div class="user-avatar-pill" title="${escapeHTML(userLabel)}">
                        ${escapeHTML(userInitials)}
                    </div>

                    <button type="button" class="topbar-btn" title="Lock Console Screen" onclick="window.sessionGuard && window.sessionGuard.lockScreen()">
                        ${icons.lock}
                        <span class="topbar-btn-label">Lock</span>
                    </button>

                    <button type="button" class="topbar-btn topbar-btn-danger" title="Sign Out" onclick="window.handleConsoleSignOut()">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"></path><polyline points="16 17 21 12 16 7"></polyline><line x1="21" y1="12" x2="9" y2="12"></line></svg>
                    </button>
                </div>
            </header>

            <!-- Main Portal Body -->
            <div class="portal-body">
                <div id="sidebar-mobile-backdrop" class="sidebar-mobile-backdrop" onclick="window.toggleMobileSidebar(false)"></div>

                <!-- Collapsible Left Sidebar -->
                <aside class="portal-sidebar ${window.sidebarCollapsed ? 'collapsed' : ''}">
                    <div>
                        <div class="sidebar-top-controls">
                            <span class="sidebar-workspace-label">Navigation</span>
                            <button type="button" class="sidebar-collapse-btn" onclick="window.toggleSidebarCollapse()" title="Collapse / Expand Sidebar">
                                ${icons.sidebar}
                            </button>
                        </div>

                        <div class="sidebar-nav-list">
                            ${navGroups.map(group => `
                                ${group.title ? `<div class="sidebar-group-title">${escapeHTML(group.title)}</div>` : ''}
                                ${group.items.map(item => `
                                    <div class="sidebar-item ${window.currentTab === item.id ? 'active' : ''}"
                                         title="${escapeHTML(item.label)}"
                                         onclick="window.navigateTab('${item.id}')">
                                        <div class="sidebar-item-icon">${item.icon}</div>
                                        <span>${escapeHTML(item.label)}</span>
                                    </div>
                                `).join('')}
                            `).join('')}
                        </div>
                    </div>

                    <!-- Pinned Bottom Live Sync & Session Widget -->
                    <div class="sidebar-footer-area">
                        <div class="sync-session-widget">
                            <div class="sync-widget-header">
                                <div class="sync-widget-status">
                                    <span id="sidebar-sync-dot" class="sync-status-dot ${unsyncedCount > 0 ? 'pending' : ''}"></span>
                                    <span id="sidebar-sync-status-text" class="sync-widget-details">${unsyncedCount > 0 ? 'Sync Pending' : 'Cloud Synchronized'}</span>
                                </div>
                            </div>
                            <div class="sync-widget-details">
                                <div class="sync-widget-meta">
                                    <span id="sidebar-sync-time-text">${window.lastSyncTimestamp ? `Last sync: ${escapeHTML(formatDateTime(window.lastSyncTimestamp))}` : 'Initial sync in progress'}</span>
                                    <span id="sidebar-sync-unsynced-text">${unsyncedCount > 0 ? `${unsyncedCount} unsynced record${unsyncedCount === 1 ? '' : 's'}` : '0 pending local changes'}</span>
                                </div>
                                <div class="sync-widget-user">
                                    ${icons.shield}
                                    <span>${escapeHTML(userLabel)}</span>
                                </div>
                            </div>
                            <div id="sidebar-sync-progress" class="sync-inline-progress ${(window._syncUIState && window._syncUIState.status !== 'idle') ? 'active' : ''}">
                                <div class="sync-inline-progress-meta">
                                    <span id="sidebar-sync-progress-stage">${escapeHTML(window._syncUIState?.stageLabel || 'Syncing…')}</span>
                                    <span id="sidebar-sync-progress-pct" class="tabular-nums">${Number(window._syncUIState?.pct || 0)}%</span>
                                </div>
                                <div class="sync-inline-track">
                                    <div id="sidebar-sync-progress-fill" class="sync-inline-fill ${window._syncUIState?.status === 'success' ? 'success' : (window._syncUIState?.status === 'error' ? 'error' : 'shimmer')}" style="width: ${Number(window._syncUIState?.pct || 0)}%;"></div>
                                </div>
                            </div>
                            <button type="button"
                                    class="sidebar-sync-btn sync-trigger-btn ${window._syncUIState?.status === 'syncing' ? 'is-syncing' : ''}"
                                    data-sync-trigger="true"
                                    data-sync-popover="true"
                                    onclick="window.syncBackend({ manual: true })"
                                    aria-label="Synchronize Data">
                                <span class="sync-btn-fill"></span>
                                ${icons.refresh}
                                <span class="sidebar-sync-text sync-btn-label" data-idle-label="Synchronize Data">Synchronize Data</span>
                            </button>
                        </div>
                    </div>
                </aside>

                <!-- Main Content Workspace Area -->
                <main class="portal-main">
                    <div id="main-content-view">
                        ${renderTabContent()}
                    </div>
                </main>
            </div>
        </div>
    `;
};
window.render = render;

// ==========================================
// SPOTLIGHT SEARCH / COMMAND PALETTE (⌘K)
// ==========================================
window.openCommandPalette = () => {
    let cp = document.getElementById('command-palette-modal');
    if (!cp) {
        cp = document.createElement('div');
        cp.id = 'command-palette-modal';
        cp.className = 'modal-overlay';
        cp.onclick = (e) => {
            if (e.target === cp) window.closeModal();
        };
        document.body.appendChild(cp);
    }

    const units = (getDB().units || []).filter(isRealLocation);
    const groups = getDynamicBusinessGroups(false);
    const nextThemeLabel = window.consoleTheme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode';
    const nextDensityLabel = window.tableDensity === 'compact' ? 'Switch to Default Table Density' : 'Switch to Compact Table Density';

    const commands = [
        // All Navigation Tabs
        { label: 'Overview — IT Operations & System Health', category: 'Navigate', action: "window.closeModal(); window.navigateTab('overview');" },
        { label: 'Business Group & Location — Groups, Unit Codes & Fleet', category: 'Navigate', action: "window.closeModal(); window.navigateTab('branches');" },
        { label: 'Devices & MDM — Endpoint Central POS & Mobile Fleet', category: 'Navigate', action: "window.closeModal(); window.navigateTab('devices');" },
        { label: 'Master Data Explorer — IT Governance Tables', category: 'Navigate', action: "window.closeModal(); window.navigateTab('data_studio');" },
        { label: 'User Roles & Access Permissions', category: 'Navigate', action: "window.closeModal(); window.navigateTab('access');" },
        { label: 'Sessions & Logins — Active Users, IP & Location', category: 'Navigate', action: "window.closeModal(); window.navigateTab('sessions');" },
        { label: 'Connected Services & Payment Gateways', category: 'Navigate', action: "window.closeModal(); window.navigateTab('integrations');" },
        { label: 'AI Marketing Insights — Claude Recommendations & Drafts', category: 'Navigate', action: "window.closeModal(); window.navigateTab('marketing_ai');" },
        { label: 'Corporate Brand & Legal Profile', category: 'Navigate', action: "window.closeModal(); window.navigateTab('branding');" },
        { label: 'System Audit & Activity Trail', category: 'Navigate', action: "window.closeModal(); window.navigateTab('activity');" },
        { label: 'System Reliability & Diagnostics', category: 'Navigate', action: "window.closeModal(); window.navigateTab('infrastructure');" },
        { label: 'Data Archive & Recycle Bin', category: 'Navigate', action: "window.closeModal(); window.navigateTab('archive');" },

        // Quick Workspace Actions
        { label: 'Add Business Group', category: 'Groups', action: "window.closeModal(); window.navigateTab('branches'); setTimeout(() => window.openGroupModal && window.openGroupModal('add'), 150);" },
        { label: 'Add Business Location / Unit Code', category: 'Locations', action: "window.closeModal(); window.navigateTab('branches'); setTimeout(() => window.openBranchModal && window.openBranchModal('add'), 150);" },
        { label: 'Explore Entity Change History', category: 'Governance', action: "window.closeModal(); window.navigateTab('data_studio'); setTimeout(() => window.selectStudioTable && window.selectStudioTable('entity_change_history'), 150);" },
        { label: 'Explore System Audit Logs', category: 'Governance', action: "window.closeModal(); window.navigateTab('data_studio'); setTimeout(() => window.selectStudioTable && window.selectStudioTable('audit_logs'), 150);" },
        { label: 'Test Connected Services', category: 'Services', action: "window.closeModal(); window.navigateTab('integrations'); setTimeout(() => window.testAllServicesSweep && window.testAllServicesSweep(), 150);" },
        { label: 'Generate Verified Archive Snapshot', category: 'Reliability', action: "window.closeModal(); window.navigateTab('infrastructure'); setTimeout(() => window.triggerLiveBackup && window.triggerLiveBackup(), 150);" },

        // Preferences
        { label: nextThemeLabel, category: 'Theme', action: "window.closeModal(); window.toggleConsoleTheme();" },
        { label: nextDensityLabel, category: 'Display', action: "window.closeModal(); window.toggleTableDensity();" },
        { label: 'Synchronize Cloud & Local Cache Now', category: 'Sync', action: "window.closeModal(); window.syncBackend();" },

        // Business Group & Branch Scope Jumps
        { label: 'Scope Group: All Business Groups', category: 'Group', action: "window.closeModal(); window.setOrgScope('ALL');" },
        ...groups.map(g => ({
            label: `Scope Group: ${g.name || g.id}${g.code ? ` (${g.code})` : ''}`,
            category: 'Group',
            action: `window.closeModal(); window.setOrgScope('${escapeHTML(g.id)}');`
        })),
        { label: 'Scope: All Business Locations', category: 'Location', action: "window.closeModal(); window.setBranchScope('ALL');" },
        ...units.map(u => ({
            label: `Scope Location: ${formatLocationLabel(u)}`,
            category: 'Location',
            action: `window.closeModal(); window.setBranchScope('${escapeHTML(u.id)}');`
        }))
    ];

    cp.innerHTML = `
        <div class="modal-card" style="max-width: 600px; margin-top: -80px;" onclick="event.stopPropagation()">
            <div class="cp-header">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--text-muted)" stroke-width="2"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>
                <input type="text" id="cp-search-input" class="cp-input" placeholder="Search tabs, actions, locations, or theme..." oninput="window.filterCommandPalette(this.value)">
                <button class="cp-close-btn" onclick="window.closeModal()" title="Close search (ESC)">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
                </button>
            </div>
            
            <div id="cp-results-list" class="cp-results-list">
                ${commands.map(cmd => `
                    <div class="cp-result-item" onclick="${cmd.action}">
                        <div style="display: flex; align-items: center; gap: 10px; min-width: 0;">
                            <span class="cp-item-badge">${escapeHTML(cmd.category)}</span>
                            <span style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHTML(cmd.label)}</span>
                        </div>
                        <span class="cp-item-jump">Jump →</span>
                    </div>
                `).join('')}
            </div>
        </div>
    `;

    cp.classList.add('open');
    setTimeout(() => {
        const inp = document.getElementById('cp-search-input');
        if (inp) inp.focus();
    }, 50);
};

window.filterCommandPalette = (q) => {
    const list = document.getElementById('cp-results-list');
    if (!list) return;
    const query = (q || '').toLowerCase();
    const items = list.querySelectorAll('.cp-result-item');
    items.forEach(it => {
        const text = it.innerText.toLowerCase();
        it.style.display = text.includes(query) ? 'flex' : 'none';
    });
};

// Keyboard listener for Cmd+K / Ctrl+K / ESC
document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        window.openCommandPalette();
    } else if (e.key === 'Escape') {
        window.closeModal();
        closeSlideDrawer();
        closeTopbarPopovers();
        window.toggleMobileSidebar(false);
    }
});

const getActiveShellToken = () => {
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
        ''
    );
};

const getSilentHeartbeatGeo = async () => {
    try {
        if (typeof navigator === 'undefined' || !navigator.permissions?.query || !navigator.geolocation?.getCurrentPosition) {
            return {};
        }
        const perm = await navigator.permissions.query({ name: 'geolocation' });
        if (perm?.state !== 'granted') return {};
        return await new Promise((resolve) => {
            let settled = false;
            const timer = setTimeout(() => {
                if (!settled) {
                    settled = true;
                    resolve({});
                }
            }, 1500);
            navigator.geolocation.getCurrentPosition(
                (pos) => {
                    if (settled) return;
                    settled = true;
                    clearTimeout(timer);
                    const lat = pos?.coords?.latitude;
                    const lon = pos?.coords?.longitude;
                    if (typeof lat === 'number' && typeof lon === 'number' && Number.isFinite(lat) && Number.isFinite(lon)) {
                        resolve({ latitude: lat, longitude: lon });
                    } else {
                        resolve({});
                    }
                },
                () => {
                    if (settled) return;
                    settled = true;
                    clearTimeout(timer);
                    resolve({});
                },
                { enableHighAccuracy: false, timeout: 1500, maximumAge: 60000 }
            );
        });
    } catch (_) {
        return {};
    }
};

const sendSessionHeartbeat = async () => {
    const token = getActiveShellToken();
    if (!token) return;
    try {
        const geo = await getSilentHeartbeatGeo();
        const res = await fetch('/api/auth/session/heartbeat', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${token}`
            },
            body: JSON.stringify(geo),
            keepalive: true
        });
        if (res.status === 401) {
            showToast('Session expired or revoked. Please sign in again.', 'error');
            await window.handleConsoleSignOut({ skipLogoutApi: true });
        }
    } catch (_) {}
};

const startSessionHeartbeat = () => {
    if (window._sessionHeartbeatTimer) {
        clearInterval(window._sessionHeartbeatTimer);
        window._sessionHeartbeatTimer = null;
    }
    setTimeout(() => {
        sendSessionHeartbeat();
    }, 2500);
    window._sessionHeartbeatTimer = setInterval(sendSessionHeartbeat, 60000);
};

window.handleConsoleSignOut = async (options = {}) => {
    if (window._sessionHeartbeatTimer) {
        clearInterval(window._sessionHeartbeatTimer);
        window._sessionHeartbeatTimer = null;
    }

    const token = getActiveShellToken();
    if (!options?.skipLogoutApi && token) {
        try {
            const logoutPromise = fetch('/api/auth/logout', {
                method: 'POST',
                keepalive: true,
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${token}`
                },
                body: JSON.stringify({})
            }).catch(() => {});
            await Promise.race([
                logoutPromise,
                new Promise(resolve => setTimeout(resolve, 1200))
            ]);
        } catch (_) {}
    }

    const keys = [
        'sri_nathi_session_user',
        'sri_nathi_jwt_token',
        'sri_nathi_session_token',
        'sri_nathi_token',
        'sri_nathi_session_locked',
        'sri_nathi_last_activity'
    ];
    keys.forEach(k => {
        try { localStorage.removeItem(k); } catch(e) {}
        try { sessionStorage.removeItem(k); } catch(e) {}
        try { if (window.SecureStorage) window.SecureStorage.removeItem(k); } catch(e) {}
    });
    try { sessionStorage.clear(); } catch(e) {}
    window.location.replace('/');
};

// ==========================================
// BOOTSTRAP INITIALIZATION
// ==========================================
const initApp = async () => {
    initAuth(async () => {
        initSyncUI();
        initSync();
        startSessionHeartbeat();
        render();

        const tasks = [];
        if (window.fetchBusinessGroupsList) {
            tasks.push(window.fetchBusinessGroupsList(true));
        }

        tasks.push((async () => {
            try {
                const token = localStorage.getItem('sri_nathi_token') || localStorage.getItem('sri_nathi_jwt_token');
                const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
                const timer = controller ? setTimeout(() => controller.abort(), 5000) : null;
                try {
                    const res = await fetch('/api/system/status', {
                        headers: { 'Authorization': `Bearer ${token}` },
                        signal: controller ? controller.signal : undefined
                    });
                    if (res.ok) {
                        window.systemStatus = await res.json();
                    }
                } finally {
                    if (timer) clearTimeout(timer);
                }
            } catch (e) {}
        })());

        await Promise.allSettled(tasks);
        const activeEl = document.activeElement;
        const isTyping = activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA' || activeEl.tagName === 'SELECT');
        if (!document.querySelector('.modal-overlay') && !isTyping) {
            render();
        }
    });
};

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initApp);
} else {
    initApp();
}
