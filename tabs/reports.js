import { getDB, SecureAPIConnector } from '/shared/db.js?v=14';
import {
    API_BASE,
    escapeHTML,
    formatINR,
    formatDateTime,
    getIcons,
    openSlideDrawer,
    renderEmptyState,
    showToast
} from '../utils.js';

const formatISODate = (dateObj) => {
    const y = dateObj.getFullYear();
    const m = String(dateObj.getMonth() + 1).padStart(2, '0');
    const d = String(dateObj.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
};

const computeDatesForRange = (rangeKey) => {
    const today = new Date();
    const end = formatISODate(today);
    const startObj = new Date(today.getFullYear(), today.getMonth(), today.getDate());

    if (rangeKey === 'annual') {
        startObj.setFullYear(startObj.getFullYear() - 1);
    } else if (rangeKey === 'half_yearly') {
        startObj.setMonth(startObj.getMonth() - 6);
    } else if (rangeKey === 'quarterly' || rangeKey === '90d') {
        startObj.setDate(startObj.getDate() - 89);
    } else if (rangeKey === '30d') {
        startObj.setDate(startObj.getDate() - 29);
    } else if (rangeKey === '7d') {
        startObj.setDate(startObj.getDate() - 6);
    }
    return { startDate: formatISODate(startObj), endDate: end };
};

const reportsState = {
    catalog: [],
    catalogLoaded: false,
    catalogLoading: false,
    catalogError: null,
    queue: [],
    queueLoaded: false,
    queueLoading: false,
    queueError: null,
    submitting: false,
    selectedReportId: '',
    selectedUnitId: window.activeBranchScope || 'ALL',
    startDate: computeDatesForRange(window.activeDateRange || 'today').startDate,
    endDate: computeDatesForRange(window.activeDateRange || 'today').endDate,
    autoRefreshTimer: null,
    activeResult: null
};

const getAuthHeaders = (method = 'GET', url = '', body = '') => {
    const base = SecureAPIConnector?.getHeaders
        ? SecureAPIConnector.getHeaders(method, url, body)
        : { 'Content-Type': 'application/json' };

    if (!base['Authorization']) {
        const token =
            (typeof window.SecureStorage !== 'undefined' && window.SecureStorage?.getItem
                ? window.SecureStorage.getItem('sri_nathi_jwt_token')
                : null) ||
            localStorage.getItem('sri_nathi_jwt_token') ||
            sessionStorage.getItem('sri_nathi_jwt_token') ||
            localStorage.getItem('sri_nathi_token') ||
            sessionStorage.getItem('sri_nathi_token') ||
            localStorage.getItem('sri_nathi_session_token') ||
            sessionStorage.getItem('sri_nathi_session_token');
        if (token) {
            base['Authorization'] = `Bearer ${token}`;
        }
    }
    return base;
};

const parseMaybeJSON = (val, fallback) => {
    if (val === null || val === undefined) return fallback;
    if (typeof val === 'string') {
        try {
            return JSON.parse(val);
        } catch (e) {
            return fallback;
        }
    }
    return val;
};

const parseCSVText = (csvText, columns = []) => {
    const rows = [];
    let currentRow = [];
    let currentCell = '';
    let inQuotes = false;

    for (let i = 0; i < csvText.length; i++) {
        const ch = csvText[i];
        const next = csvText[i + 1];
        if (inQuotes) {
            if (ch === '"' && next === '"') {
                currentCell += '"';
                i++;
            } else if (ch === '"') {
                inQuotes = false;
            } else {
                currentCell += ch;
            }
        } else if (ch === '"') {
            inQuotes = true;
        } else if (ch === ',') {
            currentRow.push(currentCell);
            currentCell = '';
        } else if (ch === '\r' && next === '\n') {
            currentRow.push(currentCell);
            rows.push(currentRow);
            currentRow = [];
            currentCell = '';
            i++;
        } else if (ch === '\n' || ch === '\r') {
            currentRow.push(currentCell);
            rows.push(currentRow);
            currentRow = [];
            currentCell = '';
        } else {
            currentCell += ch;
        }
    }
    if (currentCell.length > 0 || currentRow.length > 0) {
        currentRow.push(currentCell);
        rows.push(currentRow);
    }

    if (rows.length < 2) return [];
    const headerCells = rows[0];
    const colKeys = columns.length === headerCells.length
        ? columns.map(c => c.key)
        : headerCells.map((h, idx) => columns[idx]?.key || h);

    return rows.slice(1)
        .filter(r => r.some(cell => cell !== ''))
        .map(r => {
            const obj = {};
            colKeys.forEach((key, idx) => {
                obj[key] = r[idx] !== undefined ? r[idx] : '';
            });
            return obj;
        });
};

const stopQueuePolling = () => {
    if (reportsState.autoRefreshTimer) {
        clearInterval(reportsState.autoRefreshTimer);
        reportsState.autoRefreshTimer = null;
    }
};

const syncQueuePolling = () => {
    const hasActiveJobs = reportsState.queue.some(q =>
        ['requested', 'processing', 'throttled'].includes(String(q.status || '').toLowerCase())
    );
    if (window.currentTab === 'reports' && hasActiveJobs) {
        if (!reportsState.autoRefreshTimer) {
            reportsState.autoRefreshTimer = setInterval(() => {
                if (window.currentTab !== 'reports') {
                    stopQueuePolling();
                    return;
                }
                loadReportsQueue(true);
            }, 4000);
        }
    } else {
        stopQueuePolling();
    }
};

export const loadReportsCatalog = async (force = false) => {
    if (reportsState.catalogLoading || (reportsState.catalogLoaded && !force)) return;
    reportsState.catalogLoading = true;
    reportsState.catalogError = null;

    const url = `${API_BASE}/api/reports/catalog?portal=business`;
    try {
        const res = await fetch(url, { headers: getAuthHeaders('GET', url), cache: 'no-store' });
        if (res.status === 401 && SecureAPIConnector?.handleAuthExpiry) {
            SecureAPIConnector.handleAuthExpiry();
            return;
        }
        if (!res.ok) {
            const err = await res.json().catch(() => ({}));
            throw new Error(err.detail || `Failed to load report catalog (${res.status})`);
        }
        const data = await res.json();
        reportsState.catalog = Array.isArray(data.catalog) ? data.catalog : [];
        reportsState.catalogLoaded = true;
        if (!reportsState.selectedReportId && reportsState.catalog.length > 0) {
            const first = reportsState.catalog[0];
            reportsState.selectedReportId = first.id;
            const rangeMode = first.default_range && first.default_range !== 'custom'
                ? first.default_range
                : (window.activeDateRange || 'today');
            const dates = computeDatesForRange(rangeMode);
            reportsState.startDate = dates.startDate;
            reportsState.endDate = dates.endDate;
        }
    } catch (err) {
        reportsState.catalogError = err?.message || 'Unable to fetch report catalog';
        reportsState.catalogLoaded = true;
    } finally {
        reportsState.catalogLoading = false;
        if (window.currentTab === 'reports' && window.renderTabContentDOM) {
            window.renderTabContentDOM();
        }
    }
};

export const loadReportsQueue = async (silent = false) => {
    if (reportsState.queueLoading) return;
    reportsState.queueLoading = true;
    if (!silent) reportsState.queueError = null;

    const url = `${API_BASE}/api/reports/queue`;
    try {
        const res = await fetch(url, { headers: getAuthHeaders('GET', url), cache: 'no-store' });
        if (res.status === 401 && SecureAPIConnector?.handleAuthExpiry) {
            SecureAPIConnector.handleAuthExpiry();
            return;
        }
        if (!res.ok) {
            const err = await res.json().catch(() => ({}));
            throw new Error(err.detail || `Failed to load report queue (${res.status})`);
        }
        const data = await res.json();
        reportsState.queue = Array.isArray(data.queue) ? data.queue : [];
        reportsState.queueLoaded = true;
        reportsState.queueError = null;
        syncQueuePolling();
    } catch (err) {
        reportsState.queueError = err?.message || 'Unable to load report queue';
        reportsState.queueLoaded = true;
    } finally {
        reportsState.queueLoading = false;
        if (window.currentTab === 'reports' && window.renderTabContentDOM) {
            window.renderTabContentDOM();
        }
    }
};

export const refreshReportsStudio = async (syncFilters = false) => {
    if (syncFilters) {
        reportsState.selectedUnitId = window.activeBranchScope || 'ALL';
        const selected = reportsState.catalog.find(r => r.id === reportsState.selectedReportId);
        if (!selected || !selected.default_range || selected.default_range === 'custom') {
            const dates = computeDatesForRange(window.activeDateRange || 'today');
            reportsState.startDate = dates.startDate;
            reportsState.endDate = dates.endDate;
        }
    }
    await Promise.all([loadReportsCatalog(false), loadReportsQueue(false)]);
};
window.refreshReportsStudio = refreshReportsStudio;

window.onReportCatalogSelect = (reportId) => {
    reportsState.selectedReportId = reportId;
    const item = reportsState.catalog.find(r => r.id === reportId);
    if (item) {
        const rangeMode = item.default_range && item.default_range !== 'custom'
            ? item.default_range
            : (window.activeDateRange || 'today');
        const dates = computeDatesForRange(rangeMode);
        reportsState.startDate = dates.startDate;
        reportsState.endDate = dates.endDate;
    }
    if (window.renderTabContentDOM) window.renderTabContentDOM();
};

window.onReportUnitChange = (unitId) => {
    reportsState.selectedUnitId = unitId || 'ALL';
};

window.onReportDateChange = (field, value) => {
    if (field === 'start') reportsState.startDate = value;
    if (field === 'end') reportsState.endDate = value;
};

window.applyReportDatePreset = (rangeKey) => {
    const dates = computeDatesForRange(rangeKey);
    reportsState.startDate = dates.startDate;
    reportsState.endDate = dates.endDate;
    if (window.renderTabContentDOM) window.renderTabContentDOM();
};

window.submitBusinessReport = async () => {
    const typeSelect = document.getElementById('business-report-type');
    const unitSelect = document.getElementById('business-report-unit');
    const startInput = document.getElementById('business-report-start');
    const endInput = document.getElementById('business-report-end');

    const reportType = typeSelect?.value || reportsState.selectedReportId;
    const unitId = unitSelect?.value || reportsState.selectedUnitId || 'ALL';
    const startDate = startInput?.value || reportsState.startDate;
    const endDate = endInput?.value || reportsState.endDate;

    if (!reportType) {
        showToast('Please select a report from the catalog', 'error');
        return;
    }
    if (!startDate || !endDate || startDate > endDate) {
        showToast('Please select a valid start and end date range', 'error');
        return;
    }

    const catalogItem = reportsState.catalog.find(r => r.id === reportType);
    const label = catalogItem?.label || reportType;

    reportsState.selectedReportId = reportType;
    reportsState.selectedUnitId = unitId;
    reportsState.startDate = startDate;
    reportsState.endDate = endDate;
    reportsState.submitting = true;
    if (window.renderTabContentDOM) window.renderTabContentDOM();

    const url = `${API_BASE}/api/reports/submit`;
    const payload = JSON.stringify({ reportType, label, startDate, endDate, unitId });

    try {
        const res = await fetch(url, {
            method: 'POST',
            headers: getAuthHeaders('POST', url, payload),
            body: payload
        });
        if (res.status === 401 && SecureAPIConnector?.handleAuthExpiry) {
            SecureAPIConnector.handleAuthExpiry();
            return;
        }
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            throw new Error(data.detail || `Report submission failed (${res.status})`);
        }
        showToast(`Report queued (${data.requestId || 'Success'})`, 'success');
        await loadReportsQueue(false);
    } catch (err) {
        showToast(err?.message || 'Failed to submit report request', 'error');
    } finally {
        reportsState.submitting = false;
        if (window.currentTab === 'reports' && window.renderTabContentDOM) {
            window.renderTabContentDOM();
        }
    }
};

