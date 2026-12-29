import { SecureAPIConnector } from '/shared/db.js?v=17';
import {
    API_BASE,
    escapeHTML,
    formatDateTime,
    getIcons,
    infoIcon,
    openSlideDrawer,
    closeSlideDrawer,
    renderEmptyState,
    showLoading,
    hideLoading,
    showToast
} from '../utils.js?v=3';

const getState = () => {
    if (!window._marketingAIState) {
        window._marketingAIState = {
            loading: false,
            loaded: false,
            generating: false,
            statusFilter: 'new', // 'new' | 'approved' | 'dismissed' | 'all'
            insights: [],
            summary: {
                new_count: 0,
                approved_month: 0,
                tokens_month: 0,
                monthly_token_budget: 500000,
                cost_month_usd: 0,
                last_run_at: null,
                model_id: 'claude-haiku-4-5',
                is_non_transacting: false
            }
        };
    }
    return window._marketingAIState;
};

const apiCall = async (url, options = {}) => {
    const fullUrl = url.startsWith('http') ? url : `${API_BASE}${url}`;
    const method = (options.method || 'GET').toUpperCase();
    const hdrs = SecureAPIConnector?.getHeaders
        ? SecureAPIConnector.getHeaders(method, fullUrl, options.body || '')
        : { 'Content-Type': 'application/json' };
    if (!hdrs['Authorization']) {
        const token = localStorage.getItem('sri_nathi_jwt_token')
            || localStorage.getItem('sri_nathi_token')
            || sessionStorage.getItem('sri_nathi_session_token');
        if (token) hdrs['Authorization'] = `Bearer ${token}`;
    }
    return fetch(fullUrl, { ...options, headers: { ...hdrs, ...(options.headers || {}) }, cache: 'no-store' });
};

const parseEnvelope = async (res) => {
    const json = await res.json().catch(() => ({}));
    return {
        ok: res.ok && json.status !== 'error',
        data: json.data !== undefined ? json.data : json,
        message: json.message || json.detail || ''
    };
};

const getActiveUnitScope = () => {
    const b = window.activeBranchScope;
    if (b && b !== 'ALL') return String(b);
    const g = window.activeOrgScope;
    if (g && ['org_mgmt', 'mgmt', 'org_ventures'].includes(String(g).toLowerCase())) return String(g);
    return 'ALL';
};

const rerender = () => {
    if (window.currentTab === 'marketing_ai' && window.renderTabContentDOM) {
        window.renderTabContentDOM();
    }
};

export const loadMarketingAIData = async (force = false) => {
    const st = getState();
    if (st.loading && !force) return;
    st.loading = true;
    try {
        const unit = getActiveUnitScope();
        const status = st.statusFilter || 'all';
        const res = await apiCall(`/api/business/marketing-ai/insights?unit_id=${encodeURIComponent(unit)}&status=${encodeURIComponent(status)}&limit=100`).then(parseEnvelope);
        if (res.ok) {
            st.insights = Array.isArray(res.data?.insights) ? res.data.insights : [];
            if (res.data?.summary) st.summary = { ...st.summary, ...res.data.summary };
        }
        st.loaded = true;
    } catch (err) {
        showToast(err?.message || 'Failed to load AI insights', 'error');
    } finally {
        st.loading = false;
        rerender();
    }
};
window.refreshMarketingAIData = () => loadMarketingAIData(true);

const prioPill = (p) => {
    const k = String(p || 'medium').toLowerCase();
    if (k === 'high') return `<span class="int-status-pill failed"><span class="int-dot"></span>High</span>`;
    if (k === 'low') return `<span class="int-status-pill unverified"><span class="int-dot"></span>Low</span>`;
    return `<span class="int-status-pill degraded"><span class="int-dot"></span>Medium</span>`;
};

const channelLabel = (ch) => ({
    whatsapp: 'WhatsApp',
    instagram: 'Instagram',
    offer: 'Offer',
    catering_outreach: 'Catering',
    menu: 'Menu'
}[String(ch || '').toLowerCase()] || ch);

