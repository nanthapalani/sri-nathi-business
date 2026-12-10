import { SecureAPIConnector } from '/shared/db.js?v=14';
import {
    getIcons,
    showToast,
    showLoading,
    hideLoading,
    renderEmptyState,
    escapeHTML,
    formatDateTime
} from '../utils.js';

export const renderArchiveTab = () => {
    const icons = getIcons();
    // Run initialization async in background
    setTimeout(window.loadArchiveData, 100);

    return `
        <div class="content-wrapper">
            <div class="page-header-block">
                <div class="page-title-text">
                    <h1>Data Archive / Recycle Bin</h1>
                    <p>View soft-deleted records across enterprise modules. Restore records to active state or permanently purge them.</p>
                </div>
                <div class="page-header-actions">
                    <button type="button" onclick="window.loadArchiveData()" class="btn btn-secondary">
                        ${icons.refresh} Refresh Archive
                    </button>
                </div>
            </div>

            <div class="filter-bar">
                <div class="filter-bar-left">
                    <label for="archive-module-select" style="font-weight: 600; font-size: 13px; color: var(--text-secondary);">Select Module:</label>
                    <select id="archive-module-select" class="form-select" onchange="window.loadArchiveData()" style="width: auto; min-width: 240px; padding: 7px 12px; font-size: 13px;">
                        <option value="items">Menu Items &amp; Products</option>
                        <option value="infrastructure">Infrastructure &amp; Devices</option>
                        <option value="employees">Employees &amp; Staff</option>
                        <option value="business_groups">Business Groups</option>
                        <option value="branches">Branches &amp; Units</option>
                        <option value="categories">Categories</option>
                    </select>
                </div>
                <div class="filter-bar-right">
                    <span id="archive-count-badge" class="status-badge tabular-nums" style="background: var(--bg-surface-secondary); color: var(--text-muted); border: 1px solid var(--border);">
                        Loading...
                    </span>
                </div>
            </div>

            <div class="bento-card">
                <div style="overflow-x: auto;">
                    <table class="corp-table">
                        <thead>
                            <tr>
                                <th>Record ID</th>
                                <th>Name / Title</th>
                                <th>Deleted At</th>
                                <th style="text-align: right;">Actions</th>
                            </tr>
                        </thead>
                        <tbody id="archive-table-body">
                            <tr>
                                <td colspan="4" style="padding: 40px; text-align: center; color: var(--text-muted);">
                                    Loading archived records...
                                </td>
                            </tr>
                        </tbody>
                    </table>
                </div>
            </div>
        </div>
    `;
};

window.loadArchiveData = async () => {
    const select = document.getElementById('archive-module-select');
    const tbody = document.getElementById('archive-table-body');
    const countBadge = document.getElementById('archive-count-badge');
    if (!select || !tbody) return;

    const key = select.value;
    tbody.innerHTML = '<tr><td colspan="4" style="padding: 40px; text-align: center; color: var(--text-muted);">Loading archive...</td></tr>';
    if (countBadge) countBadge.textContent = 'Loading...';

    try {
        const data = await SecureAPIConnector.fetchArchivedData(key, 'unit-1');
        const records = Array.isArray(data) ? data : [];
        if (countBadge) countBadge.textContent = `${records.length} Archived Record${records.length === 1 ? '' : 's'}`;

        if (records.length === 0) {
            tbody.innerHTML = `
                <tr>
                    <td colspan="4" style="padding: 24px;">
                        ${renderEmptyState(
                            'Recycle bin is empty',
                            'No soft-deleted records were found for this module.',
                            `<button type="button" class="btn btn-sm btn-secondary" onclick="window.loadArchiveData()">Refresh</button>`
                        )}
                    </td>
                </tr>
            `;
            return;
        }

        tbody.innerHTML = records.map(item => {
            const id = item.id || item.code || '-';
            const safeId = escapeHTML(id);
            const safeKey = escapeHTML(key);
            const name = item.name || item.title || item.ip_address || item.mac_address || 'Unnamed Record';
            const deletedAt = item.deleted_at ? formatDateTime(item.deleted_at) : 'Unknown Time';

            return `
                <tr>
                    <td class="code-mono" style="font-family: monospace; color: var(--text-muted); font-weight: 600;">${safeId}</td>
                    <td style="font-weight: 600; color: var(--text-primary);">${escapeHTML(name)}</td>
                    <td style="color: var(--danger-text); font-size: 12.5px; font-weight: 500;">${escapeHTML(deletedAt)}</td>
                    <td style="text-align: right; white-space: nowrap;">
                        <button type="button" class="btn btn-sm btn-secondary" onclick="window.restoreArchiveRecord('${safeKey}', '${safeId}')" style="background: var(--success-bg); color: var(--success-text); border-color: var(--success-border); margin-right: 6px;">
                            Restore
                        </button>
                        <button type="button" class="btn btn-sm btn-secondary" onclick="window.hardDeleteArchiveRecord('${safeKey}', '${safeId}')" style="background: var(--danger-bg); color: var(--danger-text); border-color: var(--danger-border);">
                            Hard Delete
                        </button>
                    </td>
                </tr>
            `;
        }).join('');
    } catch (e) {
        console.error(e);
        if (countBadge) countBadge.textContent = 'Error';
        tbody.innerHTML = `
            <tr>
                <td colspan="4" style="padding: 24px;">
                    ${renderEmptyState(
                        'Unable to load archived data',
                        'An error occurred while fetching soft-deleted records from the server.',
                        `<button type="button" class="btn btn-sm btn-primary" onclick="window.loadArchiveData()">Retry</button>`
                    )}
                </td>
            </tr>
        `;
    }
};

window.restoreArchiveRecord = async (key, id) => {
    if (!confirm('Are you sure you want to restore this record? It will instantly reappear in the active system.')) return;
    showLoading('Restoring record...');
    try {
        const res = await SecureAPIConnector.restoreRecord(key, id, 'unit-1');
        if (res.ok) {
            showToast('Record restored successfully.', 'success');
            window.loadArchiveData();
        } else {
            const err = await res.json();
            showToast(err.detail || 'Failed to restore record', 'error');
        }
    } catch (e) {
        showToast('Error restoring record', 'error');
    } finally {
        hideLoading();
    }
};

window.hardDeleteArchiveRecord = async (key, id) => {
    if (!confirm('WARNING: Hard deleting this record is completely irreversible! It will be permanently removed from the database.\n\nAre you absolutely sure you want to proceed?')) return;
    showLoading('Permanently deleting record...');
    try {
        const res = await SecureAPIConnector.hardDelete(key, id, 'unit-1');
        if (res.ok) {
            showToast('Record permanently deleted from database.', 'success');
            window.loadArchiveData();
        } else {
            const err = await res.json();
            showToast(err.detail || 'Failed to hard delete record', 'error');
        }
    } catch (e) {
        showToast('Error deleting record', 'error');
    } finally {
        hideLoading();
    }
};
