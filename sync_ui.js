import { escapeHTML, formatDateTime } from './utils.js?v=3';

const SYNC_ICON_SVG = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"></polyline><polyline points="1 20 1 14 7 14"></polyline><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"></path></svg>`;
const CHECK_ICON_SVG = `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>`;
const ERROR_ICON_SVG = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line></svg>`;
const CLOSE_ICON_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>`;

let _hoveredTarget = null;
let _hideTimer = null;

const getBreakdown = () => {
    if (typeof window.getSyncBreakdown === 'function') {
        return window.getSyncBreakdown();
    }
    return {
        total: 0,
        localDiffTotal: 0,
        offlineQueueCount: 0,
        lastSyncAt: window.lastSyncTimestamp || null,
        lastSyncRelative: window.lastSyncTimestamp ? 'Synced' : 'Not synced yet',
        items: []
    };
};

const getSyncState = () => window._syncUIState || {
    status: 'idle',
    visible: false,
    pct: 0,
    activeStage: null,
    stageLabel: 'Ready',
    detail: '',
    error: null,
    durationMs: null,
    remainingAfter: 0,
    completedStages: [],
    stages: []
};

const ensurePopoverEl = () => {
    let el = document.getElementById('sync-hover-popover');
    if (!el) {
        el = document.createElement('div');
        el.id = 'sync-hover-popover';
        el.className = 'sync-hover-popover';
        el.setAttribute('role', 'tooltip');
        document.body.appendChild(el);
    }
    return el;
};

const ensureToastEl = () => {
    let el = document.getElementById('sync-toast-card');
    if (!el) {
        el = document.createElement('div');
        el.id = 'sync-toast-card';
        el.className = 'sync-toast-card';
        el.setAttribute('role', 'status');
        el.setAttribute('aria-live', 'polite');
        document.body.appendChild(el);
    }
    return el;
};

const renderPopoverContent = () => {
    const el = ensurePopoverEl();
    const bd = getBreakdown();
    const st = getSyncState();
    const isSyncing = st.status === 'syncing';
    const isErr = st.status === 'error';

    const dotClass = isSyncing ? 'syncing' : (isErr ? 'error' : (bd.total > 0 ? 'pending' : ''));
    const statusText = isSyncing
        ? `Syncing (${st.pct}%)`
        : (isErr ? 'Sync Error' : (bd.total > 0 ? `${bd.total} Pending` : 'Up to date'));
    const lastExact = bd.lastSyncAt ? formatDateTime(bd.lastSyncAt) : 'Never';
    const lastRel = bd.lastSyncRelative || (bd.lastSyncAt ? 'Synced' : 'Not synced yet');

    const rowsHTML = bd.items.length > 0
        ? bd.items.map(item => `
            <div class="sync-hover-row">
                <span>${escapeHTML(item.label)}</span>
                <span class="sync-hover-count tabular-nums">${Number(item.count)}</span>
            </div>
        `).join('')
        : `<div class="sync-hover-clear">
            <span>&#10003;</span>
            <span>No pending data — matches PostgreSQL</span>
        </div>`;

    el.innerHTML = `
        <div class="sync-hover-header">
            <span class="sync-hover-title">
                <span class="sync-status-dot ${dotClass}"></span>
                <span>Sync Status</span>
            </span>
            <span class="tabular-nums" style="font-size: 11px; font-weight: 700; color: ${isSyncing ? 'var(--accent)' : isErr ? 'var(--danger)' : bd.total > 0 ? 'var(--warning)' : 'var(--success)'};">
                ${escapeHTML(statusText)}
            </span>
        </div>
        <div class="sync-hover-meta">
            <span class="sync-hover-meta-label">Last Synced</span>
            <span class="sync-hover-meta-value tabular-nums">${escapeHTML(lastRel)}</span>
            <span style="font-size: 11px; color: var(--text-muted);" class="tabular-nums">${escapeHTML(lastExact)}</span>
        </div>
        <div class="sync-hover-list">
            <span class="sync-hover-meta-label" style="margin-bottom: 2px;">Data Yet to Sync (${bd.total})</span>
            ${rowsHTML}
        </div>
        <div class="sync-hover-footer">
            <span>${isSyncing ? escapeHTML(st.stageLabel || 'Running…') : 'Click to run 2-way sync'}</span>
            ${isSyncing ? `<strong class="tabular-nums">${st.pct}%</strong>` : ''}
        </div>
    `;
};

const positionPopover = (target) => {
    const el = ensurePopoverEl();
    const rect = target.getBoundingClientRect();
    const popW = el.offsetWidth || 286;
    const popH = el.offsetHeight || 190;
    const margin = 10;

    // Default: open above the button; if sidebar collapsed or tight top, open right/below
    let left = rect.left;
    let top = rect.top - popH - margin;

    if (rect.left < 280 && rect.width <= 60) {
        // Collapsed sidebar icon button: open to the right
        left = rect.right + margin;
        top = Math.min(window.innerHeight - popH - 12, Math.max(12, rect.bottom - popH));
    } else if (top < 12) {
        top = rect.bottom + margin;
    }

    if (left + popW > window.innerWidth - 12) {
        left = window.innerWidth - popW - 12;
    }
    if (left < 12) left = 12;

    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(top)}px`;
};

