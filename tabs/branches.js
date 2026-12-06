import { getDB, saveDB, SecureAPIConnector } from '/shared/db.js?v=14';
import {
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
} from '../utils.js';

const getToken = () =>
    localStorage.getItem('sri_nathi_token') || localStorage.getItem('sri_nathi_jwt_token') || '';

const authHeaders = (withJson = false) => {
    const token = getToken();
    const h = {};
    if (withJson) h['Content-Type'] = 'application/json';
    if (token) h['Authorization'] = `Bearer ${token}`;
    return h;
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
        const [telRes, gpRes, driftRes, flagsRes] = await Promise.allSettled([
            fetch('/api/business/telemetry/config-state', { headers: authHeaders() }),
            fetch('/api/business/fleet/golden-profile', { headers: authHeaders() }),
            fetch('/api/business/fleet/drift-report', { headers: authHeaders() }),
            fetch('/api/business/feature-flags', { headers: authHeaders() })
        ]);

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
        if (manual) showToast('Fleet telemetry & configuration state refreshed', 'success');
    } catch (e) {
        if (manual) showToast('Unable to refresh fleet telemetry', 'error');
    } finally {
        window._branchesFleetLoading = false;
        if (window.activeTab === 'branches' && window.renderTabContentDOM) {
            window.renderTabContentDOM();
        }
    }
};

