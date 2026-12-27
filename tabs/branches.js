import { getDB, saveDB, SecureAPIConnector, LAST_SYNC_STATE } from '/shared/db.js?v=17';
import {
    infoIcon,
    getIcons,
    showToast,
    showLoading,
    hideLoading,
    showSuccessOverlay,
    openSlideDrawer,
    closeSlideDrawer,
    renderEmptyState,
    escapeHTML,
    formatDateTime
} from '../utils.js?v=2';

const FALLBACK_GROUPS = [];

const getToken = () =>
    localStorage.getItem('sri_nathi_token') ||
    localStorage.getItem('sri_nathi_jwt_token') ||
    sessionStorage.getItem('sri_nathi_session_token') ||
    '';

const authHeaders = (withJson = false) => {
    const token = getToken();
    const h = {};
    if (withJson) h['Content-Type'] = 'application/json';
    if (token) h['Authorization'] = `Bearer ${token}`;
    return h;
};

const isRealLocation = (u) => {
    if (!u || typeof u !== 'object') return false;
    const uid = String(u.id || '').trim().toLowerCase();
    const ucode = String(u.code || '').trim().toUpperCase();
    return uid !== 'mgmt' && ucode !== 'MGMT';
};

const formatUnitDisplayName = (u) => {
    if (!u) return '';
    const code = String(u.code || '').trim().toUpperCase();
    const name = String(u.name || u.id || '').trim();
    if (!code) return name;
    if (name.toUpperCase().startsWith(`${code} ·`) || name.toUpperCase().startsWith(`${code} -`) || name.toUpperCase() === code) {
        return name;
    }
    return `${code} · ${name}`;
};

const formatShortDate = (dateStr) => {
    if (!dateStr) return '';
    const d = new Date(dateStr);
    if (Number.isNaN(d.getTime())) return String(dateStr);
    return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
};

const getTodayISO = () => {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
};

const getLiveGroups = () => {
    const db = getDB();
    const live = Array.isArray(window.businessGroupsList)
        ? window.businessGroupsList
        : (Array.isArray(db.business_groups) ? db.business_groups : []);
    return live.filter(g => g && !g.deleted_at);
};

const getLiveUnits = () => {
    const db = getDB();
    const raw = Array.isArray(window.businessLocationsList) && window.businessLocationsList.length > 0
        ? window.businessLocationsList
        : (db.units || []);
    return raw.filter(isRealLocation);
};

const resolveUnitGroupId = (unit) => {
    if (!unit) return 'ORG_RESTAURANT';
    return unit.group_id || unit.groupId || unit.org_code || unit.orgCode || 'ORG_RESTAURANT';
};

const unitMatchesGroup = (unit, groupFilter) => {
    if (!groupFilter || groupFilter === 'ALL') return true;
    const gId = resolveUnitGroupId(unit);
    const uOrg = unit.org_code || unit.orgCode || '';
    const uGroupCode = unit.group_code || unit.groupCode || '';
    if (gId === groupFilter || uOrg === groupFilter || uGroupCode === groupFilter) return true;
    const grp = getLiveGroups().find(g => g.id === groupFilter || g.code === groupFilter);
    if (!grp) return false;
    return gId === grp.id || uOrg === grp.id || uGroupCode === grp.code;
};

const GROUP_CLASSIFICATION_LABELS = {
    DINE_IN_UNIT: 'Dine-In Unit',
    SATELLITE_BRANCH: 'Satellite Branch',
    CATERING_UNIT: 'Catering Unit',
    CAFE: 'Cafe',
    MANAGEMENT: 'Management'
};

const formatGroupTypeLabel = (groupType, isManagement = false) => {
    if (isManagement) return 'Management';
    const key = String(groupType || '').trim().toUpperCase().replace(/[\s-]+/g, '_');
    return GROUP_CLASSIFICATION_LABELS[key] || (groupType || 'Dine-In Unit');
};

const getGroupBadgeStyle = (isManagement) => {
    if (isManagement) return { bg: 'var(--navy)', fg: '#fbbf24', border: 'rgba(217, 119, 6, 0.35)' };
    return { bg: '#0f766e', fg: '#ffffff', border: '#14b8a6' };
};

const ensureBranchesBootData = () => {
    const now = Date.now();
    if (window._branchesFleetLoading) return;
    if (window._branchesFleetLoadedAt && now - window._branchesFleetLoadedAt < 30000) return;

    window._branchesFleetLoading = true;
    window.fetchBranchesFleetData(false);
};

window.fetchBranchesFleetData = async (manual = true) => {
    window._branchesFleetLoading = true;
    try {
        const [groupsRes, unitsRes, telRes, gpRes, driftRes, flagsRes] = await Promise.allSettled([
            fetch('/api/business/groups', { headers: authHeaders() }),
            fetch('/api/business/units', { headers: authHeaders() }),
            fetch('/api/business/telemetry/config-state', { headers: authHeaders() }),
            fetch('/api/business/fleet/golden-profile', { headers: authHeaders() }),
            fetch('/api/business/fleet/drift-report', { headers: authHeaders() }),
            fetch('/api/business/feature-flags', { headers: authHeaders() })
        ]);

        const db = getDB();

        if (groupsRes.status === 'fulfilled' && groupsRes.value.ok) {
            const json = await groupsRes.value.json();
            const list = Array.isArray(json.data) ? json.data : (Array.isArray(json.groups) ? json.groups : null);
            if (Array.isArray(list)) {
                window.businessGroupsList = list;
                db.business_groups = list;
                if (LAST_SYNC_STATE) {
                    LAST_SYNC_STATE.business_groups = JSON.parse(JSON.stringify(list));
                }
            }
        }

        if (unitsRes.status === 'fulfilled' && unitsRes.value.ok) {
            const json = await unitsRes.value.json();
            const list = Array.isArray(json.data) ? json.data : (Array.isArray(json.units) ? json.units : null);
            if (Array.isArray(list)) {
                const filteredUnits = list.filter(isRealLocation);
                window.businessLocationsList = filteredUnits;
                db.units = filteredUnits;
                if (LAST_SYNC_STATE) {
                    LAST_SYNC_STATE.units = JSON.parse(JSON.stringify(filteredUnits));
                }
            }
        }

        if (telRes.status === 'fulfilled' && telRes.value.ok) {
            const json = await telRes.value.json();
            window.branchTelemetryState = json.data || json || null;
        }
        if (gpRes.status === 'fulfilled' && gpRes.value.ok) {
            const json = await gpRes.value.json();
            window.fleetGoldenProfile = json.data || null;
        }
        if (driftRes.status === 'fulfilled' && driftRes.value.ok) {
            const json = await driftRes.value.json();
            window.fleetDriftReport = Array.isArray(json.data) ? json.data : [];
        }
        if (flagsRes.status === 'fulfilled' && flagsRes.value.ok) {
            const json = await flagsRes.value.json();
            window.fleetFeatureFlags = Array.isArray(json.data) ? json.data : [];
        }

        window._branchesFleetLoadedAt = Date.now();
        if (manual) showToast('Business groups, locations & fleet telemetry refreshed', 'success');
    } catch (e) {
        if (manual) showToast('Unable to refresh fleet telemetry', 'error');
    } finally {
        window._branchesFleetLoading = false;
        if (window.currentTab === 'branches') {
            if (window.render) window.render();
            else if (window.renderTabContentDOM) window.renderTabContentDOM();
        }
    }
};

