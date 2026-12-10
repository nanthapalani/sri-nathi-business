import { getDB, saveDB, SecureAPIConnector, logAudit } from '/shared/db.js?v=14';
import {
    getIcons,
    formatINR,
    showToast,
    showLoading,
    hideLoading,
    showSuccessOverlay,
    openSlideDrawer,
    closeSlideDrawer,
    renderEmptyState,
    escapeHTML
} from '../utils.js';
import { openImportCatalogModal } from './import_modal.js';

const FALLBACK_POS_GROUPS = [
    { id: 'ORG_RESTAURANT', code: 'NH', name: 'Nathi Hospitality', short_name: 'Nathi Hospitality' },
    { id: 'ORG_CATERING', code: 'NC', name: 'Nathi Catering', short_name: 'Nathi Catering' },
    { id: 'ORG_KUDAGU', code: 'KCF', name: 'Kudagu', short_name: 'Kudagu' },
    { id: 'ORG_DHABA', code: 'SND', name: 'Sri Nathi Dhaba', short_name: 'Dhaba' }
];

const getPosOrgOptions = () => {
    const db = getDB();
    const groups = typeof window.getDynamicBusinessGroups === 'function'
        ? window.getDynamicBusinessGroups(false)
        : (Array.isArray(window.businessGroupsList) && window.businessGroupsList.length > 0
            ? window.businessGroupsList
            : (Array.isArray(db.business_groups) && db.business_groups.length > 0 ? db.business_groups : FALLBACK_POS_GROUPS));

    const operatingGroups = groups.filter(g => g && !g.deleted_at && g.active !== false && !g.is_management);
    const list = operatingGroups.length > 0 ? operatingGroups : FALLBACK_POS_GROUPS;

    return [
        { value: 'All', label: 'All Business Groups' },
        ...list.map(g => ({ value: g.id, label: g.name || g.id, code: g.code, short: g.short_name || g.name || g.id })),
        { value: 'ORG_HYBRID_REST_CAT', label: 'Hybrid (Rest & Catering)', short: 'Rest & Catering' }
    ];
};

const STATUS_OPTIONS = [
    { value: 'All', label: 'All Statuses' },
    { value: 'POS_ACTIVE', label: 'POS Active' },
    { value: 'POS_INACTIVE', label: 'POS Inactive' },
    { value: 'SWIGGY_ACTIVE', label: 'Partner 1 Active' },
    { value: 'ZOMATO_ACTIVE', label: 'Partner 2 Active' }
];

const COLUMN_DEFS = [
    { key: 'code', label: 'Code' },
    { key: 'category', label: 'Category' },
    { key: 'org', label: 'Org' },
    { key: 'price', label: 'Price' },
    { key: 'gst', label: 'GST' },
    { key: 'posActive', label: 'POS Active' },
    { key: 'swiggy', label: 'Partner 1' },
    { key: 'zomato', label: 'Partner 2' }
];

const getItemOrg = (m) =>
    m.orgCode || m.org_code || m.billingEntity || m.billing_entity || m.orgScope || m.org_scope || 'ORG_RESTAURANT';

const matchesSearch = (m, query) => {
    if (!query) return true;
    const q = query.toLowerCase();
    return Boolean(
        (m.name && m.name.toLowerCase().includes(q)) ||
        (m.itemCode && String(m.itemCode).toLowerCase().includes(q)) ||
        (m.item_number && String(m.item_number).toLowerCase().includes(q)) ||
        (m.category && m.category.toLowerCase().includes(q))
    );
};

const matchesOrgFilter = (m, activeOrg) => {
    if (!activeOrg || activeOrg === 'All' || activeOrg === 'ALL') return true;
    const itemOrg = getItemOrg(m);
    if (activeOrg === 'ORG_RESTAURANT') return itemOrg === 'ORG_RESTAURANT' || itemOrg === 'ORG_HYBRID_REST_CAT';
    if (activeOrg === 'ORG_CATERING') return itemOrg === 'ORG_CATERING' || itemOrg === 'ORG_HYBRID_REST_CAT';
    return itemOrg === activeOrg;
};

const matchesStatusFilter = (m, activeStatus) => {
    if (!activeStatus || activeStatus === 'All') return true;
    const isActive = m.active !== false;
    const isSwiggy = m.isAvailableSwiggy !== false && m.is_available_swiggy !== false;
    const isZomato = m.isAvailableZomato !== false && m.is_available_zomato !== false;
    if (activeStatus === 'POS_ACTIVE') return isActive;
    if (activeStatus === 'POS_INACTIVE') return !isActive;
    if (activeStatus === 'SWIGGY_ACTIVE') return isSwiggy;
    if (activeStatus === 'ZOMATO_ACTIVE') return isZomato;
    return true;
};

const getOrgBadgeHTML = (itemOrg) => {
    if (itemOrg === 'ORG_HYBRID_REST_CAT') return '<span class="monogram-badge badge-green" style="width:auto; height:auto; padding:2px 8px; font-size:11px;">Rest &amp; Catering</span>';
    const dynamicOpt = getPosOrgOptions().find(o => o.value === itemOrg || o.code === itemOrg);
    const label = dynamicOpt ? (dynamicOpt.short || dynamicOpt.label) : itemOrg;
    if (itemOrg === 'ORG_CATERING') return `<span class="monogram-badge badge-purple" style="width:auto; height:auto; padding:2px 8px; font-size:11px;">${escapeHTML(label || 'Catering')}</span>`;
    if (itemOrg === 'ORG_KUDAGU') return `<span class="monogram-badge badge-orange" style="width:auto; height:auto; padding:2px 8px; font-size:11px;">${escapeHTML(label || 'Kudagu')}</span>`;
    if (itemOrg === 'ORG_DHABA') return `<span class="status-badge badge-warning" style="padding:2px 8px; font-size:11px;">${escapeHTML(label || 'Dhaba')}</span>`;
    return `<span class="monogram-badge badge-blue" style="width:auto; height:auto; padding:2px 8px; font-size:11px;">${escapeHTML(label || 'Hospitality')}</span>`;
};