const renderCard = (ins) => {
    const id = escapeHTML(ins.id);
    const isNew = ins.status === 'new';
    const aud = Number(ins.estimated_audience || 0);
    return `
        <article class="int-service-card" style="display:flex; flex-direction:column; gap:10px;">
            <div style="display:flex; align-items:flex-start; justify-content:space-between; gap:8px;">
                <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
                    ${prioPill(ins.priority)}
                    <span class="int-scope-pill global">${escapeHTML(ins.unit_id || 'ALL')}</span>
                    <span class="int-mode-pill">${escapeHTML(channelLabel(ins.suggested_channel))}</span>
                    ${aud > 0 ? `<span class="int-vault-chip">~${aud} audience</span>` : ''}
                </div>
                <span class="int-mode-pill ${ins.status === 'approved' ? 'live' : ''}">${escapeHTML(String(ins.status || 'new').toUpperCase())}</span>
            </div>

            <div>
                <h3 class="int-card-title" style="font-size:13.5px; margin-bottom:4px;">${escapeHTML(ins.title)}</h3>
                <div style="font-size:12px; color:var(--text-secondary); line-height:1.45;">${escapeHTML(ins.rationale || '')}</div>
            </div>

            ${(ins.draft_copy_en || ins.draft_copy_ta) ? `
                <details style="border:1px solid var(--border); border-radius:8px; padding:8px 10px; background:var(--bg-surface-secondary);">
                    <summary style="cursor:pointer; font-size:11.5px; font-weight:600; color:var(--text-primary);">Draft Copy (EN / TA)</summary>
                    <div style="margin-top:8px; display:flex; flex-direction:column; gap:6px; font-size:12px;">
                        ${ins.draft_copy_en ? `<div><strong style="color:var(--text-muted); font-size:10.5px;">EN</strong><div style="color:var(--text-primary); margin-top:2px;">${escapeHTML(ins.draft_copy_en)}</div></div>` : ''}
                        ${ins.draft_copy_ta ? `<div><strong style="color:var(--text-muted); font-size:10.5px;">TA</strong><div style="color:var(--text-primary); margin-top:2px;">${escapeHTML(ins.draft_copy_ta)}</div></div>` : ''}
                    </div>
                </details>
            ` : ''}

            <div class="int-card-footer" style="margin-top:auto;">
                <span class="int-card-tested">${escapeHTML(formatDateTime(ins.created_at))}</span>
                <div style="display:flex; align-items:center; gap:6px;">
                    ${isNew ? `
                        <button type="button" class="btn btn-sm btn-secondary" onclick="window.dismissMarketingInsight('${id}')">Dismiss</button>
                        <button type="button" class="btn btn-sm btn-primary" onclick="window.openApproveInsightDrawer('${id}')">Approve Draft</button>
                    ` : (ins.linked_entity_id ? `<code class="code-mono" style="font-size:10.5px; color:var(--text-muted);">${escapeHTML(ins.linked_entity_id)}</code>` : '')}
                </div>
            </div>
        </article>
    `;
};