export const renderBranchesTab = () => {
    ensureBranchesBootData();

    const db = getDB();
    const icons = getIcons();
    const allUnits = db.units || [];

    const orgScope = window.activeOrgScope || 'ALL';
    const branchScope = window.activeBranchScope || 'ALL';

    const units = allUnits.filter(u => {
        const uOrg = u.org_code || u.orgCode || 'ORG_RESTAURANT';
        if (orgScope !== 'ALL' && uOrg !== orgScope) return false;
        if (branchScope !== 'ALL' && u.id !== branchScope) return false;
        return true;
    });

    const telemetry = window.branchTelemetryState || {};
    const posture = telemetry.posture || {};
    const fleetNodes = Array.isArray(telemetry.fleet) && telemetry.fleet.length > 0
        ? telemetry.fleet
        : allUnits.map(u => ({
            id: u.id,
            name: u.name,
            code: u.code || u.id,
            active: u.status !== 'INACTIVE' && u.active !== false,
            status: (u.status !== 'INACTIVE' && u.active !== false) ? 'OPERATIONAL' : 'INACTIVE'
        }));

    const goldenProfile = window.fleetGoldenProfile || null;
    const driftReport = Array.isArray(window.fleetDriftReport) ? window.fleetDriftReport : [];
    const featureFlags = Array.isArray(window.fleetFeatureFlags) ? window.fleetFeatureFlags : [];

    const operationalCount = units.filter(u => u.status !== 'INACTIVE' && u.active !== false).length;
    const driftedBranches = driftReport.filter(d => d.drift_detected);
    const enabledFlagsCount = featureFlags.filter(f => f.is_enabled).length;

    const getDriftForUnit = (unitId) =>
        driftReport.find(d => d.branch_id === unitId || d.unit_id === unitId);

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

    return `
        <div class="content-wrapper">
            <div class="page-header-block">
                <div class="page-title-text">
                    <h1>Business Locations &amp; Fleet Governance</h1>
                    <p>Manage branch units, live telemetry heartbeats, golden config drift, and rollout feature flags.</p>
                </div>
                <div class="page-header-actions">
                    <button type="button" class="btn btn-secondary" onclick="window.fetchBranchesFleetData(true)">
                        ${icons.refresh} Refresh Fleet
                    </button>
                    <button type="button" class="btn btn-secondary" onclick="window.openFeatureFlagsDrawer()">
                        ${icons.flag} Feature Flags (${enabledFlagsCount}/${featureFlags.length})
                    </button>
                    <button type="button" class="btn btn-secondary" onclick="window.triggerFleetDriftScan()">
                        ${icons.shield} Run Drift Scan
                    </button>
                    <button type="button" class="btn btn-primary" onclick="window.openBranchModal('add')">
                        ${icons.plus} Add Business Location
                    </button>
                </div>
            </div>

            ${(orgScope !== 'ALL' || branchScope !== 'ALL') ? `
                <div style="margin-bottom: 16px; padding: 10px 14px; border-radius: var(--radius-sm); background: var(--accent-light); border: 1px solid var(--gold-border); display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap;">
                    <span style="font-size: 12.5px; color: var(--text-primary); font-weight: 600;">
                        Global Scope Filter Active: Showing <strong>${units.length}</strong> of ${allUnits.length} locations
                        (${escapeHTML(orgScope !== 'ALL' ? orgScope : 'All Divisions')} · ${escapeHTML(branchScope !== 'ALL' ? branchScope : 'All Branches')})
                    </span>
                    <button type="button" class="btn btn-sm btn-secondary" onclick="if(window.setOrgScope) window.setOrgScope('ALL'); if(window.setBranchScope) window.setBranchScope('ALL');">
                        Clear Global Scope
                    </button>
                </div>
            ` : ''}

            <!-- 4-Col Telemetry & Fleet KPI Strip -->
            <div class="kpi-stamp-strip">
                <div class="kpi-stamp-card">
                    <div class="kpi-stamp-icon">${icons.branch}</div>
                    <div class="kpi-stamp-meta">
                        <div class="kpi-stamp-val tabular-nums">${operationalCount} / ${units.length}</div>
                        <div class="kpi-stamp-label">Operational Branches</div>
                    </div>
                </div>
                <div class="kpi-stamp-card">
                    <div class="kpi-stamp-icon" style="background: var(--success-bg); color: var(--success); border-color: var(--success-border);">${icons.activity}</div>
                    <div class="kpi-stamp-meta">
                        <div class="kpi-stamp-val tabular-nums">${posture.db_latency_ms != null ? `${escapeHTML(posture.db_latency_ms)} ms` : 'Live'}</div>
                        <div class="kpi-stamp-label">Telemetry Probe Latency</div>
                    </div>
                </div>
                <div class="kpi-stamp-card">
                    <div class="kpi-stamp-icon">${icons.shield}</div>
                    <div class="kpi-stamp-meta">
                        <div class="kpi-stamp-val tabular-nums" style="color: ${driftedBranches.length > 0 ? 'var(--warning-text)' : 'var(--success-text)'};">
                            ${driftReport.length > 0 ? `${driftedBranches.length} Drifted` : 'Aligned'}
                        </div>
                        <div class="kpi-stamp-label">Fleet Config Drift (${driftReport.length} scanned)</div>
                    </div>
                </div>
                <div class="kpi-stamp-card">
                    <div class="kpi-stamp-icon">${icons.flag}</div>
                    <div class="kpi-stamp-meta">
                        <div class="kpi-stamp-val tabular-nums">${enabledFlagsCount} / ${featureFlags.length}</div>
                        <div class="kpi-stamp-label">Active Feature Flags</div>
                    </div>
                </div>
            </div>

            <!-- Live Branch Status & Heartbeat Strip (Tremor Uptime Tracker) -->
            <div class="bento-card" style="margin-bottom: 24px;">
                <div class="bento-card-header">
                    <div>
                        <h3>Live Branch Telemetry &amp; Heartbeat Strip</h3>
                        <div class="bento-card-subtitle">
                            Real-time node status from telemetry config-state · ${escapeHTML(posture.active_sessions ?? 1)} active session(s) · ${escapeHTML(posture.ws_connections ?? 0)} WebSocket node(s)
                        </div>
                    </div>
                    <span class="status-badge ${operationalCount > 0 ? 'badge-active' : 'badge-warning'}">
                        <span class="pulse-indicator"></span>
                        ${operationalCount}/${units.length} Online
                    </span>
                </div>
                <div class="bento-card-body">
                    <div class="uptime-tracker" style="margin-bottom: 12px;" title="Live branch operational heartbeat bars">
                        ${fleetNodes.length === 0 ? '<div class="uptime-bar idle"></div>' : fleetNodes.map(node => `
                            <div class="uptime-bar ${node.active ? 'ok' : 'down'}"
                                 title="${escapeHTML(node.name || node.id)} (${escapeHTML(node.status || (node.active ? 'OPERATIONAL' : 'INACTIVE'))})"
                                 onclick="window.inspectBranchTelemetry('${escapeHTML(node.id)}')"></div>
                        `).join('')}
                    </div>
                    <div style="display: flex; flex-wrap: wrap; gap: 8px; align-items: center;">
                        ${fleetNodes.map(node => `
                            <span class="status-badge ${node.active ? 'badge-active' : 'badge-danger'}" style="font-size: 11px; cursor: pointer;" onclick="window.inspectBranchTelemetry('${escapeHTML(node.id)}')">
                                ${escapeHTML(node.code || node.id)}: ${escapeHTML(node.name || node.id)}
                            </span>
                        `).join('')}
                    </div>
                </div>
            </div>

            <!-- Fleet Golden Profile, Config Drift & Feature Flags Bento Grid -->
            <div class="bento-grid">
                <!-- Left (col-span-6): Golden Profile & Config Drift -->
                <div class="bento-card col-span-6">
                    <div class="bento-card-header">
                        <div>
                            <h3>Fleet Golden Profile &amp; Config Drift</h3>
                            <div class="bento-card-subtitle">
                                ${goldenProfile ? `Baseline: ${escapeHTML(goldenProfile.profile_name || 'default')} (v${escapeHTML(goldenProfile.version ?? 1)})` : 'Baseline golden configuration profile & branch drift audit'}
                            </div>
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
                                        <th>Branch Node</th>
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
                                                    'Run a fleet scan to compare branch configurations against the Golden Profile.',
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

                <!-- Right (col-span-6): Feature Flags Matrix -->
                <div class="bento-card col-span-6">
                    <div class="bento-card-header">
                        <div>
                            <h3>Feature Flags Matrix</h3>
                            <div class="bento-card-subtitle">Live capability toggles synchronized across POS &amp; business consoles</div>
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

            <!-- Branch Location Cards Grid -->
            <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(360px, 1fr)); gap: 18px;">
                ${units.length === 0 ? `
                    <div style="grid-column: 1 / -1;">
                        ${renderEmptyState(
                            'No business locations match the current scope',
                            'Adjust the global Organization/Branch scope selector or add a new branch location.',
                            `<button type="button" class="btn btn-sm btn-primary" onclick="window.openBranchModal('add')">${icons.plus} Add Business Location</button>`
                        )}
                    </div>
                ` : units.map(unit => {
                    const isActive = unit.status !== 'INACTIVE' && unit.active !== false;
                    const orgCode = unit.org_code || unit.orgCode || 'ORG_RESTAURANT';
                    const divName = unit.division_name || unit.divisionName || (orgCode === 'ORG_KUDAGU' ? 'Kudagu Coffee' : orgCode === 'ORG_DHABA' ? 'Sri Nathi Dhaba' : orgCode === 'ORG_CATERING' ? 'Sri Nathi Catering Services' : 'Sri Nathi Restaurant');
                    const billPrefix = unit.bill_prefix || unit.billPrefix || (orgCode === 'ORG_KUDAGU' ? 'KCF-' : orgCode === 'ORG_DHABA' ? 'SND-' : orgCode === 'ORG_CATERING' ? 'SNC-' : 'SNR-');
                    const kudaguCode = unit.kudagu_unit_code || unit.kudaguUnitCode || 'KCF-01';
                    const hasCatAddon = unit.has_catering_addon ?? unit.hasCateringAddon ?? false;
                    const hasKudAddon = unit.has_kudagu_addon ?? unit.hasKudaguAddon ?? true;
                    const startDate = unit.operating_start_date || unit.operatingStartDate || '2024-01-01';
                    const endDate = unit.operating_end_date || unit.operatingEndDate || '';
                    const driftRow = getDriftForUnit(unit.id);
                    const safeUnitId = escapeHTML(unit.id);

                    return `
                        <div class="bento-card">
                            <div class="bento-card-body" style="display: flex; flex-direction: column; justify-content: space-between; padding: 22px;">
                                <div>
                                    <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; margin-bottom: 12px;">
                                        <div>
                                            <h3 style="margin: 0; font-family: var(--font-heading); font-size: 16px; font-weight: 700; color: var(--text-primary);">${escapeHTML(unit.name || 'Branch Unit')}</h3>
                                            <div style="display: flex; align-items: center; gap: 6px; margin-top: 6px; flex-wrap: wrap;">
                                                <span style="font-size: 11px; font-weight: 700; padding: 2px 8px; border-radius: 4px; background: ${orgCode === 'ORG_KUDAGU' ? '#3e2723' : orgCode === 'ORG_DHABA' ? '#c2410c' : orgCode === 'ORG_CATERING' ? '#b45309' : '#0f766e'}; color: #ffffff;">
                                                    ${escapeHTML(divName)}
                                                </span>
                                                <span class="code-mono" style="font-size: 11px; font-family: monospace; color: var(--text-muted); font-weight: 600;">Prefix: ${escapeHTML(billPrefix)}</span>
                                                <span style="font-size: 10.5px; font-weight: 600; padding: 1px 7px; border-radius: 4px; background: var(--accent-light); color: var(--accent); border: 1px solid var(--gold-border);">Kudagu Unit: ${escapeHTML(kudaguCode)}</span>
                                                ${hasCatAddon ? '<span class="status-badge badge-warning" style="font-size: 10px; padding: 1px 6px;">+ Catering Add-On</span>' : ''}
                                                ${hasKudAddon ? '<span class="status-badge" style="font-size: 10px; padding: 1px 6px; background: var(--bg-surface-secondary); color: var(--text-secondary); border: 1px solid var(--border);">+ Kudagu Add-On</span>' : ''}
                                            </div>
                                        </div>
                                        <div style="text-align: right; flex-shrink: 0;">
                                            <span class="status-badge ${isActive ? 'badge-active' : 'badge-danger'}">
                                                ${isActive ? 'Operational' : 'Inactive'}
                                            </span>
                                            ${driftRow ? `
                                                <div style="margin-top: 4px;">
                                                    <span class="status-badge ${driftRow.drift_detected ? 'badge-warning' : 'badge-active'}" style="font-size: 10px; padding: 1px 7px;">
                                                        ${driftRow.drift_detected ? 'Config Drift' : 'Golden Sync'}
                                                    </span>
                                                </div>
                                            ` : ''}
                                            <div style="font-size: 10px; color: var(--text-muted); margin-top: 4px; font-weight: 600;">
                                                Date Track: ${escapeHTML(startDate)} &rarr; ${escapeHTML(endDate || 'Active')}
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

                                    <div style="font-size: 12px; color: var(--text-muted); display: flex; align-items: center; gap: 6px;">
                                        ${icons.branch}
                                        <span>Geofence Radius: <strong class="tabular-nums" style="color: var(--text-primary);">${escapeHTML(unit.geofenceRadius || unit.geofence_radius || 150)} meters</strong></span>
                                    </div>
                                </div>

                                <div style="display: flex; justify-content: flex-end; gap: 8px; margin-top: 18px; border-top: 1px solid var(--border-light); padding-top: 14px; flex-wrap: wrap;">
                                    <button type="button" class="btn btn-sm btn-secondary" onclick="window.openDateTrackModal('${safeUnitId}')">
                                        Date Track
                                    </button>
                                    <button type="button" class="btn btn-sm btn-secondary" onclick="window.openBranchModal('edit', '${safeUnitId}')">
                                        Edit Profile
                                    </button>
                                    <button type="button" class="btn btn-sm btn-secondary" style="color: ${isActive ? 'var(--danger)' : 'var(--success-text)'};" onclick="window.toggleBranchStatus('${safeUnitId}', ${!isActive})">
                                        ${isActive ? 'Deactivate' : 'Activate'}
                                    </button>
                                </div>
                            </div>
                        </div>
                    `;
                }).join('')}
            </div>
        </div>
    `;
};