export const renderBranchesTab = () => {
    ensureBranchesBootData();

    const icons = getIcons();
    const groups = getLiveGroups();
    const allUnits = getLiveUnits();

    const globalOrgScope = window.activeOrgScope || 'ALL';
    const branchScope = window.activeBranchScope || 'ALL';
    const localGroupFilter = window.branchesGroupFilter || 'ALL';
    const activeGroupFilter = localGroupFilter !== 'ALL' ? localGroupFilter : globalOrgScope;
    const locationSearch = (window.branchesLocationSearch || '').trim().toLowerCase();
    const storedLocView = (() => {
        try { return localStorage.getItem('sri_nathi_locations_view_mode'); } catch (_) { return null; }
    })();
    const storedGrpView = (() => {
        try { return localStorage.getItem('sri_nathi_groups_view_mode'); } catch (_) { return null; }
    })();
    const viewMode = (window.branchesViewMode || storedLocView || 'table') === 'card' ? 'card' : 'table';
    const groupsViewMode = (window.groupsViewMode || storedGrpView || 'list') === 'grid' ? 'grid' : 'list';

    const units = allUnits.filter(u => {
        if (activeGroupFilter !== 'ALL' && !unitMatchesGroup(u, activeGroupFilter)) return false;
        if (branchScope !== 'ALL' && u.id !== branchScope) return false;
        if (locationSearch) {
            const grp = groups.find(g => g.id === resolveUnitGroupId(u) || g.code === u.group_code);
            const hay = [
                u.id, u.code, u.name, u.address, u.gstin, u.fssai, u.bill_prefix,
                u.kudagu_unit_code, grp?.name, grp?.code
            ].filter(Boolean).join(' ').toLowerCase();
            if (!hay.includes(locationSearch)) return false;
        }
        return true;
    });

    const telemetry = window.branchTelemetryState || {};
    const posture = telemetry.posture || {};
    const rawFleetNodes = Array.isArray(telemetry.fleet) && telemetry.fleet.length > 0
        ? telemetry.fleet
        : allUnits.map(u => ({
            id: u.id,
            name: u.name,
            code: u.code || u.id,
            active: u.status !== 'INACTIVE' && u.active !== false,
            status: (u.status !== 'INACTIVE' && u.active !== false) ? 'OPERATIONAL' : 'INACTIVE'
        }));
    const fleetNodes = rawFleetNodes.filter(isRealLocation);

    const goldenProfile = window.fleetGoldenProfile || null;
    const driftReport = (Array.isArray(window.fleetDriftReport) ? window.fleetDriftReport : [])
        .filter(d => String(d.branch_id || d.unit_id || '').toLowerCase() !== 'mgmt');
    const featureFlags = Array.isArray(window.fleetFeatureFlags) ? window.fleetFeatureFlags : [];

    const activeGroupsCount = groups.filter(g => g.active !== false).length;
    const operationalCount = allUnits.filter(u => u.status !== 'INACTIVE' && u.active !== false).length;
    const kudaguCount = allUnits.filter(u => Boolean(u.has_kudagu_addon ?? u.hasKudaguAddon ?? false) && Boolean(u.kudagu_unit_code || u.kudaguUnitCode)).length;
    const cateringAddonCount = allUnits.filter(u => Boolean(u.has_catering_addon ?? u.hasCateringAddon)).length;
    const totalActivePos = allUnits.reduce((sum, u) => sum + Number(u.active_pos_count || 0), 0);
    const driftedBranches = driftReport.filter(d => d.drift_detected);
    const enabledFlagsCount = featureFlags.filter(f => f.is_enabled).length;

    const getDriftForUnit = (unitId) =>
        driftReport.find(d => d.branch_id === unitId || d.unit_id === unitId);

    const getGroupForUnit = (unit) => {
        const gid = resolveUnitGroupId(unit);
        return groups.find(g => g.id === gid || g.code === gid || g.code === unit.group_code) || null;
    };

    const getGroupLocationCount = (group) => {
        if (typeof group.active_location_count === 'number') return group.active_location_count;
        if (typeof group.location_count === 'number') return group.location_count;
        return allUnits.filter(u => unitMatchesGroup(u, group.id) && u.active !== false && u.status !== 'INACTIVE').length;
    };

    const renderFlagsTableRows = (flags) => {
        if (!flags.length) {
            return `
                <tr>
                    <td colspan="4" style="padding: 18px;">
                        ${renderEmptyState('No feature flags configured', 'Create feature flags via the backend or sync fleet configuration to toggle branch capabilities.')}
                    </td>
                </tr>
            `;
        }
        return flags.map(flag => {
            const flagId = escapeHTML(flag.id);
            const isEnabled = Boolean(flag.is_enabled);
            return `
                <tr>
                    <td>
                        <div style="font-weight: 600; color: var(--text-primary);">${escapeHTML(flag.display_name || flag.flag_key)}</div>
                        <div class="code-mono" style="font-size: 11px; color: var(--text-muted); font-family: monospace;">${escapeHTML(flag.flag_key)}</div>
                    </td>
                    <td>
                        <span class="status-badge" style="background: var(--bg-surface-secondary); color: var(--text-secondary); border: 1px solid var(--border);">
                            ${escapeHTML(flag.rollout_strategy || 'global')}${flag.rollout_percentage ? ` · ${escapeHTML(flag.rollout_percentage)}%` : ''}
                        </span>
                    </td>
                    <td>
                        <span class="status-badge ${isEnabled ? 'badge-active' : 'badge-warning'}">
                            ${isEnabled ? 'Enabled' : 'Disabled'}
                        </span>
                    </td>
                    <td style="text-align: right;">
                        <label class="toggle-switch" title="Toggle feature flag">
                            <input type="checkbox" ${isEnabled ? 'checked' : ''} onchange="window.toggleFleetFeatureFlag('${flagId}', this.checked)">
                            <span class="toggle-slider"></span>
                        </label>
                    </td>
                </tr>
            `;
        }).join('');
    };

    const activeFilterGroupObj = activeGroupFilter !== 'ALL'
        ? groups.find(g => g.id === activeGroupFilter || g.code === activeGroupFilter)
        : null;

    return `
        <div class="content-wrapper">
            <div class="page-header-block">
                <div class="page-title-text">
                    <h1>Business Group &amp; Location ${infoIcon('Master registry of parent corporate/operating groups and physical unit locations.')}</h1>
                </div>
                <div class="page-header-actions">
                    <button type="button" class="btn btn-secondary" onclick="window.fetchBranchesFleetData(true)">
                        ${icons.refresh} Refresh
                    </button>
                    <button type="button" class="btn btn-secondary" onclick="window.openFeatureFlagsDrawer()">
                        ${icons.flag} Feature Flags (${enabledFlagsCount}/${featureFlags.length})
                    </button>
                    <button type="button" class="btn btn-secondary" onclick="window.triggerFleetDriftScan()">
                        ${icons.shield} Run Drift Scan
                    </button>
                    <button type="button" class="btn btn-secondary" onclick="window.openGroupModal('add')">
                        ${icons.plus} Add Business Group
                    </button>
                    <button type="button" class="btn btn-primary" onclick="window.openBranchModal('add')">
                        ${icons.plus} Add Location
                    </button>
                </div>
            </div>

            ${(globalOrgScope !== 'ALL' || branchScope !== 'ALL' || localGroupFilter !== 'ALL') ? `
                <div style="margin-bottom: 16px; padding: 10px 14px; border-radius: var(--radius-sm); background: var(--accent-light); border: 1px solid var(--gold-border); display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap;">
                    <span style="font-size: 12.5px; color: var(--text-primary); font-weight: 600;">
                        Scope Filter Active: Showing <strong>${units.length}</strong> of ${allUnits.length} physical locations
                        (${escapeHTML(activeFilterGroupObj ? `${activeFilterGroupObj.name} [${activeFilterGroupObj.code}]` : 'All Groups')} · ${escapeHTML(branchScope !== 'ALL' ? branchScope : 'All Locations')})
                    </span>
                    <button type="button" class="btn btn-sm btn-secondary" onclick="window.clearAllBranchFilters()">
                        Clear Scope Filter
                    </button>
                </div>
            ` : ''}

            <!-- 4-Col KPI Stamp Strip -->
            <div class="kpi-stamp-strip">
                <div class="kpi-stamp-card">
                    <div class="kpi-stamp-icon">${icons.overview}</div>
                    <div class="kpi-stamp-meta">
                        <div class="kpi-stamp-val tabular-nums">${activeGroupsCount} / ${groups.length}</div>
                        <div class="kpi-stamp-label">Total Business Groups ${infoIcon('Active business groups out of all non-deleted groups in the registry.')}</div>
                    </div>
                </div>
                <div class="kpi-stamp-card">
                    <div class="kpi-stamp-icon" style="background: var(--success-bg); color: var(--success); border-color: var(--success-border);">${icons.branch}</div>
                    <div class="kpi-stamp-meta">
                        <div class="kpi-stamp-val tabular-nums">${operationalCount} / ${allUnits.length}</div>
                        <div class="kpi-stamp-label">Active Locations (Excl. MGMT) ${infoIcon('Operational physical outlets (internal Corporate Management row is excluded).')}</div>
                    </div>
                </div>
                <div class="kpi-stamp-card">
                    <div class="kpi-stamp-icon">${icons.billing}</div>
                    <div class="kpi-stamp-meta">
                        <div class="kpi-stamp-val tabular-nums">${kudaguCount} <span style="font-size: 13px; font-weight: 600; color: var(--text-muted);">· ${cateringAddonCount} Cat</span></div>
                        <div class="kpi-stamp-label">Kudagu Co-Located / Add-Ons ${infoIcon('Count of locations running Kudagu coffee counter or Catering add-on modules.')}</div>
                    </div>
                </div>
                <div class="kpi-stamp-card">
                    <div class="kpi-stamp-icon">${icons.shield}</div>
                    <div class="kpi-stamp-meta">
                        <div class="kpi-stamp-val tabular-nums" style="color: ${driftedBranches.length > 0 ? 'var(--warning-text)' : 'var(--success-text)'};">
                            ${totalActivePos} POS · ${driftedBranches.length > 0 ? `${driftedBranches.length} Drift` : 'Aligned'}
                        </div>
                        <div class="kpi-stamp-label">Active POS Registers / Fleet Drift ${infoIcon('Total live POS terminals and number of branches differing from the golden profile.')}</div>
                    </div>
                </div>
            </div>

            <!-- SECTION 1: BUSINESS GROUPS DIRECTORY -->
            <div class="section-toolbar-header">
                <div class="section-toolbar-title">
                    <h2>Business Groups Directory ${infoIcon('Top-level legal or operating entities that group your physical locations together.')}</h2>
                </div>
                <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                    <button type="button" class="pill-btn ${activeGroupFilter === 'ALL' ? 'active' : ''}" onclick="window.setBranchesGroupFilter('ALL')">
                        All Groups (${groups.length})
                    </button>
                    ${groups.map(g => `
                        <button type="button" class="pill-btn ${activeGroupFilter === g.id || activeGroupFilter === g.code ? 'active' : ''}" onclick="window.setBranchesGroupFilter('${escapeHTML(g.id)}')">
                            ${escapeHTML(g.code || g.id)}
                        </button>
                    `).join('')}
                    <div class="view-mode-toggle" role="group" aria-label="Business Groups View Toggle">
                        <button type="button" class="view-mode-btn ${groupsViewMode === 'grid' ? 'active' : ''}" onclick="window.setGroupsViewMode('grid')">
                            ${icons.overview} Grid
                        </button>
                        <button type="button" class="view-mode-btn ${groupsViewMode === 'list' ? 'active' : ''}" onclick="window.setGroupsViewMode('list')">
                            ${icons.columns} List
                        </button>
                    </div>
                    <button type="button" class="btn btn-sm btn-primary" onclick="window.openGroupModal('add')">
                        ${icons.plus} Add Business Group
                    </button>
                </div>
            </div>

            ${groups.length === 0 ? `
                <div style="margin-bottom: 20px;">
                    ${renderEmptyState('No Business Groups configured', 'Create your first Business Group such as Nantha Ventures (MGMT) or Nathi Hospitality.', `<button type="button" class="btn btn-sm btn-primary" onclick="window.openGroupModal('add')">${icons.plus} Add Business Group</button>`)}
                </div>
            ` : groupsViewMode === 'list' ? `
                <div class="bento-card" style="margin-bottom: 24px;">
                    <div style="overflow-x: auto;">
                        <table class="corp-table">
                            <thead>
                                <tr>
                                    <th>Code &amp; Business Group</th>
                                    <th>Type</th>
                                    <th>Legal Entity</th>
                                    <th>Bill Prefix</th>
                                    <th>Locations</th>
                                    <th>GSTIN</th>
                                    <th>Status</th>
                                    <th style="text-align: right;">Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                ${groups.map(group => {
                                    const gId = String(group.id || '');
                                    const safeGId = escapeHTML(gId);
                                    const gCode = String(group.code || gId).toUpperCase();
                                    const isMgmt = Boolean(group.is_management || gCode === 'MGMT');
                                    const isActive = group.active !== false;
                                    const isSelected = activeGroupFilter === gId || activeGroupFilter === gCode;
                                    const locCount = getGroupLocationCount(group);
                                    const style = getGroupBadgeStyle(isMgmt);
                                    const pendingUpdate = group.pending_update || null;
                                    return `
                                        <tr style="${isSelected ? 'background: var(--accent-light);' : ''}">
                                            <td style="min-width: 230px;">
                                                <div style="display: flex; align-items: center; gap: 10px; flex-wrap: nowrap;">
                                                    <span class="group-code-badge" style="flex-shrink: 0; background: ${style.bg}; color: ${style.fg}; border-color: ${style.border};">
                                                        ${escapeHTML(gCode)}
                                                    </span>
                                                    <div>
                                                        <div style="font-weight: 700; color: var(--text-primary);">${escapeHTML(group.name || gId)}</div>
                                                        ${isMgmt ? '<span class="status-badge" style="font-size: 10px; padding: 1px 6px; margin-top: 2px; background: var(--accent-light); color: var(--accent); border: 1px solid var(--gold-border);">Corporate Holding</span>' : ''}
                                                        ${pendingUpdate ? `<span class="wef-pending-badge" style="cursor: pointer; margin-left: 4px;" onclick="window.openEntityHistoryDrawer('BUSINESS_GROUP', '${safeGId}', '${escapeHTML(group.name || gId)}')" title="Click to inspect scheduled change">Pending WEF · ${escapeHTML(formatShortDate(pendingUpdate.wef_date))}</span>` : ''}
                                                    </div>
                                                </div>
                                            </td>
                                            <td style="font-size: 12px; color: var(--text-secondary);">${escapeHTML(formatGroupTypeLabel(group.group_type, isMgmt))}</td>
                                            <td style="font-size: 12.5px; color: var(--text-secondary);">${escapeHTML(group.legal_entity || group.name || '-')}</td>
                                            <td>${isMgmt ? `<span class="status-badge" style="font-size: 10.5px; padding: 2px 7px; background: var(--bg-surface-secondary); color: var(--text-muted); border: 1px solid var(--border);">Non-Transacting</span>` : `<span class="code-mono" style="font-size: 12px; color: var(--text-primary);">${escapeHTML(group.default_bill_prefix || '-')}</span>`}</td>
                                            <td class="tabular-nums" style="font-weight: 600; color: var(--text-primary);">${locCount}</td>
                                            <td><span class="code-mono" style="font-size: 12px; color: var(--text-secondary);">${escapeHTML(group.gstin || 'Per Location')}</span></td>
                                            <td>
                                                <span class="status-badge ${isActive ? 'badge-active' : 'badge-danger'}">
                                                    ${isActive ? 'Active' : 'Inactive'}
                                                </span>
                                            </td>
                                            <td style="text-align: right; white-space: nowrap;">
                                                <div style="display: inline-flex; align-items: center; gap: 5px;">
                                                    <button type="button" class="btn btn-sm ${isSelected ? 'btn-gold' : 'btn-secondary'}" onclick="window.setBranchesGroupFilter('${isSelected ? 'ALL' : safeGId}')" title="Filter locations in this group">
                                                        ${isSelected ? 'Filtered' : 'Filter'}
                                                    </button>
                                                    <button type="button" class="btn btn-sm btn-secondary" onclick="window.openGroupModal('edit', '${safeGId}')">Edit</button>
                                                    <button type="button" class="btn btn-sm btn-secondary" onclick="window.openEntityHistoryDrawer('BUSINESS_GROUP', '${safeGId}', '${escapeHTML(group.name || gId)}')">History</button>
                                                    <button type="button" class="btn btn-sm btn-secondary" style="color: ${isActive ? 'var(--warning-text)' : 'var(--success-text)'};" onclick="window.toggleGroupStatus('${safeGId}', ${!isActive})">
                                                        ${isActive ? 'Deactivate' : 'Activate'}
                                                    </button>
                                                    ${!isMgmt ? `
                                                        <button type="button" class="btn btn-sm btn-secondary" style="color: var(--danger);" onclick="window.deleteBusinessGroup('${safeGId}')" title="Delete Business Group">
                                                            ${icons.trash}
                                                        </button>
                                                    ` : ''}
                                                </div>
                                            </td>
                                        </tr>
                                    `;
                                }).join('')}
                            </tbody>
                        </table>
                    </div>
                </div>
            ` : `
            <div class="groups-directory-grid">
                ${groups.map(group => {
                    const gId = String(group.id || '');
                    const safeGId = escapeHTML(gId);
                    const gCode = String(group.code || gId).toUpperCase();
                    const isMgmt = Boolean(group.is_management || gCode === 'MGMT');
                    const isActive = group.active !== false;
                    const isSelected = activeGroupFilter === gId || activeGroupFilter === gCode;
                    const locCount = getGroupLocationCount(group);
                    const style = getGroupBadgeStyle(isMgmt);
                    const pendingUpdate = group.pending_update || null;

                    return `
                        <div class="group-directory-card ${isSelected ? 'selected' : ''}">
                            <div>
                                <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; margin-bottom: 10px;">
                                    <div style="min-width: 0;">
                                        <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-bottom: 6px;">
                                            <span class="group-code-badge" style="background: ${style.bg}; color: ${style.fg}; border-color: ${style.border};">
                                                ${escapeHTML(gCode)}
                                            </span>
                                            ${isMgmt ? '<span class="status-badge" style="font-size: 10px; padding: 1px 7px; background: var(--accent-light); color: var(--accent); border: 1px solid var(--gold-border);">Corporate Holding</span>' : ''}
                                            <span class="status-badge" style="font-size: 10px; padding: 1px 7px; background: var(--bg-surface-secondary); color: var(--text-muted); border: 1px solid var(--border);">
                                                ${escapeHTML(formatGroupTypeLabel(group.group_type, isMgmt))}
                                            </span>
                                        </div>
                                        <h3 style="margin: 0; font-family: var(--font-heading); font-size: 15.5px; font-weight: 700; color: var(--text-primary);">
                                            ${escapeHTML(group.name || gId)}
                                        </h3>
                                    </div>
                                    <span class="status-badge ${isActive ? 'badge-active' : 'badge-danger'}" style="flex-shrink: 0;">
                                        ${isActive ? 'Active' : 'Inactive'}
                                    </span>
                                </div>

                                ${pendingUpdate ? `
                                    <div style="margin-bottom: 10px;">
                                        <span class="wef-pending-badge" style="cursor: pointer;" onclick="window.openEntityHistoryDrawer('BUSINESS_GROUP', '${safeGId}', '${escapeHTML(group.name || gId)}')" title="Click to inspect scheduled change">
                                            Pending WEF · ${escapeHTML(formatShortDate(pendingUpdate.wef_date))}
                                        </span>
                                    </div>
                                ` : ''}

                                <div style="background: var(--bg-surface-secondary); border: 1px solid var(--border); border-radius: var(--radius-sm); padding: 10px 12px; font-size: 12px; display: grid; grid-template-columns: 1fr 1fr; gap: 6px;">
                                    <div>
                                        <span style="color: var(--text-muted); display: block; font-size: 10.5px;">Legal Entity</span>
                                        <strong style="color: var(--text-primary);">${escapeHTML(group.legal_entity || group.name || '-')}</strong>
                                    </div>
                                    <div>
                                        <span style="color: var(--text-muted); display: block; font-size: 10.5px;">Default Bill Prefix</span>
                                        <strong class="${isMgmt ? '' : 'code-mono'}" style="color: ${isMgmt ? 'var(--text-muted)' : 'var(--text-primary)'};">${isMgmt ? 'Non-Transacting' : escapeHTML(group.default_bill_prefix || '-')}</strong>
                                    </div>
                                    <div>
                                        <span style="color: var(--text-muted); display: block; font-size: 10.5px;">Active Locations</span>
                                        <strong class="tabular-nums" style="color: var(--text-primary);">${locCount}</strong>
                                    </div>
                                    <div>
                                        <span style="color: var(--text-muted); display: block; font-size: 10.5px;">GSTIN</span>
                                        <strong class="code-mono" style="color: var(--text-primary);">${escapeHTML(group.gstin || 'Per Location')}</strong>
                                    </div>
                                </div>
                            </div>

                            <div style="display: flex; align-items: center; justify-content: space-between; gap: 6px; padding-top: 10px; border-top: 1px solid var(--border-light); flex-wrap: wrap;">
                                <button type="button" class="btn btn-sm ${isSelected ? 'btn-gold' : 'btn-secondary'}" onclick="window.setBranchesGroupFilter('${isSelected ? 'ALL' : safeGId}')">
                                    ${icons.filter} ${isSelected ? 'Filtered' : 'Filter Locations'}
                                </button>
                                <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
                                    <button type="button" class="btn btn-sm btn-secondary" onclick="window.openGroupModal('edit', '${safeGId}')">
                                        Edit
                                    </button>
                                    <button type="button" class="btn btn-sm btn-secondary" onclick="window.openEntityHistoryDrawer('BUSINESS_GROUP', '${safeGId}', '${escapeHTML(group.name || gId)}')">
                                        History
                                    </button>
                                    <button type="button" class="btn btn-sm btn-secondary" style="color: ${isActive ? 'var(--warning-text)' : 'var(--success-text)'};" onclick="window.toggleGroupStatus('${safeGId}', ${!isActive})">
                                        ${isActive ? 'Deactivate' : 'Activate'}
                                    </button>
                                    ${!isMgmt ? `
                                        <button type="button" class="btn btn-sm btn-secondary" style="color: var(--danger);" onclick="window.deleteBusinessGroup('${safeGId}')" title="Delete Business Group">
                                            ${icons.trash}
                                        </button>
                                    ` : ''}
                                </div>
                            </div>
                        </div>
                    `;
                }).join('')}
            </div>
            `}

            <!-- SECTION 2: LOCATIONS & UNIT CODES REGISTRY -->
            <div class="section-toolbar-header" style="margin-top: 8px;">
                <div class="section-toolbar-title">
                    <h2>
                        Locations &amp; Unit Codes Registry
                        <span class="status-badge" style="background: var(--bg-surface-secondary); color: var(--text-secondary); border: 1px solid var(--border); font-size: 11px;">
                            ${units.length} of ${allUnits.length}
                        </span>
                    </h2>
                </div>
                <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                    <div style="position: relative; width: 220px;">
                        <span style="position: absolute; left: 10px; top: 50%; transform: translateY(-50%); color: var(--text-muted); display: inline-flex; pointer-events: none;">${icons.search}</span>
                        <input type="text" id="branches-location-search" class="form-input" style="padding-left: 32px; padding-top: 6px; padding-bottom: 6px; font-size: 12.5px;" placeholder="Filter Unit Code or name..." value="${escapeHTML(window.branchesLocationSearch || '')}" oninput="window.setBranchesLocationSearch(this.value)">
                    </div>
                    <div class="view-mode-toggle" role="group" aria-label="Locations View Toggle">
                        <button type="button" class="view-mode-btn ${viewMode === 'card' ? 'active' : ''}" onclick="window.setBranchesViewMode('card')">
                            ${icons.overview} Grid
                        </button>
                        <button type="button" class="view-mode-btn ${viewMode === 'table' ? 'active' : ''}" onclick="window.setBranchesViewMode('table')">
                            ${icons.columns} List
                        </button>
                    </div>
                    <button type="button" class="btn btn-sm btn-primary" onclick="window.openBranchModal('add')">
                        ${icons.plus} Add Location
                    </button>
                </div>
            </div>

            ${units.length === 0 ? `
                <div style="margin-bottom: 24px;">
                    ${renderEmptyState(
                        'No physical locations match the current filter',
                        'Adjust your Business Group filter or search query, or add a new physical Location with a Unit Code (MGMT is reserved for Business Groups).',
                        `<button type="button" class="btn btn-sm btn-secondary" onclick="window.clearAllBranchFilters()">Reset Filters</button>
                         <button type="button" class="btn btn-sm btn-primary" onclick="window.openBranchModal('add')">${icons.plus} Add Location</button>`
                    )}
                </div>
            ` : viewMode === 'table' ? `
                <div class="bento-card" style="margin-bottom: 24px;">
                    <div style="overflow-x: auto;">
                        <table class="corp-table">
                            <thead>
                                <tr>
                                    <th>Unit Code &amp; Location</th>
                                    <th>Business Group</th>
                                    <th>Prefix &amp; Kudagu</th>
                                    <th>GSTIN / FSSAI</th>
                                    <th>Capacity / Geofence</th>
                                    <th>Status &amp; WEF</th>
                                    <th style="text-align: right;">Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                ${units.map(unit => {
                                    const isActive = unit.status !== 'INACTIVE' && unit.active !== false;
                                    const safeUnitId = escapeHTML(unit.id);
                                    const uCode = String(unit.code || unit.id || '').toUpperCase();
                                    const grp = getGroupForUnit(unit);
                                    const divName = unit.group_name || grp?.name || unit.division_name || unit.divisionName || 'Nathi Hospitality';
                                    const billPrefix = unit.bill_prefix || unit.billPrefix || grp?.default_bill_prefix || 'SNR-';
                                    const hasKudAddon = Boolean(unit.has_kudagu_addon ?? unit.hasKudaguAddon ?? false);
                                    const kudaguCode = hasKudAddon ? (unit.kudagu_unit_code || unit.kudaguUnitCode || '') : '';
                                    const driftRow = getDriftForUnit(unit.id);
                                    const pendingUpdate = unit.pending_update || null;
                                    const displayLabel = formatUnitDisplayName(unit);

                                    return `
                                        <tr>
                                            <td>
                                                <div style="display: flex; align-items: center; gap: 8px;">
                                                    <span class="unit-code-badge">${escapeHTML(uCode)}</span>
                                                    <div>
                                                        <div style="font-weight: 700; color: var(--text-primary);">${escapeHTML(displayLabel)}</div>
                                                        <div style="font-size: 11px; color: var(--text-muted);">${escapeHTML(unit.address || 'Address not configured')}</div>
                                                    </div>
                                                </div>
                                            </td>
                                            <td>
                                                <span class="status-badge" style="background: var(--bg-surface-secondary); color: var(--text-primary); border: 1px solid var(--border);">
                                                    ${escapeHTML(divName)}
                                                </span>
                                            </td>
                                            <td>
                                                <div class="code-mono" style="font-size: 12px; font-weight: 700; color: var(--text-primary);">${escapeHTML(billPrefix)}</div>
                                                ${kudaguCode ? `<div style="font-size: 11px; color: var(--accent);">Kudagu: ${escapeHTML(kudaguCode)}</div>` : `<div style="font-size: 11px; color: var(--text-muted);">No Kudagu</div>`}
                                            </td>
                                            <td>
                                                <div class="code-mono" style="font-size: 11.5px; color: var(--text-primary);">${escapeHTML(unit.gstin || '-')}</div>
                                                <div class="code-mono" style="font-size: 11px; color: var(--text-muted);">${escapeHTML(unit.fssai || '-')}</div>
                                            </td>
                                            <td class="tabular-nums">
                                                <div><strong>${escapeHTML(unit.tableCount || unit.table_count || 12)}</strong> Tables</div>
                                                <div style="font-size: 11px; color: var(--text-muted);">${escapeHTML(unit.geofenceRadius || unit.geofence_radius || 150)}m geofence</div>
                                            </td>
                                            <td>
                                                <div style="display: flex; flex-direction: column; gap: 4px; align-items: flex-start;">
                                                    <span class="status-badge ${isActive ? 'badge-active' : 'badge-danger'}">${isActive ? 'Operational' : 'Inactive'}</span>
                                                    ${pendingUpdate ? `<span class="wef-pending-badge">Pending WEF · ${escapeHTML(formatShortDate(pendingUpdate.wef_date))}</span>` : ''}
                                                    ${driftRow ? `<span class="status-badge ${driftRow.drift_detected ? 'badge-warning' : 'badge-active'}" style="font-size: 10px; padding: 1px 6px;">${driftRow.drift_detected ? 'Config Drift' : 'Golden Sync'}</span>` : ''}
                                                </div>
                                            </td>
                                            <td style="text-align: right; white-space: nowrap;">
                                                <button type="button" class="btn btn-sm btn-secondary" onclick="window.openBranchModal('edit', '${safeUnitId}')">Edit</button>
                                                <button type="button" class="btn btn-sm btn-secondary" style="margin-left: 4px;" onclick="window.openEntityHistoryDrawer('LOCATION', '${safeUnitId}', '${escapeHTML(displayLabel)}')">History</button>
                                                <button type="button" class="btn btn-sm btn-secondary" style="margin-left: 4px; color: ${isActive ? 'var(--danger)' : 'var(--success-text)'};" onclick="window.toggleBranchStatus('${safeUnitId}', ${!isActive})">
                                                    ${isActive ? 'Deactivate' : 'Activate'}
                                                </button>
                                                <button type="button" class="btn btn-sm btn-secondary" style="margin-left: 4px; color: var(--danger);" onclick="window.deleteBranch('${safeUnitId}')" title="Delete Location">
                                                    ${icons.trash}
                                                </button>
                                            </td>
                                        </tr>
                                    `;
                                }).join('')}
                            </tbody>
                        </table>
                    </div>
                </div>
            ` : `
                <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(360px, 1fr)); gap: 18px; margin-bottom: 24px;">
                    ${units.map(unit => {
                        const isActive = unit.status !== 'INACTIVE' && unit.active !== false;
                        const uCode = String(unit.code || unit.id || '').toUpperCase();
                        const grp = getGroupForUnit(unit);
                        const orgCode = resolveUnitGroupId(unit);
                        const divName = unit.group_name || grp?.name || unit.division_name || unit.divisionName || 'Nathi Hospitality';
                        const billPrefix = unit.bill_prefix || unit.billPrefix || grp?.default_bill_prefix || 'SNR-';
                        const hasCatAddon = Boolean(unit.has_catering_addon ?? unit.hasCateringAddon ?? false);
                        const hasKudAddon = Boolean(unit.has_kudagu_addon ?? unit.hasKudaguAddon ?? false);
                        const kudaguCode = hasKudAddon ? (unit.kudagu_unit_code || unit.kudaguUnitCode || '') : '';
                        const startDate = unit.operating_start_date || unit.operatingStartDate || '2024-01-01';
                        const endDate = unit.operating_end_date || unit.operatingEndDate || '';
                        const driftRow = getDriftForUnit(unit.id);
                        const pendingUpdate = unit.pending_update || null;
                        const safeUnitId = escapeHTML(unit.id);
                        const displayLabel = formatUnitDisplayName(unit);
                        const grpStyle = getGroupBadgeStyle(grp?.is_management);

                        return `
                            <div class="bento-card">
                                <div class="bento-card-body" style="display: flex; flex-direction: column; justify-content: space-between; padding: 20px;">
                                    <div>
                                        <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; margin-bottom: 12px;">
                                            <div style="min-width: 0;">
                                                <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                                                    <span class="unit-code-badge">${escapeHTML(uCode)}</span>
                                                    <h3 style="margin: 0; font-family: var(--font-heading); font-size: 15.5px; font-weight: 700; color: var(--text-primary);">${escapeHTML(displayLabel)}</h3>
                                                </div>
                                                <div style="display: flex; align-items: center; gap: 6px; margin-top: 8px; flex-wrap: wrap;">
                                                    <span style="font-size: 11px; font-weight: 700; padding: 2px 8px; border-radius: 4px; background: ${grpStyle.bg}; color: ${grpStyle.fg}; border: 1px solid ${grpStyle.border};">
                                                        ${escapeHTML(divName)}
                                                    </span>
                                                    <span class="code-mono" style="font-size: 11px; font-family: monospace; color: var(--text-muted); font-weight: 600;">Prefix: ${escapeHTML(billPrefix)}</span>
                                                    ${kudaguCode ? `<span style="font-size: 10.5px; font-weight: 600; padding: 1px 7px; border-radius: 4px; background: var(--accent-light); color: var(--accent); border: 1px solid var(--gold-border);">Kudagu: ${escapeHTML(kudaguCode)}</span>` : ''}
                                                    ${hasCatAddon ? '<span class="status-badge badge-warning" style="font-size: 10px; padding: 1px 6px;">+ Catering</span>' : ''}
                                                    ${hasKudAddon ? '<span class="status-badge" style="font-size: 10px; padding: 1px 6px; background: var(--bg-surface-secondary); color: var(--text-secondary); border: 1px solid var(--border);">+ Kudagu</span>' : ''}
                                                </div>
                                            </div>
                                            <div style="text-align: right; flex-shrink: 0;">
                                                <span class="status-badge ${isActive ? 'badge-active' : 'badge-danger'}">
                                                    ${isActive ? 'Operational' : 'Inactive'}
                                                </span>
                                                ${pendingUpdate ? `
                                                    <div style="margin-top: 4px;">
                                                        <span class="wef-pending-badge" style="cursor: pointer;" onclick="window.openEntityHistoryDrawer('LOCATION', '${safeUnitId}', '${escapeHTML(displayLabel)}')">
                                                            Pending WEF · ${escapeHTML(formatShortDate(pendingUpdate.wef_date))}
                                                        </span>
                                                    </div>
                                                ` : ''}
                                                ${driftRow ? `
                                                    <div style="margin-top: 4px;">
                                                        <span class="status-badge ${driftRow.drift_detected ? 'badge-warning' : 'badge-active'}" style="font-size: 10px; padding: 1px 7px;">
                                                            ${driftRow.drift_detected ? 'Config Drift' : 'Golden Sync'}
                                                        </span>
                                                    </div>
                                                ` : ''}
                                                <div style="font-size: 10px; color: var(--text-muted); margin-top: 4px; font-weight: 600;">
                                                    Track: ${escapeHTML(startDate)} &rarr; ${escapeHTML(endDate || 'Active')}
                                                </div>
                                            </div>
                                        </div>

                                        <p style="font-size: 13px; color: var(--text-secondary); margin-bottom: 14px; line-height: 1.45;">
                                            ${escapeHTML(unit.address || 'Address not configured')}
                                        </p>

                                        <div style="background: var(--bg-surface-secondary); border: 1px solid var(--border); border-radius: var(--radius-sm); padding: 12px; font-size: 12.5px; display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 14px;">
                                            <div><span style="color: var(--text-muted);">GSTIN:</span> <strong class="code-mono" style="font-family: monospace; color: var(--text-primary);">${escapeHTML(unit.gstin || '-')}</strong></div>
                                            <div><span style="color: var(--text-muted);">FSSAI:</span> <strong class="code-mono" style="font-family: monospace; color: var(--text-primary);">${escapeHTML(unit.fssai || '-')}</strong></div>
                                            <div><span style="color: var(--text-muted);">Table Capacity:</span> <strong class="tabular-nums" style="color: var(--text-primary);">${escapeHTML(unit.tableCount || unit.table_count || 12)}</strong></div>
                                            <div><span style="color: var(--text-muted);">Contact:</span> <strong style="color: var(--text-primary);">${escapeHTML(unit.phone || '-')}</strong></div>
                                        </div>

                                        <div style="font-size: 12px; color: var(--text-muted); display: flex; align-items: center; justify-content: space-between; gap: 6px; flex-wrap: wrap;">
                                            <span style="display: inline-flex; align-items: center; gap: 6px;">
                                                ${icons.branch}
                                                <span>Geofence: <strong class="tabular-nums" style="color: var(--text-primary);">${escapeHTML(unit.geofenceRadius || unit.geofence_radius || 150)}m</strong></span>
                                            </span>
                                            <span class="tabular-nums" style="font-size: 11.5px;">
                                                POS Online: <strong style="color: var(--text-primary);">${escapeHTML(unit.active_pos_count ?? 0)}</strong>
                                                &middot; Staff: <strong style="color: var(--text-primary);">${escapeHTML(unit.staff_count ?? 0)}</strong>
                                            </span>
                                        </div>
                                    </div>

                                    <div style="display: flex; justify-content: flex-end; gap: 6px; margin-top: 16px; border-top: 1px solid var(--border-light); padding-top: 14px; flex-wrap: wrap;">
                                        <button type="button" class="btn btn-sm btn-secondary" onclick="window.openBranchModal('edit', '${safeUnitId}')">
                                            Edit
                                        </button>
                                        <button type="button" class="btn btn-sm btn-secondary" onclick="window.openEntityHistoryDrawer('LOCATION', '${safeUnitId}', '${escapeHTML(displayLabel)}')">
                                            History
                                        </button>
                                        <button type="button" class="btn btn-sm btn-secondary" style="color: ${isActive ? 'var(--danger)' : 'var(--success-text)'};" onclick="window.toggleBranchStatus('${safeUnitId}', ${!isActive})">
                                            ${isActive ? 'Deactivate' : 'Activate'}
                                        </button>
                                        <button type="button" class="btn btn-sm btn-secondary" style="color: var(--danger);" onclick="window.deleteBranch('${safeUnitId}')" title="Delete Location">
                                            ${icons.trash}
                                        </button>
                                    </div>
                                </div>
                            </div>
                        `;
                    }).join('')}
                </div>
            `}

            <!-- Live Branch Status & Heartbeat Strip (Tremor Uptime Tracker) -->
            <div class="bento-card" style="margin-bottom: 24px;">
                <div class="bento-card-header">
                    <div>
                        <h3>Live Location Telemetry &amp; Heartbeat Strip ${infoIcon('Real-time online/offline status of each registered location.')}</h3>
                    </div>
                    <span class="status-badge ${operationalCount > 0 ? 'badge-active' : 'badge-warning'}">
                        <span class="pulse-indicator"></span>
                        ${operationalCount}/${allUnits.length} Online
                    </span>
                </div>
                <div class="bento-card-body">
                    <div class="uptime-tracker" style="margin-bottom: 12px;" title="Live location operational heartbeat bars">
                        ${fleetNodes.length === 0 ? '<div class="uptime-bar idle"></div>' : fleetNodes.map(node => `
                            <div class="uptime-bar ${node.active ? 'ok' : 'down'}"
                                 title="${escapeHTML(formatUnitDisplayName(node))} (${escapeHTML(node.status || (node.active ? 'OPERATIONAL' : 'INACTIVE'))})"
                                 onclick="window.inspectBranchTelemetry('${escapeHTML(node.id)}')"></div>
                        `).join('')}
                    </div>
                    <div style="display: flex; flex-wrap: wrap; gap: 8px; align-items: center;">
                        ${fleetNodes.map(node => `
                            <span class="status-badge ${node.active ? 'badge-active' : 'badge-danger'}" style="font-size: 11px; cursor: pointer;" onclick="window.inspectBranchTelemetry('${escapeHTML(node.id)}')">
                                ${escapeHTML(formatUnitDisplayName(node))}
                            </span>
                        `).join('')}
                    </div>
                </div>
            </div>

            <!-- Fleet Golden Profile, Config Drift & Feature Flags Bento Grid -->
            <div class="bento-grid">
                <div class="bento-card col-span-6">
                    <div class="bento-card-header">
                        <div>
                            <h3>Fleet Golden Profile &amp; Config Drift ${infoIcon('Baseline configuration snapshot used to detect settings drift across branches.')}</h3>
                        </div>
                        <div style="display: flex; gap: 6px;">
                            <button type="button" class="btn btn-sm btn-secondary" onclick="window.inspectGoldenProfile()">
                                Inspect Profile
                            </button>
                            <button type="button" class="btn btn-sm btn-primary" onclick="window.triggerFleetDriftScan()">
                                ${icons.refresh} Scan Now
                            </button>
                        </div>
                    </div>
                    <div class="bento-card-body" style="padding: 0;">
                        ${goldenProfile ? `
                            <div style="padding: 12px 18px; background: var(--bg-surface-secondary); border-bottom: 1px solid var(--border); display: flex; justify-content: space-between; align-items: center; gap: 10px; font-size: 12.5px;">
                                <div>
                                    <span style="color: var(--text-muted);">Golden Version:</span>
                                    <strong class="code-mono" style="color: var(--text-primary);">v${escapeHTML(goldenProfile.version ?? 1)}</strong>
                                    <span style="color: var(--text-muted); margin-left: 10px;">Author:</span>
                                    <strong style="color: var(--text-primary);">${escapeHTML(goldenProfile.created_by || 'System')}</strong>
                                </div>
                                <span class="status-badge badge-active">Golden Active</span>
                            </div>
                        ` : ''}

                        <div style="overflow-x: auto;">
                            <table class="corp-table">
                                <thead>
                                    <tr>
                                        <th>Location Node</th>
                                        <th>Drift State</th>
                                        <th>Last Scanned</th>
                                        <th style="text-align: right;">Action</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    ${driftReport.length === 0 ? `
                                        <tr>
                                            <td colspan="4" style="padding: 18px;">
                                                ${renderEmptyState(
                                                    'No fleet drift snapshots yet',
                                                    'Run a fleet scan to compare location configurations against the Golden Profile.',
                                                    `<button type="button" class="btn btn-sm btn-primary" onclick="window.triggerFleetDriftScan()">Run Fleet Scan</button>`
                                                )}
                                            </td>
                                        </tr>
                                    ` : driftReport.map(row => {
                                        const bId = escapeHTML(row.branch_id || row.unit_id || '-');
                                        const hasDrift = Boolean(row.drift_detected);
                                        return `
                                            <tr>
                                                <td class="code-mono" style="font-weight: 600; color: var(--text-primary); font-family: monospace;">${bId}</td>
                                                <td>
                                                    <span class="status-badge ${hasDrift ? 'badge-danger' : 'badge-active'}">
                                                        ${hasDrift ? 'Drift Detected' : 'Aligned'}
                                                    </span>
                                                </td>
                                                <td style="font-size: 12px; color: var(--text-muted);">${escapeHTML(formatDateTime(row.scanned_at))}</td>
                                                <td style="text-align: right; white-space: nowrap;">
                                                    <button type="button" class="btn btn-sm btn-secondary" onclick="window.inspectDriftBranch('${bId}')">Inspect</button>
                                                    ${hasDrift ? `
                                                        <button type="button" class="btn btn-sm btn-primary" style="margin-left: 4px;" onclick="window.remediateBranchDrift('${bId}')">Remediate</button>
                                                    ` : ''}
                                                </td>
                                            </tr>
                                        `;
                                    }).join('')}
                                </tbody>
                            </table>
                        </div>
                    </div>
                </div>

                <div class="bento-card col-span-6">
                    <div class="bento-card-header">
                        <div>
                            <h3>Feature Flags Matrix ${infoIcon('Central switches to enable or stage features across selected branches.')}</h3>
                        </div>
                        <button type="button" class="btn btn-sm btn-secondary" onclick="window.openFeatureFlagsDrawer()">
                            ${icons.externalLink} Drawer View
                        </button>
                    </div>
                    <div class="bento-card-body" style="padding: 0; overflow-x: auto;">
                        <table class="corp-table">
                            <thead>
                                <tr>
                                    <th>Flag</th>
                                    <th>Strategy</th>
                                    <th>State</th>
                                    <th style="text-align: right;">Toggle</th>
                                </tr>
                            </thead>
                            <tbody>
                                ${renderFlagsTableRows(featureFlags)}
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>
        </div>
    `;
};