export const renderMarketingAITab = () => {
    const icons = getIcons();
    const st = getState();
    if (!st.loaded && !st.loading) {
        setTimeout(() => loadMarketingAIData(false), 10);
    }

    const s = st.summary || {};
    const pct = s.monthly_token_budget > 0 ? Math.min(100, Math.round(((s.tokens_month || 0) / s.monthly_token_budget) * 100)) : 0;
    const isMgmt = Boolean(s.is_non_transacting) || ['org_mgmt', 'mgmt', 'org_ventures'].includes(getActiveUnitScope().toLowerCase());

    return `
        <div class="content-wrapper">
            <div class="page-header-block">
                <div class="page-title-text">
                    <h1>AI Marketing Insights ${infoIcon('Standalone Claude analytics worker reading aggregated DB metrics with zero customer PII.')}</h1>
                </div>
                <div class="page-header-actions">
                    <button type="button" class="btn btn-secondary" onclick="window.openMarketingAIRunsDrawer()">
                        ${icons.activity} Run History
                    </button>
                    <button type="button" class="btn btn-secondary" onclick="window.navigateTab('integrations')">
                        ${icons.integrations} Claude Settings
                    </button>
                    <button type="button" class="btn btn-primary" onclick="window.generateMarketingInsightsNow()" ${st.generating || isMgmt ? 'disabled' : ''}>
                        ${icons.refresh} ${st.generating ? 'Analyzing…' : 'Generate Now'}
                    </button>
                </div>
            </div>

            <div class="kpi-stamp-strip">
                <div class="kpi-stamp-card">
                    <div class="kpi-stamp-icon">${icons.activity}</div>
                    <div class="kpi-stamp-meta">
                        <div class="kpi-stamp-val tabular-nums">${s.new_count || 0}</div>
                        <div class="kpi-stamp-label">Pending Review ${infoIcon('New insight cards waiting for Approve or Dismiss.')}</div>
                    </div>
                </div>
                <div class="kpi-stamp-card">
                    <div class="kpi-stamp-icon" style="background:var(--success-bg); color:var(--success); border-color:var(--success-border);">${icons.check}</div>
                    <div class="kpi-stamp-meta">
                        <div class="kpi-stamp-val tabular-nums">${s.approved_month || 0}</div>
                        <div class="kpi-stamp-label">Approved (This Month)</div>
                    </div>
                </div>
                <div class="kpi-stamp-card">
                    <div class="kpi-stamp-icon">${icons.shield}</div>
                    <div class="kpi-stamp-meta">
                        <div class="kpi-stamp-val tabular-nums">${pct}%</div>
                        <div class="kpi-stamp-label">Token Budget (${(s.tokens_month || 0).toLocaleString()} / ${(s.monthly_token_budget || 0).toLocaleString()})</div>
                    </div>
                </div>
                <div class="kpi-stamp-card">
                    <div class="kpi-stamp-icon">${icons.clock || icons.refresh}</div>
                    <div class="kpi-stamp-meta">
                        <div class="kpi-stamp-val" style="font-size:13px;">${s.last_run_at ? escapeHTML(formatDateTime(s.last_run_at)) : 'Never'}</div>
                        <div class="kpi-stamp-label">${escapeHTML(s.model_id || 'claude-haiku-4-5')} · $${Number(s.cost_month_usd || 0).toFixed(4)}</div>
                    </div>
                </div>
            </div>

            <div class="filter-bar" style="margin-bottom:16px;">
                <div class="filter-bar-left" style="gap:6px;">
                    ${['new', 'approved', 'dismissed', 'all'].map(f => `
                        <button type="button" class="pill-btn ${st.statusFilter === f ? 'active' : ''}" onclick="window.setMarketingAIStatusFilter('${f}')">
                            ${f.charAt(0).toUpperCase() + f.slice(1)}
                        </button>
                    `).join('')}
                </div>
                <span class="int-scope-pill ${isMgmt ? 'mgmt' : 'global'}">${isMgmt ? 'Non-transacting (MGMT)' : `Scope: ${escapeHTML(getActiveUnitScope())}`}</span>
            </div>

            ${isMgmt ? renderEmptyState('Non-transacting management entity', 'Select All Locations or an operating branch from the top-bar filter.') :
                (!st.insights.length ? renderEmptyState('No marketing insights yet', 'Click Generate Now to analyze current branch, catering, and customer signals.') :
                    `<div class="int-card-grid">${st.insights.map(renderCard).join('')}</div>`)}
        </div>
    `;
};

window.setMarketingAIStatusFilter = (status) => {
    getState().statusFilter = status;
    loadMarketingAIData(true);
};

window.generateMarketingInsightsNow = async () => {
    const st = getState();
    st.generating = true;
    rerender();
    try {
        const unit = getActiveUnitScope();
        const res = await apiCall('/api/business/marketing-ai/generate', {
            method: 'POST',
            body: JSON.stringify({ unit_id: unit, mode: 'manual', send_email: false })
        }).then(parseEnvelope);
        if (!res.ok) {
            showToast(res.message || 'Generation failed', 'error');
            return;
        }
        showToast(res.message || 'Insights generated', 'success');
        st.statusFilter = 'new';
        await loadMarketingAIData(true);
    } finally {
        st.generating = false;
        rerender();
    }
};