// ==========================================
// FLEET DRIFT, TELEMETRY & FEATURE FLAGS CONTROLLERS
// ==========================================
window.triggerFleetDriftScan = async () => {
    showLoading('Scanning branch fleet against Golden Profile...');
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
    if (!confirm(`Remediate configuration drift for branch "${branchId}" and align it with the Golden Profile?`)) return;
    showLoading(`Remediating drift for ${branchId}...`);
    try {
        const res = await fetch(`/api/business/fleet/remediate/${encodeURIComponent(branchId)}`, {
            method: 'POST',
            headers: authHeaders(true)
        });
        const data = await res.json();
        if (res.ok && data.status === 'success') {
            showToast(`Branch ${branchId} remediated`, 'success');
            await window.fetchBranchesFleetData(false);
        } else {
            showToast(data.detail || 'Failed to remediate branch drift', 'error');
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

window.inspectDriftBranch = (branchId) => {
    const report = window.fleetDriftReport || [];
    const row = report.find(r => (r.branch_id || r.unit_id) === branchId);
    if (!row) return;

    const bodyHTML = `
        <div style="display: flex; flex-direction: column; gap: 14px;">
            <div style="display: flex; justify-content: space-between; align-items: center; padding: 12px 14px; background: var(--bg-surface-secondary); border: 1px solid var(--border); border-radius: var(--radius-sm);">
                <div>
                    <div style="font-size: 11px; color: var(--text-muted); text-transform: uppercase;">Branch Node</div>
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
    const node = (telemetry.fleet || []).find(f => f.id === unitId) || (getDB().units || []).find(u => u.id === unitId);
    if (!node) return;
    const isActive = node.active !== false && node.status !== 'INACTIVE';

    openSlideDrawer(
        node.name || unitId,
        `Node ID: ${unitId}`,
        `
            <div style="display: flex; flex-direction: column; gap: 12px;">
                <div class="property-row">
                    <span class="property-label">Status</span>
                    <span class="status-badge ${isActive ? 'badge-active' : 'badge-danger'}">${escapeHTML(node.status || (isActive ? 'OPERATIONAL' : 'INACTIVE'))}</span>
                </div>
                <div class="property-row">
                    <span class="property-label">Unit Code</span>
                    <span class="code-mono" style="color: var(--text-primary);">${escapeHTML(node.code || unitId)}</span>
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
// PRESERVED BRANCH CRUD & DATE TRACK CONTROLLERS
// ==========================================
window.openBranchModal = (mode, branchData = null) => {
    let modalEl = document.getElementById('business-modal');
    if (!modalEl) {
        modalEl = document.createElement('div');
        modalEl.id = 'business-modal';
        modalEl.className = 'modal-overlay';
        document.body.appendChild(modalEl);
    }

    const resolvedData = (typeof branchData === 'string')
        ? ((getDB().units || []).find(u => u.id === branchData) || {})
        : (branchData || {});
    const isEdit = mode === 'edit' && Boolean(resolvedData && resolvedData.id);
    const data = resolvedData;
    const dOrg = data.org_code || data.orgCode || 'ORG_RESTAURANT';
    const dKudagu = data.kudagu_unit_code || data.kudaguUnitCode || 'KCF-01';
    const dStart = data.operating_start_date || data.operatingStartDate || '2024-01-01';
    const dEnd = data.operating_end_date || data.operatingEndDate || '';
    const dCatAddon = data.has_catering_addon ?? data.hasCateringAddon ?? false;
    const dKudAddon = data.has_kudagu_addon ?? data.hasKudaguAddon ?? true;

    modalEl.innerHTML = `
        <div class="modal-card" style="max-width: 580px;" onclick="event.stopPropagation()">
            <div class="modal-header">
                <h3>${isEdit ? 'Edit Business Location' : 'Add New Business Location'}</h3>
                <button type="button" class="close-btn" onclick="window.closeModal()">&times;</button>
            </div>
            <div class="modal-body" style="padding: 24px;">
                <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-bottom: 14px;">
                    <div class="form-group">
                        <label class="form-label">Branch Code / Unit ID *</label>
                        <input type="text" id="branch-id" class="form-input" value="${escapeHTML(data.id || '')}" placeholder="e.g. unit-3" ${isEdit ? 'disabled' : ''}>
                    </div>
                    <div class="form-group">
                        <label class="form-label">Location Name *</label>
                        <input type="text" id="branch-name" class="form-input" value="${escapeHTML(data.name || '')}" placeholder="e.g. Sri Nathi - HSR Layout">
                    </div>
                </div>

                <div class="form-group" style="margin-bottom: 14px;">
                    <label class="form-label">Commercial Division (Organization Code) *</label>
                    <select id="branch-org" class="form-select">
                        <option value="ORG_RESTAURANT" ${dOrg === 'ORG_RESTAURANT' ? 'selected' : ''}>Sri Nathi Restaurant (Dine-In, Meals &middot; Prefix SNR-)</option>
                        <option value="ORG_CATERING" ${dOrg === 'ORG_CATERING' ? 'selected' : ''}>Sri Nathi Catering Services (Events &amp; Banquets &middot; Prefix SNC-)</option>
                        <option value="ORG_DHABA" ${dOrg === 'ORG_DHABA' ? 'selected' : ''}>Sri Nathi Dhaba (Highway Outdoor Dining &middot; Prefix SND-)</option>
                        <option value="ORG_KUDAGU" ${dOrg === 'ORG_KUDAGU' ? 'selected' : ''}>Kudagu Coffee (Filter Coffee &amp; Bakes &middot; Prefix KCF-)</option>
                    </select>
                </div>

                <div style="background: var(--bg-surface-secondary); border: 1px solid var(--border); border-radius: var(--radius-sm); padding: 12px 14px; margin-bottom: 14px;">
                    <div style="font-size: 12px; font-weight: 700; color: var(--text-primary); margin-bottom: 8px;">Co-Located Kudagu Mapping &amp; Date Track</div>

                    <div class="form-group" style="margin-bottom: 10px;">
                        <label class="form-label" style="font-size: 11.5px; font-weight: 600;">Mapped Kudagu Sub-Unit Code *</label>
                        <input type="text" id="branch-kudagu-code" class="form-input" value="${escapeHTML(dKudagu)}" placeholder="e.g. KCF-01 or KCF-SNR-01">
                        <div style="font-size: 10.5px; color: var(--text-muted); margin-top: 3px;">Every branch houses a co-located Kudagu unit for beverage/sweets split billing.</div>
                    </div>

                    <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px;">
                        <div class="form-group" style="margin-bottom: 0;">
                            <label class="form-label" style="font-size: 11px;">Operating Start Date *</label>
                            <input type="date" id="branch-date-start" class="form-input" value="${escapeHTML(dStart)}">
                        </div>
                        <div class="form-group" style="margin-bottom: 0;">
                            <label class="form-label" style="font-size: 11px;">Operating End Date</label>
                            <input type="date" id="branch-date-end" class="form-input" value="${escapeHTML(dEnd)}">
                        </div>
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
                            <input type="checkbox" id="branch-addon-kudagu" ${dKudAddon ? 'checked' : ''} style="accent-color: var(--accent);">
                            <span>Enable Kudagu Coffee Split Billing Add-On (Tea/Coffee/Snacks billed under KCF-)</span>
                        </label>
                    </div>
                </div>

                <div class="form-group" style="margin-bottom: 14px;">
                    <label class="form-label">Full Street Address</label>
                    <textarea id="branch-address" class="form-input" rows="2" placeholder="Full postal address">${escapeHTML(data.address || '')}</textarea>
                </div>

                <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-bottom: 14px;">
                    <div class="form-group">
                        <label class="form-label">GSTIN Number</label>
                        <input type="text" id="branch-gstin" class="form-input" value="${escapeHTML(data.gstin || '')}" placeholder="29XXXXX1234X1Z5">
                    </div>
                    <div class="form-group">
                        <label class="form-label">FSSAI License No</label>
                        <input type="text" id="branch-fssai" class="form-input" value="${escapeHTML(data.fssai || '')}" placeholder="14-digit FSSAI number">
                    </div>
                </div>

                <div style="display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 14px; margin-bottom: 24px;">
                    <div class="form-group">
                        <label class="form-label">Phone Contact</label>
                        <input type="text" id="branch-phone" class="form-input" value="${escapeHTML(data.phone || '')}" placeholder="Contact phone">
                    </div>
                    <div class="form-group">
                        <label class="form-label">Table Count</label>
                        <input type="number" id="branch-tables" class="form-input" value="${escapeHTML(data.tableCount || data.table_count || 12)}">
                    </div>
                    <div class="form-group">
                        <label class="form-label">Geofence (Meters)</label>
                        <input type="number" id="branch-geofence" class="form-input" value="${escapeHTML(data.geofenceRadius || data.geofence_radius || 150)}">
                    </div>
                </div>

                <div style="display: flex; justify-content: flex-end; gap: 10px;">
                    <button type="button" class="btn btn-secondary" onclick="window.closeModal()">Cancel</button>
                    <button type="button" class="btn btn-primary" onclick="window.saveBranch('${escapeHTML(mode)}')">Save Location</button>
                </div>
            </div>
        </div>
    `;
    modalEl.classList.add('open');
};

window.saveBranch = async (mode) => {
    const id = document.getElementById('branch-id').value.trim();
    const name = document.getElementById('branch-name').value.trim();
    const address = document.getElementById('branch-address').value.trim();
    const gstin = document.getElementById('branch-gstin').value.trim();
    const fssai = document.getElementById('branch-fssai').value.trim();
    const phone = document.getElementById('branch-phone').value.trim();
    const tableCount = parseInt(document.getElementById('branch-tables').value || 12);
    const geofenceRadius = parseInt(document.getElementById('branch-geofence').value || 150);

    if (!id || !name) {
        showToast('Branch code and name are required', 'error');
        return;
    }

    const orgCode = document.getElementById('branch-org').value;
    const hasCateringAddon = document.getElementById('branch-addon-catering').checked;
    const hasKudaguAddon = document.getElementById('branch-addon-kudagu').checked;
    const kudaguUnitCode = document.getElementById('branch-kudagu-code')?.value.trim() || 'KCF-01';
    const operatingStartDate = document.getElementById('branch-date-start')?.value || '2024-01-01';
    const operatingEndDate = document.getElementById('branch-date-end')?.value || null;

    const orgMeta = {
        ORG_RESTAURANT: { division_name: 'Sri Nathi Restaurant', legal_entity: 'Sri Nathi Restaurant', bill_prefix: 'SNR-' },
        ORG_CATERING: { division_name: 'Sri Nathi Catering Services', legal_entity: 'Sri Nathi Catering Services', bill_prefix: 'SNC-' },
        ORG_DHABA: { division_name: 'Sri Nathi Dhaba', legal_entity: 'Sri Nathi Dhaba', bill_prefix: 'SND-' },
        ORG_KUDAGU: { division_name: 'Kudagu Coffee', legal_entity: 'Kudagu Coffee', bill_prefix: 'KCF-' }
    }[orgCode] || { division_name: 'Sri Nathi Restaurant', legal_entity: 'Sri Nathi Restaurant', bill_prefix: 'SNR-' };

    const payload = {
        id,
        code: (getDB().units || []).find(u => u.id === id)?.code || id.toUpperCase(),
        name,
        address,
        gstin,
        fssai,
        phone,
        table_count: tableCount,
        geofence_radius: geofenceRadius,
        org_code: orgCode,
        division_name: orgMeta.division_name,
        legal_entity: orgMeta.legal_entity,
        bill_prefix: orgMeta.bill_prefix,
        has_catering_addon: hasCateringAddon,
        has_kudagu_addon: hasKudaguAddon,
        kudagu_unit_code: kudaguUnitCode,
        operating_start_date: operatingStartDate,
        operating_end_date: operatingEndDate,
        active: true,
        status: 'ACTIVE'
    };

    showLoading('Saving branch location record...');
    try {
        const db = getDB();
        db.units = db.units || [];
        const idx = db.units.findIndex(u => u.id === id);
        if (idx >= 0) db.units[idx] = { ...db.units[idx], ...payload };
        else db.units.push(payload);

        await SecureAPIConnector.upsert('units', id, [payload]);
        await saveDB(db);
        window.closeModal();
        showSuccessOverlay('Business location saved successfully');
    } catch (e) {
        showToast('Failed to save business location', 'error');
    } finally {
        hideLoading();
        if (window.renderTabContentDOM) window.renderTabContentDOM();
    }
};

window.toggleBranchStatus = async (branchId, newStatus) => {
    const db = getDB();
    if (db.units) {
        const unit = db.units.find(u => u.id === branchId);
        if (unit) {
            unit.active = newStatus;
            unit.status = newStatus ? 'ACTIVE' : 'INACTIVE';
            showLoading('Updating location operating status...');
            try {
                await SecureAPIConnector.upsert('units', branchId, [unit]);
                await saveDB(db);
                showToast(`Location ${newStatus ? 'activated' : 'deactivated'} successfully`, 'success');
            } catch (e) {
                showToast('Failed to update status', 'error');
            } finally {
                hideLoading();
                if (window.renderTabContentDOM) window.renderTabContentDOM();
            }
        }
    }
};

window.openDateTrackModal = (unitId) => {
    const db = getDB();
    const unit = (db.units || []).find(u => u.id === unitId);
    if (!unit) return;

    let modalEl = document.getElementById('business-modal');
    if (!modalEl) {
        modalEl = document.createElement('div');
        modalEl.id = 'business-modal';
        modalEl.className = 'modal-overlay';
        document.body.appendChild(modalEl);
    }

    const todayStr = new Date().toISOString().split('T')[0];

    modalEl.innerHTML = `
        <div class="modal-card" style="max-width: 440px;" onclick="event.stopPropagation()">
            <div class="modal-header">
                <h3>Date Track Control &middot; ${escapeHTML(unit.name || unitId)}</h3>
                <button type="button" class="close-btn" onclick="window.closeModal()">&times;</button>
            </div>
            <div class="modal-body" style="padding: 24px;">
                <p style="font-size: 12.5px; color: var(--text-secondary); margin: 0 0 16px 0; line-height: 1.5;">
                    Configure the commercial start and end date tracking window for this unit and its co-located Kudagu sub-entity (${escapeHTML(unit.kudagu_unit_code || 'KCF-01')}).
                </p>

                <div class="form-group" style="margin-bottom: 14px;">
                    <label class="form-label" style="font-weight: 600;">Operating Start Date *</label>
                    <div style="display: flex; gap: 8px;">
                        <input type="date" id="track-date-start" class="form-input" value="${escapeHTML(unit.operating_start_date || '2024-01-01')}" style="flex: 1;">
                        <button type="button" class="btn btn-sm btn-secondary" onclick="document.getElementById('track-date-start').value='${todayStr}'">Set Today</button>
                    </div>
                </div>

                <div class="form-group" style="margin-bottom: 18px;">
                    <label class="form-label" style="font-weight: 600;">Operating End Date (Leave empty if Active)</label>
                    <div style="display: flex; gap: 8px;">
                        <input type="date" id="track-date-end" class="form-input" value="${escapeHTML(unit.operating_end_date || '')}" style="flex: 1;">
                        <button type="button" class="btn btn-sm btn-secondary" onclick="document.getElementById('track-date-end').value='${todayStr}'">End Today</button>
                        <button type="button" class="btn btn-sm btn-secondary" onclick="document.getElementById('track-date-end').value=''">Clear</button>
                    </div>
                </div>

                <div style="display: flex; justify-content: flex-end; gap: 10px; border-top: 1px solid var(--border-light); padding-top: 16px;">
                    <button type="button" class="btn btn-secondary" onclick="window.closeModal()">Cancel</button>
                    <button type="button" class="btn btn-primary" onclick="window.saveDateTrack('${escapeHTML(unit.id)}')">Save Date Track</button>
                </div>
            </div>
        </div>
    `;
    modalEl.classList.add('open');
};

window.saveDateTrack = async (unitId) => {
    const startVal = document.getElementById('track-date-start')?.value || '2024-01-01';
    const endVal = document.getElementById('track-date-end')?.value || null;

    const db = getDB();
    const idx = (db.units || []).findIndex(u => u.id === unitId);
    if (idx < 0) return;

    db.units[idx].operating_start_date = startVal;
    db.units[idx].operating_end_date = endVal;

    showLoading('Saving unit date track window...');
    try {
        await SecureAPIConnector.upsert('units', unitId, [db.units[idx]]);
        await saveDB(db);
        window.closeModal();
        showSuccessOverlay('Date track window updated successfully');
    } catch (e) {
        showToast('Failed to update date track window', 'error');
    } finally {
        hideLoading();
        if (window.renderTabContentDOM) window.renderTabContentDOM();
    }
};