// ==========================================
// FILTER & VIEW MODE CONTROLLERS
// ==========================================
window.setBranchesGroupFilter = (groupId) => {
    window.branchesGroupFilter = groupId || 'ALL';
    if (window.renderTabContentDOM) window.renderTabContentDOM();
};

window.setBranchesLocationSearch = (query) => {
    window.branchesLocationSearch = query || '';
    if (window.renderTabContentDOM) window.renderTabContentDOM();
    setTimeout(() => {
        const el = document.getElementById('branches-location-search');
        if (el) {
            el.focus();
            el.setSelectionRange(el.value.length, el.value.length);
        }
    }, 10);
};

window.setGroupsViewMode = (mode) => {
    const next = mode === 'grid' ? 'grid' : 'list';
    window.groupsViewMode = next;
    try { localStorage.setItem('sri_nathi_groups_view_mode', next); } catch (_) {}
    if (window.renderTabContentDOM) window.renderTabContentDOM();
};

window.setBranchesViewMode = (mode) => {
    const next = (mode === 'table' || mode === 'list') ? 'table' : 'card';
    window.branchesViewMode = next;
    try { localStorage.setItem('sri_nathi_locations_view_mode', next); } catch (_) {}
    if (window.renderTabContentDOM) window.renderTabContentDOM();
};