const ensurePopoverOutsideListener = () => {
    if (window._posPopoverListenerAttached) return;
    window._posPopoverListenerAttached = true;
    document.addEventListener('click', (e) => {
        if (!window.posActivePopover) return;
        if (!e.target.closest('.filter-popover-wrap')) {
            window.posActivePopover = null;
            document.querySelectorAll('.pos-faceted-popover').forEach(el => el.classList.remove('open'));
        }
    });
};

export const renderPosTab = () => {
    ensurePopoverOutsideListener();

    const db = getDB();
    const icons = getIcons();
    const menu = db.menu || [];
    const sortedMenu = [...menu].sort((a, b) => (a.name || '').localeCompare(b.name || ''));

    // Sync local org filter with global activeOrgScope whenever global scope changes
    const globalOrg = window.activeOrgScope || 'ALL';
    if (window._posSyncedGlobalOrg !== globalOrg) {
        window._posSyncedGlobalOrg = globalOrg;
        window.posOrgFilter = globalOrg !== 'ALL' ? globalOrg : 'All';
    }

    const activeCategory = window.posCategoryFilter || 'All';
    const activeOrg = window.posOrgFilter || 'All';
    const activeStatus = window.posStatusFilter || 'All';
    const density = window.posTableDensity || 'default';
    const openPopover = window.posActivePopover || null;
    const inlineEditId = window.posInlineEditId || null;
    const syncStateMap = window.posRowSyncState || {};

    if (!window.posVisibleCols) {
        window.posVisibleCols = {
            code: true,
            category: true,
            org: true,
            price: true,
            gst: true,
            posActive: true,
            swiggy: true,
            zomato: true
        };
    }
    const vis = window.posVisibleCols;

    const baseCategories = ['Tiffins', 'Meals', 'Beverages', 'Snacks', 'Desserts'];
    const dynamicCategories = [...new Set(sortedMenu.map(m => m.category).filter(Boolean))];
    const categories = ['All', ...baseCategories, ...dynamicCategories.filter(c => !baseCategories.includes(c))];

    // Live facet counts
    const searchQ = window.searchQuery || '';
    const categoryCounts = {};
    categories.forEach(cat => {
        categoryCounts[cat] = sortedMenu.filter(m =>
            matchesSearch(m, searchQ) &&
            matchesOrgFilter(m, activeOrg) &&
            matchesStatusFilter(m, activeStatus) &&
            (cat === 'All' || m.category === cat)
        ).length;
    });

    const orgOptions = getPosOrgOptions();
    const orgCounts = {};
    orgOptions.forEach(opt => {
        orgCounts[opt.value] = sortedMenu.filter(m =>
            matchesSearch(m, searchQ) &&
            (activeCategory === 'All' || m.category === activeCategory) &&
            matchesStatusFilter(m, activeStatus) &&
            matchesOrgFilter(m, opt.value)
        ).length;
    });

    const statusCounts = {};
    STATUS_OPTIONS.forEach(opt => {
        statusCounts[opt.value] = sortedMenu.filter(m =>
            matchesSearch(m, searchQ) &&
            (activeCategory === 'All' || m.category === activeCategory) &&
            matchesOrgFilter(m, activeOrg) &&
            matchesStatusFilter(m, opt.value)
        ).length;
    });

    const filteredMenu = sortedMenu.filter(m => {
        if (!matchesSearch(m, searchQ)) return false;
        if (activeCategory !== 'All' && m.category !== activeCategory) return false;
        if (!matchesOrgFilter(m, activeOrg)) return false;
        if (!matchesStatusFilter(m, activeStatus)) return false;
        return true;
    });

    const posActiveCount = menu.filter(m => m.active !== false).length;
    const partner1Count = menu.filter(m => m.isAvailableSwiggy !== false && m.is_available_swiggy !== false).length;
    const partner2Count = menu.filter(m => m.isAvailableZomato !== false && m.is_available_zomato !== false).length;
    const hasActiveFilters = activeCategory !== 'All' || activeOrg !== 'All' || activeStatus !== 'All' || Boolean(searchQ);
    const activeOrgLabel = orgOptions.find(o => o.value === activeOrg)?.label || activeOrg;
    const activeStatusLabel = STATUS_OPTIONS.find(o => o.value === activeStatus)?.label || activeStatus;

    const visibleColCount = 3 + Object.values(vis).filter(Boolean).length; // icon + name + actions + visible optional cols

    const uploadIcon = icons.upload || '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="17 8 12 3 7 8"></polyline><line x1="12" y1="3" x2="12" y2="15"></line></svg>';

    return `
        <div class="content-wrapper">
            <div class="page-header-block">
                <div class="page-title-text">
                    <h1>Product Catalog &amp; Pricing Management</h1>
                    <p>Manage product items, category pricing, tax slabs, and sales channel distribution.</p>
                </div>
                <div class="page-header-actions">
                    <button type="button" class="btn btn-secondary" onclick="window.exportMenuCSV()" title="Export Catalog to CSV">
                        ${icons.download} Export CSV
                    </button>
                    <button type="button" class="btn btn-secondary" onclick="window.openImportCatalogModal()" title="Import Excel/CSV Catalog">
                        ${uploadIcon} Import Catalog (Excel/CSV)
                    </button>
                    <button type="button" class="btn btn-secondary" onclick="window.openBulkPriceModal()" title="Adjust category pricing">
                        ${icons.dollar} Price Adjustment
                    </button>
                    <button type="button" class="btn btn-primary" onclick="window.openModal('menu', 'add')">
                        ${icons.plus} Add Product
                    </button>
                </div>
            </div>

            <!-- 4-Column Tabler KPI Stamp Strip -->
            <div class="kpi-stamp-strip">
                <div class="kpi-stamp-card">
                    <div class="kpi-stamp-icon">${icons.pos}</div>
                    <div class="kpi-stamp-meta">
                        <div class="kpi-stamp-val tabular-nums">${menu.length}</div>
                        <div class="kpi-stamp-label">Total Catalog Items</div>
                    </div>
                </div>
                <div class="kpi-stamp-card">
                    <div class="kpi-stamp-icon" style="background: var(--success-bg); color: var(--success); border-color: var(--success-border);">${icons.check}</div>
                    <div class="kpi-stamp-meta">
                        <div class="kpi-stamp-val tabular-nums" style="color: var(--success-text);">${posActiveCount}</div>
                        <div class="kpi-stamp-label">Point of Sale Active</div>
                    </div>
                </div>
                <div class="kpi-stamp-card">
                    <div class="kpi-stamp-icon">${icons.truck}</div>
                    <div class="kpi-stamp-meta">
                        <div class="kpi-stamp-val tabular-nums">${partner1Count}</div>
                        <div class="kpi-stamp-label">Online Partner 1 Active</div>
                    </div>
                </div>
                <div class="kpi-stamp-card">
                    <div class="kpi-stamp-icon">${icons.integrations}</div>
                    <div class="kpi-stamp-meta">
                        <div class="kpi-stamp-val tabular-nums">${partner2Count}</div>
                        <div class="kpi-stamp-label">Online Partner 2 Active</div>
                    </div>
                </div>
            </div>

            <!-- Shadcn/Ledge Faceted Filter Toolbar -->
            <div class="filter-bar">
                <div class="filter-bar-left">
                    <div style="position: relative; width: 230px;">
                        <span style="position: absolute; left: 10px; top: 50%; transform: translateY(-50%); color: var(--text-muted); display: inline-flex; pointer-events: none;">${icons.search}</span>
                        <input type="text" class="form-input" style="padding-left: 32px; padding-top: 7px; padding-bottom: 7px; font-size: 12.5px;" placeholder="Search product or code..." value="${escapeHTML(searchQ)}" oninput="window.setSearchQuery(this.value)">
                    </div>

                    <!-- + Category Popover -->
                    <div class="filter-popover-wrap">
                        <button type="button" class="btn btn-sm ${activeCategory !== 'All' ? 'btn-gold' : 'btn-secondary'}" onclick="window.togglePosPopover('category', event)">
                            ${icons.plus} Category${activeCategory !== 'All' ? `: ${escapeHTML(activeCategory)}` : ''}
                            ${icons.chevronDown}
                        </button>
                        <div class="filter-popover pos-faceted-popover ${openPopover === 'category' ? 'open' : ''}">
                            <div class="popover-header">Filter by Category</div>
                            <div class="popover-divider"></div>
                            ${categories.map(cat => `
                                <button type="button" class="popover-menu-item ${activeCategory === cat ? 'active' : ''}" onclick="window.setPosFilter('category', '${escapeHTML(cat)}')">
                                    <span>${escapeHTML(cat)}</span>
                                    <span class="tabular-nums" style="font-size: 11px; color: var(--text-muted);">${categoryCounts[cat] ?? 0}</span>
                                </button>
                            `).join('')}
                        </div>
                    </div>

                    <!-- + Organization Popover -->
                    <div class="filter-popover-wrap">
                        <button type="button" class="btn btn-sm ${activeOrg !== 'All' ? 'btn-gold' : 'btn-secondary'}" onclick="window.togglePosPopover('org', event)">
                            ${icons.plus} Organization${activeOrg !== 'All' ? `: ${escapeHTML(activeOrgLabel)}` : ''}
                            ${icons.chevronDown}
                        </button>
                        <div class="filter-popover pos-faceted-popover ${openPopover === 'org' ? 'open' : ''}" style="min-width: 255px;">
                            <div class="popover-header">Organization Scope</div>
                            <div class="popover-divider"></div>
                            ${orgOptions.map(opt => `
                                <button type="button" class="popover-menu-item ${activeOrg === opt.value ? 'active' : ''}" onclick="window.setPosFilter('org', '${escapeHTML(opt.value)}')">
                                    <span>${escapeHTML(opt.label)}</span>
                                    <span class="tabular-nums" style="font-size: 11px; color: var(--text-muted);">${orgCounts[opt.value] ?? 0}</span>
                                </button>
                            `).join('')}
                        </div>
                    </div>

                    <!-- + Status Popover -->
                    <div class="filter-popover-wrap">
                        <button type="button" class="btn btn-sm ${activeStatus !== 'All' ? 'btn-gold' : 'btn-secondary'}" onclick="window.togglePosPopover('status', event)">
                            ${icons.plus} Status${activeStatus !== 'All' ? `: ${escapeHTML(activeStatusLabel)}` : ''}
                            ${icons.chevronDown}
                        </button>
                        <div class="filter-popover pos-faceted-popover ${openPopover === 'status' ? 'open' : ''}">
                            <div class="popover-header">Channel &amp; POS Status</div>
                            <div class="popover-divider"></div>
                            ${STATUS_OPTIONS.map(opt => `
                                <button type="button" class="popover-menu-item ${activeStatus === opt.value ? 'active' : ''}" onclick="window.setPosFilter('status', '${opt.value}')">
                                    <span>${escapeHTML(opt.label)}</span>
                                    <span class="tabular-nums" style="font-size: 11px; color: var(--text-muted);">${statusCounts[opt.value] ?? 0}</span>
                                </button>
                            `).join('')}
                        </div>
                    </div>

                    ${hasActiveFilters ? `
                        <button type="button" class="btn btn-sm btn-secondary" onclick="window.resetPosFilters()" style="color: var(--accent);">
                            ${icons.cross} Reset
                        </button>
                    ` : ''}
                </div>

                <div class="filter-bar-right">
                    <span style="font-size: 12px; color: var(--text-muted); font-weight: 500;" class="tabular-nums">
                        Showing <strong style="color: var(--text-primary);">${filteredMenu.length}</strong> of ${menu.length}
                    </span>

                    <button type="button" class="btn btn-sm btn-secondary" onclick="window.togglePosDensity()" title="Toggle table row density">
                        ${density === 'compact' ? 'Density: Compact' : 'Density: Default'}
                    </button>

                    <!-- View Columns Popover -->
                    <div class="filter-popover-wrap">
                        <button type="button" class="btn btn-sm btn-secondary" onclick="window.togglePosPopover('columns', event)">
                            ${icons.columns} View
                        </button>
                        <div class="filter-popover align-right pos-faceted-popover ${openPopover === 'columns' ? 'open' : ''}">
                            <div class="popover-header">Toggle Columns</div>
                            <div class="popover-divider"></div>
                            ${COLUMN_DEFS.map(col => `
                                <label class="popover-menu-item" style="cursor: pointer;">
                                    <span>${escapeHTML(col.label)}</span>
                                    <input type="checkbox" ${vis[col.key] ? 'checked' : ''} onchange="window.togglePosColumn('${col.key}', this.checked)" style="accent-color: var(--accent); cursor: pointer;">
                                </label>
                            `).join('')}
                        </div>
                    </div>
                </div>
            </div>

            <!-- Bento Catalog Table -->
            <div class="bento-card ${density === 'compact' ? 'density-compact' : ''}">
                <div style="overflow-x: auto;">
                    <table class="corp-table">
                        <thead>
                            <tr>
                                <th style="width: 48px;"></th>
                                ${vis.code ? '<th style="width: 105px;">Item Code</th>' : ''}
                                <th>Product Name</th>
                                ${vis.category ? '<th>Category</th>' : ''}
                                ${vis.org ? '<th>Organization Scope</th>' : ''}
                                ${vis.price ? '<th>Unit Price (₹)</th>' : ''}
                                ${vis.gst ? '<th>GST Slab</th>' : ''}
                                ${vis.posActive ? '<th style="text-align: center;">POS Status</th>' : ''}
                                ${vis.swiggy ? '<th style="text-align: center;">Partner 1</th>' : ''}
                                ${vis.zomato ? '<th style="text-align: center;">Partner 2</th>' : ''}
                                <th style="text-align: right;">Actions</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${filteredMenu.length === 0 ? `
                                <tr>
                                    <td colspan="${visibleColCount}" style="padding: 24px;">
                                        ${renderEmptyState(
                                            'No catalog items match your filters',
                                            'Adjust your category, organization scope, or search query, or add a new product to the catalog.',
                                            hasActiveFilters
                                                ? `<button type="button" class="btn btn-sm btn-secondary" onclick="window.resetPosFilters()">Reset Filters</button>
                                                   <button type="button" class="btn btn-sm btn-primary" onclick="window.openModal('menu', 'add')">${icons.plus} Add Product</button>`
                                                : `<button type="button" class="btn btn-sm btn-primary" onclick="window.openModal('menu', 'add')">${icons.plus} Add Product</button>`
                                        )}
                                    </td>
                                </tr>
                            ` : filteredMenu.map(m => {
                                const isSwiggy = m.isAvailableSwiggy !== false && m.is_available_swiggy !== false;
                                const isZomato = m.isAvailableZomato !== false && m.is_available_zomato !== false;
                                const isActive = m.active !== false;
                                const rawId = String(m.id || '');
                                const safeId = escapeHTML(rawId);
                                const code = m.itemCode || m.item_number || m.id || '-';
                                const itemOrg = getItemOrg(m);
                                const orgBadge = getOrgBadgeHTML(itemOrg);
                                const gstVal = m.gstRate ?? m.gst_rate ?? 5;
                                const priceVal = Number(m.price || 0);
                                const isEditingInline = inlineEditId === rawId;
                                const rowSync = syncStateMap[rawId];

                                return `
                                    <tr>
                                        <td>
                                            <div class="monogram-badge badge-blue" style="font-size: 11px;">
                                                ${escapeHTML((m.name || 'IT').substring(0, 2).toUpperCase())}
                                            </div>
                                        </td>
                                        ${vis.code ? `<td class="code-mono" style="font-weight: 600; color: var(--text-primary); font-family: monospace;">${escapeHTML(code)}</td>` : ''}
                                        <td style="font-weight: 600; color: var(--text-primary);">
                                            <div>${escapeHTML(m.name || '')}</div>
                                            ${rowSync === 'saving' ? '<span style="font-size: 10.5px; color: var(--warning-text); font-weight: 600;">Syncing...</span>' : ''}
                                            ${rowSync === 'synced' ? '<span style="font-size: 10.5px; color: var(--success-text); font-weight: 600;">Saved &amp; synced</span>' : ''}
                                        </td>
                                        ${vis.category ? `<td><span style="background: var(--bg-surface-secondary); color: var(--text-secondary); border: 1px solid var(--border); padding: 3px 8px; border-radius: 4px; font-size: 12px; font-weight: 500;">${escapeHTML(m.category || 'General')}</span></td>` : ''}
                                        ${vis.org ? `<td>${orgBadge}</td>` : ''}
                                        ${vis.price ? `
                                            <td class="tabular-nums">
                                                ${isEditingInline ? `
                                                    <div style="display: flex; align-items: center; gap: 4px;">
                                                        <input type="number" id="pos-inline-price-${safeId}" class="form-input tabular-nums" value="${escapeHTML(priceVal)}" step="1" min="1" style="width: 84px; padding: 4px 8px; font-size: 12.5px; font-weight: 700;" onkeydown="window.handlePosInlineKey(event, '${safeId}')">
                                                    </div>
                                                ` : `
                                                    <button type="button" onclick="window.startPosInlineEdit('${safeId}')" title="Click for inline quick-edit" style="background: transparent; border: 1px dashed transparent; border-radius: 4px; padding: 3px 6px; font-weight: 700; color: var(--text-primary); cursor: pointer; display: inline-flex; align-items: center; gap: 5px; font-family: inherit;" onmouseover="this.style.borderColor='var(--accent)'; this.style.background='var(--accent-light)';" onmouseout="this.style.borderColor='transparent'; this.style.background='transparent';">
                                                        <span>${formatINR(priceVal)}</span>
                                                        <span style="opacity: 0.55; display: inline-flex;">${icons.edit}</span>
                                                    </button>
                                                `}
                                            </td>
                                        ` : ''}
                                        ${vis.gst ? `
                                            <td class="tabular-nums">
                                                ${isEditingInline ? `
                                                    <div style="display: flex; align-items: center; gap: 4px;">
                                                        <input type="number" id="pos-inline-gst-${safeId}" class="form-input tabular-nums" value="${escapeHTML(gstVal)}" step="0.5" min="0" max="100" style="width: 68px; padding: 4px 8px; font-size: 12.5px;" onkeydown="window.handlePosInlineKey(event, '${safeId}')">
                                                        <button type="button" class="btn btn-sm btn-primary" style="padding: 4px 7px;" onclick="window.savePosInlineEdit('${safeId}')" title="Save Price & GST">${icons.check}</button>
                                                        <button type="button" class="btn btn-sm btn-secondary" style="padding: 4px 7px;" onclick="window.cancelPosInlineEdit()" title="Cancel">${icons.cross}</button>
                                                    </div>
                                                ` : `
                                                    <button type="button" onclick="window.startPosInlineEdit('${safeId}')" title="Click to quick-edit GST %" style="background: transparent; border: 1px dashed transparent; border-radius: 4px; padding: 3px 6px; color: var(--text-muted); font-weight: 600; cursor: pointer; font-family: inherit;" onmouseover="this.style.borderColor='var(--accent)'; this.style.color='var(--text-primary)';" onmouseout="this.style.borderColor='transparent'; this.style.color='var(--text-muted)';">
                                                        ${escapeHTML(gstVal)}%
                                                    </button>
                                                `}
                                            </td>
                                        ` : ''}
                                        ${vis.posActive ? `
                                            <td style="text-align: center;">
                                                <label class="toggle-switch">
                                                    <input type="checkbox" ${isActive ? 'checked' : ''} onchange="window.toggleMenuChannel('${safeId}', 'active', this.checked)">
                                                    <span class="toggle-slider"></span>
                                                </label>
                                            </td>
                                        ` : ''}
                                        ${vis.swiggy ? `
                                            <td style="text-align: center;">
                                                <label class="toggle-switch">
                                                    <input type="checkbox" ${isSwiggy ? 'checked' : ''} onchange="window.toggleMenuChannel('${safeId}', 'is_available_swiggy', this.checked)">
                                                    <span class="toggle-slider"></span>
                                                </label>
                                            </td>
                                        ` : ''}
                                        ${vis.zomato ? `
                                            <td style="text-align: center;">
                                                <label class="toggle-switch">
                                                    <input type="checkbox" ${isZomato ? 'checked' : ''} onchange="window.toggleMenuChannel('${safeId}', 'is_available_zomato', this.checked)">
                                                    <span class="toggle-slider"></span>
                                                </label>
                                            </td>
                                        ` : ''}
                                        <td style="text-align: right; white-space: nowrap;">
                                            ${isEditingInline && (!vis.price || !vis.gst) ? `
                                                <button type="button" class="btn btn-sm btn-primary" onclick="window.savePosInlineEdit('${safeId}')">${icons.check} Save</button>
                                                <button type="button" class="btn btn-sm btn-secondary" onclick="window.cancelPosInlineEdit()">Cancel</button>
                                            ` : `
                                                <button type="button" class="btn btn-sm btn-secondary" onclick="window.inspectPosItem('${safeId}')">Inspect</button>
                                                <button type="button" class="btn btn-sm btn-secondary" style="margin-left: 4px;" onclick="window.openPosEditModal('${safeId}')">Edit</button>
                                                <button type="button" class="btn btn-sm btn-secondary" style="color: var(--danger); margin-left: 4px;" onclick="window.deleteMenuItem('${safeId}')" title="Delete Product">
                                                    ${icons.trash}
                                                </button>
                                            `}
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
// FACETED TOOLBAR, DENSITY & INLINE QUICK-EDIT CONTROLLERS
// ==========================================
window.togglePosPopover = (name, event) => {
    if (event) event.stopPropagation();
    window.posActivePopover = window.posActivePopover === name ? null : name;
    if (window.renderTabContentDOM) window.renderTabContentDOM();
};

window.setPosFilter = (type, value) => {
    if (type === 'category') window.posCategoryFilter = value;
    if (type === 'org') window.posOrgFilter = value;
    if (type === 'status') window.posStatusFilter = value;
    window.posActivePopover = null;
    if (window.renderTabContentDOM) window.renderTabContentDOM();
};

window.resetPosFilters = () => {
    window.posCategoryFilter = 'All';
    window.posOrgFilter = 'All';
    window.posStatusFilter = 'All';
    window.searchQuery = '';
    window.posActivePopover = null;
    if (window.renderTabContentDOM) window.renderTabContentDOM();
};

window.togglePosDensity = () => {
    window.posTableDensity = window.posTableDensity === 'compact' ? 'default' : 'compact';
    if (window.renderTabContentDOM) window.renderTabContentDOM();
};

window.togglePosColumn = (colKey, checked) => {
    window.posVisibleCols = window.posVisibleCols || {};
    window.posVisibleCols[colKey] = checked;
    if (window.renderTabContentDOM) window.renderTabContentDOM();
};

window.startPosInlineEdit = (itemId) => {
    window.posInlineEditId = itemId;
    if (window.renderTabContentDOM) window.renderTabContentDOM();
    setTimeout(() => {
        const priceInput = document.getElementById(`pos-inline-price-${itemId}`) || document.getElementById(`pos-inline-gst-${itemId}`);
        if (priceInput) {
            priceInput.focus();
            priceInput.select();
        }
    }, 20);
};

window.cancelPosInlineEdit = () => {
    window.posInlineEditId = null;
    if (window.renderTabContentDOM) window.renderTabContentDOM();
};

window.handlePosInlineKey = (e, itemId) => {
    if (e.key === 'Enter') {
        e.preventDefault();
        window.savePosInlineEdit(itemId);
    } else if (e.key === 'Escape') {
        e.preventDefault();
        window.cancelPosInlineEdit();
    }
};

window.savePosInlineEdit = async (itemId) => {
    const db = getDB();
    const item = (db.menu || []).find(m => String(m.id) === String(itemId));
    if (!item) return;

    const priceEl = document.getElementById(`pos-inline-price-${itemId}`);
    const gstEl = document.getElementById(`pos-inline-gst-${itemId}`);

    const newPrice = priceEl ? parseFloat(priceEl.value) : Number(item.price || 0);
    const newGst = gstEl ? parseFloat(gstEl.value) : Number(item.gstRate ?? item.gst_rate ?? 5);

    if (Number.isNaN(newPrice) || newPrice <= 0) {
        showToast('Unit price must be greater than ₹0', 'error');
        return;
    }
    if (Number.isNaN(newGst) || newGst < 0 || newGst > 100) {
        showToast('GST slab must be between 0% and 100%', 'error');
        return;
    }

    window.posRowSyncState = window.posRowSyncState || {};
    window.posRowSyncState[itemId] = 'saving';
    window.posInlineEditId = null;
    if (window.renderTabContentDOM) window.renderTabContentDOM();

    const updatedItem = {
        ...item,
        price: newPrice,
        gstRate: newGst,
        gst_rate: newGst
    };

    try {
        const idx = db.menu.findIndex(m => String(m.id) === String(itemId));
        if (idx >= 0) db.menu[idx] = updatedItem;

        await SecureAPIConnector.upsert('menu', item.unitId || item.unit_id || 'unit-1', [updatedItem]);
        await saveDB(db);

        window.posRowSyncState[itemId] = 'synced';
        showToast(`${item.name} updated (${formatINR(newPrice)}, ${newGst}% GST)`, 'success');

        const activeUserId = window.state?.currentUser?.id || 'SYSTEM';
        const activeUnitId = window.state?.activeUnitId || item.unitId || 'unit-1';
        if (logAudit) logAudit(activeUserId, activeUnitId, 'INLINE_PRICE_UPDATE', `Updated ${item.name} to ₹${newPrice} (${newGst}% GST)`);
    } catch (e) {
        window.posRowSyncState[itemId] = 'error';
        showToast('Failed to sync quick-edit changes', 'error');
    } finally {
        if (window.renderTabContentDOM) window.renderTabContentDOM();
        setTimeout(() => {
            if (window.posRowSyncState && window.posRowSyncState[itemId] === 'synced') {
                delete window.posRowSyncState[itemId];
                if (window.renderTabContentDOM) window.renderTabContentDOM();
            }
        }, 2500);
    }
};

window.openPosEditModal = (itemId) => {
    const db = getDB();
    const item = (db.menu || []).find(m => String(m.id) === String(itemId));
    if (!item) return;
    window.openModal('menu', 'edit', item);
};

window.inspectPosItem = (itemId) => {
    const db = getDB();
    const item = (db.menu || []).find(m => String(m.id) === String(itemId));
    if (!item) return;

    const code = item.itemCode || item.item_number || item.id || '';
    const orgVal = getItemOrg(item);
    const gstVal = item.gstRate ?? item.gst_rate ?? 5;
    const safeId = escapeHTML(item.id);

    const bodyHTML = `
        <div style="display: flex; flex-direction: column; gap: 16px;">
            <div style="background: var(--bg-surface-secondary); border: 1px solid var(--border); border-radius: var(--radius-sm); padding: 14px; display: flex; justify-content: space-between; align-items: center; gap: 12px;">
                <div>
                    <div style="font-size: 11px; text-transform: uppercase; letter-spacing: 0.6px; color: var(--text-muted); font-weight: 700;">Catalog Record</div>
                    <div style="font-size: 15px; font-weight: 700; color: var(--text-primary); margin-top: 2px;">${escapeHTML(item.name || 'Unnamed Item')}</div>
                </div>
                ${getOrgBadgeHTML(orgVal)}
            </div>

            <div class="form-group">
                <label class="form-label">Organization &amp; Service Scope *</label>
                <select id="drawer-menu-org" class="form-select">
                    ${getPosOrgOptions().filter(o => o.value !== 'All').map(opt => `
                        <option value="${escapeHTML(opt.value)}" ${orgVal === opt.value ? 'selected' : ''}>${escapeHTML(opt.label)}</option>
                    `).join('')}
                </select>
            </div>

            <div class="form-group">
                <label class="form-label">Product Name *</label>
                <input type="text" id="drawer-menu-name" class="form-input" value="${escapeHTML(item.name || '')}">
            </div>

            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px;">
                <div class="form-group">
                    <label class="form-label">Category *</label>
                    <select id="drawer-menu-category" class="form-select">
                        <option value="Tiffins" ${item.category === 'Tiffins' ? 'selected' : ''}>Tiffins</option>
                        <option value="Meals" ${item.category === 'Meals' ? 'selected' : ''}>Meals</option>
                        <option value="Beverages" ${item.category === 'Beverages' ? 'selected' : ''}>Beverages</option>
                        <option value="Snacks" ${item.category === 'Snacks' ? 'selected' : ''}>Snacks</option>
                        <option value="Desserts" ${item.category === 'Desserts' ? 'selected' : ''}>Desserts</option>
                    </select>
                </div>
                <div class="form-group">
                    <label class="form-label">Item Code (Numbers Only) *</label>
                    <input type="text" id="drawer-menu-code" class="form-input code-mono" value="${escapeHTML(code)}" oninput="window.validateDrawerItemCode(this.value)">
                    <div id="drawer-menu-code-msg" style="font-size: 11px; color: var(--text-muted);">Numeric digits only.</div>
                </div>
            </div>

            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px;">
                <div class="form-group">
                    <label class="form-label">Unit Price (₹) *</label>
                    <input type="number" id="drawer-menu-price" class="form-input tabular-nums" value="${escapeHTML(item.price || 0)}" step="1">
                </div>
                <div class="form-group">
                    <label class="form-label">GST Slab (%)</label>
                    <input type="number" id="drawer-menu-gst" class="form-input tabular-nums" value="${escapeHTML(gstVal)}" step="0.5">
                </div>
            </div>
        </div>
    `;

    const footerHTML = `
        <button type="button" class="btn btn-secondary" onclick="window.closeSlideDrawer(); window.openPosEditModal('${safeId}');">Open Modal</button>
        <button type="button" class="btn btn-secondary" onclick="window.closeSlideDrawer()">Cancel</button>
        <button type="button" class="btn btn-primary" onclick="window.savePosDrawerItem('${safeId}')">Save Changes</button>
    `;

    openSlideDrawer(
        item.name || 'Product Inspector',
        `Code #${code} · ${item.category || 'General'}`,
        bodyHTML,
        footerHTML
    );
};

window.validateDrawerItemCode = (code) => {
    const msgEl = document.getElementById('drawer-menu-code-msg');
    if (!msgEl) return;
    if (!code || !/^\d+$/.test(code)) {
        msgEl.innerText = 'Code must be strictly numerical.';
        msgEl.style.color = 'var(--danger)';
    } else {
        msgEl.innerText = 'Valid numerical code format.';
        msgEl.style.color = 'var(--success-text)';
    }
};

window.savePosDrawerItem = async (itemId) => {
    const orgCode = document.getElementById('drawer-menu-org')?.value || 'ORG_RESTAURANT';
    const name = document.getElementById('drawer-menu-name')?.value.trim();
    const category = document.getElementById('drawer-menu-category')?.value || 'General';
    const price = parseFloat(document.getElementById('drawer-menu-price')?.value || 0);
    const gstRate = parseFloat(document.getElementById('drawer-menu-gst')?.value ?? 5);
    const itemCode = document.getElementById('drawer-menu-code')?.value.trim();

    if (!name || Number.isNaN(price) || price <= 0) {
        showToast('Please enter a valid product name and price', 'error');
        return;
    }
    if (!itemCode || !/^\d+$/.test(itemCode)) {
        showToast('Item Code is required and must be strictly numerical.', 'error');
        return;
    }

    const db = getDB();
    const idx = (db.menu || []).findIndex(m => String(m.id) === String(itemId));
    if (idx < 0) return;

    const existing = db.menu[idx];
    const updatedItem = {
        ...existing,
        name,
        category,
        price,
        gstRate,
        gst_rate: gstRate,
        itemCode,
        item_number: itemCode,
        orgCode,
        org_scope: orgCode,
        billing_entity: orgCode
    };

    showLoading('Saving product changes...');
    try {
        db.menu[idx] = updatedItem;
        await SecureAPIConnector.upsert('menu', existing.unitId || existing.unit_id || 'unit-1', [updatedItem]);
        await saveDB(db);
        closeSlideDrawer();
        showSuccessOverlay('Product item updated successfully');
    } catch (e) {
        showToast('Failed to update product item', 'error');
    } finally {
        hideLoading();
        if (window.renderTabContentDOM) window.renderTabContentDOM();
    }
};

// ==========================================
// PRESERVED CONTROLLERS (CHANNEL, DELETE, BULK PRICE, CSV)
// ==========================================
window.toggleMenuChannel = async (itemId, channel, status) => {
    const token = localStorage.getItem('sri_nathi_token') || localStorage.getItem('sri_nathi_jwt_token');
    try {
        const res = await fetch('/api/business/menu/channel-toggle', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${token}`
            },
            body: JSON.stringify({ id: itemId, channel, status, unitId: 'unit-1' })
        });
        const data = await res.json();
        if (res.ok && data.status === 'success') {
            showToast('Availability status updated', 'success');
            const db = getDB();
            if (db.menu) {
                const it = db.menu.find(m => m.id === itemId);
                if (it) {
                    it[channel] = status;
                    if (channel === 'is_available_swiggy') it.isAvailableSwiggy = status;
                    if (channel === 'is_available_zomato') it.isAvailableZomato = status;
                }
            }
            if (window.renderTabContentDOM) window.renderTabContentDOM();
        } else {
            showToast(data.detail || 'Failed to update channel status', 'error');
        }
    } catch (e) {
        showToast('Network communication error', 'error');
    }
};

window.deleteMenuItem = async (itemId) => {
    if (!confirm('Are you sure you want to remove this product from the catalog?')) return;
    const db = getDB();
    if (db.menu) {
        db.menu = db.menu.filter(m => m.id !== itemId);
        showLoading('Removing product from database...');
        try {
            await SecureAPIConnector.delete('menu', itemId, 'unit-1');
            await saveDB(db);
            showToast('Product removed successfully', 'success');
        } catch (e) {
            showToast('Failed to remove product', 'error');
        } finally {
            hideLoading();
            if (window.renderTabContentDOM) window.renderTabContentDOM();
        }
        const activeUserId = window.state?.currentUser?.id || 'SYSTEM';
        const activeUnitId = window.state?.activeUnitId || 'unit-1';
        if (logAudit) logAudit(activeUserId, activeUnitId, 'DELETE_MENU_ITEM', `Deleted menu item ${itemId}`);
    }
};

window.openBulkPriceModal = () => {
    const db = getDB();
    const categories = ['All', ...new Set((db.menu || []).map(m => m.category).filter(Boolean))];

    let modalEl = document.getElementById('business-modal');
    if (!modalEl) {
        modalEl = document.createElement('div');
        modalEl.id = 'business-modal';
        modalEl.className = 'modal-overlay';
        document.body.appendChild(modalEl);
    }

    modalEl.innerHTML = `
        <div class="modal-card" onclick="event.stopPropagation()">
            <div class="modal-header">
                <h3>Bulk Price Adjustment</h3>
                <button type="button" class="close-btn" onclick="window.closeModal()">&times;</button>
            </div>
            <div class="modal-body" style="padding: 24px;">
                <p style="font-size: 13px; color: var(--text-muted); margin-bottom: 16px;">
                    Adjust unit prices across a specific category or the entire product catalog. Changes will be saved directly to the database.
                </p>
                <div class="form-group" style="margin-bottom: 14px;">
                    <label class="form-label">Category</label>
                    <select id="bulk-price-category" class="form-select">
                        ${categories.map(c => `<option value="${escapeHTML(c)}">${escapeHTML(c)}</option>`).join('')}
                    </select>
                </div>
                <div style="display: flex; gap: 12px; margin-bottom: 14px;">
                    <div class="form-group" style="flex:1;">
                        <label class="form-label">Percentage Adjustment (%)</label>
                        <input type="number" id="bulk-price-percent" class="form-input" placeholder="e.g. 5 or -5" step="0.5">
                    </div>
                    <div class="form-group" style="flex:1;">
                        <label class="form-label">Or Fixed Value (₹)</label>
                        <input type="number" id="bulk-price-fixed" class="form-input" placeholder="e.g. 10 or -10" step="1">
                    </div>
                </div>
                <div class="form-group" style="margin-bottom: 24px;">
                    <label class="form-label">Price Rounding Method</label>
                    <select id="bulk-price-round" class="form-select">
                        <option value="1">Round to nearest ₹1.00</option>
                        <option value="5">Round to nearest ₹5.00</option>
                        <option value="10">Round to nearest ₹10.00</option>
                    </select>
                </div>
                <div style="display: flex; justify-content: flex-end; gap: 10px;">
                    <button type="button" class="btn btn-secondary" onclick="window.closeModal()">Cancel</button>
                    <button type="button" class="btn btn-primary" onclick="window.executeBulkPriceUpdate()">Apply Adjustments</button>
                </div>
            </div>
        </div>
    `;
    modalEl.classList.add('open');
};

window.executeBulkPriceUpdate = async () => {
    const category = document.getElementById('bulk-price-category').value;
    const percentage = parseFloat(document.getElementById('bulk-price-percent').value || 0);
    const fixedAmount = parseFloat(document.getElementById('bulk-price-fixed').value || 0);
    const roundToNearest = parseInt(document.getElementById('bulk-price-round').value || 1);

    if (percentage === 0 && fixedAmount === 0) {
        showToast('Please enter an adjustment percentage or fixed value', 'error');
        return;
    }

    showLoading('Applying price adjustments to database...');
    const token = localStorage.getItem('sri_nathi_token') || localStorage.getItem('sri_nathi_jwt_token');

    try {
        const res = await fetch('/api/business/menu/bulk-price-update', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${token}`
            },
            body: JSON.stringify({ category, percentage, fixedAmount, roundToNearest })
        });
        const data = await res.json();
        if (res.ok && data.status === 'success') {
            window.closeModal();
            showSuccessOverlay(data.message || 'Prices adjusted successfully.');
            if (window.syncBackend) await window.syncBackend();
            setTimeout(() => {
                if (window.renderTabContentDOM) window.renderTabContentDOM();
            }, 500);
        } else {
            showToast(data.detail || 'Failed to adjust prices', 'error');
        }
    } catch (e) {
        showToast('Communication error during price update', 'error');
    } finally {
        hideLoading();
    }
};

window.exportMenuCSV = () => {
    const db = getDB();
    const menu = db.menu || [];
    if (!menu.length) {
        showToast('No catalog items to export', 'error');
        return;
    }

    const headers = ['Item Code', 'Product Name', 'Category', 'Price', 'GST Rate', 'POS Status', 'Partner 1 Status', 'Partner 2 Status'];
    const rows = menu.map(m => [
        `"${String(m.itemCode || m.item_number || m.id || '').replace(/"/g, '""')}"`,
        `"${String(m.name || '').replace(/"/g, '""')}"`,
        `"${String(m.category || 'General').replace(/"/g, '""')}"`,
        m.price || 0,
        m.gstRate || m.gst_rate || 5,
        m.active !== false ? 'Active' : 'Inactive',
        m.isAvailableSwiggy !== false && m.is_available_swiggy !== false ? 'Active' : 'Inactive',
        m.isAvailableZomato !== false && m.is_available_zomato !== false ? 'Active' : 'Inactive'
    ]);

    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map(e => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `sri_nathi_catalog_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    showToast('Catalog exported to CSV', 'success');
};

window.openImportCatalogModal = openImportCatalogModal;
