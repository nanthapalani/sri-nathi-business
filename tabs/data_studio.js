import {
    getIcons,
    showToast,
    showLoading,
    hideLoading,
    formatDateTime,
    openSlideDrawer,
    closeSlideDrawer,
    renderEmptyState,
    escapeHTML
} from '../utils.js';

const STUDIO_TABLES = [
    { key: 'invoices', label: 'Invoices & Sales', schema: 'public' },
    { key: 'catering_orders', label: 'Catering Orders', schema: 'sales' },
    { key: 'employees', label: 'Staff & Personnel', schema: 'hrs' },
    { key: 'customers', label: 'Customer Directory', schema: 'customer' },
    { key: 'inventory', label: 'Inventory Items', schema: 'sales' },
    { key: 'vendors', label: 'Suppliers & Vendors', schema: 'sales' },
    { key: 'utility_bills', label: 'Operating Expenses', schema: 'finance' },
    { key: 'business_groups', label: 'Business Groups', schema: 'public' },
    { key: 'units', label: 'Business Locations', schema: 'public' },
    { key: 'entity_change_history', label: 'Entity Change History', schema: 'public' },
    { key: 'audit_logs', label: 'System Audit Trail', schema: 'public' }
];

const ensureStudioPopoverListener = () => {
    if (window._studioPopoverListenerAttached) return;
    window._studioPopoverListenerAttached = true;
    document.addEventListener('click', (e) => {
        if (!window.studioFilterPopoverOpen) return;
        if (!e.target.closest('.studio-filter-popover-wrap')) {
            window.studioFilterPopoverOpen = false;
            document.querySelectorAll('.studio-filter-popover').forEach(el => el.classList.remove('open'));
        }
    });
};

const isRowSoftDeleted = (row) =>
    Boolean(row && (row.is_deleted === true || row.status === 'DELETED' || row.deleted_at));