window.clearAllBranchFilters = () => {
    window.branchesGroupFilter = 'ALL';
    window.branchesLocationSearch = '';
    if (window.setOrgScope) window.setOrgScope('ALL');
    if (window.setBranchScope) window.setBranchScope('ALL');
    if (window.renderTabContentDOM) window.renderTabContentDOM();
};

// ==========================================
// FLEET DRIFT, TELEMETRY & FEATURE FLAGS CONTROLLERS
// ==========================================
window.triggerFleetDriftScan = async () => {
    showLoading('Scanning location fleet against Golden Profile...');
    try {
        const res = await fetch('/api/business/fleet/scan', {
            method: 'POST',
            headers: authHeaders(true)
        });
        const data = await res.json();
        if (res.ok && data.status === 'success') {
            showToast(data.message || 'Fleet drift scan completed', 'success');
            await window.fetchBranchesFleetData(false);
        } else {
            showToast(data.detail || 'Failed to trigger fleet scan', 'error');
        }
    } catch (e) {
        showToast('Communication error during fleet scan', 'error');
    } finally {
        hideLoading();
        if (window.renderTabContentDOM) window.renderTabContentDOM();
    }
};

window.remediateBranchDrift = async (branchId) => {
    if (!confirm(`Remediate configuration drift for location "${branchId}" and align it with the Golden Profile?`)) return;
    showLoading(`Remediating drift for ${branchId}...`);
    try {
        const res = await fetch(`/api/business/fleet/remediate/${encodeURIComponent(branchId)}`, {
            method: 'POST',
            headers: authHeaders(true)
        });
        const data = await res.json();
        if (res.ok && data.status === 'success') {
            showToast(`Location ${branchId} remediated`, 'success');
            await window.fetchBranchesFleetData(false);
        } else {
            showToast(data.detail || 'Failed to remediate location drift', 'error');
        }
    } catch (e) {
        showToast('Communication error during remediation', 'error');
    } finally {
        hideLoading();
    }
};

window.inspectGoldenProfile = () => {
    const profile = window.fleetGoldenProfile;
    const snapshot = profile?.config_snapshot || {};
    const bodyHTML = profile ? `
        <div style="display: flex; flex-direction: column; gap: 14px;">
            <div style="background: var(--bg-surface-secondary); border: 1px solid var(--border); border-radius: var(--radius-sm); padding: 14px;">
                <div style="font-size: 12px; color: var(--text-muted);">Profile Name</div>
                <div style="font-size: 15px; font-weight: 700; color: var(--text-primary);">${escapeHTML(profile.profile_name || 'default')} · v${escapeHTML(profile.version ?? 1)}</div>
                <div style="font-size: 12px; color: var(--text-muted); margin-top: 6px;">Created By: <strong style="color: var(--text-secondary);">${escapeHTML(profile.created_by || 'System')}</strong></div>
            </div>
            <div>
                <div class="form-label" style="margin-bottom: 6px;">Configuration Snapshot Payload</div>
                <pre style="background: var(--bg-surface-secondary); border: 1px solid var(--border); border-radius: var(--radius-sm); padding: 14px; font-size: 12px; color: var(--text-primary); overflow-x: auto; white-space: pre-wrap;">${escapeHTML(JSON.stringify(snapshot, null, 2))}</pre>
            </div>
        </div>
    ` : renderEmptyState('No Golden Profile found', 'No baseline golden configuration profile has been published yet.');

    openSlideDrawer(
        'Fleet Golden Profile',
        'Authoritative configuration baseline',
        bodyHTML,
        `<button type="button" class="btn btn-secondary" onclick="window.closeSlideDrawer()">Close</button>`
    );
};

window.inspectUnitFleetDrift = (unitId) => {
    const report = window.fleetDriftReport || [];
    const row = report.find(r => (r.branch_id || r.unit_id) === unitId);
    if (row) {
        window.inspectDriftBranch(unitId);
    } else {
        window.inspectBranchTelemetry(unitId);
    }
};