window.cancelBusinessReport = async (requestId) => {
    if (!requestId) return;
    const url = `${API_BASE}/api/reports/queue/${encodeURIComponent(requestId)}`;
    try {
        const res = await fetch(url, {
            method: 'DELETE',
            headers: getAuthHeaders('DELETE', url)
        });
        if (res.status === 401 && SecureAPIConnector?.handleAuthExpiry) {
            SecureAPIConnector.handleAuthExpiry();
            return;
        }
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            throw new Error(data.detail || `Unable to cancel job (${res.status})`);
        }
        showToast('Report request cancelled', 'info');
        await loadReportsQueue(false);
    } catch (err) {
        showToast(err?.message || 'Could not cancel report request', 'error');
    }
};

window.exportInspectedReportCSV = () => {
    const res = reportsState.activeResult;
    if (!res) {
        showToast('No report result loaded for export', 'error');
        return;
    }

    const cols = res.columns || [];
    const rows = res.rows || [];

    if (!cols.length && !rows.length) {
        if (res.summary?.file_url) {
            window.open(res.summary.file_url, '_blank');
            return;
        }
        showToast('No tabular rows available to export', 'error');
        return;
    }

    const activeCols = cols.length
        ? cols
        : Object.keys(rows[0] || {}).map(k => ({ key: k, label: k }));

    const csvLines = [
        activeCols.map(c => `"${String(c.label || c.key || '').replace(/"/g, '""')}"`).join(',')
    ];

    rows.forEach(row => {
        csvLines.push(
            activeCols.map(c => {
                const raw = row[c.key] !== null && row[c.key] !== undefined ? row[c.key] : '';
                return `"${String(raw).replace(/"/g, '""')}"`;
            }).join(',')
        );
    });

    const blob = new Blob([csvLines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const blobUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = blobUrl;
    const safeName = String(res.report_type || 'report').replace(/[^a-z0-9_-]/gi, '_');
    link.download = `SriNathi_${safeName}_${Date.now()}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(blobUrl);
    showToast('CSV exported successfully', 'success');
};

const formatReportCell = (val, key) => {
    if (val === null || val === undefined || val === '') return '-';
    if (typeof val === 'object') return escapeHTML(JSON.stringify(val));
    const lowerKey = String(key || '').toLowerCase();
    const isCurrencyField =
        lowerKey.includes('amount') ||
        lowerKey.includes('price') ||
        lowerKey.includes('quote') ||
        lowerKey.includes('balance') ||
        lowerKey.includes('revenue') ||
        lowerKey.includes('paid');
    if (isCurrencyField && !isNaN(Number(val))) {
        return escapeHTML(formatINR(Number(val)));
    }
    return escapeHTML(String(val));
};

window.inspectBusinessReportResult = async (requestId) => {
    if (!requestId) return;

    openSlideDrawer(
        'Inspecting Report Result...',
        `Job ID: ${requestId}`,
        `<div style="padding: 40px 0; text-align: center; color: var(--text-muted); font-size: 13px;">Loading report dataset from backend...</div>`
    );

    const url = `${API_BASE}/api/reports/result/${encodeURIComponent(requestId)}`;
    try {
        const res = await fetch(url, { headers: getAuthHeaders('GET', url), cache: 'no-store' });
        if (res.status === 401 && SecureAPIConnector?.handleAuthExpiry) {
            SecureAPIConnector.handleAuthExpiry();
            return;
        }
        const raw = await res.json().catch(() => ({}));
        if (!res.ok) {
            throw new Error(raw.detail || `Failed to load report result (${res.status})`);
        }

        const columns = parseMaybeJSON(raw.columns, []);
        let rows = parseMaybeJSON(raw.rows, []);
        const summary = parseMaybeJSON(raw.summary, {});

        // If backend offloaded CSV rows into file_url, hydrate rows for live drawer inspection & CSV export
        if ((!Array.isArray(rows) || rows.length === 0) && summary?.file_url && String(summary.file_url).endsWith('.csv')) {
            try {
                const csvRes = await fetch(summary.file_url, { headers: getAuthHeaders('GET', summary.file_url), cache: 'no-store' });
                if (csvRes.ok) {
                    const csvText = await csvRes.text();
                    rows = parseCSVText(csvText, Array.isArray(columns) ? columns : []);
                }
            } catch (csvErr) {
                // Non-fatal: fallback to file link and summary
            }
        }

        const normalizedCols = Array.isArray(columns) && columns.length
            ? columns
            : (Array.isArray(rows) && rows.length ? Object.keys(rows[0]).map(k => ({ key: k, label: k })) : []);
        const normalizedRows = Array.isArray(rows) ? rows : [];

        reportsState.activeResult = {
            requestId,
            label: raw.label || 'Report Result',
            report_type: raw.report_type || 'report',
            columns: normalizedCols,
            rows: normalizedRows,
            summary: summary || {},
            generated_at: raw.generated_at
        };

        const totalRecords = summary?.total_records ?? normalizedRows.length;
        const fileUrl = summary?.file_url || '';

        const summaryEntries = Object.entries(summary || {}).filter(([k]) => k !== 'file_url');
        const summaryCardsHTML = `
            <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 10px; margin-bottom: 16px;">
                <div style="padding: 10px 12px; background: var(--bg-surface-secondary); border: 1px solid var(--border); border-radius: var(--radius-sm);">
                    <div style="font-size: 10.5px; color: var(--text-muted); text-transform: uppercase; font-weight: 700;">Total Records</div>
                    <div class="tabular-nums" style="font-size: 18px; font-weight: 800; color: var(--text-primary); margin-top: 2px;">${Number(totalRecords).toLocaleString('en-IN')}</div>
                </div>
                <div style="padding: 10px 12px; background: var(--bg-surface-secondary); border: 1px solid var(--border); border-radius: var(--radius-sm);">
                    <div style="font-size: 10.5px; color: var(--text-muted); text-transform: uppercase; font-weight: 700;">Generated At</div>
                    <div class="tabular-nums" style="font-size: 12.5px; font-weight: 600; color: var(--text-primary); margin-top: 4px;">${escapeHTML(formatDateTime(raw.generated_at))}</div>
                </div>
                ${summaryEntries.filter(([k]) => k !== 'total_records').map(([k, v]) => `
                    <div style="padding: 10px 12px; background: var(--bg-surface-secondary); border: 1px solid var(--border); border-radius: var(--radius-sm);">
                        <div style="font-size: 10.5px; color: var(--text-muted); text-transform: uppercase; font-weight: 700;">${escapeHTML(k.replace(/_/g, ' '))}</div>
                        <div class="tabular-nums" style="font-size: 13px; font-weight: 700; color: var(--text-primary); margin-top: 4px;">${escapeHTML(typeof v === 'object' ? JSON.stringify(v) : String(v))}</div>
                    </div>
                `).join('')}
            </div>
        `;

        let tableSectionHTML = '';
        if (normalizedRows.length > 0 && normalizedCols.length > 0) {
            const previewRows = normalizedRows.slice(0, 200);
            tableSectionHTML = `
                <div style="font-size: 12px; color: var(--text-muted); margin-bottom: 8px;">
                    Showing ${previewRows.length} of ${normalizedRows.length} row${normalizedRows.length === 1 ? '' : 's'}
                </div>
                <div style="border: 1px solid var(--border); border-radius: var(--radius-sm); overflow: auto; max-height: 440px;">
                    <table class="corp-table">
                        <thead>
                            <tr>
                                ${normalizedCols.map(c => `<th>${escapeHTML(c.label || c.key)}</th>`).join('')}
                            </tr>
                        </thead>
                        <tbody>
                            ${previewRows.map(r => `
                                <tr>
                                    ${normalizedCols.map(c => `<td>${formatReportCell(r[c.key], c.key)}</td>`).join('')}
                                </tr>
                            `).join('')}
                        </tbody>
                    </table>
                </div>
            `;
        } else if (fileUrl) {
            tableSectionHTML = renderEmptyState(
                'Generated Report Document Ready',
                `This report produced an exported artifact (${totalRecords} records). Open the generated file or inspect summary above.`,
                `<button type="button" class="btn btn-primary" onclick="window.open('${escapeHTML(fileUrl)}', '_blank')">Open Generated Document</button>`
            );
        } else {
            tableSectionHTML = renderEmptyState(
                'No Matching Records',
                'The query completed with 0 matching rows for the selected branch and date range.'
            );
        }

        const icons = getIcons();
        const footerHTML = `
            <button type="button" class="btn btn-secondary" onclick="window.closeSlideDrawer()">Close</button>
            ${fileUrl ? `<button type="button" class="btn btn-secondary" onclick="window.open('${escapeHTML(fileUrl)}', '_blank')">${icons.externalLink} Open File</button>` : ''}
            <button type="button" class="btn btn-primary" onclick="window.exportInspectedReportCSV()">${icons.download} Export CSV</button>
        `;

        openSlideDrawer(
            raw.label || 'Report Execution Result',
            `${raw.report_type || 'Dataset'} · Job ${requestId}`,
            summaryCardsHTML + tableSectionHTML,
            footerHTML
        );
    } catch (err) {
        openSlideDrawer(
            'Unable to Load Result',
            `Job ID: ${requestId}`,
            renderEmptyState('Report Inspection Error', err?.message || 'Failed to retrieve report payload.'),
            `<button type="button" class="btn btn-secondary" onclick="window.closeSlideDrawer()">Close</button>`
        );
    }
};

const renderStatusBadge = (status) => {
    const st = String(status || 'requested').toLowerCase();
    if (st === 'completed') {
        return `<span class="status-badge badge-active">Completed</span>`;
    }
    if (st === 'failed') {
        return `<span class="status-badge badge-danger">Failed</span>`;
    }
    if (st === 'processing') {
        return `<span class="status-badge badge-warning">Processing</span>`;
    }
    if (st === 'throttled') {
        return `<span class="status-badge badge-warning">Throttled</span>`;
    }
    return `<span class="status-badge" style="background: var(--bg-surface-secondary); color: var(--text-secondary); border: 1px solid var(--border);">Requested</span>`;
};

const renderCatalogOptionsHTML = () => {
    if (reportsState.catalogLoading && !reportsState.catalog.length) {
        return `<option value="">Loading catalog...</option>`;
    }
    if (!reportsState.catalog.length) {
        return `<option value="">No reports available</option>`;
    }

    const grouped = new Map();
    reportsState.catalog.forEach(item => {
        const groupKey = String(item.entity || 'general').replace(/_/g, ' ').toUpperCase();
        if (!grouped.has(groupKey)) grouped.set(groupKey, []);
        grouped.get(groupKey).push(item);
    });

    return Array.from(grouped.entries()).map(([groupLabel, items]) => `
        <optgroup label="${escapeHTML(groupLabel)}">
            ${items.map(r => `
                <option value="${escapeHTML(r.id)}" ${reportsState.selectedReportId === r.id ? 'selected' : ''}>
                    ${escapeHTML(r.label)} (${escapeHTML(r.tier || 'Counter')})
                </option>
            `).join('')}
        </optgroup>
    `).join('');
};

export const renderReportsTab = () => {
    const icons = getIcons();
    const units = getDB().units || [];
    const unitMap = new Map(units.map(u => [u.id, u.name || u.id]));

    if (!reportsState.catalogLoaded && !reportsState.catalogLoading) {
        setTimeout(() => loadReportsCatalog(false), 0);
    }
    if (!reportsState.queueLoaded && !reportsState.queueLoading) {
        setTimeout(() => loadReportsQueue(false), 0);
    }

    const selectedCatalogItem = reportsState.catalog.find(r => r.id === reportsState.selectedReportId) || null;
    const queue = reportsState.queue || [];
    const activeJobs = queue.filter(q => ['requested', 'processing', 'throttled'].includes(String(q.status || '').toLowerCase())).length;

    return `
        <div class="content-wrapper">
            <div class="page-header-block">
                <div class="page-title-text">
                    <h1>Executive Reports Studio</h1>
                    <p>Concurrent enterprise report generation, live queue tracking, and CSV dataset inspection.</p>
                </div>
                <div class="page-header-actions">
                    <span class="status-badge ${activeJobs > 0 ? 'badge-warning' : 'badge-active'} tabular-nums">
                        ${activeJobs > 0 ? `${activeJobs} Job${activeJobs === 1 ? '' : 's'} Running` : `${queue.length} Today`}
                    </span>
                    <button type="button" class="btn btn-secondary" onclick="window.refreshReportsStudio(false)" ${reportsState.queueLoading ? 'disabled' : ''}>
                        ${icons.refresh} ${reportsState.queueLoading ? 'Refreshing...' : 'Refresh Queue'}
                    </button>
                </div>
            </div>

            <div class="bento-grid">
                <!-- Report Generator Bento Card (col-span-4) -->
                <div class="bento-card col-span-4">
                    <div class="bento-card-header">
                        <div>
                            <h3>Report Generator</h3>
                            <div class="bento-card-subtitle">${reportsState.catalog.length} catalog templates</div>
                        </div>
                        ${icons.reports}
                    </div>
                    <div class="bento-card-body" style="display: flex; flex-direction: column; gap: 14px;">
                        ${reportsState.catalogError ? `
                            <div style="padding: 10px 12px; border-radius: var(--radius-sm); background: var(--danger-bg); border: 1px solid var(--danger-border); color: var(--danger-text); font-size: 12px;">
                                ${escapeHTML(reportsState.catalogError)}
                            </div>
                        ` : ''}

                        <div class="form-group">
                            <label class="form-label" for="business-report-type">Report Template</label>
                            <select id="business-report-type" class="form-select" onchange="window.onReportCatalogSelect(this.value)">
                                ${renderCatalogOptionsHTML()}
                            </select>
                            ${selectedCatalogItem ? `
                                <div style="font-size: 11.5px; color: var(--text-muted);">
                                    Tier: <strong>${escapeHTML(selectedCatalogItem.tier || 'Counter')}</strong> ·
                                    Default Range: <strong>${escapeHTML(String(selectedCatalogItem.default_range || 'custom').replace(/_/g, ' '))}</strong>
                                </div>
                            ` : ''}
                        </div>

                        <div class="form-group">
                            <label class="form-label" for="business-report-unit">Branch Scope</label>
                            <select id="business-report-unit" class="form-select" onchange="window.onReportUnitChange(this.value)">
                                <option value="ALL" ${reportsState.selectedUnitId === 'ALL' ? 'selected' : ''}>All Business Locations (${units.length})</option>
                                ${units.map(u => `
                                    <option value="${escapeHTML(u.id)}" ${reportsState.selectedUnitId === u.id ? 'selected' : ''}>
                                        ${escapeHTML(u.name || u.id)}${u.code ? ` (${escapeHTML(u.code)})` : ''}
                                    </option>
                                `).join('')}
                            </select>
                        </div>

                        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px;">
                            <div class="form-group">
                                <label class="form-label" for="business-report-start">Start Date</label>
                                <input type="date" id="business-report-start" class="form-input tabular-nums" value="${escapeHTML(reportsState.startDate)}" onchange="window.onReportDateChange('start', this.value)">
                            </div>
                            <div class="form-group">
                                <label class="form-label" for="business-report-end">End Date</label>
                                <input type="date" id="business-report-end" class="form-input tabular-nums" value="${escapeHTML(reportsState.endDate)}" onchange="window.onReportDateChange('end', this.value)">
                            </div>
                        </div>

                        <div style="display: flex; gap: 6px; flex-wrap: wrap;">
                            <button type="button" class="pill-btn" style="padding: 4px 10px; font-size: 11.5px;" onclick="window.applyReportDatePreset('today')">Today</button>
                            <button type="button" class="pill-btn" style="padding: 4px 10px; font-size: 11.5px;" onclick="window.applyReportDatePreset('7d')">7 Days</button>
                            <button type="button" class="pill-btn" style="padding: 4px 10px; font-size: 11.5px;" onclick="window.applyReportDatePreset('30d')">30 Days</button>
                            <button type="button" class="pill-btn" style="padding: 4px 10px; font-size: 11.5px;" onclick="window.applyReportDatePreset('quarterly')">90 Days</button>
                        </div>

                        <button type="button" class="btn btn-primary" style="width: 100%; margin-top: 4px;" onclick="window.submitBusinessReport()" ${reportsState.submitting || !reportsState.catalog.length ? 'disabled' : ''}>
                            ${icons.plus} ${reportsState.submitting ? 'Submitting Job...' : 'Generate Report'}
                        </button>
                    </div>
                </div>

                <!-- Today's Report Queue Card (col-span-8) -->
                <div class="bento-card col-span-8">
                    <div class="bento-card-header">
                        <div>
                            <h3>Today's Report Queue</h3>
                            <div class="bento-card-subtitle">
                                ${activeJobs > 0 ? 'Auto-refreshing every 4s while jobs execute' : 'Completed datasets can be inspected & exported to CSV'}
                            </div>
                        </div>
                        <button type="button" class="btn btn-sm btn-secondary" onclick="window.refreshReportsStudio(false)">
                            ${icons.refresh} Sync Queue
                        </button>
                    </div>
                    <div class="bento-card-body" style="padding: 0;">
                        ${reportsState.queueError ? `
                            <div style="padding: 18px 20px;">
                                ${renderEmptyState(
                                    'Queue Fetch Error',
                                    reportsState.queueError,
                                    `<button type="button" class="btn btn-sm btn-primary" onclick="window.refreshReportsStudio(false)">${icons.refresh} Retry</button>`
                                )}
                            </div>
                        ` : reportsState.queueLoading && !reportsState.queueLoaded ? `
                            <div style="padding: 48px 20px; text-align: center; color: var(--text-muted); font-size: 13px;">Loading today's report queue...</div>
                        ` : queue.length === 0 ? `
                            <div style="padding: 18px 20px;">
                                ${renderEmptyState(
                                    'No Reports Queued Today',
                                    'Select a report template, branch scope, and date range in the Report Generator to queue your first job.'
                                )}
                            </div>
                        ` : `
                            <div style="overflow-x: auto;">
                                <table class="corp-table">
                                    <thead>
                                        <tr>
                                            <th>Job / Report</th>
                                            <th>Branch</th>
                                            <th>Requested</th>
                                            <th>Status</th>
                                            <th style="text-align: right;">Actions</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        ${queue.map(req => {
                                            const st = String(req.status || 'requested').toLowerCase();
                                            const unitName = req.unit_id === 'ALL'
                                                ? 'All Locations'
                                                : (unitMap.get(req.unit_id) || req.unit_id || '-');
                                            const shortId = String(req.id || '').replace(/^REQ-/, '').slice(0, 8).toUpperCase();

                                            let actionHTML = `<span style="font-size: 12px; color: var(--text-muted);">Executing...</span>`;
                                            if (st === 'completed') {
                                                actionHTML = `
                                                    <button type="button" class="btn btn-sm btn-primary" onclick="window.inspectBusinessReportResult('${escapeHTML(req.id)}')">
                                                        Inspect Result
                                                    </button>
                                                `;
                                            } else if (st === 'requested' || st === 'throttled') {
                                                actionHTML = `
                                                    <button type="button" class="btn btn-sm btn-secondary" style="color: var(--danger);" onclick="window.cancelBusinessReport('${escapeHTML(req.id)}')">
                                                        ${icons.cross} Cancel
                                                    </button>
                                                `;
                                            } else if (st === 'failed') {
                                                actionHTML = `
                                                    <span style="font-size: 12px; color: var(--danger);" title="${escapeHTML(req.error_message || 'Execution failed')}">
                                                        ${escapeHTML(req.error_message ? String(req.error_message).slice(0, 36) : 'Failed')}
                                                    </span>
                                                `;
                                            }

                                            return `
                                                <tr>
                                                    <td>
                                                        <div style="font-weight: 600; color: var(--text-primary);">${escapeHTML(req.label || req.report_type || 'Report')}</div>
                                                        <div style="font-size: 11.5px; color: var(--text-muted);">
                                                            <span class="code-mono">${escapeHTML(shortId)}</span> · ${escapeHTML(req.report_type || '')}
                                                        </div>
                                                    </td>
                                                    <td style="font-size: 12.5px;">${escapeHTML(unitName)}</td>
                                                    <td class="tabular-nums" style="font-size: 12px; color: var(--text-muted); white-space: nowrap;">${escapeHTML(formatDateTime(req.requested_at))}</td>
                                                    <td>${renderStatusBadge(req.status)}</td>
                                                    <td style="text-align: right; white-space: nowrap;">${actionHTML}</td>
                                                </tr>
                                            `;
                                        }).join('')}
                                    </tbody>
                                </table>
                            </div>
                        `}
                    </div>
                </div>
            </div>
        </div>
    `;
};
window.renderReportsTab = renderReportsTab;