export const renderDataStudioTab = () => {
    ensureStudioPopoverListener();

    const icons = getIcons();
    const activeTableKey = window.activeStudioTable || 'invoices';
    const activeTable = STUDIO_TABLES.find(t => t.key === activeTableKey) || STUDIO_TABLES[0];

    const rawData = Array.isArray(window.studioTableData) ? window.studioTableData : [];
    const columns = Array.isArray(window.studioTableColumns) && window.studioTableColumns.length > 0
        ? window.studioTableColumns
        : (rawData[0] ? Object.keys(rawData[0]) : []);

    const showDeleted = Boolean(window.studioShowDeleted);
    const searchQuery = (window.studioSearchQuery || '').trim().toLowerCase();
    const attrFilters = Array.isArray(window.studioAttrFilters) ? window.studioAttrFilters : [];
    const attrSearch = (window.studioAttrSearch || '').trim().toLowerCase();
    const filterPopoverOpen = Boolean(window.studioFilterPopoverOpen);

    // Filtered rows
    const filteredRows = rawData.filter(row => {
        if (!showDeleted && isRowSoftDeleted(row)) return false;

        if (searchQuery) {
            const matchAny = columns.some(col => {
                const v = row[col];
                if (v === null || v === undefined) return false;
                const str = typeof v === 'object' ? JSON.stringify(v) : String(v);
                return str.toLowerCase().includes(searchQuery);
            });
            if (!matchAny) return false;
        }

        for (const f of attrFilters) {
            const val = row[f.col];
            const str = val === null || val === undefined
                ? ''
                : (typeof val === 'object' ? JSON.stringify(val) : String(val));
            if (!str.toLowerCase().includes(String(f.val).toLowerCase())) return false;
        }

        return true;
    });

    const filteredColsForPopover = columns.filter(c =>
        !attrSearch || c.toLowerCase().includes(attrSearch)
    );
    const selectedAttrCol = window.studioSelectedAttrCol && columns.includes(window.studioSelectedAttrCol)
        ? window.studioSelectedAttrCol
        : (columns[0] || '');

    return `
        <div class="content-wrapper">
            <div class="page-header-block">
                <div class="page-title-text">
                    <h1>Master Data Explorer</h1>
                    <p>Universal table inspector, live record drawer editor, and CSV report generator for all enterprise collections.</p>
                </div>
                <div class="page-header-actions">
                    <button type="button" class="btn btn-secondary" onclick="window.exportStudioTableCSV()">
                        ${icons.download} Export Table CSV
                    </button>
                    <button type="button" class="btn btn-primary" onclick="window.fetchStudioTable('${escapeHTML(activeTableKey)}')">
                        ${icons.refresh} Refresh Data
                    </button>
                </div>
            </div>

            <!-- Table Selector Pills -->
            <div style="display: flex; gap: 8px; overflow-x: auto; margin-bottom: 18px; padding-bottom: 4px;">
                ${STUDIO_TABLES.map(t => `
                    <button type="button" class="pill-btn ${activeTableKey === t.key ? 'active' : ''}"
                            onclick="window.selectStudioTable('${t.key}')">
                        ${escapeHTML(t.label)}
                    </button>
                `).join('')}
            </div>

            <!-- Ledge / Preline Filter Bar -->
            <div class="filter-bar">
                <div class="filter-bar-left">
                    <div style="position: relative; width: 240px;">
                        <span style="position: absolute; left: 10px; top: 50%; transform: translateY(-50%); color: var(--text-muted); display: inline-flex; pointer-events: none;">${icons.search}</span>
                        <input type="text" class="form-input" style="padding-left: 32px; padding-top: 7px; padding-bottom: 7px; font-size: 12.5px;" placeholder="Search table rows..." value="${escapeHTML(window.studioSearchQuery || '')}" oninput="window.filterStudioTable(this.value)">
                    </div>

                    <!-- Filter N Searchable Attribute Popover -->
                    <div class="filter-popover-wrap studio-filter-popover-wrap">
                        <button type="button" class="btn btn-sm ${attrFilters.length > 0 ? 'btn-gold' : 'btn-secondary'}" onclick="window.toggleStudioFilterPopover(event)">
                            ${icons.filter} Filter ${attrFilters.length > 0 ? attrFilters.length : ''}
                            ${icons.chevronDown}
                        </button>
                        <div class="filter-popover studio-filter-popover ${filterPopoverOpen ? 'open' : ''}" style="min-width: 290px; padding: 10px;" onclick="event.stopPropagation()">
                            <div class="popover-header" style="padding: 2px 4px 8px;">Attribute / Column Filter</div>
                            <input type="text" class="form-input" style="padding: 6px 10px; font-size: 12px; margin-bottom: 8px;" placeholder="Search columns..." value="${escapeHTML(window.studioAttrSearch || '')}" oninput="window.setStudioAttrSearch(this.value)">
                            <div style="max-height: 140px; overflow-y: auto; border: 1px solid var(--border); border-radius: 6px; padding: 4px; margin-bottom: 10px; background: var(--bg-surface-secondary);">
                                ${filteredColsForPopover.length === 0 ? `
                                    <div style="padding: 8px; font-size: 12px; color: var(--text-muted); text-align: center;">No matching columns</div>
                                ` : filteredColsForPopover.map(col => `
                                    <button type="button" class="popover-menu-item ${selectedAttrCol === col ? 'active' : ''}" style="padding: 5px 8px; font-size: 12px;" onclick="window.selectStudioAttrCol('${escapeHTML(col)}')">
                                        <span class="code-mono" style="font-family: monospace;">${escapeHTML(col)}</span>
                                        ${selectedAttrCol === col ? icons.check : ''}
                                    </button>
                                `).join('')}
                            </div>
                            <div class="form-group" style="margin-bottom: 8px;">
                                <label class="form-label" style="font-size: 11px;">Match Value in <code style="color: var(--accent);">${escapeHTML(selectedAttrCol || 'column')}</code></label>
                                <input type="text" id="studio-attr-filter-val" class="form-input" style="padding: 6px 10px; font-size: 12px;" placeholder="Contains text..." onkeydown="if(event.key==='Enter'){event.preventDefault(); window.applyStudioAttrFilter();}">
                            </div>
                            <div style="display: flex; justify-content: space-between; gap: 6px;">
                                <button type="button" class="btn btn-sm btn-secondary" onclick="window.clearStudioAttrFilters()">Clear All</button>
                                <button type="button" class="btn btn-sm btn-primary" onclick="window.applyStudioAttrFilter()">Apply Filter</button>
                            </div>
                        </div>
                    </div>

                    <!-- Active Attribute Filter Chips -->
                    ${attrFilters.map((f, idx) => `
                        <span class="status-badge" style="background: var(--accent-light); color: var(--accent); border: 1px solid var(--gold-border); gap: 6px;">
                            <span class="code-mono">${escapeHTML(f.col)}</span>: "${escapeHTML(f.val)}"
                            <button type="button" onclick="window.removeStudioAttrFilter(${idx})" style="background: transparent; border: none; color: inherit; cursor: pointer; font-weight: 800; padding: 0 2px;">&times;</button>
                        </span>
                    `).join('')}
                </div>

                <div class="filter-bar-right">
                    <span style="font-size: 12.5px; color: var(--text-muted);" class="tabular-nums">
                        <strong style="color: var(--text-primary);">${filteredRows.length}</strong> / ${rawData.length} records in <code style="color: var(--accent);">${escapeHTML(activeTable.schema)}.${escapeHTML(activeTable.key)}</code>
                    </span>

                    <button type="button" class="btn btn-sm ${showDeleted ? 'btn-gold' : 'btn-secondary'}" onclick="window.toggleStudioDeleted()" title="Toggle soft-deleted record visibility">
                        ${showDeleted ? 'Showing Deleted' : 'Hide Deleted'}
                    </button>
                </div>
            </div>

            <!-- Bento Sticky-Header Data Table -->
            <div class="bento-card">
                <div style="max-height: 62vh; overflow: auto;">
                    <table class="corp-table">
                        <thead>
                            <tr>
                                ${columns.map(col => `
                                    <th style="position: sticky; top: 0; z-index: 4; background: var(--bg-table-head); white-space: nowrap;">
                                        ${escapeHTML(col)}
                                    </th>
                                `).join('')}
                                <th style="position: sticky; top: 0; z-index: 4; background: var(--bg-table-head); text-align: right; width: 150px;">Actions</th>
                            </tr>
                        </thead>
                        <tbody id="studio-table-body">
                            ${filteredRows.length === 0 ? `
                                <tr>
                                    <td colspan="${Math.max(1, columns.length + 1)}" style="padding: 24px;">
                                        ${renderEmptyState(
                                            rawData.length === 0 ? 'No records loaded for this collection' : 'No rows match your current filters',
                                            rawData.length === 0
                                                ? 'Click Refresh Data to query the live database table.'
                                                : 'Clear your attribute filters or toggle deleted record visibility.',
                                            `<button type="button" class="btn btn-sm btn-primary" onclick="window.fetchStudioTable('${escapeHTML(activeTableKey)}')">${icons.refresh} Refresh Data</button>`
                                        )}
                                    </td>
                                </tr>
                            ` : filteredRows.slice(0, 100).map((row, rIdx) => {
                                const isSoftDeleted = isRowSoftDeleted(row);
                                const safeRowId = escapeHTML(row.id ?? rIdx);
                                return `
                                    <tr style="${isSoftDeleted ? 'opacity: 0.72; background: var(--danger-bg);' : ''}">
                                        ${columns.map(col => {
                                            let val = row[col];
                                            let cellHTML = '';
                                            if (val === null || val === undefined) {
                                                cellHTML = '<span style="color: var(--text-muted); opacity: 0.65;">null</span>';
                                            } else if (typeof val === 'object') {
                                                const s = JSON.stringify(val);
                                                cellHTML = escapeHTML(s.length > 44 ? s.substring(0, 44) + '...' : s);
                                            } else {
                                                const s = String(val);
                                                cellHTML = escapeHTML(s.length > 44 ? s.substring(0, 44) + '...' : s);
                                            }
                                            return `<td class="code-mono" style="font-family: monospace; font-size: 12.5px; white-space: nowrap;">${cellHTML}</td>`;
                                        }).join('')}
                                        <td style="text-align: right; white-space: nowrap;">
                                            <button type="button" class="btn btn-sm btn-secondary" onclick="window.openStudioInspector(${rIdx})">
                                                Inspect
                                            </button>
                                            <button type="button" class="btn btn-sm btn-secondary" style="color: var(--danger); margin-left: 4px;" onclick="window.deleteStudioRow('${safeRowId}')" title="Delete Record">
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
        </div>
    `;
};

// ==========================================
// FILTER & DRAWER INSPECTOR CONTROLLERS
// ==========================================
window.filterStudioTable = (query) => {
    window.studioSearchQuery = query || '';
    if (window.renderTabContentDOM) window.renderTabContentDOM();
};

window.toggleStudioFilterPopover = (event) => {
    if (event) event.stopPropagation();
    window.studioFilterPopoverOpen = !window.studioFilterPopoverOpen;
    if (window.renderTabContentDOM) window.renderTabContentDOM();
};

window.setStudioAttrSearch = (val) => {
    window.studioAttrSearch = val || '';
    if (window.renderTabContentDOM) window.renderTabContentDOM();
    setTimeout(() => {
        const input = document.querySelector('.studio-filter-popover input[placeholder="Search columns..."]');
        if (input) {
            input.focus();
            input.setSelectionRange(input.value.length, input.value.length);
        }
    }, 10);
};

window.selectStudioAttrCol = (col) => {
    window.studioSelectedAttrCol = col;
    if (window.renderTabContentDOM) window.renderTabContentDOM();
};

window.applyStudioAttrFilter = () => {
    const col = window.studioSelectedAttrCol || (window.studioTableColumns || [])[0];
    const val = document.getElementById('studio-attr-filter-val')?.value.trim();
    if (!col || !val) {
        showToast('Select a column and enter a filter value', 'error');
        return;
    }
    window.studioAttrFilters = window.studioAttrFilters || [];
    window.studioAttrFilters.push({ col, val });
    window.studioFilterPopoverOpen = false;
    if (window.renderTabContentDOM) window.renderTabContentDOM();
};

window.removeStudioAttrFilter = (idx) => {
    if (Array.isArray(window.studioAttrFilters)) {
        window.studioAttrFilters.splice(idx, 1);
    }
    if (window.renderTabContentDOM) window.renderTabContentDOM();
};

window.clearStudioAttrFilters = () => {
    window.studioAttrFilters = [];
    window.studioAttrSearch = '';
    window.studioFilterPopoverOpen = false;
    if (window.renderTabContentDOM) window.renderTabContentDOM();
};

window.toggleStudioDeleted = () => {
    window.studioShowDeleted = !window.studioShowDeleted;
    const tableKey = window.activeStudioTable || 'invoices';
    window.fetchStudioTable(tableKey);
};

window.openStudioInspector = (filteredIndex) => {
    const rawData = Array.isArray(window.studioTableData) ? window.studioTableData : [];
    const columns = Array.isArray(window.studioTableColumns) && window.studioTableColumns.length > 0
        ? window.studioTableColumns
        : (rawData[0] ? Object.keys(rawData[0]) : []);
    const showDeleted = Boolean(window.studioShowDeleted);
    const searchQuery = (window.studioSearchQuery || '').trim().toLowerCase();
    const attrFilters = Array.isArray(window.studioAttrFilters) ? window.studioAttrFilters : [];

    const filteredRows = rawData.filter(row => {
        if (!showDeleted && isRowSoftDeleted(row)) return false;
        if (searchQuery) {
            const matchAny = columns.some(col => {
                const v = row[col];
                if (v === null || v === undefined) return false;
                return (typeof v === 'object' ? JSON.stringify(v) : String(v)).toLowerCase().includes(searchQuery);
            });
            if (!matchAny) return false;
        }
        for (const f of attrFilters) {
            const val = row[f.col];
            const str = val === null || val === undefined ? '' : (typeof val === 'object' ? JSON.stringify(val) : String(val));
            if (!str.toLowerCase().includes(String(f.val).toLowerCase())) return false;
        }
        return true;
    });

    const row = filteredRows[filteredIndex];
    if (!row) return;

    window._studioInspectingRow = row;
    const tableKey = window.activeStudioTable || 'invoices';
    const rowId = row.id ?? '';
    const fieldKeys = Object.keys(row);
    const jsonStr = JSON.stringify(row, null, 2);

    const bodyHTML = `
        <div style="display: flex; flex-direction: column; gap: 16px;">
            <div style="background: var(--bg-surface-secondary); border: 1px solid var(--border); border-radius: var(--radius-sm); padding: 12px 14px; display: flex; justify-content: space-between; align-items: center;">
                <div>
                    <div style="font-size: 11px; color: var(--text-muted); text-transform: uppercase; letter-spacing: 0.6px;">Collection</div>
                    <div class="code-mono" style="font-size: 13.5px; font-weight: 700; color: var(--accent);">${escapeHTML(tableKey)}</div>
                </div>
                <span class="status-badge ${isRowSoftDeleted(row) ? 'badge-danger' : 'badge-active'}">
                    ${isRowSoftDeleted(row) ? 'Soft Deleted' : 'Active Record'}
                </span>
            </div>

            <div style="display: flex; flex-direction: column; gap: 10px;">
                <div style="font-size: 12px; font-weight: 700; color: var(--text-primary); text-transform: uppercase; letter-spacing: 0.5px;">Formatted Field Editor</div>
                ${fieldKeys.map(key => {
                    const val = row[key];
                    const isComplex = val !== null && typeof val === 'object';
                    const isReadOnly = key === 'id' || key === 'created_at' || key === 'updated_at';
                    const strVal = val === null || val === undefined ? '' : (isComplex ? JSON.stringify(val) : String(val));
                    return `
                        <div class="form-group" style="gap: 4px;">
                            <label class="form-label code-mono" style="font-size: 11.5px; display: flex; justify-content: space-between;">
                                <span>${escapeHTML(key)}</span>
                                <span style="color: var(--text-muted); font-weight: 500;">${val === null ? 'null' : typeof val}</span>
                            </label>
                            <input type="text"
                                   class="form-input studio-drawer-field code-mono"
                                   data-field="${escapeHTML(key)}"
                                   data-complex="${isComplex ? '1' : '0'}"
                                   value="${escapeHTML(strVal)}"
                                   ${isReadOnly ? 'readonly style="background: var(--bg-surface-secondary); opacity: 0.8;"' : 'style="font-size: 12.5px;"'}
                                   oninput="window.syncStudioDrawerJsonFromFields()">
                        </div>
                    `;
                }).join('')}
            </div>

            <div class="form-group" style="margin-top: 4px;">
                <label class="form-label" style="font-size: 12px;">Raw JSON Payload</label>
                <textarea id="studio-drawer-json" class="form-input code-mono" rows="8" style="font-family: monospace; font-size: 12px;">${escapeHTML(jsonStr)}</textarea>
            </div>
        </div>
    `;

    const footerHTML = `
        <button type="button" class="btn btn-secondary" onclick="window.closeSlideDrawer()">Close</button>
        <button type="button" class="btn btn-primary" onclick="window.saveStudioDrawerRow('${escapeHTML(rowId)}')">Save Record</button>
    `;

    openSlideDrawer(
        `Record Inspector`,
        `ID: ${rowId || 'N/A'} · Table: ${tableKey}`,
        bodyHTML,
        footerHTML
    );
};

window.syncStudioDrawerJsonFromFields = () => {
    const base = { ...(window._studioInspectingRow || {}) };
    document.querySelectorAll('.studio-drawer-field').forEach(inp => {
        const key = inp.getAttribute('data-field');
        const isComplex = inp.getAttribute('data-complex') === '1';
        const rawVal = inp.value;
        if (rawVal === '' && base[key] === null) {
            base[key] = null;
        } else if (isComplex) {
            try { base[key] = JSON.parse(rawVal); } catch (_) { base[key] = rawVal; }
        } else if (typeof base[key] === 'number') {
            const num = Number(rawVal);
            base[key] = Number.isNaN(num) ? rawVal : num;
        } else if (typeof base[key] === 'boolean') {
            base[key] = rawVal === 'true';
        } else {
            base[key] = rawVal;
        }
    });
    const jsonArea = document.getElementById('studio-drawer-json');
    if (jsonArea) jsonArea.value = JSON.stringify(base, null, 2);
};

window.saveStudioDrawerRow = async (rowId) => {
    const rawJSON = document.getElementById('studio-drawer-json')?.value || '';
    let parsed;
    try {
        parsed = JSON.parse(rawJSON);
    } catch (e) {
        showToast('Invalid JSON syntax in payload', 'error');
        return;
    }

    showLoading('Updating database record...');
    const token = localStorage.getItem('sri_nathi_token') || localStorage.getItem('sri_nathi_jwt_token');
    const tableKey = window.activeStudioTable || 'invoices';

    try {
        const res = await fetch('/api/business/row', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${token}`
            },
            body: JSON.stringify({ tableKey, rowId, data: parsed, unitId: 'unit-1' })
        });
        const data = await res.json();
        if (res.ok && data.status === 'success') {
            closeSlideDrawer();
            showToast('Record saved successfully', 'success');
            window.fetchStudioTable(tableKey);
        } else {
            showToast(data.detail || 'Failed to update record', 'error');
        }
    } catch (e) {
        showToast('Communication error during record save', 'error');
    } finally {
        hideLoading();
    }
};