window.inspectDriftBranch = (branchId) => {
    const report = window.fleetDriftReport || [];
    const row = report.find(r => (r.branch_id || r.unit_id) === branchId);
    if (!row) return;

    const bodyHTML = `
        <div style="display: flex; flex-direction: column; gap: 14px;">
            <div style="display: flex; justify-content: space-between; align-items: center; padding: 12px 14px; background: var(--bg-surface-secondary); border: 1px solid var(--border); border-radius: var(--radius-sm);">
                <div>
                    <div style="font-size: 11px; color: var(--text-muted); text-transform: uppercase;">Location Node</div>
                    <div class="code-mono" style="font-size: 15px; font-weight: 700; color: var(--text-primary);">${escapeHTML(branchId)}</div>
                </div>
                <span class="status-badge ${row.drift_detected ? 'badge-danger' : 'badge-active'}">
                    ${row.drift_detected ? 'Drift Detected' : 'Aligned'}
                </span>
            </div>
            <div>
                <div class="form-label" style="margin-bottom: 6px;">Drift Details</div>
                <pre style="background: var(--bg-surface-secondary); border: 1px solid var(--border); border-radius: var(--radius-sm); padding: 14px; font-size: 12px; color: var(--text-primary); overflow-x: auto; white-space: pre-wrap;">${escapeHTML(JSON.stringify(row.drift_details || [], null, 2))}</pre>
            </div>
        </div>
    `;
    const footerHTML = `
        ${row.drift_detected ? `<button type="button" class="btn btn-primary" onclick="window.closeSlideDrawer(); window.remediateBranchDrift('${escapeHTML(branchId)}');">Remediate Drift</button>` : ''}
        <button type="button" class="btn btn-secondary" onclick="window.closeSlideDrawer()">Close</button>
    `;
    openSlideDrawer(`Config Drift · ${branchId}`, `Scanned: ${formatDateTime(row.scanned_at)}`, bodyHTML, footerHTML);
};

window.inspectBranchTelemetry = (unitId) => {
    const telemetry = window.branchTelemetryState || {};
    const node = (telemetry.fleet || []).find(f => f.id === unitId) || getLiveUnits().find(u => u.id === unitId);
    if (!node) return;
    const isActive = node.active !== false && node.status !== 'INACTIVE';

    openSlideDrawer(
        formatUnitDisplayName(node),
        `Node ID: ${unitId}`,
        `
            <div style="display: flex; flex-direction: column; gap: 12px;">
                <div class="property-row">
                    <span class="property-label">Status</span>
                    <span class="status-badge ${isActive ? 'badge-active' : 'badge-danger'}">${escapeHTML(node.status || (isActive ? 'OPERATIONAL' : 'INACTIVE'))}</span>
                </div>
                <div class="property-row">
                    <span class="property-label">Unit Code</span>
                    <span class="unit-code-badge">${escapeHTML(node.code || unitId)}</span>
                </div>
                <div class="property-row">
                    <span class="property-label">GSTIN</span>
                    <span class="code-mono" style="color: var(--text-primary);">${escapeHTML(node.gstin || '-')}</span>
                </div>
                <div class="property-row">
                    <span class="property-label">Address</span>
                    <span style="color: var(--text-secondary); text-align: right; max-width: 260px;">${escapeHTML(node.address || '-')}</span>
                </div>
            </div>
        `,
        `<button type="button" class="btn btn-secondary" onclick="window.closeSlideDrawer()">Close</button>`
    );
};

window.toggleFleetFeatureFlag = async (flagId, isEnabled) => {
    try {
        const res = await fetch(`/api/business/feature-flags/${encodeURIComponent(flagId)}`, {
            method: 'PATCH',
            headers: authHeaders(true),
            body: JSON.stringify({ is_enabled: isEnabled })
        });
        const data = await res.json();
        if (res.ok && data.status === 'success') {
            const flags = window.fleetFeatureFlags || [];
            const target = flags.find(f => String(f.id) === String(flagId));
            if (target) target.is_enabled = isEnabled;
            showToast(`Feature flag ${isEnabled ? 'enabled' : 'disabled'}`, 'success');
            if (window.renderTabContentDOM) window.renderTabContentDOM();
        } else {
            showToast(data.detail || 'Failed to update feature flag', 'error');
            await window.fetchBranchesFleetData(false);
        }
    } catch (e) {
        showToast('Network error updating feature flag', 'error');
        await window.fetchBranchesFleetData(false);
    }
};

window.openFeatureFlagsDrawer = async () => {
    if (!window.fleetFeatureFlags) {
        await window.fetchBranchesFleetData(false);
    }
    const flags = window.fleetFeatureFlags || [];
    const bodyHTML = flags.length === 0
        ? renderEmptyState('No feature flags available', 'No rollout flags have been registered in public.feature_flags.')
        : `
            <div style="display: flex; flex-direction: column; gap: 12px;">
                ${flags.map(flag => {
                    const safeId = escapeHTML(flag.id);
                    const enabled = Boolean(flag.is_enabled);
                    return `
                        <div style="padding: 14px; border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--bg-surface-secondary); display: flex; justify-content: space-between; align-items: flex-start; gap: 14px;">
                            <div style="min-width: 0;">
                                <div style="font-weight: 700; font-size: 13.5px; color: var(--text-primary);">${escapeHTML(flag.display_name || flag.flag_key)}</div>
                                <div class="code-mono" style="font-size: 11px; color: var(--accent); margin-top: 2px;">${escapeHTML(flag.flag_key)}</div>
                                ${flag.description ? `<p style="font-size: 12px; color: var(--text-muted); margin-top: 6px; line-height: 1.45;">${escapeHTML(flag.description)}</p>` : ''}
                                <div style="margin-top: 8px; display: flex; gap: 6px; flex-wrap: wrap;">
                                    <span class="status-badge" style="font-size: 10.5px; background: var(--bg-surface); color: var(--text-secondary); border: 1px solid var(--border);">
                                        Strategy: ${escapeHTML(flag.rollout_strategy || 'global')}
                                    </span>
                                    ${flag.circuit_breaker_enabled ? '<span class="status-badge badge-warning" style="font-size: 10.5px;">Circuit Breaker</span>' : ''}
                                </div>
                            </div>
                            <label class="toggle-switch" style="margin-top: 4px;">
                                <input type="checkbox" ${enabled ? 'checked' : ''} onchange="window.toggleFleetFeatureFlag('${safeId}', this.checked)">
                                <span class="toggle-slider"></span>
                            </label>
                        </div>
                    `;
                }).join('')}
            </div>
        `;

    openSlideDrawer(
        'Fleet Feature Flags Matrix',
        'Toggle global and staged feature rollouts',
        bodyHTML,
        `<button type="button" class="btn btn-secondary" onclick="window.fetchBranchesFleetData(true)">Refresh</button>
         <button type="button" class="btn btn-primary" onclick="window.closeSlideDrawer()">Done</button>`
    );
};

// ==========================================
// BUSINESS GROUP MODAL & CRUD CONTROLLERS
// ==========================================
const ensureModalOverlay = () => {
    let modalEl = document.getElementById('business-modal');
    if (!modalEl) {
        modalEl = document.createElement('div');
        modalEl.id = 'business-modal';
        modalEl.className = 'modal-overlay';
        modalEl.onclick = (e) => {
            if (e.target === modalEl && window.closeModal) window.closeModal();
        };
        document.body.appendChild(modalEl);
    }
    return modalEl;
};

window.openGroupModal = (mode = 'add', groupIdOrData = null) => {
    const modalEl = ensureModalOverlay();
    const groups = getLiveGroups();
    const resolved = (typeof groupIdOrData === 'string')
        ? (groups.find(g => g.id === groupIdOrData || g.code === groupIdOrData) || {})
        : (groupIdOrData || {});
    const isEdit = mode === 'edit' && Boolean(resolved && resolved.id);
    const data = resolved;

    const isMgmt = Boolean(data.is_management || String(data.code || '').toUpperCase() === 'MGMT');
    const gType = String(data.group_type || (isMgmt ? 'MANAGEMENT' : 'DINE_IN_UNIT')).toUpperCase();

    modalEl.innerHTML = `
        <div class="modal-card" style="max-width: 560px;" onclick="event.stopPropagation()">
            <div class="modal-header">
                <h3>${isEdit ? 'Edit Business Group' : 'Add Business Group'}</h3>
                <button type="button" class="close-btn" onclick="window.closeModal()">&times;</button>
            </div>
            <div class="modal-body modal-body-scroll" style="padding: 24px;">
                <input type="hidden" id="group-id" value="${escapeHTML(data.id || '')}">
                <div style="display: grid; grid-template-columns: 1fr 160px; gap: 14px; margin-bottom: 14px;">
                    <div class="form-group">
                        <label class="form-label">Business Group Name * ${infoIcon('Full display name of the operating division or holding company.')}</label>
                        <input type="text" id="group-name" class="form-input" value="${escapeHTML(data.name || '')}" placeholder="">
                    </div>
                    <div class="form-group">
                        <label class="form-label">Group Code * ${infoIcon('Short unique uppercase code used for badges, filters, API scoping, and parent linking.')}</label>
                        <input type="text" id="group-code" class="form-input code-mono" style="text-transform: uppercase;" value="${escapeHTML(data.code || '')}" placeholder="" oninput="this.value = this.value.toUpperCase().replace(/\\s+/g, '')">
                    </div>
                </div>

                <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-bottom: 14px;">
                    <div class="form-group">
                        <label class="form-label">Short Display Name ${infoIcon('Compact label shown in narrow pills, dropdowns, and mobile views.')}</label>
                        <input type="text" id="group-short-name" class="form-input" value="${escapeHTML(data.short_name || '')}" placeholder="">
                    </div>
                    <div class="form-group">
                        <label class="form-label">Group Classification ${infoIcon('Operating format of this group (Dine-In Unit, Satellite Branch, Catering Unit, or Cafe).')}</label>
                        <select id="group-type" class="form-select">
                            <option value="DINE_IN_UNIT" ${gType === 'DINE_IN_UNIT' ? 'selected' : ''}>Dine-In Unit</option>
                            <option value="SATELLITE_BRANCH" ${gType === 'SATELLITE_BRANCH' ? 'selected' : ''}>Satellite Branch</option>
                            <option value="CATERING_UNIT" ${gType === 'CATERING_UNIT' ? 'selected' : ''}>Catering Unit</option>
                            <option value="CAFE" ${gType === 'CAFE' ? 'selected' : ''}>Cafe</option>
                            ${(isEdit && (isMgmt || gType === 'MANAGEMENT')) ? `<option value="MANAGEMENT" ${gType === 'MANAGEMENT' ? 'selected' : ''}>Management</option>` : ''}
                        </select>
                    </div>
                </div>

                <div class="form-group" style="margin-bottom: 14px;">
                    <label class="form-label">Legal Entity Name ${infoIcon('Registered legal company name printed on invoices and statutory reports.')}</label>
                    <input type="text" id="group-legal-entity" class="form-input" value="${escapeHTML(data.legal_entity || '')}" placeholder="">
                </div>

                <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-bottom: 14px;">
                    <div class="form-group">
                        <label class="form-label">Default Bill Prefix ${infoIcon('Starting characters automatically applied to invoice numbers for child locations.')}</label>
                        <input type="text" id="group-bill-prefix" class="form-input code-mono" style="text-transform: uppercase;" value="${escapeHTML(data.default_bill_prefix || '')}" placeholder="" oninput="this.value = this.value.toUpperCase()">
                    </div>
                    <div class="form-group">
                        <label class="form-label">Group GSTIN ${infoIcon('Shared 15-character GST registration number if all child locations bill under one GSTIN.')}</label>
                        <input type="text" id="group-gstin" class="form-input code-mono" value="${escapeHTML(data.gstin || '')}" placeholder="Optional">
                    </div>
                </div>

                <div class="form-group" style="margin-bottom: 14px;">
                    <label class="form-label">Trusted Network Subnets (CIDR) ${infoIcon('Comma-separated IPv4/IPv6 CIDRs representing this entity network. Users on an Endpoint Central asset inside this network unlock all branches with their assigned console toggles.')}</label>
                    <input type="text" id="group-network-cidrs" class="form-input code-mono" value="${escapeHTML(data.network_cidrs || '')}" placeholder="Optional">
                </div>

                <div style="background: var(--bg-surface-secondary); border: 1px solid var(--border); border-radius: var(--radius-sm); padding: 12px 14px; margin-bottom: 20px; display: flex; flex-direction: column; gap: 8px;">
                    <label style="display: flex; align-items: center; gap: 8px; font-size: 12.5px; color: var(--text-secondary); cursor: pointer;">
                        <input type="checkbox" id="group-is-management" ${isMgmt ? 'checked' : ''} style="accent-color: var(--accent);">
                        <span>Corporate Management / Holding Group (Never mapped as a physical POS Location)</span>
                    </label>
                    ${isEdit ? `
                        <label style="display: flex; align-items: center; gap: 8px; font-size: 12.5px; color: var(--text-secondary); cursor: pointer;">
                            <input type="checkbox" id="group-sync-children" style="accent-color: var(--accent);">
                            <span>Propagate Legal Entity &amp; Default Bill Prefix to linked child Locations</span>
                        </label>
                    ` : ''}
                </div>

                <div style="display: flex; justify-content: flex-end; gap: 10px;">
                    <button type="button" class="btn btn-secondary" onclick="window.closeModal()">Cancel</button>
                    <button type="button" class="btn btn-primary" onclick="window.saveBusinessGroup('${isEdit ? 'edit' : 'add'}')">
                        ${isEdit ? 'Review & Save Changes' : 'Create Business Group'}
                    </button>
                </div>
            </div>
        </div>
    `;
    modalEl.classList.add('open');
};