const showPopover = (target) => {
    if (_hideTimer) {
        clearTimeout(_hideTimer);
        _hideTimer = null;
    }
    _hoveredTarget = target;
    renderPopoverContent();
    const el = ensurePopoverEl();
    positionPopover(target);
    el.classList.add('open');
};

const hidePopoverSoon = () => {
    if (_hideTimer) clearTimeout(_hideTimer);
    _hideTimer = setTimeout(() => {
        const el = document.getElementById('sync-hover-popover');
        if (el) el.classList.remove('open');
        _hoveredTarget = null;
    }, 90);
};

const renderFloatingToast = (st) => {
    const el = ensureToastEl();
    if (!st.visible) {
        el.classList.remove('open', 'is-success', 'is-error');
        return;
    }

    const isSyncing = st.status === 'syncing';
    const isSuccess = st.status === 'success';
    const isError = st.status === 'error';

    el.classList.add('open');
    el.classList.toggle('is-success', isSuccess);
    el.classList.toggle('is-error', isError);

    const iconClass = isSuccess ? 'success' : (isError ? 'error' : 'syncing');
    const iconSvg = isSuccess ? CHECK_ICON_SVG : (isError ? ERROR_ICON_SVG : SYNC_ICON_SVG);
    const barClass = isSuccess ? 'success' : (isError ? 'error' : 'shimmer');
    const pct = isSuccess ? 100 : Math.max(0, Math.min(100, Number(st.pct || 0)));
    const stages = Array.isArray(st.stages) ? st.stages : [];
    const doneSet = new Set(st.completedStages || []);

    const stepsHTML = stages.map(s => {
        const isDone = isSuccess || doneSet.has(s.id);
        const isActive = isSyncing && st.activeStage === s.id;
        const cls = isDone ? 'done' : (isActive ? 'active' : '');
        return `
            <div class="sync-toast-step ${cls}">
                <span class="sync-toast-step-dot">${isDone ? '&#10003;' : ''}</span>
                <span>${escapeHTML(s.label)}</span>
            </div>
        `;
    }).join('');

    const durText = st.durationMs !== null && st.durationMs !== undefined
        ? `${(st.durationMs / 1000).toFixed(1)}s`
        : '';

    const footerHTML = isError
        ? `<span style="color: var(--danger);">${escapeHTML(st.error || 'Please try again')}</span>
           <button type="button" class="btn btn-sm btn-primary" onclick="window.syncBackend({ manual: true })">Retry</button>`
        : (isSuccess
            ? `<span>Completed in ${escapeHTML(durText || '0.1s')}</span>
               <strong style="color: ${st.remainingAfter === 0 ? 'var(--success)' : 'var(--warning)'};">${st.remainingAfter === 0 ? '0 pending' : `${st.remainingAfter} pending`}</strong>`
            : `<span>Two-way sync active</span>
               <span>${escapeHTML(window.lastSyncTimestamp ? `Last: ${window.formatRelativeSyncTime(window.lastSyncTimestamp)}` : 'Initial sync')}</span>`);

    el.innerHTML = `
        <div class="sync-toast-head">
            <div class="sync-toast-icon ${iconClass}">${iconSvg}</div>
            <div class="sync-toast-title-wrap">
                <div class="sync-toast-title">${escapeHTML(st.stageLabel || 'Synchronizing…')}</div>
                <div class="sync-toast-detail">${escapeHTML(st.detail || '')}</div>
            </div>
            <span class="sync-toast-pct">${pct}%</span>
            <button type="button" class="sync-toast-close" onclick="window.dismissSyncToast && window.dismissSyncToast()" title="Dismiss">
                ${CLOSE_ICON_SVG}
            </button>
        </div>
        <div class="sync-toast-bar-track">
            <div class="sync-toast-bar-fill ${barClass}" style="width: ${pct}%;"></div>
        </div>
        <div class="sync-toast-steps">${stepsHTML}</div>
        <div class="sync-toast-footer">${footerHTML}</div>
    `;
};