window.openApproveInsightDrawer = (insightId) => {
    const ins = getState().insights.find(x => x.id === insightId);
    if (!ins) return;
    openSlideDrawer(
        'Approve & Create Draft',
        `${channelLabel(ins.suggested_channel)} · ${ins.unit_id || 'ALL'}`,
        `
            <div class="int-probe-banner warn" style="margin-bottom:12px;">
                Creates a <strong>draft</strong> record only — nothing is sent to customers automatically.
            </div>
            <div class="form-group" style="margin-bottom:12px;">
                <label class="form-label">English Copy</label>
                <textarea id="ai-approve-en" class="form-input" rows="4">${escapeHTML(ins.draft_copy_en || '')}</textarea>
            </div>
            <div class="form-group">
                <label class="form-label">Tamil Copy</label>
                <textarea id="ai-approve-ta" class="form-input" rows="4">${escapeHTML(ins.draft_copy_ta || '')}</textarea>
            </div>
        `,
        `
            <button type="button" class="btn btn-secondary" onclick="window.closeSlideDrawer()">Cancel</button>
            <button type="button" class="btn btn-primary" onclick="window.confirmApproveMarketingInsight('${escapeHTML(insightId)}')">Create Draft</button>
        `
    );
};

window.confirmApproveMarketingInsight = async (insightId) => {
    const draft_copy_en = document.getElementById('ai-approve-en')?.value || '';
    const draft_copy_ta = document.getElementById('ai-approve-ta')?.value || '';
    showLoading('Creating draft...');
    try {
        const res = await apiCall(`/api/business/marketing-ai/insights/${encodeURIComponent(insightId)}/approve`, {
            method: 'POST',
            body: JSON.stringify({ draft_copy_en, draft_copy_ta })
        }).then(parseEnvelope);
        if (!res.ok) {
            showToast(res.message || 'Approve failed', 'error');
            return;
        }
        showToast(res.message || 'Draft created', 'success');
        closeSlideDrawer();
        await loadMarketingAIData(true);
    } finally {
        hideLoading();
    }
};

window.dismissMarketingInsight = async (insightId) => {
    const res = await apiCall(`/api/business/marketing-ai/insights/${encodeURIComponent(insightId)}/dismiss`, { method: 'POST' }).then(parseEnvelope);
    if (res.ok) {
        showToast('Insight dismissed', 'success');
        await loadMarketingAIData(true);
    } else {
        showToast(res.message || 'Dismiss failed', 'error');
    }
};

window.openMarketingAIRunsDrawer = async () => {
    openSlideDrawer('AI Agent Run History', '', '<div style="padding:16px;color:var(--text-muted);">Loading...</div>', '<button type="button" class="btn btn-secondary" onclick="window.closeSlideDrawer()">Close</button>');
    const res = await apiCall('/api/business/marketing-ai/runs?limit=25').then(parseEnvelope);
    const rows = Array.isArray(res.data) ? res.data : [];
    const body = rows.length ? `
        <table class="corp-table">
            <thead><tr><th>Time</th><th>Engine</th><th>Status</th><th>Tokens</th><th>Cost</th></tr></thead>
            <tbody>
                ${rows.map(r => `
                    <tr>
                        <td class="code-mono" style="font-size:11px;">${escapeHTML(formatDateTime(r.started_at))}</td>
                        <td style="font-size:11.5px;">${escapeHTML(r.provider)} · ${escapeHTML(r.model_id || '')}</td>
                        <td><span class="int-mode-pill ${r.status === 'completed' ? 'live' : (r.status === 'fallback' ? 'test' : '')}">${escapeHTML(String(r.status || '').toUpperCase())}</span></td>
                        <td class="tabular-nums" style="font-size:11.5px;">${((r.input_tokens || 0) + (r.output_tokens || 0)).toLocaleString()}</td>
                        <td class="tabular-nums" style="font-size:11.5px;">$${Number(r.estimated_cost_usd || 0).toFixed(4)}</td>
                    </tr>
                `).join('')}
            </tbody>
        </table>
    ` : renderEmptyState('No runs yet', 'Trigger Generate Now to run your first analysis.');
    openSlideDrawer(`AI Agent Run History (${rows.length})`, 'Token usage & fallback telemetry', body, '<button type="button" class="btn btn-secondary" onclick="window.closeSlideDrawer()">Close</button>');
};