window.saveBusinessGroup = async (mode) => {
    const existingId = document.getElementById('group-id')?.value.trim();
    const name = document.getElementById('group-name')?.value.trim();
    const code = (document.getElementById('group-code')?.value || '').trim().toUpperCase().replace(/\s+/g, '');
    const shortName = document.getElementById('group-short-name')?.value.trim() || name;
    const groupType = document.getElementById('group-type')?.value || 'DINE_IN_UNIT';
    const legalEntity = document.getElementById('group-legal-entity')?.value.trim() || name;
    const defaultBillPrefix = (document.getElementById('group-bill-prefix')?.value || '').trim().toUpperCase();
    const gstin = document.getElementById('group-gstin')?.value.trim();
    const networkCidrs = document.getElementById('group-network-cidrs')?.value.trim() || null;
    const isManagement = Boolean(document.getElementById('group-is-management')?.checked || code === 'MGMT');
    const syncChildren = Boolean(document.getElementById('group-sync-children')?.checked);

    if (!name || !code) {
        showToast('Business Group Name and Group Code are required', 'error');
        return;
    }

    const payload = {
        name,
        code,
        short_name: shortName,
        legal_entity: legalEntity,
        default_bill_prefix: defaultBillPrefix,
        gstin: gstin || null,
        network_cidrs: networkCidrs,
        group_type: isManagement && mode === 'add' ? 'MANAGEMENT' : groupType,
        is_management: isManagement
    };

    if (mode === 'edit' && existingId) {
        payload.sync_children = syncChildren;
        window.openEditGovernanceModal({
            entityType: 'BUSINESS_GROUP',
            entityId: existingId,
            entityLabel: `${name} (${code})`,
            endpoint: `/api/business/groups/${encodeURIComponent(existingId)}`,
            payload
        });
        return;
    }

    payload.id = `GRP-${code}-${Date.now().toString().slice(-4)}`;
    showLoading('Creating Business Group...');
    try {
        const res = await fetch('/api/business/groups', {
            method: 'POST',
            headers: authHeaders(true),
            body: JSON.stringify(payload)
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            showToast(data.detail || 'Failed to create Business Group', 'error');
            return;
        }
        window.closeModal();
        showSuccessOverlay('Business Group created successfully');
        await window.fetchBranchesFleetData(false);
        if (window.fetchBusinessGroupsList) await window.fetchBusinessGroupsList(true);
    } catch (e) {
        showToast('Communication error creating Business Group', 'error');
    } finally {
        hideLoading();
        if (window.render) window.render();
    }
};

window.toggleGroupStatus = async (groupId, newActive) => {
    showLoading(`${newActive ? 'Activating' : 'Deactivating'} Business Group...`);
    try {
        const res = await fetch(`/api/business/groups/${encodeURIComponent(groupId)}/status`, {
            method: 'PUT',
            headers: authHeaders(true),
            body: JSON.stringify({ active: newActive })
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok) {
            showToast(`Business Group ${newActive ? 'activated' : 'deactivated'}`, 'success');
            await window.fetchBranchesFleetData(false);
            if (window.fetchBusinessGroupsList) await window.fetchBusinessGroupsList(true);
        } else {
            showToast(data.detail || 'Unable to update Business Group status', 'error');
        }
    } catch (e) {
        showToast('Communication error updating Business Group status', 'error');
    } finally {
        hideLoading();
        if (window.render) window.render();
    }
};

window.deleteBusinessGroup = async (groupId) => {
    const groups = getLiveGroups();
    const grp = groups.find(g => g.id === groupId);
    const activeLocs = getLiveUnits().filter(u => unitMatchesGroup(u, groupId));
    if (activeLocs.length > 0) {
        showToast(`Cannot delete "${grp?.name || groupId}": ${activeLocs.length} active location(s) are still linked to this group.`, 'error');
        return;
    }
    if (!confirm(`Delete Business Group "${grp?.name || groupId}"? It will be moved to Data Archive.`)) return;

    showLoading('Deleting Business Group...');
    try {
        const res = await fetch(`/api/business/groups/${encodeURIComponent(groupId)}`, {
            method: 'DELETE',
            headers: authHeaders()
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok) {
            showToast('Business Group deleted', 'success');
            if (window.branchesGroupFilter === groupId) window.branchesGroupFilter = 'ALL';
            await window.fetchBranchesFleetData(false);
            if (window.fetchBusinessGroupsList) await window.fetchBusinessGroupsList(true);
        } else {
            showToast(data.detail || 'Failed to delete Business Group', 'error');
        }
    } catch (e) {
        showToast('Communication error deleting Business Group', 'error');
    } finally {
        hideLoading();
        if (window.render) window.render();
    }
};

// ==========================================
// LOCATION MODAL, UNIT CODE VALIDATION & CRUD
// ==========================================
window.validateBranchUnitCode = (rawVal, currentId = '') => {
    const msgEl = document.getElementById('branch-unit-code-msg');
    const code = String(rawVal || '').trim().toUpperCase();

    // Auto-populate internal branch-id when adding a new location unless manually edited
    const idInput = document.getElementById('branch-id');
    if (idInput && !idInput.disabled && idInput.dataset.manualEdit !== '1') {
        idInput.value = code ? code.toLowerCase() : '';
    }

    if (!msgEl) return true;
    if (!code) {
        msgEl.textContent = 'Unit Code is required (e.g., U11, U12, UK01).';
        msgEl.style.color = 'var(--danger)';
        return false;
    }
    if (code === 'MGMT') {
        msgEl.textContent = 'MGMT is reserved for Nantha Ventures Management Group and cannot be a Location.';
        msgEl.style.color = 'var(--danger)';
        return false;
    }
    const duplicate = getLiveUnits().find(u =>
        String(u.code || '').trim().toUpperCase() === code && String(u.id || '') !== String(currentId || '')
    );
    if (duplicate) {
        msgEl.textContent = `Unit Code ${code} is already assigned to "${duplicate.name}".`;
        msgEl.style.color = 'var(--danger)';
        return false;
    }
    msgEl.textContent = `Valid unique Unit Code (${code}).`;
    msgEl.style.color = 'var(--success-text)';
    return true;
};

window.onBranchGroupChange = (groupId) => {
    const grp = getLiveGroups().find(g => g.id === groupId || g.code === groupId);
    if (!grp) return;
    const prefixEl = document.getElementById('branch-bill-prefix');
    const legalEl = document.getElementById('branch-legal-entity');
    if (prefixEl && grp.default_bill_prefix) {
        prefixEl.value = grp.default_bill_prefix;
    }
    if (legalEl && (grp.legal_entity || grp.name)) {
        legalEl.value = grp.legal_entity || grp.name;
    }
};

window.toggleBranchKudaguSection = (enabled) => {
    const on = Boolean(enabled);
    const topToggle = document.getElementById('branch-kudagu-toggle');
    const addonChk = document.getElementById('branch-addon-kudagu');
    const wrap = document.getElementById('branch-kudagu-code-wrap');
    const input = document.getElementById('branch-kudagu-code');
    const lbl = document.getElementById('branch-kudagu-toggle-lbl');
    if (topToggle && topToggle.checked !== on) topToggle.checked = on;
    if (addonChk && addonChk.checked !== on) addonChk.checked = on;
    if (wrap) wrap.style.display = on ? 'block' : 'none';
    if (input) {
        input.disabled = !on;
        if (!on) input.value = '';
    }
    if (lbl) lbl.textContent = on ? 'Enabled' : 'Off';
};

window.openBranchModal = (mode, branchData = null) => {
    const modalEl = ensureModalOverlay();
    const resolvedData = (typeof branchData === 'string')
        ? (getLiveUnits().find(u => u.id === branchData) || {})
        : (branchData || {});
    const isEdit = mode === 'edit' && Boolean(resolvedData && resolvedData.id);
    const data = resolvedData;

    const groups = getLiveGroups().filter(g => g.active !== false);
    const operatingGroups = groups.filter(g => !g.is_management && String(g.code || '').toUpperCase() !== 'MGMT');
    const selectableGroups = operatingGroups.length > 0 ? operatingGroups : groups;

    const dGroupId = data.group_id || data.groupId || data.org_code || data.orgCode || (selectableGroups[0]?.id || 'ORG_RESTAURANT');
    const matchedGroup = groups.find(g => g.id === dGroupId || g.code === dGroupId) || selectableGroups[0] || {};
    const dUnitCode = String(data.code || '').toUpperCase();
    const dBillPrefix = data.bill_prefix || data.billPrefix || matchedGroup.default_bill_prefix || 'SNR-';
    const dLegalEntity = data.legal_entity || data.legalEntity || matchedGroup.legal_entity || matchedGroup.name || '';
    const dLocationType = data.location_type || data.locationType || 'BRANCH';
    const dCatAddon = Boolean(data.has_catering_addon ?? data.hasCateringAddon ?? false);
    const dKudAddon = Boolean(data.has_kudagu_addon ?? data.hasKudaguAddon ?? false);
    const dKudagu = dKudAddon ? (data.kudagu_unit_code || data.kudaguUnitCode || '') : '';
    const dStart = data.operating_start_date || data.operatingStartDate || '2024-01-01';
    const dEnd = data.operating_end_date || data.operatingEndDate || '';

    modalEl.innerHTML = `
        <div class="modal-card" style="max-width: 620px;" onclick="event.stopPropagation()">
            <div class="modal-header">
                <h3>${isEdit ? 'Edit Business Location' : 'Add New Business Location'}</h3>
                <button type="button" class="close-btn" onclick="window.closeModal()">&times;</button>
            </div>
            <div class="modal-body modal-body-scroll" style="padding: 24px;">
                <div style="display: grid; grid-template-columns: 160px 1fr; gap: 14px; margin-bottom: 14px;">
                    <div class="form-group">
                        <label class="form-label">Unit Code * ${infoIcon('Short unique branch identifier used across bills, staff mapping, reports, and filters.')}</label>
                        <input type="text" id="branch-unit-code" class="form-input code-mono" style="text-transform: uppercase; font-weight: 700;" value="${escapeHTML(dUnitCode)}" placeholder="" oninput="this.value = this.value.toUpperCase().replace(/\\s+/g, ''); window.validateBranchUnitCode(this.value, '${escapeHTML(data.id || '')}')">
                    </div>
                    <div class="form-group">
                        <label class="form-label">Location Name * ${infoIcon('Human-readable branch name shown in dropdowns, receipts, and reports.')}</label>
                        <input type="text" id="branch-name" class="form-input" value="${escapeHTML(data.name || '')}" placeholder="">
                    </div>
                </div>

                <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-bottom: 14px;">
                    <div class="form-group">
                        <label class="form-label">Parent Business Group * ${infoIcon('The Business Group this physical branch belongs under.')}</label>
                        <select id="branch-group-id" class="form-select" onchange="window.onBranchGroupChange(this.value)">
                            ${selectableGroups.map(g => `
                                <option value="${escapeHTML(g.id)}" ${dGroupId === g.id || dGroupId === g.code ? 'selected' : ''}>
                                    ${escapeHTML(g.name)}${g.code ? ` (${escapeHTML(g.code)})` : ''}${g.default_bill_prefix ? ` · ${escapeHTML(g.default_bill_prefix)}` : ''}
                                </option>
                            `).join('')}
                        </select>
                    </div>
                    <div class="form-group">
                        <label class="form-label">Internal Unit ID * ${infoIcon('Permanent lowercase database key linked to orders, staff, and audit logs.')}</label>
                        <input type="text" id="branch-id" class="form-input code-mono" value="${escapeHTML(data.id || '')}" placeholder="" ${isEdit ? 'disabled' : ''} oninput="this.dataset.manualEdit='1'">
                    </div>
                </div>

                <div style="display: grid; grid-template-columns: 140px 1fr 160px; gap: 14px; margin-bottom: 14px;">
                    <div class="form-group">
                        <label class="form-label">Bill Prefix * ${infoIcon('Invoice numbering prefix specifically for this branch (overrides group default).')}</label>
                        <input type="text" id="branch-bill-prefix" class="form-input code-mono" style="text-transform: uppercase;" value="${escapeHTML(dBillPrefix)}" placeholder="SNR-" oninput="this.value = this.value.toUpperCase()">
                    </div>
                    <div class="form-group">
                        <label class="form-label">Legal Entity ${infoIcon('Legal entity printed on bills issued from this branch.')}</label>
                        <input type="text" id="branch-legal-entity" class="form-input" value="${escapeHTML(dLegalEntity)}" placeholder="Auto-filled from group">
                    </div>
                    <div class="form-group">
                        <label class="form-label">Location Type ${infoIcon('Operational role of the site (branch, kitchen, counter, etc.).')}</label>
                        <select id="branch-location-type" class="form-select">
                            <option value="BRANCH" ${dLocationType === 'BRANCH' ? 'selected' : ''}>Branch</option>
                            <option value="OUTLET" ${dLocationType === 'OUTLET' ? 'selected' : ''}>Outlet</option>
                            <option value="KIOSK" ${dLocationType === 'KIOSK' ? 'selected' : ''}>Kiosk</option>
                            <option value="KITCHEN" ${dLocationType === 'KITCHEN' ? 'selected' : ''}>Central Kitchen</option>
                            <option value="WAREHOUSE" ${dLocationType === 'WAREHOUSE' ? 'selected' : ''}>Warehouse</option>
                        </select>
                    </div>
                </div>

                <div class="form-group" style="margin-bottom: 14px;">
                    <label class="form-label">Trusted Network Subnets (CIDR) ${infoIcon('Comma-separated IPv4/IPv6 CIDRs for this branch LAN/VPN/WAN. Users on an Endpoint Central asset inside this network unlock all branches with their assigned console toggles.')}</label>
                    <input type="text" id="branch-network-cidrs" class="form-input code-mono" value="${escapeHTML(data.network_cidrs || '')}" placeholder="Optional">
                </div>

                <div style="background: var(--bg-surface-secondary); border: 1px solid var(--border); border-radius: var(--radius-sm); padding: 12px 14px; margin-bottom: 14px;">
                    <div style="display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: ${dKudAddon ? '10px' : '8px'};">
                        <div style="display: inline-flex; align-items: center; font-size: 12px; font-weight: 700; color: var(--text-primary);">
                            Co-Located Kudagu Mapping &amp; Date Track ${infoIcon('Turn off if this branch does not have a co-located Kudagu coffee counter.')}
                        </div>
                        <label style="display: inline-flex; align-items: center; gap: 8px; cursor: pointer; font-size: 11.5px; color: var(--text-secondary);">
                            <span id="branch-kudagu-toggle-lbl">${dKudAddon ? 'Enabled' : 'Off'}</span>
                            <span class="int-switch">
                                <input type="checkbox" id="branch-kudagu-toggle" ${dKudAddon ? 'checked' : ''} onchange="window.toggleBranchKudaguSection(this.checked)">
                                <span class="int-switch-slider"></span>
                            </span>
                        </label>
                    </div>
                    <div id="branch-kudagu-code-wrap" class="form-group" style="margin-bottom: 10px; display: ${dKudAddon ? 'block' : 'none'};">
                        <label class="form-label" style="font-size: 11.5px; font-weight: 600;">Mapped Kudagu Sub-Unit Code * ${infoIcon('Sub-unit code linking a co-located Kudagu coffee counter at this branch.')}</label>
                        <input type="text" id="branch-kudagu-code" class="form-input code-mono" value="${escapeHTML(dKudagu)}" placeholder="" ${dKudAddon ? '' : 'disabled'}>
                    </div>
                    <div style="display: grid; grid-template-columns: ${isEdit ? '1fr 1fr' : '1fr'}; gap: 10px;">
                        <div class="form-group" style="margin-bottom: 0;">
                            <label class="form-label" style="font-size: 11px;">Operating Start Date * ${infoIcon('Date this branch began live operations for reporting cutoffs.')}</label>
                            <input type="date" id="branch-date-start" class="form-input" value="${escapeHTML(dStart)}">
                        </div>
                        ${isEdit ? `
                            <div class="form-group" style="margin-bottom: 0;">
                                <label class="form-label" style="font-size: 11px;">Operating End Date ${infoIcon('Optional closure date; leave empty while the branch remains active.')}</label>
                                <input type="date" id="branch-date-end" class="form-input" value="${escapeHTML(dEnd)}">
                            </div>
                        ` : ''}
                    </div>
                </div>

                <div style="background: var(--bg-surface-secondary); border: 1px solid var(--border); border-radius: var(--radius-sm); padding: 12px 14px; margin-bottom: 14px;">
                    <div style="font-size: 12px; font-weight: 700; color: var(--text-primary); margin-bottom: 6px;">Add-On Services &amp; Dual-Docket Integration</div>
                    <div style="display: flex; flex-direction: column; gap: 8px; color: var(--text-secondary);">
                        <label style="display: flex; align-items: center; gap: 8px; font-size: 12.5px; cursor: pointer;">
                            <input type="checkbox" id="branch-addon-catering" ${dCatAddon ? 'checked' : ''} style="accent-color: var(--accent);">
                            <span>Enable Catering Services Add-On (Outdoor Event Contracts billed under SNC-)</span>
                        </label>
                        <label style="display: flex; align-items: center; gap: 8px; font-size: 12.5px; cursor: pointer;">
                            <input type="checkbox" id="branch-addon-kudagu" ${dKudAddon ? 'checked' : ''} style="accent-color: var(--accent);" onchange="window.toggleBranchKudaguSection(this.checked)">
                            <span>Enable Kudagu Coffee Split Billing Add-On (Tea/Coffee/Snacks billed under KDU-)</span>
                        </label>
                    </div>
                </div>

                <div class="form-group" style="margin-bottom: 14px;">
                    <label class="form-label">Full Street Address ${infoIcon('Complete physical address printed on invoices and delivery documents.')}</label>
                    <textarea id="branch-address" class="form-input" rows="2" placeholder="Full postal address">${escapeHTML(data.address || '')}</textarea>
                </div>

                <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-bottom: 14px;">
                    <div class="form-group">
                        <label class="form-label">GSTIN Number ${infoIcon('Branch-specific 15-character GST tax registration number.')}</label>
                        <input type="text" id="branch-gstin" class="form-input code-mono" value="${escapeHTML(data.gstin || '')}" placeholder="">
                    </div>
                    <div class="form-group">
                        <label class="form-label">FSSAI License No ${infoIcon('14-digit food safety license number printed on customer receipts.')}</label>
                        <input type="text" id="branch-fssai" class="form-input code-mono" value="${escapeHTML(data.fssai || '')}" placeholder="14-digit FSSAI number">
                    </div>
                </div>

                <div style="display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 14px; margin-bottom: 24px;">
                    <div class="form-group">
                        <label class="form-label">Phone Contact ${infoIcon('Primary branch contact number displayed on bills and alerts.')}</label>
                        <input type="text" id="branch-phone" class="form-input" value="${escapeHTML(data.phone || '')}" placeholder="Contact phone">
                    </div>
                    <div class="form-group">
                        <label class="form-label">Table Count ${infoIcon('Number of dine-in tables configured for POS floor management.')}</label>
                        <input type="number" id="branch-tables" class="form-input" value="${escapeHTML(data.tableCount || data.table_count || 12)}">
                    </div>
                    <div class="form-group">
                        <label class="form-label">Geofence (Meters) ${infoIcon('Allowed GPS radius for staff attendance punches at this branch.')}</label>
                        <input type="number" id="branch-geofence" class="form-input" value="${escapeHTML(data.geofenceRadius || data.geofence_radius || 150)}">
                    </div>
                </div>

                <div style="display: flex; justify-content: flex-end; gap: 10px;">
                    <button type="button" class="btn btn-secondary" onclick="window.closeModal()">Cancel</button>
                    <button type="button" class="btn btn-primary" onclick="window.saveBranch('${isEdit ? 'edit' : 'add'}')">
                        ${isEdit ? 'Review & Save Changes' : 'Save Location'}
                    </button>
                </div>
            </div>
        </div>
    `;
    modalEl.classList.add('open');
};

window.saveBranch = async (mode) => {
    const id = document.getElementById('branch-id')?.value.trim();
    const unitCode = (document.getElementById('branch-unit-code')?.value || '').trim().toUpperCase().replace(/\s+/g, '');
    const name = document.getElementById('branch-name')?.value.trim();
    const address = document.getElementById('branch-address')?.value.trim();
    const gstin = document.getElementById('branch-gstin')?.value.trim();
    const fssai = document.getElementById('branch-fssai')?.value.trim();
    const phone = document.getElementById('branch-phone')?.value.trim();
    const tableCount = parseInt(document.getElementById('branch-tables')?.value || 12, 10);
    const geofenceRadius = parseInt(document.getElementById('branch-geofence')?.value || 150, 10);

    if (!unitCode || !name || !id) {
        showToast('Unit Code, Location ID, and Location Name are required', 'error');
        return;
    }
    if (unitCode === 'MGMT' || id.toLowerCase() === 'mgmt') {
        showToast('MGMT is a Business Group (Nantha Ventures), not a physical Location.', 'error');
        return;
    }

    const groupId = document.getElementById('branch-group-id')?.value || 'ORG_RESTAURANT';
    const selectedGroup = getLiveGroups().find(g => g.id === groupId || g.code === groupId);
    const billPrefix = (document.getElementById('branch-bill-prefix')?.value || selectedGroup?.default_bill_prefix || 'SNR-').trim().toUpperCase();
    const legalEntity = (document.getElementById('branch-legal-entity')?.value || selectedGroup?.legal_entity || selectedGroup?.name || 'Sri Nathi Restaurant').trim();
    const divisionName = selectedGroup?.name || legalEntity;
    const locationType = document.getElementById('branch-location-type')?.value || 'BRANCH';
    const hasCateringAddon = Boolean(document.getElementById('branch-addon-catering')?.checked);
    const hasKudaguAddon = Boolean(document.getElementById('branch-kudagu-toggle')?.checked ?? document.getElementById('branch-addon-kudagu')?.checked);
    const kudaguUnitCode = hasKudaguAddon ? (document.getElementById('branch-kudagu-code')?.value.trim() || null) : null;
    if (hasKudaguAddon && !kudaguUnitCode) {
        showToast('Enter a Mapped Kudagu Sub-Unit Code or turn off the Kudagu toggle.', 'error');
        return;
    }
    const operatingStartDate = document.getElementById('branch-date-start')?.value || '2024-01-01';
    const operatingEndDate = document.getElementById('branch-date-end')?.value || null;
    const networkCidrs = document.getElementById('branch-network-cidrs')?.value.trim() || null;

    const payload = {
        id,
        code: unitCode,
        name,
        address,
        gstin,
        fssai,
        phone,
        table_count: tableCount,
        geofence_radius: geofenceRadius,
        group_id: selectedGroup?.id || groupId,
        org_code: selectedGroup?.id || groupId,
        division_name: divisionName,
        legal_entity: legalEntity,
        bill_prefix: billPrefix,
        location_type: locationType,
        has_catering_addon: hasCateringAddon,
        has_kudagu_addon: hasKudaguAddon,
        kudagu_unit_code: kudaguUnitCode,
        operating_start_date: operatingStartDate,
        operating_end_date: operatingEndDate,
        network_cidrs: networkCidrs
    };

    if (mode === 'edit') {
        window.openEditGovernanceModal({
            entityType: 'LOCATION',
            entityId: id,
            entityLabel: `${unitCode} · ${name}`,
            endpoint: `/api/business/units/${encodeURIComponent(id)}`,
            payload
        });
        return;
    }

    payload.active = true;
    payload.status = 'ACTIVE';

    showLoading('Creating Location & Unit Code...');
    try {
        const res = await fetch('/api/business/units', {
            method: 'POST',
            headers: authHeaders(true),
            body: JSON.stringify(payload)
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            showToast(data.detail || 'Failed to save Location', 'error');
            return;
        }
        const db = getDB();
        db.units = db.units || [];
        const idx = db.units.findIndex(u => u.id === id);
        if (idx >= 0) db.units[idx] = { ...db.units[idx], ...payload };
        else db.units.push(payload);

        window.closeModal();
        showSuccessOverlay('Business Location created successfully');
        await window.fetchBranchesFleetData(false);
    } catch (e) {
        showToast('Failed to save business location', 'error');
    } finally {
        hideLoading();
        if (window.render) window.render();
    }
};

// ==========================================
// EDIT GOVERNANCE WORKFLOW (CORRECTION VS UPDATE + WEF POP-UP)
// ==========================================
window.openEditGovernanceModal = ({ entityType, entityId, entityLabel, endpoint, payload }) => {
    window._pendingGovernanceEdit = { entityType, entityId, entityLabel, endpoint, payload, changeMode: 'CORRECTION' };

    let govModal = document.getElementById('governance-modal');
    if (!govModal) {
        govModal = document.createElement('div');
        govModal.id = 'governance-modal';
        govModal.className = 'modal-overlay';
        govModal.style.zIndex = '10020';
        govModal.onclick = (e) => {
            if (e.target === govModal) window.closeGovernanceModal();
        };
        document.body.appendChild(govModal);
    }

    const todayStr = getTodayISO();
    const icons = getIcons();

    govModal.innerHTML = `
        <div class="modal-card" style="max-width: 520px;" onclick="event.stopPropagation()">
            <div class="modal-header">
                <div>
                    <h3 style="margin: 0;">Confirm Edit Governance</h3>
                    <div style="font-size: 12px; color: var(--text-muted); margin-top: 2px;">${escapeHTML(entityLabel)}</div>
                </div>
                <button type="button" class="close-btn" onclick="window.closeGovernanceModal()">&times;</button>
            </div>
            <div class="modal-body" style="padding: 22px 24px;">
                <p style="font-size: 13px; color: var(--text-secondary); margin: 0 0 14px 0; line-height: 1.5;">
                    How should this change be recorded in the enterprise change ledger?
                </p>

                <div class="gov-choice-grid">
                    <button type="button" id="gov-choice-correction" class="gov-choice-card selected" onclick="window.selectGovernanceMode('CORRECTION')">
                        <div class="gov-choice-title">
                            ${icons.edit}
                            <span>Correction</span>
                        </div>
                    </button>

                    <button type="button" id="gov-choice-update" class="gov-choice-card" onclick="window.selectGovernanceMode('UPDATE')">
                        <div class="gov-choice-title">
                            ${icons.shield}
                            <span>Update (WEF)</span>
                        </div>
                    </button>
                </div>

                <!-- WEF Date Pop-Up Section (revealed when Update is chosen) -->
                <div id="gov-wef-popup-panel" class="gov-wef-panel" style="display: none;">
                    <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 10px;">
                        <span style="font-size: 12.5px; font-weight: 700; color: var(--text-primary);">Effective Date (WEF Date) *</span>
                        <span class="status-badge badge-warning" style="font-size: 10.5px;">With Effect From</span>
                    </div>
                    <div style="display: flex; gap: 8px; align-items: center; margin-bottom: 8px;">
                        <input type="date" id="gov-wef-date" class="form-input" value="${todayStr}" onchange="window.updateGovernanceWefHint()">
                        <button type="button" class="btn btn-sm btn-secondary" onclick="document.getElementById('gov-wef-date').value='${todayStr}'; window.updateGovernanceWefHint();">Today</button>
                    </div>
                    <div id="gov-wef-hint" style="font-size: 11.5px; color: var(--text-muted); line-height: 1.45;">
                        Effective today or earlier: applies immediately and records Before &rarr; After audit diff. Future dates queue as <strong>Pending WEF</strong>.
                    </div>
                </div>

                <div class="form-group" style="margin-bottom: 20px;">
                    <label class="form-label">Change Note / Reason (Optional) ${infoIcon('Audit justification saved alongside this edit in the change history log.')}</label>
                    <input type="text" id="gov-reason" class="form-input" placeholder="">
                </div>

                <div style="display: flex; justify-content: flex-end; gap: 10px; border-top: 1px solid var(--border-light); padding-top: 16px;">
                    <button type="button" class="btn btn-secondary" onclick="window.closeGovernanceModal()">Back to Editor</button>
                    <button type="button" id="gov-confirm-btn" class="btn btn-primary" onclick="window.confirmGovernanceSubmit()">
                        Confirm Correction
                    </button>
                </div>
            </div>
        </div>
    `;

    govModal.classList.add('open');
};

window.closeGovernanceModal = () => {
    const govModal = document.getElementById('governance-modal');
    if (govModal) govModal.classList.remove('open');
};

window.selectGovernanceMode = (mode) => {
    if (!window._pendingGovernanceEdit) return;
    window._pendingGovernanceEdit.changeMode = mode;

    const corrCard = document.getElementById('gov-choice-correction');
    const updCard = document.getElementById('gov-choice-update');
    const wefPanel = document.getElementById('gov-wef-popup-panel');

    if (corrCard) corrCard.classList.toggle('selected', mode === 'CORRECTION');
    if (updCard) updCard.classList.toggle('selected', mode === 'UPDATE');
    if (wefPanel) wefPanel.style.display = mode === 'UPDATE' ? 'block' : 'none';

    window.updateGovernanceWefHint();
};

window.updateGovernanceWefHint = () => {
    const state = window._pendingGovernanceEdit;
    const btn = document.getElementById('gov-confirm-btn');
    const wefInput = document.getElementById('gov-wef-date');
    const hint = document.getElementById('gov-wef-hint');
    if (!state || !btn) return;

    if (state.changeMode === 'CORRECTION') {
        btn.textContent = 'Confirm Correction';
        return;
    }

    const wefVal = wefInput?.value || getTodayISO();
    const todayStr = getTodayISO();
    btn.textContent = `Confirm Update (WEF ${wefVal})`;
    if (hint) {
        if (wefVal > todayStr) {
            hint.innerHTML = `<span style="color: var(--warning-text); font-weight: 600;">Future Effective Date (${escapeHTML(wefVal)}):</span> Live record stays active today and queues a <strong>Pending Update · WEF</strong> badge until ${escapeHTML(formatShortDate(wefVal))}.`;
        } else {
            hint.innerHTML = `Effective on <strong>${escapeHTML(formatShortDate(wefVal))}</strong>: Applies immediately and writes a Before &rarr; After snapshot to Change History.`;
        }
    }
};

window.confirmGovernanceSubmit = async () => {
    const pending = window._pendingGovernanceEdit;
    if (!pending) return;

    const changeMode = pending.changeMode || 'CORRECTION';
    const wefDate = changeMode === 'UPDATE' ? (document.getElementById('gov-wef-date')?.value || '') : null;
    const reason = document.getElementById('gov-reason')?.value.trim() || null;

    if (changeMode === 'UPDATE' && !wefDate) {
        showToast('Please select a WEF Date (With Effect From) for an Update.', 'error');
        return;
    }

    const requestBody = {
        ...pending.payload,
        change_mode: changeMode,
        wef_date: wefDate,
        reason
    };

    showLoading(changeMode === 'UPDATE' ? `Applying Update (WEF ${wefDate})...` : 'Applying Correction...');
    try {
        const res = await fetch(pending.endpoint, {
            method: 'PUT',
            headers: authHeaders(true),
            body: JSON.stringify(requestBody)
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            showToast(data.detail || 'Failed to save changes', 'error');
            return;
        }

        window.closeGovernanceModal();
        window.closeModal();
        window._pendingGovernanceEdit = null;

        if (data.scheduled) {
            showToast(`Update scheduled for WEF ${formatShortDate(wefDate)}`, 'success');
        } else {
            showSuccessOverlay(changeMode === 'UPDATE' ? `Updated (WEF ${wefDate})` : 'Correction saved');
        }

        await window.fetchBranchesFleetData(false);
        if (window.fetchBusinessGroupsList) await window.fetchBusinessGroupsList(true);
    } catch (e) {
        showToast('Communication error saving governed update', 'error');
    } finally {
        hideLoading();
        if (window.render) window.render();
    }
};

// ==========================================
// HISTORY TIMELINE DRAWER
// ==========================================
window.openEntityHistoryDrawer = async (entityType, entityId, entityTitle) => {
    const endpoint = entityType === 'BUSINESS_GROUP'
        ? `/api/business/groups/${encodeURIComponent(entityId)}/history`
        : `/api/business/units/${encodeURIComponent(entityId)}/history`;

    openSlideDrawer(
        `Change History · ${entityTitle || entityId}`,
        entityType === 'BUSINESS_GROUP' ? 'Business Group Governance Timeline' : 'Location & Unit Code Governance Timeline',
        `<div style="padding: 28px; text-align: center; color: var(--text-muted); font-size: 13px;">Loading change history...</div>`,
        `<button type="button" class="btn btn-secondary" onclick="window.closeSlideDrawer()">Close</button>`
    );

    try {
        const res = await fetch(endpoint, { headers: authHeaders() });
        const json = await res.json().catch(() => ({}));
        const entries = Array.isArray(json.data) ? json.data : (Array.isArray(json.history) ? json.history : (Array.isArray(json) ? json : []));

        if (!res.ok) {
            openSlideDrawer(
                `Change History · ${entityTitle || entityId}`,
                'Unable to load history',
                renderEmptyState('History unavailable', json.detail || 'Could not retrieve change history from the server.'),
                `<button type="button" class="btn btn-secondary" onclick="window.closeSlideDrawer()">Close</button>`
            );
            return;
        }

        const bodyHTML = entries.length === 0
            ? renderEmptyState('No change history recorded yet', 'Corrections and effective-dated (WEF) updates will appear here with Before -> After diffs.')
            : `
                <div class="timeline-diff">
                    ${entries.map(entry => {
                        const mode = String(entry.change_mode || 'CORRECTION').toUpperCase();
                        const isUpdate = mode === 'UPDATE';
                        const wefLabel = entry.wef_date ? ` · WEF ${formatShortDate(entry.wef_date)}` : '';
                        const isApplied = entry.applied !== false;
                        const prev = entry.previous_data || {};
                        const next = entry.new_data || {};
                        const allKeys = [...new Set([...Object.keys(prev), ...Object.keys(next)])]
                            .filter(k => !['updated_at', 'created_at', 'deleted_at'].includes(k));
                        const changedKeys = allKeys.filter(k => JSON.stringify(prev[k] ?? null) !== JSON.stringify(next[k] ?? null));

                        return `
                            <div class="timeline-diff-item">
                                <span class="timeline-diff-dot" style="background: ${isUpdate ? 'var(--accent)' : 'var(--text-muted)'};"></span>
                                <div class="timeline-diff-meta">
                                    <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
                                        <span class="status-badge ${isUpdate ? 'badge-warning' : ''}" style="font-size: 10.5px; padding: 1px 7px; ${!isUpdate ? 'background: var(--bg-surface); color: var(--text-secondary); border: 1px solid var(--border);' : ''}">
                                            ${escapeHTML(mode)}${escapeHTML(wefLabel)}
                                        </span>
                                        <span class="status-badge ${isApplied ? 'badge-active' : 'badge-warning'}" style="font-size: 10px; padding: 1px 6px;">
                                            ${isApplied ? 'Applied' : 'Pending WEF'}
                                        </span>
                                    </div>
                                    <span class="tabular-nums">${escapeHTML(formatDateTime(entry.changed_at))}</span>
                                </div>
                                <div style="font-size: 12px; color: var(--text-secondary); margin-bottom: 6px;">
                                    Actor: <strong style="color: var(--text-primary);">${escapeHTML(entry.changed_by || 'System')}</strong>
                                    ${entry.reason ? ` &middot; <span>${escapeHTML(entry.reason)}</span>` : ''}
                                </div>
                                ${changedKeys.length === 0 ? `
                                    <div style="font-size: 11.5px; color: var(--text-muted); font-style: italic;">Initial creation or metadata snapshot</div>
                                ` : changedKeys.map(k => `
                                    <div class="diff-pill-row">
                                        <span class="code-mono" style="font-size: 11px; color: var(--text-muted); min-width: 90px;">${escapeHTML(k)}</span>
                                        <span class="diff-pill-old">${escapeHTML(prev[k] === undefined || prev[k] === null || prev[k] === '' ? 'empty' : (typeof prev[k] === 'object' ? JSON.stringify(prev[k]) : String(prev[k])))}</span>
                                        <span class="diff-arrow">&rarr;</span>
                                        <span class="diff-pill-new">${escapeHTML(next[k] === undefined || next[k] === null || next[k] === '' ? 'empty' : (typeof next[k] === 'object' ? JSON.stringify(next[k]) : String(next[k])))}</span>
                                    </div>
                                `).join('')}
                            </div>
                        `;
                    }).join('')}
                </div>
            `;

        openSlideDrawer(
            `Change History · ${entityTitle || entityId}`,
            `${entries.length} recorded governance event(s)`,
            bodyHTML,
            `<button type="button" class="btn btn-secondary" onclick="window.closeSlideDrawer()">Close</button>`
        );
    } catch (e) {
        openSlideDrawer(
            `Change History · ${entityTitle || entityId}`,
            'Network error',
            renderEmptyState('Unable to load history', 'Network error communicating with backend.'),
            `<button type="button" class="btn btn-secondary" onclick="window.closeSlideDrawer()">Close</button>`
        );
    }
};

// ==========================================
// LOCATION STATUS & DATE TRACK CONTROLLERS
// ==========================================
window.deleteBranch = async (branchId) => {
    const unit = getLiveUnits().find(u => u.id === branchId);
    const label = unit
        ? (window.formatLocationLabel ? window.formatLocationLabel(unit) : `${unit.code ? `${String(unit.code).toUpperCase()} · ` : ''}${unit.name || unit.id}`)
        : branchId;
    const staffCnt = Number(unit?.staff_count || 0);
    if (staffCnt > 0) {
        showToast(`Cannot delete "${label}": ${staffCnt} active staff member(s) are still assigned to this location.`, 'error');
        return;
    }
    if (!confirm(`Delete Location "${label}"? It will be moved to Data Archive.`)) return;

    showLoading('Deleting location...');
    try {
        const res = await fetch(`/api/business/units/${encodeURIComponent(branchId)}`, {
            method: 'DELETE',
            headers: authHeaders()
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok) {
            const db = getDB();
            if (Array.isArray(db.units)) {
                db.units = db.units.filter(u => u.id !== branchId);
            }
            if (Array.isArray(window.branchesList)) {
                window.branchesList = window.branchesList.filter(u => u.id !== branchId);
            }
            showToast(`Location "${label}" deleted and archived`, 'success');
            await window.fetchBranchesFleetData(false);
        } else {
            showToast(data.detail || 'Failed to delete location', 'error');
        }
    } catch (e) {
        showToast('Communication error deleting location', 'error');
    } finally {
        hideLoading();
        if (window.render) window.render();
    }
};

window.toggleBranchStatus = async (branchId, newStatus) => {
    showLoading('Updating location operating status...');
    try {
        const res = await fetch(`/api/business/units/${encodeURIComponent(branchId)}/status`, {
            method: 'PUT',
            headers: authHeaders(true),
            body: JSON.stringify({ active: newStatus })
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok) {
            const db = getDB();
            const unit = (db.units || []).find(u => u.id === branchId);
            if (unit) {
                unit.active = newStatus;
                unit.status = newStatus ? 'ACTIVE' : 'INACTIVE';
            }
            showToast(`Location ${newStatus ? 'activated' : 'deactivated'} successfully`, 'success');
            await window.fetchBranchesFleetData(false);
        } else {
            showToast(data.detail || 'Failed to update status', 'error');
        }
    } catch (e) {
        showToast('Failed to update status', 'error');
    } finally {
        hideLoading();
        if (window.render) window.render();
    }
};

window.openDateTrackModal = (unitId) => {
    const unit = getLiveUnits().find(u => u.id === unitId);
    if (!unit) return;

    const modalEl = ensureModalOverlay();
    const todayStr = getTodayISO();

    modalEl.innerHTML = `
        <div class="modal-card" style="max-width: 440px;" onclick="event.stopPropagation()">
            <div class="modal-header">
                <h3>Date Track Control &middot; ${escapeHTML(formatUnitDisplayName(unit))}</h3>
                <button type="button" class="close-btn" onclick="window.closeModal()">&times;</button>
            </div>
            <div class="modal-body" style="padding: 24px;">
                <p style="font-size: 12.5px; color: var(--text-secondary); margin: 0 0 16px 0; line-height: 1.5;">
                    Configure the commercial start and end date tracking window for this unit and its co-located Kudagu sub-entity (${escapeHTML(unit.kudagu_unit_code || unit.kudaguUnitCode || 'KDU-01')}).
                </p>

                <div class="form-group" style="margin-bottom: 14px;">
                    <label class="form-label" style="font-weight: 600;">Operating Start Date * ${infoIcon('Date this branch began live operations for reporting cutoffs.')}</label>
                    <div style="display: flex; gap: 8px;">
                        <input type="date" id="track-date-start" class="form-input" value="${escapeHTML(unit.operating_start_date || unit.operatingStartDate || '2024-01-01')}" style="flex: 1;">
                        <button type="button" class="btn btn-sm btn-secondary" onclick="document.getElementById('track-date-start').value='${todayStr}'">Set Today</button>
                    </div>
                </div>

                <div class="form-group" style="margin-bottom: 18px;">
                    <label class="form-label" style="font-weight: 600;">Operating End Date (Leave empty if Active) ${infoIcon('Optional closure date; leave empty while the branch remains active.')}</label>
                    <div style="display: flex; gap: 8px;">
                        <input type="date" id="track-date-end" class="form-input" value="${escapeHTML(unit.operating_end_date || unit.operatingEndDate || '')}" style="flex: 1;">
                        <button type="button" class="btn btn-sm btn-secondary" onclick="document.getElementById('track-date-end').value='${todayStr}'">End Today</button>
                        <button type="button" class="btn btn-sm btn-secondary" onclick="document.getElementById('track-date-end').value=''">Clear</button>
                    </div>
                </div>

                <div style="display: flex; justify-content: flex-end; gap: 10px; border-top: 1px solid var(--border-light); padding-top: 16px;">
                    <button type="button" class="btn btn-secondary" onclick="window.closeModal()">Cancel</button>
                    <button type="button" class="btn btn-primary" onclick="window.saveDateTrack('${escapeHTML(unit.id)}')">Review &amp; Save Date Track</button>
                </div>
            </div>
        </div>
    `;
    modalEl.classList.add('open');
};

window.saveDateTrack = async (unitId) => {
    const startVal = document.getElementById('track-date-start')?.value || '2024-01-01';
    const endVal = document.getElementById('track-date-end')?.value || null;
    const unit = getLiveUnits().find(u => u.id === unitId);
    if (!unit) return;

    window.openEditGovernanceModal({
        entityType: 'LOCATION',
        entityId: unitId,
        entityLabel: `Date Track · ${formatUnitDisplayName(unit)}`,
        endpoint: `/api/business/units/${encodeURIComponent(unitId)}`,
        payload: {
            operating_start_date: startVal,
            operating_end_date: endVal
        }
    });
};
