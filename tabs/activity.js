import { getDB, SecureAPIConnector } from '/shared/db.js?v=16';
import {
    getIcons,
    formatDateTime,
    showToast,
    openSlideDrawer,
    renderEmptyState,
    escapeHTML
} from '../utils.js';

const FILTER_CATEGORIES = [
    'ALL',
    'CREATE/UPDATE',
    'DELETE/RESTORE',
    'AUTH/SECURITY',
    'EMAIL/WEBHOOK'
];

const getActivityState = () => {
    if (!window._activityState) {
        window._activityState = {
            category: 'ALL',
            search: '',
            remoteLogs: null,
            loading: false
        };
    }
    return window._activityState;
};

const getActorId = (log) =>
    log.empId || log.emp_id || log.employee_id || log.userId || log.user_id || log.changed_by || 'SYSTEM';

const getUnitId = (log) =>
    log.unitId || log.unit_id || log.branch_id || '';

const getActionLabel = (log) =>
    String(log.action || log.event_type || 'UPDATE').trim();

const getTimestamp = (log) =>
    log.timestamp || log.created_at || log.changed_at || '';

const getDescription = (log) =>
    log.details || log.description || log.message || (log.table_name ? `${getActionLabel(log)} on ${log.table_name}${log.record_id ? ` (#${log.record_id})` : ''}` : '-');

const classifyAuditCategory = (log) => {
    const text = `${getActionLabel(log)} ${log.module || ''} ${log.module_requested || ''} ${log.table_name || ''} ${getDescription(log)}`.toUpperCase();
    if (/DELETE|REMOVE|DROP|VOID|PURGE|ARCHIVE|RESTORE|REVOKE|SOFT_DELETE/.test(text)) {
        return 'DELETE/RESTORE';
    }
    if (/LOGIN|LOGOUT|AUTH|OTP|LOCK|UNLOCK|PASSWORD|PIN|CSRF|SQLI|XSS|SECURITY|DEVICE|RESET_DEVICE|RBAC|SESSION|PERMISSION|BANNED|KILLSWITCH/.test(text)) {
        return 'AUTH/SECURITY';
    }
    if (/EMAIL|MAIL|SMTP|WEBHOOK|REPLAY|EOD_REPORT|NOTIFICATION/.test(text)) {
        return 'EMAIL/WEBHOOK';
    }
    return 'CREATE/UPDATE';
};

const getActionBadgeStyle = (category) => {
    switch (category) {
        case 'DELETE/RESTORE':
            return 'badge-danger';
        case 'AUTH/SECURITY':
            return 'badge-warning';
        case 'EMAIL/WEBHOOK':
            return 'background: rgba(37, 99, 235, 0.12); color: #2563eb; border: 1px solid rgba(37, 99, 235, 0.28);';
        default:
            return 'badge-active';
    }
};

const safeParseJSON = (val) => {
    if (!val) return null;
    if (typeof val === 'object') return val;
    if (typeof val === 'string') {
        try {
            const parsed = JSON.parse(val);
            return typeof parsed === 'object' ? parsed : null;
        } catch (_) {
            return null;
        }
    }
    return null;
};

const stringifyDiffVal = (val) => {
    if (val === null || val === undefined || val === '') return '—';
    if (typeof val === 'object') return JSON.stringify(val);
    return String(val);
};

const extractAuditDiffs = (log) => {
    const diffs = [];
    const oldData = safeParseJSON(log.old_data || log.oldData);
    const newData = safeParseJSON(log.new_data || log.newData);

    if (oldData || newData) {
        const keys = Array.from(new Set([
            ...Object.keys(oldData || {}),
            ...Object.keys(newData || {})
        ]));
        keys.forEach(k => {
            const oldV = oldData ? oldData[k] : undefined;
            const newV = newData ? newData[k] : undefined;
            if (JSON.stringify(oldV) !== JSON.stringify(newV)) {
                diffs.push({
                    field: k,
                    oldVal: stringifyDiffVal(oldV),
                    newVal: stringifyDiffVal(newV)
                });
            }
        });
    }

    if (log.oldValue !== undefined || log.newValue !== undefined || log.old_value !== undefined || log.new_value !== undefined) {
        diffs.push({
            field: log.field || log.table_name || 'value',
            oldVal: stringifyDiffVal(log.oldValue ?? log.old_value),
            newVal: stringifyDiffVal(log.newValue ?? log.new_value)
        });
    }

    const meta = safeParseJSON(log.metadata || log.meta);
    if (meta && typeof meta === 'object') {
        if (meta.changes && typeof meta.changes === 'object') {
            Object.entries(meta.changes).forEach(([field, delta]) => {
                if (delta && typeof delta === 'object') {
                    diffs.push({
                        field,
                        oldVal: stringifyDiffVal(delta.old ?? delta.before ?? delta.from),
                        newVal: stringifyDiffVal(delta.new ?? delta.after ?? delta.to)
                    });
                }
            });
        }
        Object.keys(meta).forEach(k => {
            if (k.startsWith('old') && k.length > 3) {
                const suffix = k.slice(3);
                const newKey = `new${suffix}`;
                if (newKey in meta) {
                    diffs.push({
                        field: suffix,
                        oldVal: stringifyDiffVal(meta[k]),
                        newVal: stringifyDiffVal(meta[newKey])
                    });
                }
            }
        });
        if (('old' in meta || 'before' in meta) && ('new' in meta || 'after' in meta)) {
            diffs.push({
                field: meta.field || 'value',
                oldVal: stringifyDiffVal(meta.old ?? meta.before),
                newVal: stringifyDiffVal(meta.new ?? meta.after)
            });
        }
    }

    return diffs;
};

const getScopedAndFilteredLogs = () => {
    const db = getDB();
    const state = getActivityState();
    const rawLogs = (Array.isArray(state.remoteLogs) && state.remoteLogs.length > 0)
        ? state.remoteLogs
        : (db.audit_logs || db.auditLogs || []);

    const sorted = [...rawLogs].sort((a, b) => new Date(getTimestamp(b) || 0) - new Date(getTimestamp(a) || 0));

    const branchScope = window.activeBranchScope || 'ALL';
    const orgScope = window.activeOrgScope || 'ALL';
    const units = db.units || [];
    const orgUnitIds = orgScope === 'ALL'
        ? null
        : new Set(units.filter(u => (u.org_code || u.orgCode || 'ORG_RESTAURANT') === orgScope).map(u => u.id));

    const scoped = sorted.filter(log => {
        const uid = getUnitId(log);
        if (branchScope !== 'ALL') {
            return uid === branchScope;
        }
        if (orgUnitIds && uid && uid !== 'All' && uid !== 'ALL') {
            return orgUnitIds.has(uid);
        }
        return true;
    });

    const query = (state.search || '').trim().toLowerCase();
    const filtered = scoped.filter(log => {
        const cat = classifyAuditCategory(log);
        if (state.category !== 'ALL' && cat !== state.category) return false;
        if (!query) return true;
        const haystack = [
            getActorId(log),
            getUnitId(log),
            getActionLabel(log),
            getDescription(log),
            log.table_name || '',
            log.record_id || '',
            log.module || '',
            log.module_requested || '',
            log.ip_address || ''
        ].join(' ').toLowerCase();
        return haystack.includes(query);
    });

    return { allCount: rawLogs.length, scoped, filtered };
};

const renderAuditRowsHTML = (logs, unitsMap) => {
    if (!logs.length) {
        return `
            <tr>
                <td colspan="6" style="padding: 24px;">
                    ${renderEmptyState(
                        'No matching audit events',
                        'Adjust the action category filter, search query, or topbar branch scope to inspect other records.'
                    )}
                </td>
            </tr>
        `;
    }

    return logs.slice(0, 150).map((log, idx) => {
        const category = classifyAuditCategory(log);
        const badgeStyle = getActionBadgeStyle(category);
        const isClassBadge = badgeStyle.startsWith('badge-');
        const uid = getUnitId(log);
        const branchName = uid && unitsMap[uid] ? unitsMap[uid] : (uid || 'All Locations');
        const diffs = extractAuditDiffs(log);

        return `
            <tr style="cursor: pointer;" onclick="window.openActivityInspector(${idx})" title="Click to inspect timeline &amp; JSONB payload">
                <td style="color: var(--text-muted); font-size: 12px; white-space: nowrap;">
                    ${escapeHTML(formatDateTime(getTimestamp(log)))}
                </td>
                <td>
                    <span class="code-mono" style="font-family: monospace; font-weight: 600; color: var(--text-primary);">
                        ${escapeHTML(getActorId(log))}
                    </span>
                </td>
                <td style="color: var(--text-secondary); font-size: 12.5px;">
                    ${escapeHTML(branchName)}
                </td>
                <td>
                    <span class="status-badge ${isClassBadge ? badgeStyle : ''}" style="${isClassBadge ? '' : badgeStyle} font-family: monospace; font-size: 11px;">
                        ${escapeHTML(getActionLabel(log))}
                    </span>
                </td>
                <td style="color: var(--text-secondary); max-width: 420px;">
                    <div style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">
                        ${escapeHTML(getDescription(log))}
                    </div>
                </td>
                <td style="text-align: right; white-space: nowrap;">
                    ${diffs.length > 0 ? `<span class="status-badge badge-warning" style="font-size: 10.5px; margin-right: 6px;">${diffs.length} diff</span>` : ''}
                    <span style="font-size: 12px; font-weight: 600; color: var(--accent);">Inspect &rarr;</span>
                </td>
            </tr>
        `;
    }).join('');
};

export const renderActivityTab = () => {
    const db = getDB();
    const icons = getIcons();
    const state = getActivityState();
    const units = db.units || [];
    const unitsMap = Object.fromEntries(units.map(u => [u.id, u.name || u.id]));

    const { scoped, filtered } = getScopedAndFilteredLogs();
    window._activityVisibleLogs = filtered;

    const categoryCounts = {
        'ALL': scoped.length,
        'CREATE/UPDATE': scoped.filter(l => classifyAuditCategory(l) === 'CREATE/UPDATE').length,
        'DELETE/RESTORE': scoped.filter(l => classifyAuditCategory(l) === 'DELETE/RESTORE').length,
        'AUTH/SECURITY': scoped.filter(l => classifyAuditCategory(l) === 'AUTH/SECURITY').length,
        'EMAIL/WEBHOOK': scoped.filter(l => classifyAuditCategory(l) === 'EMAIL/WEBHOOK').length
    };

    const branchScope = window.activeBranchScope || 'ALL';
    const scopeLabel = branchScope === 'ALL'
        ? 'All Branches'
        : (unitsMap[branchScope] || branchScope);

    return `
        <div class="content-wrapper">
            <div class="page-header-block">
                <div class="page-title-text">
                    <h1>System Audit &amp; Activity Trail</h1>
                    <p>Immutable cryptographic transaction records, administrative mutations, security alerts, and webhook/email dispatch logs.</p>
                </div>
                <div class="page-header-actions">
                    <span class="status-badge" style="background: var(--accent-light); color: var(--accent); border: 1px solid var(--gold-border);">
                        Scope: ${escapeHTML(scopeLabel)}
                    </span>
                    <button type="button" class="btn btn-secondary" onclick="window.refreshActivityTrail()">
                        ${icons.refresh} ${state.loading ? 'Refreshing...' : 'Refresh Trail'}
                    </button>
                    <button type="button" class="btn btn-primary" onclick="window.exportAuditLogsCSV()">
                        ${icons.download} Export CSV
                    </button>
                </div>
            </div>

            <!-- Faceted Filter Toolbar -->
            <div class="filter-bar">
                <div class="filter-bar-left">
                    ${FILTER_CATEGORIES.map(cat => `
                        <button type="button"
                                class="pill-btn ${state.category === cat ? 'active' : ''}"
                                onclick="window.setActivityFilter('${cat}')">
                            ${escapeHTML(cat)} <span class="tabular-nums" style="opacity: 0.75; margin-left: 4px;">(${categoryCounts[cat] || 0})</span>
                        </button>
                    `).join('')}
                </div>
                <div class="filter-bar-right">
                    <div style="position: relative; width: 250px;">
                        <input type="text"
                               id="activity-search-input"
                               class="form-input"
                               style="padding: 7px 12px; font-size: 12.5px;"
                               placeholder="Search actor, action, table, details..."
                               value="${escapeHTML(state.search)}"
                               oninput="window.setActivitySearch(this.value)">
                    </div>
                </div>
            </div>

            <!-- Main Audit Bento Card -->
            <div class="bento-card">
                <div class="bento-card-header">
                    <div>
                        <h3>Ledger Event Stream</h3>
                        <div id="activity-count-label" class="bento-card-subtitle">
                            Showing ${Math.min(filtered.length, 150)} of ${filtered.length} matching events · Click any row to open the Diff &amp; Metadata Inspector
                        </div>
                    </div>
                    <span class="system-pulse-pill"><span class="pulse-indicator"></span> Immutable Ledger</span>
                </div>

                <div style="overflow-x: auto;">
                    <table class="corp-table">
                        <thead>
                            <tr>
                                <th>Timestamp</th>
                                <th>Actor ID</th>
                                <th>Branch Location</th>
                                <th>Action Type</th>
                                <th>Event Description</th>
                                <th style="text-align: right;">Inspector</th>
                            </tr>
                        </thead>
                        <tbody id="activity-table-body">
                            ${renderAuditRowsHTML(filtered, unitsMap)}
                        </tbody>
                    </table>
                </div>
            </div>
        </div>
    `;
};

window.setActivityFilter = (category) => {
    getActivityState().category = category || 'ALL';
    if (window.renderTabContentDOM) window.renderTabContentDOM();
};

window.setActivitySearch = (query) => {
    const state = getActivityState();
    state.search = query || '';
    const db = getDB();
    const unitsMap = Object.fromEntries((db.units || []).map(u => [u.id, u.name || u.id]));
    const { filtered } = getScopedAndFilteredLogs();
    window._activityVisibleLogs = filtered;

    const tbody = document.getElementById('activity-table-body');
    const countEl = document.getElementById('activity-count-label');
    if (tbody) {
        tbody.innerHTML = renderAuditRowsHTML(filtered, unitsMap);
    }
    if (countEl) {
        countEl.textContent = `Showing ${Math.min(filtered.length, 150)} of ${filtered.length} matching events · Click any row to open the Diff & Metadata Inspector`;
    }
};

window.refreshActivityTrail = async () => {
    const state = getActivityState();
    if (state.loading) return;
    state.loading = true;
    if (window.renderTabContentDOM) window.renderTabContentDOM();

    try {
        const res = SecureAPIConnector && typeof SecureAPIConnector.fetch === 'function'
            ? await SecureAPIConnector.fetch('/api/business/tables/audit_logs?page_size=200')
            : await fetch('/api/business/tables/audit_logs?page_size=200');
        if (res && res.ok) {
            const payload = await res.json();
            const rows = Array.isArray(payload?.data?.rows)
                ? payload.data.rows
                : (Array.isArray(payload?.rows) ? payload.rows : null);
            if (rows) {
                state.remoteLogs = rows.map(r => ({
                    ...r,
                    table_name: r.table_name ?? r.tableName,
                    record_id: r.record_id ?? r.recordId,
                    changed_by: r.changed_by ?? r.changedBy,
                    changed_at: r.changed_at ?? r.changedAt,
                    old_data: r.old_data ?? r.oldData,
                    new_data: r.new_data ?? r.newData,
                    module_requested: r.module_requested ?? r.moduleRequested,
                    ip_address: r.ip_address ?? r.ipAddress,
                }));
                showToast(`Synced ${state.remoteLogs.length} audit records from server`, 'success');
            }
        } else {
            showToast('Using cached audit trail', 'info');
        }
    } catch (_) {
        showToast('Could not refresh remote audit trail', 'error');
    } finally {
        state.loading = false;
        if (window.currentTab === 'activity' && window.renderTabContentDOM) {
            window.renderTabContentDOM();
        }
    }
};

window.openActivityInspector = (idx) => {
    const logs = window._activityVisibleLogs || [];
    const log = logs[idx];
    if (!log) return;

    const db = getDB();
    const unitsMap = Object.fromEntries((db.units || []).map(u => [u.id, u.name || u.id]));
    const actor = getActorId(log);
    const uid = getUnitId(log);
    const branchLabel = uid ? `${unitsMap[uid] ? `${unitsMap[uid]} (${uid})` : uid}` : 'All Locations';
    const action = getActionLabel(log);
    const category = classifyAuditCategory(log);
    const badgeStyle = getActionBadgeStyle(category);
    const isClassBadge = badgeStyle.startsWith('badge-');
    const ts = formatDateTime(getTimestamp(log));
    const diffs = extractAuditDiffs(log);

    const metadataObj = safeParseJSON(log.metadata || log.meta) || {
        id: log.id ?? null,
        table_name: log.table_name ?? null,
        record_id: log.record_id ?? null,
        module: log.module || log.module_requested || null,
        ip_address: log.ip_address ?? null
    };
    const formattedMeta = JSON.stringify(metadataObj, null, 2);

    const diffSectionHTML = diffs.length > 0 ? `
        <div style="margin-bottom: 18px;">
            <div class="form-label" style="margin-bottom: 10px;">Field Mutations (Before &rarr; After)</div>
            <div class="timeline-diff">
                ${diffs.map(d => `
                    <div class="timeline-diff-item">
                        <span class="timeline-diff-dot"></span>
                        <div class="timeline-diff-meta">
                            <strong style="color: var(--text-primary); font-family: monospace;">${escapeHTML(d.field)}</strong>
                            <span>Modified</span>
                        </div>
                        <div class="diff-pill-row">
                            <span class="diff-pill-old">${escapeHTML(d.oldVal)}</span>
                            <span class="diff-arrow">&rarr;</span>
                            <span class="diff-pill-new">${escapeHTML(d.newVal)}</span>
                        </div>
                    </div>
                `).join('')}
            </div>
        </div>
    ` : `
        <div style="margin-bottom: 18px; padding: 12px 14px; border-radius: var(--radius-sm); background: var(--bg-surface-secondary); border: 1px solid var(--border); font-size: 12.5px; color: var(--text-muted);">
            No field-level Before &rarr; After delta attached to this event.
        </div>
    `;

    const bodyHTML = `
        <div style="display: flex; flex-direction: column; gap: 16px;">
            <div class="timeline-diff">
                <div class="timeline-diff-item">
                    <span class="timeline-diff-dot"></span>
                    <div class="timeline-diff-meta">
                        <span class="status-badge ${isClassBadge ? badgeStyle : ''}" style="${isClassBadge ? '' : badgeStyle} font-family: monospace; font-size: 11px;">
                            ${escapeHTML(action)}
                        </span>
                        <span class="tabular-nums">${escapeHTML(ts)}</span>
                    </div>
                    <div style="font-size: 13.5px; font-weight: 600; color: var(--text-primary); line-height: 1.5; margin-bottom: 12px;">
                        ${escapeHTML(getDescription(log))}
                    </div>
                    <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px; font-size: 12px; color: var(--text-muted);">
                        <div>
                            Actor ID<br>
                            <strong class="code-mono" style="color: var(--text-primary);">${escapeHTML(actor)}</strong>
                        </div>
                        <div>
                            Branch ID<br>
                            <strong style="color: var(--text-primary);">${escapeHTML(branchLabel)}</strong>
                        </div>
                        <div>
                            Category<br>
                            <strong style="color: var(--text-primary);">${escapeHTML(category)}</strong>
                        </div>
                        <div>
                            Target / IP<br>
                            <strong class="code-mono" style="color: var(--text-primary);">${escapeHTML(log.table_name || log.module_requested || log.ip_address || '-')}</strong>
                        </div>
                    </div>
                </div>
            </div>

            ${diffSectionHTML}

            <div>
                <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 6px;">
                    <span class="form-label">Metadata JSONB Payload</span>
                    <button type="button" class="btn btn-sm btn-secondary" onclick="window.copyAuditPayload(${idx})">
                        Copy JSON
                    </button>
                </div>
                <pre style="margin: 0; padding: 14px; border-radius: var(--radius-sm); background: var(--bg-surface-secondary); border: 1px solid var(--border); font-family: monospace; font-size: 12px; color: var(--text-primary); overflow-x: auto; line-height: 1.5;">${escapeHTML(formattedMeta)}</pre>
            </div>
        </div>
    `;

    const footerHTML = `
        <button type="button" class="btn btn-secondary" onclick="window.closeSlideDrawer()">Close Inspector</button>
    `;

    openSlideDrawer('Audit Event Inspector', `${action} · ${ts}`, bodyHTML, footerHTML);
};

window.copyAuditPayload = async (idx) => {
    const log = (window._activityVisibleLogs || [])[idx];
    if (!log) return;
    const payload = safeParseJSON(log.metadata || log.meta) || log;
    try {
        await navigator.clipboard.writeText(JSON.stringify(payload, null, 2));
        showToast('Metadata JSON copied to clipboard', 'success');
    } catch (_) {
        showToast('Clipboard copy unavailable', 'error');
    }
};

window.exportAuditLogsCSV = () => {
    const { filtered } = getScopedAndFilteredLogs();
    if (!filtered.length) {
        showToast('No audit logs to export', 'error');
        return;
    }

    const headers = ['Timestamp', 'Actor ID', 'Branch Location', 'Category', 'Action Type', 'Event Description'];
    const rows = filtered.map(l => [
        `"${String(getTimestamp(l)).replace(/"/g, '""')}"`,
        `"${String(getActorId(l)).replace(/"/g, '""')}"`,
        `"${String(getUnitId(l) || 'All').replace(/"/g, '""')}"`,
        `"${classifyAuditCategory(l)}"`,
        `"${getActionLabel(l).replace(/"/g, '""')}"`,
        `"${String(getDescription(l)).replace(/"/g, '""')}"`
    ]);

    const csvContent = [headers.join(','), ...rows.map(e => e.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `sri_nathi_audit_trail_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    showToast(`Exported ${filtered.length} audit records to CSV`, 'success');
};