const updateInlineSyncControls = (st) => {
    const isSyncing = st.status === 'syncing';
    const isSuccess = st.status === 'success';
    const isError = st.status === 'error';
    const pct = isSuccess ? 100 : Math.max(0, Math.min(100, Number(st.pct || 0)));

    // Sidebar inline progress bar
    const wrap = document.getElementById('sidebar-sync-progress');
    const fill = document.getElementById('sidebar-sync-progress-fill');
    const pctEl = document.getElementById('sidebar-sync-progress-pct');
    const stageEl = document.getElementById('sidebar-sync-progress-stage');

    if (wrap) wrap.classList.toggle('active', isSyncing || isSuccess || isError);
    if (fill) {
        fill.style.width = `${pct}%`;
        fill.className = `sync-inline-fill ${isSuccess ? 'success' : (isError ? 'error' : 'shimmer')}`;
    }
    if (pctEl) pctEl.textContent = `${pct}%`;
    if (stageEl) stageEl.textContent = isSyncing ? (st.stageLabel || 'Syncing…') : (isSuccess ? 'Synchronized' : (isError ? 'Sync failed' : ''));

    // Sidebar status dot & text
    const syncDot = document.getElementById('sidebar-sync-dot');
    const syncTitle = document.getElementById('sidebar-sync-status-text');
    if (syncDot) {
        syncDot.classList.toggle('syncing', isSyncing);
        syncDot.classList.toggle('error', isError);
    }
    if (syncTitle) {
        if (isSyncing) syncTitle.textContent = `Syncing… ${pct}%`;
        else if (isSuccess) syncTitle.textContent = 'Synchronized ✓';
        else if (isError) syncTitle.textContent = 'Sync Error';
    }

    // All sync trigger buttons (sidebar + overview + infrastructure)
    document.querySelectorAll('[data-sync-trigger="true"]').forEach(btn => {
        let fillSpan = btn.querySelector('.sync-btn-fill');
        if (!fillSpan) {
            fillSpan = document.createElement('span');
            fillSpan.className = 'sync-btn-fill';
            btn.prepend(fillSpan);
        }
        fillSpan.style.width = isSyncing ? `${pct}%` : (isSuccess ? '100%' : '0%');
        btn.classList.toggle('is-syncing', isSyncing);
        btn.classList.toggle('is-success', isSuccess);
        btn.classList.toggle('is-error', isError);

        const labelSpan = btn.querySelector('.sync-btn-label');
        if (labelSpan) {
            const idleLabel = labelSpan.dataset.idleLabel || labelSpan.textContent;
            if (!labelSpan.dataset.idleLabel) labelSpan.dataset.idleLabel = idleLabel;
            if (isSyncing) labelSpan.textContent = `Syncing ${pct}%`;
            else if (isSuccess) labelSpan.textContent = 'Synced ✓';
            else if (isError) labelSpan.textContent = 'Retry Sync';
            else labelSpan.textContent = idleLabel;
        }
    });
};

export const initSyncUI = () => {
    if (window._syncUIInitialized) return;
    window._syncUIInitialized = true;

    window.addEventListener('sri-nathi:sync-progress', (e) => {
        const st = e.detail || getSyncState();
        updateInlineSyncControls(st);
        renderFloatingToast(st);
        if (_hoveredTarget && document.body.contains(_hoveredTarget)) {
            renderPopoverContent();
            positionPopover(_hoveredTarget);
        }
    });

    document.addEventListener('mouseover', (e) => {
        const target = e.target.closest?.('[data-sync-popover="true"]');
        if (target && target !== _hoveredTarget) {
            showPopover(target);
        }
    });

    document.addEventListener('mouseout', (e) => {
        const fromTarget = e.target.closest?.('[data-sync-popover="true"]');
        if (!fromTarget) return;
        const related = e.relatedTarget?.closest?.('[data-sync-popover="true"]');
        if (related !== fromTarget) {
            hidePopoverSoon();
        }
    });

    document.addEventListener('focusin', (e) => {
        const target = e.target.closest?.('[data-sync-popover="true"]');
        if (target) showPopover(target);
    });

    document.addEventListener('focusout', (e) => {
        const target = e.target.closest?.('[data-sync-popover="true"]');
        if (target) hidePopoverSoon();
    });

    window.addEventListener('scroll', () => {
        if (_hoveredTarget && document.body.contains(_hoveredTarget)) {
            positionPopover(_hoveredTarget);
        }
    }, true);

    window.addEventListener('resize', () => {
        if (_hoveredTarget && document.body.contains(_hoveredTarget)) {
            positionPopover(_hoveredTarget);
        }
    });
};