// ==========================================
// PRESERVED CONTROLLERS
// ==========================================
window.selectStudioTable = (tableKey) => {
    window.activeStudioTable = tableKey;
    window.studioAttrFilters = [];
    window.studioSearchQuery = '';
    window.fetchStudioTable(tableKey);
};

window.fetchStudioTable = async (tableKey = 'invoices') => {
    showLoading(`Loading ${tableKey} data from database...`);
    const token = localStorage.getItem('sri_nathi_token') || localStorage.getItem('sri_nathi_jwt_token');
    const showDeleted = Boolean(window.studioShowDeleted);

    try {
        const res = await fetch(`/api/business/tables/${encodeURIComponent(tableKey)}?limit=100&page_size=100&show_deleted=${showDeleted}`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        const result = await res.json();
        if (res.ok && result.status === 'success') {
            const payload = result.data || result;
            const rows = payload.rows || [];
            const rawCols = payload.columns || [];
            const toCamel = (s) => String(s).replace(/_([a-z0-9])/g, (_, ch) => ch.toUpperCase());
            const sampleRow = rows[0] || null;
            const colNames = rawCols
                .map(c => (typeof c === 'string' ? c : c.name))
                .filter(Boolean)
                .map(col => {
                    if (sampleRow && !(col in sampleRow)) {
                        const camel = toCamel(col);
                        if (camel in sampleRow) return camel;
                    }
                    return col;
                });
            window.studioTableData = rows;
            window.studioTableColumns = colNames.length > 0 ? colNames : (sampleRow ? Object.keys(sampleRow) : []);
        } else {
            showToast(result.detail || 'Failed to load table data', 'error');
        }
    } catch (e) {
        showToast('Communication error loading data', 'error');
    } finally {
        hideLoading();
        if (window.renderTabContentDOM) window.renderTabContentDOM();
    }
};

window.openStudioEditModal = (row) => {
    let modalEl = document.getElementById('business-modal');
    if (!modalEl) {
        modalEl = document.createElement('div');
        modalEl.id = 'business-modal';
        modalEl.className = 'modal-overlay';
        document.body.appendChild(modalEl);
    }

    const tableKey = window.activeStudioTable || 'invoices';
    const jsonStr = JSON.stringify(row, null, 2);

    modalEl.innerHTML = `
        <div class="modal-card" style="max-width: 620px;" onclick="event.stopPropagation()">
            <div class="modal-header">
                <h3>Edit Record [${escapeHTML(row.id || 'N/A')}]</h3>
                <button type="button" class="close-btn" onclick="window.closeModal()">&times;</button>
            </div>
            <div class="modal-body" style="padding: 24px;">
                <p style="font-size: 13px; color: var(--text-muted); margin-bottom: 14px;">
                    Modify attributes for master ledger record <code>${escapeHTML(tableKey)}</code>. Changes synchronize across all sales units.
                </p>
                <div class="form-group" style="margin-bottom: 20px;">
                    <label class="form-label">Record JSON Structure</label>
                    <textarea id="studio-json-editor" class="form-input code-mono" rows="12" style="font-family: monospace; font-size: 12px;">${escapeHTML(jsonStr)}</textarea>
                </div>
                <div style="display: flex; justify-content: flex-end; gap: 10px;">
                    <button type="button" class="btn btn-secondary" onclick="window.closeModal()">Cancel</button>
                    <button type="button" class="btn btn-primary" onclick="window.saveStudioRow('${escapeHTML(row.id)}')">Save Changes</button>
                </div>
            </div>
        </div>
    `;
    modalEl.classList.add('open');
};

window.saveStudioRow = async (rowId) => {
    const rawJSON = document.getElementById('studio-json-editor').value;
    let parsed;
    try {
        parsed = JSON.parse(rawJSON);
    } catch (e) {
        showToast('Invalid JSON syntax', 'error');
        return;
    }

    showLoading('Updating database record...');
    const token = localStorage.getItem('sri_nathi_token') || localStorage.getItem('sri_nathi_jwt_token');
    const tableKey = window.activeStudioTable || 'invoices';

    try {
        const res = await fetch('/api/business/row', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${token}`
            },
            body: JSON.stringify({ tableKey, rowId, data: parsed, unitId: 'unit-1' })
        });
        const data = await res.json();
        if (res.ok && data.status === 'success') {
            window.closeModal();
            showToast('Record saved successfully', 'success');
            window.fetchStudioTable(tableKey);
        } else {
            showToast(data.detail || 'Failed to update record', 'error');
        }
    } catch (e) {
        showToast('Communication error during record save', 'error');
    } finally {
        hideLoading();
    }
};

window.deleteStudioRow = async (rowId) => {
    if (!confirm(`Are you sure you want to delete row ${rowId}?`)) return;
    showLoading('Deleting database record...');
    const token = localStorage.getItem('sri_nathi_token') || localStorage.getItem('sri_nathi_jwt_token');
    const tableKey = window.activeStudioTable || 'invoices';

    try {
        const res = await fetch(`/api/business/row/${encodeURIComponent(tableKey)}/${encodeURIComponent(rowId)}`, {
            method: 'DELETE',
            headers: { 'Authorization': `Bearer ${token}` }
        });
        const data = await res.json();
        if (res.ok && data.status === 'success') {
            showToast('Record deleted successfully', 'success');
            window.fetchStudioTable(tableKey);
        } else {
            showToast(data.detail || 'Failed to delete record', 'error');
        }
    } catch (e) {
        showToast('Communication error during delete', 'error');
    } finally {
        hideLoading();
    }
};

window.exportStudioTableCSV = () => {
    const data = window.studioTableData || [];
    const cols = window.studioTableColumns || [];
    const tableKey = window.activeStudioTable || 'table';

    if (!data.length) {
        showToast('No records to export', 'error');
        return;
    }

    const headers = cols;
    const rows = data.map(r => cols.map(c => `"${String(r[c] ?? '').replace(/"/g, '""')}"`));

    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map(e => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `${tableKey}_export_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    showToast('Table exported to CSV', 'success');
};
