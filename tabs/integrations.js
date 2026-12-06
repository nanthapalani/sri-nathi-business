import {
    getIcons,
    showToast,
    showLoading,
    hideLoading,
    showSuccessOverlay,
    openSlideDrawer,
    renderEmptyState,
    escapeHTML,
    formatDateTime
} from '../utils.js';
import { getDB, SecureAPIConnector } from '/shared/db.js?v=14';

const getIntegrationState = () => {
    if (!window._integrationsState) {
        window._integrationsState = {
            loaded: false,
            loading: false,
            integrations: null,
            emailSettings: null,
            webhookRules: [],
            webhookLogs: [],
            rulesError: null,
            logsError: null,
            showNewRuleForm: false,
            lastTestEmail: null
        };
    }
    return window._integrationsState;
};

const apiCall = async (url, options = {}) => {
    if (SecureAPIConnector && typeof SecureAPIConnector.fetch === 'function') {
        return await SecureAPIConnector.fetch(url, options);
    }
    const token = localStorage.getItem('sri_nathi_token') || localStorage.getItem('sri_nathi_jwt_token');
    const headers = {
        'Content-Type': 'application/json',
        ...(token ? { 'Authorization': `Bearer ${token}` } : {}),
        ...(options.headers || {})
    };
    return await fetch(url, { ...options, headers });
};

const parseEnvelope = async (res) => {
    if (!res) return { ok: false, status: 0, payload: null };
    let payload = null;
    try {
        payload = await res.json();
    } catch (_) {
        payload = null;
    }
    return { ok: res.ok, status: res.status, payload };
};

export const loadIntegrationsData = async (force = false) => {
    const state = getIntegrationState();
    if (state.loading) return;
    if (state.loaded && !force) return;

    state.loading = true;
    try {
        const [intRes, emailRes, rulesRes, logsRes] = await Promise.all([
            apiCall('/api/business/integrations').then(parseEnvelope).catch(() => ({ ok: false, payload: null })),
            apiCall('/api/business/email-settings').then(parseEnvelope).catch(() => ({ ok: false, payload: null })),
            apiCall('/api/business/webhooks/rules').then(parseEnvelope).catch(() => ({ ok: false, payload: null })),
            apiCall('/api/business/webhooks/logs?limit=25').then(parseEnvelope).catch(() => ({ ok: false, payload: null }))
        ]);

        if (intRes.ok && intRes.payload) {
            const cfg = intRes.payload.data || intRes.payload;
            if (cfg && typeof cfg === 'object') {
                state.integrations = cfg;
                window.integrationsConfig = cfg;
            }
        }

        if (emailRes.ok && emailRes.payload) {
            const raw = emailRes.payload.data?.settings || emailRes.payload.settings || emailRes.payload.data || emailRes.payload;
            if (raw && typeof raw === 'object') {
                state.emailSettings = raw;
            }
        }

        if (rulesRes.ok && rulesRes.payload) {
            state.webhookRules = Array.isArray(rulesRes.payload.data)
                ? rulesRes.payload.data
                : (Array.isArray(rulesRes.payload) ? rulesRes.payload : []);
            state.rulesError = null;
        } else if (rulesRes.status === 403) {
            state.rulesError = 'Admin permissions required to view webhook rules.';
        } else if (!rulesRes.ok) {
            state.rulesError = rulesRes.payload?.detail || 'Unable to load webhook rules.';
        }

        if (logsRes.ok && logsRes.payload) {
            state.webhookLogs = Array.isArray(logsRes.payload.data)
                ? logsRes.payload.data
                : (Array.isArray(logsRes.payload) ? logsRes.payload : []);
            state.logsError = null;
        } else if (logsRes.status === 403) {
            state.logsError = 'Admin permissions required to view delivery logs.';
        } else if (!logsRes.ok) {
            state.logsError = logsRes.payload?.detail || 'Unable to load webhook delivery logs.';
        }

        state.loaded = true;
    } finally {
        state.loading = false;
        if (window.currentTab === 'integrations' && window.renderTabContentDOM) {
            window.renderTabContentDOM();
        }
    }
};
window.refreshIntegrationsData = () => loadIntegrationsData(true);

const resolveMailRoutes = (emailSettings, smtpCfg) => {
    const routesObj = emailSettings?.routes || {};
    const smtpUser = emailSettings?.smtp_user || smtpCfg?.username || emailSettings?.smtpUser || '';
    const smtpPassConfigured = Boolean(
        emailSettings?.smtp_pass ||
        emailSettings?.smtp_pass_configured ||
        emailSettings?.auth_ready ||
        smtpCfg?.password_configured ||
        smtpCfg?.password
    );
    const baseAuthReady = Boolean((emailSettings?.smtp_host || smtpCfg?.host) && smtpUser && smtpPassConfigured);

    const routeSpecs = [
        {
            key: 'default',
            label: 'Default / OTP & Console Auth',
            purpose: 'Login verification OTPs, security alerts & fallback notifications',
            fromEmail: routesObj.default?.from_email || emailSettings?.from_email || smtpUser || 'info@srinathi.in',
            envVar: 'SMTP_USER'
        },
        {
            key: 'reports',
            label: 'Daily EOD & Analytics',
            purpose: 'Automated 23:00 daily sales summaries, GST totals & low-stock digests',
            fromEmail: routesObj.reports?.from_email || emailSettings?.reports_from_email || 'reports@srinathi.in',
            envVar: 'SMTP_REPORTS_USER'
        },
        {
            key: 'transactions',
            label: 'Catering & Customer Receipts',
            purpose: 'Catering booking confirmations, invoices & digital customer receipts',
            fromEmail: routesObj.transactions?.from_email || emailSettings?.transactions_from_email || 'transactions@srinathi.in',
            envVar: 'SMTP_TRANSACTIONS_USER'
        },
        {
            key: 'alerts',
            label: 'System & Unclosed EOD Warnings',
            purpose: 'Unclosed batch settlement alerts & operational exception notices',
            fromEmail: routesObj.alerts?.from_email || emailSettings?.alerts_from_email || 'alerts@srinathi.in',
            envVar: 'SMTP_ALERTS_USER'
        }
    ];

    return {
        smtpHost: emailSettings?.smtp_host || smtpCfg?.host || 'smtp.office365.com',
        smtpPort: emailSettings?.smtp_port || smtpCfg?.port || 587,
        smtpUser,
        smtpPass: emailSettings?.smtp_pass || '',
        fromEmail: emailSettings?.from_email || smtpUser || 'info@srinathi.in',
        smtpPassConfigured,
        baseAuthReady,
        routes: routeSpecs.map(r => {
            const explicitReady = routesObj[r.key]?.configured;
            const isConfigured = typeof explicitReady === 'boolean'
                ? explicitReady
                : Boolean(r.fromEmail && baseAuthReady);
            return { ...r, isConfigured };
        })
    };
};

export const renderIntegrationsTab = () => {
    const icons = getIcons();
    const db = getDB();
    const state = getIntegrationState();

    if (!state.loaded && !state.loading) {
        setTimeout(() => loadIntegrationsData(false), 10);
    }

    const dbIntegrations = (db.api_integrations || [])[0] || {};
    const cfg = state.integrations || window.integrationsConfig || dbIntegrations || {};
    const pine = cfg.pine_labs || {};
    const onedrive = cfg.onedrive || {};
    const smtpCfg = cfg.smtp_email || {};
    const upi = cfg.upi_gateway || {};
    const agg = cfg.swiggy_zomato || {};

    const localSettings = (() => {
        try {
            return JSON.parse(localStorage.getItem('sri_nathi_settings') || '{}');
        } catch (_) {
            return {};
        }
    })();
    const razorpay = cfg.razorpay || localSettings?.payment_terminals?.razorpay || {};

    const mail = resolveMailRoutes(state.emailSettings || {}, smtpCfg);
    const configuredRoutesCount = mail.routes.filter(r => r.isConfigured).length;
    const activeRulesCount = state.webhookRules.filter(r => r.is_active !== false).length;
    const failedLogsCount = state.webhookLogs.filter(l => {
        const s = Number(l.response_status);
        return !s || s < 200 || s >= 300;
    }).length;

    return `
        <div class="content-wrapper">
            <div class="page-header-block">
                <div class="page-title-text">
                    <h1>Connected Services &amp; Gateways</h1>
                    <p>Manage Microsoft 365 Shared Mailbox routing, outbound event webhooks, payment terminals, and cloud archive storage.</p>
                </div>
                <div class="page-header-actions">
                    <button type="button" class="btn btn-secondary" onclick="window.refreshIntegrationsData()">
                        ${icons.refresh} ${state.loading ? 'Syncing...' : 'Refresh Live State'}
                    </button>
                    <button type="button" class="btn btn-primary" onclick="window.saveIntegrations()">
                        ${icons.check} Save Gateway Configs
                    </button>
                </div>
            </div>

            <!-- Executive Telemetry Summary Strip -->
            <div class="kpi-stamp-strip">
                <div class="kpi-stamp-card">
                    <div class="kpi-stamp-icon">${icons.mail}</div>
                    <div class="kpi-stamp-meta">
                        <div class="kpi-stamp-val">${configuredRoutesCount} / ${mail.routes.length}</div>
                        <div class="kpi-stamp-label">M365 Send-As Routes Ready</div>
                    </div>
                </div>
                <div class="kpi-stamp-card">
                    <div class="kpi-stamp-icon">${icons.webhook}</div>
                    <div class="kpi-stamp-meta">
                        <div class="kpi-stamp-val">${activeRulesCount} Active</div>
                        <div class="kpi-stamp-label">Webhook Event Rules</div>
                    </div>
                </div>
                <div class="kpi-stamp-card">
                    <div class="kpi-stamp-icon">${icons.activity}</div>
                    <div class="kpi-stamp-meta">
                        <div class="kpi-stamp-val" style="color: ${failedLogsCount > 0 ? 'var(--danger)' : 'var(--success)'};">
                            ${failedLogsCount} Failed
                        </div>
                        <div class="kpi-stamp-label">Webhook Deliveries (${state.webhookLogs.length} Logged)</div>
                    </div>
                </div>
                <div class="kpi-stamp-card">
                    <div class="kpi-stamp-icon">${icons.creditCard}</div>
                    <div class="kpi-stamp-meta">
                        <div class="kpi-stamp-val">${pine.merchant_id || cfg.pineLabsMerchantId ? 'Linked' : 'Unbound'}</div>
                        <div class="kpi-stamp-label">POS &amp; Payment Gateways</div>
                    </div>
                </div>
            </div>

            <div class="bento-grid">
                <!-- 1. Microsoft 365 Shared Mailboxes ("Send As") Routing Panel -->
                <div class="bento-card col-span-12">
                    <div class="bento-card-header" style="flex-wrap: wrap;">
                        <div style="display: flex; align-items: center; gap: 10px;">
                            <span style="color: var(--accent); display: inline-flex;">${icons.mail}</span>
                            <div>
                                <h3>Microsoft 365 Shared Mailboxes (&ldquo;Send As&rdquo;) Routing</h3>
                                <div class="bento-card-subtitle">
                                    Context-aware SMTP dispatch via <code class="code-mono">${escapeHTML(mail.smtpHost)}:${escapeHTML(mail.smtpPort)}</code> with Shared Mailbox delegation.
                                </div>
                            </div>
                        </div>
                        <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                            <span class="status-badge ${mail.baseAuthReady ? 'badge-active' : 'badge-warning'}">
                                ${mail.baseAuthReady ? `${icons.check} SMTP Auth Configured` : 'SMTP Auth Missing'}
                            </span>
                            <button type="button" class="btn btn-sm btn-secondary" onclick="window.testIntegrationPing('smtp')">
                                ${icons.activity} Probe SMTP Port
                            </button>
                            <button type="button" class="btn btn-sm btn-primary" onclick="window.saveEmailRoutingSettings()">
                                ${icons.check} Save Email Settings
                            </button>
                        </div>
                    </div>

                    <div class="bento-card-body">
                        <div class="bento-grid" style="margin-bottom: 0; align-items: start;">
                            <!-- Left: 4 Active Mail Routes -->
                            <div class="col-span-7" style="display: flex; flex-direction: column; gap: 10px;">
                                <div style="font-size: 11.5px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.6px; color: var(--text-muted); margin-bottom: 2px;">
                                    Active Context Mailboxes (${mail.routes.length} Routes)
                                </div>
                                ${mail.routes.map(route => `
                                    <div style="display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 14px; border-radius: var(--radius-sm); background: var(--bg-surface-secondary); border: 1px solid var(--border); flex-wrap: wrap;">
                                        <div style="min-width: 0; flex: 1;">
                                            <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                                                <span class="status-badge" style="background: var(--accent-light); color: var(--accent); border: 1px solid var(--gold-border); font-family: monospace; font-size: 11px;">
                                                    ${escapeHTML(route.key)}
                                                </span>
                                                <strong style="font-size: 13.5px; color: var(--text-primary);">${escapeHTML(route.label)}</strong>
                                            </div>
                                            <div style="font-size: 12px; color: var(--text-muted); margin-top: 4px;">
                                                ${escapeHTML(route.purpose)}
                                            </div>
                                            <div style="font-size: 12px; color: var(--text-secondary); margin-top: 6px; display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                                                <span>From: <code class="code-mono" style="color: var(--text-primary); font-weight: 600;">${escapeHTML(route.fromEmail)}</code></span>
                                                <span style="color: var(--border-strong);">•</span>
                                                <span style="font-family: monospace; font-size: 11px; color: var(--text-muted);">${escapeHTML(route.envVar)}</span>
                                            </div>
                                        </div>
                                        <div style="display: flex; align-items: center; gap: 8px; flex-shrink: 0;">
                                            <span class="status-badge ${route.isConfigured ? 'badge-active' : 'badge-warning'}">
                                                ${route.isConfigured ? 'Configured' : 'Missing'}
                                            </span>
                                            <button type="button" class="btn btn-sm btn-secondary" onclick="window.prefillTestEmailRoute('${escapeHTML(route.key)}')" title="Select route for test email">
                                                Test
                                            </button>
                                        </div>
                                    </div>
                                `).join('')}
                            </div>

                            <!-- Right: SMTP Credentials + Inline Send Test Email -->
                            <div class="col-span-5" style="display: flex; flex-direction: column; gap: 16px;">
                                <div style="padding: 16px; border-radius: var(--radius-sm); background: var(--bg-surface-secondary); border: 1px solid var(--border);">
                                    <div style="font-size: 12.5px; font-weight: 700; color: var(--text-primary); margin-bottom: 12px;">
                                        M365 SMTP Relay Credentials
                                    </div>
                                    <div style="display: grid; grid-template-columns: 2fr 1fr; gap: 10px; margin-bottom: 10px;">
                                        <div class="form-group">
                                            <label class="form-label">SMTP Host</label>
                                            <input type="text" id="email-smtp-host" class="form-input" value="${escapeHTML(mail.smtpHost)}" placeholder="smtp.office365.com">
                                        </div>
                                        <div class="form-group">
                                            <label class="form-label">Port</label>
                                            <input type="number" id="email-smtp-port" class="form-input" value="${escapeHTML(mail.smtpPort)}" placeholder="587">
                                        </div>
                                    </div>
                                    <div class="form-group" style="margin-bottom: 10px;">
                                        <label class="form-label">Auth Login Account (SMTP_USER)</label>
                                        <input type="email" id="email-smtp-user" class="form-input" value="${escapeHTML(mail.smtpUser)}" placeholder="info@srinathi.in">
                                    </div>
                                    <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px;">
                                        <div class="form-group">
                                            <label class="form-label">Primary From Address</label>
                                            <input type="email" id="email-from-addr" class="form-input" value="${escapeHTML(mail.fromEmail)}" placeholder="info@srinathi.in">
                                        </div>
                                        <div class="form-group">
                                            <label class="form-label">App Password / Secret</label>
                                            <input type="password" id="email-smtp-pass" class="form-input" value="${escapeHTML(mail.smtpPass)}" placeholder="${mail.smtpPassConfigured ? '•••••••• (Configured)' : 'Enter M365 app password'}">
                                        </div>
                                    </div>
                                </div>

                                <!-- Inline Send Test Email Form -->
                                <div style="padding: 16px; border-radius: var(--radius-sm); background: var(--bg-surface-secondary); border: 1px solid var(--gold-border);">
                                    <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px;">
                                        <strong style="font-size: 13px; color: var(--text-primary);">Send Test Email</strong>
                                        <span style="font-size: 11px; color: var(--text-muted);">POST /email-settings/test</span>
                                    </div>
                                    <div style="display: flex; flex-direction: column; gap: 10px;">
                                        <div class="form-group">
                                            <label class="form-label">Recipient Email (to_email)</label>
                                            <input type="email" id="email-test-to" class="form-input" placeholder="admin@srinathi.in">
                                        </div>
                                        <div style="display: flex; gap: 10px; align-items: flex-end;">
                                            <div class="form-group" style="flex: 1;">
                                                <label class="form-label">Mailbox Route</label>
                                                <select id="email-test-route" class="form-select">
                                                    <option value="default">default (OTP &amp; Console Auth)</option>
                                                    <option value="reports">reports (Daily EOD Summary)</option>
                                                    <option value="transactions">transactions (Catering &amp; Receipts)</option>
                                                    <option value="alerts">alerts (Warnings &amp; EOD Alerts)</option>
                                                </select>
                                            </div>
                                            <button type="button" class="btn btn-gold" onclick="window.sendTestEmailRoute()">
                                                ${icons.mail} Send Test Email
                                            </button>
                                        </div>
                                        ${state.lastTestEmail ? `
                                            <div style="font-size: 12px; padding: 8px 10px; border-radius: 6px; background: ${state.lastTestEmail.ok ? 'var(--success-bg)' : 'var(--danger-bg)'}; color: ${state.lastTestEmail.ok ? 'var(--success-text)' : 'var(--danger-text)'}; border: 1px solid ${state.lastTestEmail.ok ? 'var(--success-border)' : 'var(--danger-border)'};">
                                                ${escapeHTML(state.lastTestEmail.message)} (${escapeHTML(state.lastTestEmail.route)} &rarr; ${escapeHTML(state.lastTestEmail.to)})
                                            </div>
                                        ` : ''}
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>

                <!-- 2. Webhook Rules Panel -->
                <div class="bento-card col-span-6">
                    <div class="bento-card-header">
                        <div style="display: flex; align-items: center; gap: 10px;">
                            <span style="color: var(--accent); display: inline-flex;">${icons.webhook}</span>
                            <div>
                                <h3>Outbound Webhook Rules</h3>
                                <div class="bento-card-subtitle">Event-driven HTTP callbacks with live test triggers</div>
                            </div>
                        </div>
                        <button type="button" class="btn btn-sm btn-primary" onclick="window.toggleNewWebhookRuleForm()">
                            ${icons.plus} ${state.showNewRuleForm ? 'Cancel' : 'New Rule'}
                        </button>
                    </div>

                    ${state.showNewRuleForm ? `
                        <div style="padding: 16px 20px; border-bottom: 1px solid var(--border); background: var(--bg-surface-secondary);">
                            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-bottom: 10px;">
                                <div class="form-group">
                                    <label class="form-label">Rule Name *</label>
                                    <input type="text" id="wh-new-name" class="form-input" placeholder="e.g. EOD Slack Alert">
                                </div>
                                <div class="form-group">
                                    <label class="form-label">Event Type *</label>
                                    <select id="wh-new-event" class="form-select">
                                        <option value="INVOICE_CREATED">INVOICE_CREATED</option>
                                        <option value="CATERING_BOOKED">CATERING_BOOKED</option>
                                        <option value="EOD_CLOSED">EOD_CLOSED</option>
                                        <option value="LOW_STOCK_ALERT">LOW_STOCK_ALERT</option>
                                        <option value="SECURITY_ALERT">SECURITY_ALERT</option>
                                    </select>
                                </div>
                            </div>
                            <div style="display: grid; grid-template-columns: 100px 1fr auto; gap: 10px; align-items: flex-end;">
                                <div class="form-group">
                                    <label class="form-label">Method</label>
                                    <select id="wh-new-method" class="form-select">
                                        <option value="POST">POST</option>
                                        <option value="PUT">PUT</option>
                                    </select>
                                </div>
                                <div class="form-group">
                                    <label class="form-label">Endpoint URL *</label>
                                    <input type="url" id="wh-new-url" class="form-input" placeholder="https://hooks.example.com/sri-nathi">
                                </div>
                                <button type="button" class="btn btn-primary" onclick="window.createWebhookRule()">
                                    ${icons.check} Create
                                </button>
                            </div>
                        </div>
                    ` : ''}

                    <div style="overflow-x: auto; flex: 1;">
                        ${state.rulesError ? `
                            <div style="padding: 28px 20px; text-align: center; color: var(--text-muted); font-size: 13px;">
                                ${escapeHTML(state.rulesError)}
                            </div>
                        ` : state.webhookRules.length === 0 ? `
                            <div style="padding: 18px;">
                                ${renderEmptyState(
                                    'No webhook rules configured',
                                    'Create an event rule to dispatch signed JSON payloads to external ERPs or alert channels.',
                                    `<button type="button" class="btn btn-sm btn-primary" onclick="window.toggleNewWebhookRuleForm(true)">${icons.plus} Add Webhook Rule</button>`
                                )}
                            </div>
                        ` : `
                            <table class="corp-table">
                                <thead>
                                    <tr>
                                        <th>Rule &amp; Event</th>
                                        <th>Endpoint</th>
                                        <th>Active</th>
                                        <th style="text-align: right;">Actions</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    ${state.webhookRules.map(rule => {
                                        const isActive = rule.is_active !== false;
                                        return `
                                            <tr>
                                                <td>
                                                    <div style="font-weight: 600; color: var(--text-primary);">${escapeHTML(rule.name || 'Unnamed Rule')}</div>
                                                    <div style="font-family: monospace; font-size: 11px; color: var(--accent); margin-top: 2px;">
                                                        ${escapeHTML(rule.http_method || 'POST')} · ${escapeHTML(rule.event_type || '-')}
                                                    </div>
                                                </td>
                                                <td style="max-width: 190px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: monospace; font-size: 11.5px; color: var(--text-muted);" title="${escapeHTML(rule.endpoint_url || '')}">
                                                    ${escapeHTML(rule.endpoint_url || '-')}
                                                </td>
                                                <td>
                                                    <label class="toggle-switch" title="Toggle webhook rule active state">
                                                        <input type="checkbox" ${isActive ? 'checked' : ''} onchange="window.toggleWebhookRule('${escapeHTML(rule.id)}', this.checked)">
                                                        <span class="toggle-slider"></span>
                                                    </label>
                                                </td>
                                                <td style="text-align: right; white-space: nowrap;">
                                                    <button type="button" class="btn btn-sm btn-secondary" onclick="window.inspectWebhookRule('${escapeHTML(rule.id)}')" title="Inspect rule schema">
                                                        Inspect
                                                    </button>
                                                    <button type="button" class="btn btn-sm btn-secondary" onclick="window.testWebhookRule('${escapeHTML(rule.id)}')" title="Send test payload">
                                                        Test
                                                    </button>
                                                </td>
                                            </tr>
                                        `;
                                    }).join('')}
                                </tbody>
                            </table>
                        `}
                    </div>
                </div>

                <!-- 3. Webhook Delivery Logs & Replay Panel -->
                <div class="bento-card col-span-6">
                    <div class="bento-card-header">
                        <div style="display: flex; align-items: center; gap: 10px;">
                            <span style="color: var(--accent); display: inline-flex;">${icons.activity}</span>
                            <div>
                                <h3>Delivery Logs &amp; Replay</h3>
                                <div class="bento-card-subtitle">Inspect outbound payloads and replay failed deliveries</div>
                            </div>
                        </div>
                        <button type="button" class="btn btn-sm btn-secondary" onclick="window.refreshIntegrationsData()">
                            ${icons.refresh} Reload Logs
                        </button>
                    </div>

                    <div style="overflow-x: auto; flex: 1; max-height: 360px; overflow-y: auto;">
                        ${state.logsError ? `
                            <div style="padding: 28px 20px; text-align: center; color: var(--text-muted); font-size: 13px;">
                                ${escapeHTML(state.logsError)}
                            </div>
                        ` : state.webhookLogs.length === 0 ? `
                            <div style="padding: 18px;">
                                ${renderEmptyState(
                                    'No webhook deliveries recorded',
                                    'Triggered webhook executions and HTTP delivery status codes will appear here.'
                                )}
                            </div>
                        ` : `
                            <table class="corp-table">
                                <thead>
                                    <tr>
                                        <th>Timestamp</th>
                                        <th>Rule ID</th>
                                        <th>HTTP Status</th>
                                        <th style="text-align: right;">Actions</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    ${state.webhookLogs.map(log => {
                                        const code = Number(log.response_status);
                                        const isSuccess = code >= 200 && code < 300;
                                        return `
                                            <tr>
                                                <td style="font-size: 12px; color: var(--text-muted); white-space: nowrap;">
                                                    ${escapeHTML(formatDateTime(log.created_at))}
                                                </td>
                                                <td style="font-family: monospace; font-size: 12px; color: var(--text-primary);">
                                                    ${escapeHTML(log.rule_id || '-')}
                                                </td>
                                                <td>
                                                    <span class="status-badge ${isSuccess ? 'badge-active' : 'badge-danger'}">
                                                        ${code ? `HTTP ${escapeHTML(code)}` : 'FAILED'}
                                                    </span>
                                                </td>
                                                <td style="text-align: right; white-space: nowrap;">
                                                    <button type="button" class="btn btn-sm btn-secondary" onclick="window.inspectWebhookLog('${escapeHTML(log.id)}')">
                                                        Payload
                                                    </button>
                                                    <button type="button" class="btn btn-sm ${isSuccess ? 'btn-secondary' : 'btn-gold'}" onclick="window.replayWebhookLog('${escapeHTML(log.id)}')">
                                                        Replay
                                                    </button>
                                                </td>
                                            </tr>
                                        `;
                                    }).join('')}
                                </tbody>
                            </table>
                        `}
                    </div>
                </div>

                <!-- 4. Pine Labs Cloud POS Card -->
                <div class="bento-card col-span-4">
                    <div class="bento-card-header">
                        <div style="display: flex; align-items: center; gap: 10px;">
                            <span style="color: var(--accent); display: inline-flex;">${icons.creditCard}</span>
                            <div>
                                <h3>Pine Labs Cloud POS</h3>
                                <div class="bento-card-subtitle">In-store EDC card &amp; UPI terminal bridge</div>
                            </div>
                        </div>
                        <button type="button" class="btn btn-sm btn-secondary" onclick="window.testIntegrationPing('pine-labs')">
                            Verify
                        </button>
                    </div>
                    <div class="bento-card-body" style="display: flex; flex-direction: column; gap: 12px;">
                        <div class="form-group">
                            <label class="form-label">Merchant Identifier (MID)</label>
                            <input type="text" id="int-pine-mid" class="form-input code-mono" value="${escapeHTML(pine.merchant_id || cfg.pineLabsMerchantId || '')}" placeholder="MERCHANT_ID">
                        </div>
                        <div style="display: grid; grid-template-columns: 2fr 1fr; gap: 10px;">
                            <div class="form-group">
                                <label class="form-label">Terminal IP</label>
                                <input type="text" id="int-pine-ip" class="form-input code-mono" value="${escapeHTML(pine.terminal_ip || '')}" placeholder="192.168.1.150">
                            </div>
                            <div class="form-group">
                                <label class="form-label">Port</label>
                                <input type="number" id="int-pine-port" class="form-input" value="${escapeHTML(pine.terminal_port || '8080')}" placeholder="8080">
                            </div>
                        </div>
                        <div class="form-group">
                            <label class="form-label">Production API Secret Key</label>
                            <input type="password" id="int-pine-key" class="form-input" value="${escapeHTML(pine.api_key || cfg.pineLabsApiKey || '')}" placeholder="PL_LIVE_****************">
                        </div>
                    </div>
                </div>

                <!-- 5. Microsoft OneDrive Cloud Archive Card -->
                <div class="bento-card col-span-4">
                    <div class="bento-card-header">
                        <div style="display: flex; align-items: center; gap: 10px;">
                            <span style="color: var(--accent); display: inline-flex;">${icons.cloud}</span>
                            <div>
                                <h3>Microsoft OneDrive Archive</h3>
                                <div class="bento-card-subtitle">Encrypted DB backups &amp; invoice PDF vault</div>
                            </div>
                        </div>
                        <button type="button" class="btn btn-sm btn-secondary" onclick="window.testIntegrationPing('onedrive')">
                            Verify
                        </button>
                    </div>
                    <div class="bento-card-body" style="display: flex; flex-direction: column; gap: 12px;">
                        <div class="form-group">
                            <label class="form-label">Application (Client) ID</label>
                            <input type="text" id="int-onedrive-client" class="form-input code-mono" value="${escapeHTML(onedrive.client_id || cfg.oneDriveClientId || '')}" placeholder="Azure App Client ID">
                        </div>
                        <div class="form-group">
                            <label class="form-label">Tenant ID / Directory Scope</label>
                            <input type="text" id="int-onedrive-tenant" class="form-input code-mono" value="${escapeHTML(onedrive.tenant_id || cfg.oneDriveTenantId || 'common')}" placeholder="common">
                        </div>
                        <div class="form-group">
                            <label class="form-label">Archive Folder Path</label>
                            <input type="text" id="int-onedrive-folder" class="form-input code-mono" value="${escapeHTML(onedrive.backup_folder || '/SriNathi_Backups/Production')}" placeholder="/SriNathi_Backups/Production">
                        </div>
                    </div>
                </div>

                <!-- 6. Razorpay Online Payment Gateway Card -->
                <div class="bento-card col-span-4">
                    <div class="bento-card-header">
                        <div style="display: flex; align-items: center; gap: 10px;">
                            <span style="color: var(--accent); display: inline-flex;">${icons.dollar}</span>
                            <div>
                                <h3>Razorpay &amp; UPI Gateway</h3>
                                <div class="bento-card-subtitle">Payment links &amp; VPA settlement routing</div>
                            </div>
                        </div>
                        <label class="toggle-switch" title="Enable Razorpay gateway">
                            <input type="checkbox" id="int-rzp-active" ${razorpay.active ? 'checked' : ''}>
                            <span class="toggle-slider"></span>
                        </label>
                    </div>
                    <div class="bento-card-body" style="display: flex; flex-direction: column; gap: 12px;">
                        <div class="form-group">
                            <label class="form-label">Razorpay Key ID</label>
                            <input type="text" id="int-rzp-key" class="form-input code-mono" value="${escapeHTML(razorpay.keyId || razorpay.key_id || '')}" placeholder="rzp_live_****************">
                        </div>
                        <div class="form-group">
                            <label class="form-label">Razorpay Key Secret</label>
                            <input type="password" id="int-rzp-secret" class="form-input" value="${escapeHTML(razorpay.keySecret || razorpay.key_secret || '')}" placeholder="****************">
                        </div>
                        <div class="form-group">
                            <label class="form-label">Merchant UPI VPA</label>
                            <input type="text" id="int-upi-vpa" class="form-input code-mono" value="${escapeHTML(upi.vpa_id || '')}" placeholder="srinathi@icici">
                        </div>
                    </div>
                </div>

                <!-- 7. Online Delivery Partner Webhooks -->
                <div class="bento-card col-span-12">
                    <div class="bento-card-header">
                        <div style="display: flex; align-items: center; gap: 10px;">
                            <span style="color: var(--accent); display: inline-flex;">${icons.truck}</span>
                            <div>
                                <h3>Online Delivery Partner Webhooks</h3>
                                <div class="bento-card-subtitle">Inbound Kitchen Display System (KDS) order ingestion signing secrets</div>
                            </div>
                        </div>
                        <button type="button" class="btn btn-sm btn-secondary" onclick="window.testIntegrationPing('swiggy_zomato')">
                            Verify Aggregators
                        </button>
                    </div>
                    <div class="bento-card-body">
                        <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 14px;">
                            <div class="form-group">
                                <label class="form-label">Swiggy Restaurant ID</label>
                                <input type="text" id="int-swiggy-rid" class="form-input code-mono" value="${escapeHTML(agg.swiggy_restaurant_id || '')}" placeholder="SW-KAR-8921">
                            </div>
                            <div class="form-group">
                                <label class="form-label">Swiggy Webhook Signing Secret</label>
                                <input type="password" id="int-swiggy-secret" class="form-input" value="${escapeHTML(cfg.swiggyWebhookSecret || agg.swiggy_secret || '')}" placeholder="whsec_****************">
                            </div>
                            <div class="form-group">
                                <label class="form-label">Zomato Restaurant ID</label>
                                <input type="text" id="int-zomato-rid" class="form-input code-mono" value="${escapeHTML(agg.zomato_restaurant_id || '')}" placeholder="ZO-KAR-4412">
                            </div>
                            <div class="form-group">
                                <label class="form-label">Zomato Webhook Signing Secret</label>
                                <input type="password" id="int-zomato-secret" class="form-input" value="${escapeHTML(cfg.zomatoWebhookSecret || agg.zomato_secret || '')}" placeholder="whsec_****************">
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    `;
};

// ==========================================
// CONTROLLERS
// ==========================================
window.prefillTestEmailRoute = (routeKey) => {
    const sel = document.getElementById('email-test-route');
    if (sel) sel.value = routeKey;
    const inp = document.getElementById('email-test-to');
    if (inp) inp.focus();
};

window.saveEmailRoutingSettings = async () => {
    const smtp_host = (document.getElementById('email-smtp-host')?.value || '').trim();
    const smtp_port = parseInt(document.getElementById('email-smtp-port')?.value || '587', 10) || 587;
    const smtp_user = (document.getElementById('email-smtp-user')?.value || '').trim();
    const from_email = (document.getElementById('email-from-addr')?.value || '').trim() || smtp_user;
    const smtp_pass = (document.getElementById('email-smtp-pass')?.value || '').trim();

    if (!smtp_host || !smtp_user) {
        showToast('SMTP host and auth user are required', 'error');
        return;
    }

    const payload = {
        smtp_host,
        smtp_port,
        smtp_user,
        smtp_pass: smtp_pass || '__KEEP_EXISTING__',
        from_email
    };

    showLoading('Saving Microsoft 365 email routing settings...');
    try {
        const res = await apiCall('/api/business/email-settings', {
            method: 'POST',
            body: JSON.stringify(payload)
        });
        const { ok, payload: data } = await parseEnvelope(res);
        if (ok && data?.status === 'success') {
            const state = getIntegrationState();
            state.emailSettings = data.data?.settings || payload;
            showSuccessOverlay('Email routing settings saved');
            if (window.renderTabContentDOM) window.renderTabContentDOM();
        } else {
            showToast(data?.detail || 'Failed to save email settings', 'error');
        }
    } catch (_) {
        showToast('Communication error saving email settings', 'error');
    } finally {
        hideLoading();
    }
};

window.sendTestEmailRoute = async () => {
    const to_email = (document.getElementById('email-test-to')?.value || '').trim();
    const route = document.getElementById('email-test-route')?.value || 'default';

    if (!to_email || !to_email.includes('@')) {
        showToast('Enter a valid recipient email address', 'error');
        return;
    }

    showLoading(`Dispatching test email via "${route}" mailbox...`);
    const state = getIntegrationState();
    try {
        const res = await apiCall('/api/business/email-settings/test', {
            method: 'POST',
            body: JSON.stringify({ to_email, mailbox_type: route, route })
        });
        const { ok, payload: data } = await parseEnvelope(res);
        if (ok && (!data || data.status === 'success' || data.sent === true)) {
            const msg = data?.message || data?.data?.message || 'Test email dispatched successfully';
            state.lastTestEmail = { ok: true, message: msg, route, to: to_email, timestamp: Date.now() };
            showToast(msg, 'success');
        } else {
            const msg = data?.detail || data?.message || `Email test failed (HTTP ${res?.status || 'ERR'})`;
            state.lastTestEmail = { ok: false, message: msg, route, to: to_email, timestamp: Date.now() };
            showToast(msg, 'error');
        }
    } catch (_) {
        state.lastTestEmail = { ok: false, message: 'Network error calling email test endpoint', route, to: to_email, timestamp: Date.now() };
        showToast('Communication error dispatching test email', 'error');
    } finally {
        hideLoading();
        if (window.renderTabContentDOM) window.renderTabContentDOM();
    }
};

window.toggleNewWebhookRuleForm = (force) => {
    const state = getIntegrationState();
    state.showNewRuleForm = typeof force === 'boolean' ? force : !state.showNewRuleForm;
    if (window.renderTabContentDOM) window.renderTabContentDOM();
};

window.createWebhookRule = async () => {
    const name = (document.getElementById('wh-new-name')?.value || '').trim();
    const event_type = document.getElementById('wh-new-event')?.value || 'INVOICE_CREATED';
    const http_method = document.getElementById('wh-new-method')?.value || 'POST';
    const endpoint_url = (document.getElementById('wh-new-url')?.value || '').trim();

    if (!name || !endpoint_url) {
        showToast('Rule name and endpoint URL are required', 'error');
        return;
    }

    showLoading('Creating webhook event rule...');
    try {
        const res = await apiCall('/api/business/webhooks/rules', {
            method: 'POST',
            body: JSON.stringify({
                name,
                event_type,
                http_method,
                endpoint_url,
                condition_json: {},
                payload_template: {},
                is_active: true
            })
        });
        const { ok, payload: data } = await parseEnvelope(res);
        if (ok && data?.status === 'success') {
            getIntegrationState().showNewRuleForm = false;
            showToast('Webhook rule created', 'success');
            await loadIntegrationsData(true);
        } else {
            showToast(data?.detail || 'Failed to create webhook rule', 'error');
        }
    } catch (_) {
        showToast('Communication error creating webhook rule', 'error');
    } finally {
        hideLoading();
    }
};

window.toggleWebhookRule = async (ruleId, isActive) => {
    try {
        const res = await apiCall(`/api/business/webhooks/rules/${encodeURIComponent(ruleId)}`, {
            method: 'PUT',
            body: JSON.stringify({ is_active: Boolean(isActive) })
        });
        const { ok, payload: data } = await parseEnvelope(res);
        if (ok) {
            const rule = getIntegrationState().webhookRules.find(r => String(r.id) === String(ruleId));
            if (rule) rule.is_active = Boolean(isActive);
            showToast(`Rule ${isActive ? 'enabled' : 'paused'}`, 'success');
        } else {
            showToast(data?.detail || 'Failed to update rule', 'error');
            await loadIntegrationsData(true);
        }
    } catch (_) {
        showToast('Communication error updating rule', 'error');
        await loadIntegrationsData(true);
    }
};

window.testWebhookRule = async (ruleId) => {
    showLoading('Triggering test webhook delivery...');
    try {
        const res = await apiCall(`/api/business/webhooks/rules/${encodeURIComponent(ruleId)}/test`, {
            method: 'POST'
        });
        const { ok, payload: data } = await parseEnvelope(res);
        if (ok) {
            showToast(data?.message || 'Webhook test triggered', 'success');
            setTimeout(() => loadIntegrationsData(true), 500);
        } else {
            showToast(data?.detail || 'Failed to trigger webhook test', 'error');
        }
    } catch (_) {
        showToast('Communication error triggering webhook test', 'error');
    } finally {
        hideLoading();
    }
};

window.replayWebhookLog = async (logId) => {
    showLoading('Replaying webhook delivery...');
    try {
        const res = await apiCall(`/api/business/webhooks/logs/${encodeURIComponent(logId)}/replay`, {
            method: 'POST'
        });
        const { ok, payload: data } = await parseEnvelope(res);
        if (ok) {
            showToast(data?.message || 'Webhook replay queued', 'success');
            setTimeout(() => loadIntegrationsData(true), 600);
        } else {
            showToast(data?.detail || 'Failed to replay webhook delivery', 'error');
        }
    } catch (_) {
        showToast('Communication error replaying delivery', 'error');
    } finally {
        hideLoading();
    }
};

window.inspectWebhookRule = (ruleId) => {
    const rule = getIntegrationState().webhookRules.find(r => String(r.id) === String(ruleId));
    if (!rule) return;

    const bodyHTML = `
        <div style="display: flex; flex-direction: column; gap: 14px;">
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px; padding: 12px; border-radius: var(--radius-sm); background: var(--bg-surface-secondary); border: 1px solid var(--border); font-size: 12.5px;">
                <div><span style="color: var(--text-muted);">Rule ID:</span><br><strong class="code-mono">${escapeHTML(rule.id)}</strong></div>
                <div><span style="color: var(--text-muted);">Event Type:</span><br><strong class="code-mono">${escapeHTML(rule.event_type)}</strong></div>
                <div style="grid-column: span 2;"><span style="color: var(--text-muted);">Endpoint:</span><br><code class="code-mono" style="word-break: break-all;">${escapeHTML(rule.http_method || 'POST')} ${escapeHTML(rule.endpoint_url)}</code></div>
            </div>
            <div>
                <div class="form-label" style="margin-bottom: 6px;">Condition JSON</div>
                <pre style="margin: 0; padding: 12px; border-radius: var(--radius-sm); background: var(--bg-surface-secondary); border: 1px solid var(--border); font-size: 12px; overflow-x: auto; color: var(--text-primary);">${escapeHTML(JSON.stringify(rule.condition_json || {}, null, 2))}</pre>
            </div>
            <div>
                <div class="form-label" style="margin-bottom: 6px;">Payload Template</div>
                <pre style="margin: 0; padding: 12px; border-radius: var(--radius-sm); background: var(--bg-surface-secondary); border: 1px solid var(--border); font-size: 12px; overflow-x: auto; color: var(--text-primary);">${escapeHTML(JSON.stringify(rule.payload_template || {}, null, 2))}</pre>
            </div>
        </div>
    `;
    const footerHTML = `
        <button type="button" class="btn btn-secondary" onclick="window.closeSlideDrawer()">Close</button>
        <button type="button" class="btn btn-primary" onclick="window.testWebhookRule('${escapeHTML(rule.id)}')">Trigger Test</button>
    `;
    openSlideDrawer(rule.name || 'Webhook Rule', 'Rule configuration & payload template', bodyHTML, footerHTML);
};

window.inspectWebhookLog = (logId) => {
    const log = getIntegrationState().webhookLogs.find(l => String(l.id) === String(logId));
    if (!log) return;

    let parsedPayload = log.payload;
    if (typeof parsedPayload === 'string') {
        try { parsedPayload = JSON.parse(parsedPayload); } catch (_) {}
    }
    const statusCode = Number(log.response_status);
    const isOk = statusCode >= 200 && statusCode < 300;

    const bodyHTML = `
        <div style="display: flex; flex-direction: column; gap: 14px;">
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px; padding: 12px; border-radius: var(--radius-sm); background: var(--bg-surface-secondary); border: 1px solid var(--border); font-size: 12.5px;">
                <div><span style="color: var(--text-muted);">Log ID:</span><br><strong class="code-mono">${escapeHTML(log.id)}</strong></div>
                <div><span style="color: var(--text-muted);">Rule ID:</span><br><strong class="code-mono">${escapeHTML(log.rule_id || '-')}</strong></div>
                <div><span style="color: var(--text-muted);">Timestamp:</span><br><strong>${escapeHTML(formatDateTime(log.created_at))}</strong></div>
                <div><span style="color: var(--text-muted);">HTTP Response:</span><br><span class="status-badge ${isOk ? 'badge-active' : 'badge-danger'}">${statusCode || 'ERR'}</span></div>
            </div>
            <div>
                <div class="form-label" style="margin-bottom: 6px;">Dispatched JSON Payload</div>
                <pre style="margin: 0; padding: 12px; border-radius: var(--radius-sm); background: var(--bg-surface-secondary); border: 1px solid var(--border); font-size: 12px; overflow-x: auto; color: var(--text-primary);">${escapeHTML(typeof parsedPayload === 'object' ? JSON.stringify(parsedPayload, null, 2) : String(parsedPayload || '{}'))}</pre>
            </div>
            <div>
                <div class="form-label" style="margin-bottom: 6px;">Remote Response Body</div>
                <pre style="margin: 0; padding: 12px; border-radius: var(--radius-sm); background: var(--bg-surface-secondary); border: 1px solid var(--border); font-size: 12px; overflow-x: auto; color: var(--text-secondary); white-space: pre-wrap;">${escapeHTML(log.response_body || '(Empty response body)')}</pre>
            </div>
        </div>
    `;
    const footerHTML = `
        <button type="button" class="btn btn-secondary" onclick="window.closeSlideDrawer()">Close</button>
        <button type="button" class="btn btn-gold" onclick="window.closeSlideDrawer(); window.replayWebhookLog('${escapeHTML(log.id)}')">Replay Delivery</button>
    `;
    openSlideDrawer('Webhook Delivery Payload', `Log #${log.id}`, bodyHTML, footerHTML);
};

window.saveIntegrations = async () => {
    const state = getIntegrationState();
    const existing = state.integrations || window.integrationsConfig || {};

    const pineMid = (document.getElementById('int-pine-mid')?.value || '').trim();
    const pineIp = (document.getElementById('int-pine-ip')?.value || '').trim();
    const pinePort = (document.getElementById('int-pine-port')?.value || '8080').trim();
    const pineKey = (document.getElementById('int-pine-key')?.value || '').trim();

    const odClient = (document.getElementById('int-onedrive-client')?.value || '').trim();
    const odTenant = (document.getElementById('int-onedrive-tenant')?.value || 'common').trim();
    const odFolder = (document.getElementById('int-onedrive-folder')?.value || '/SriNathi_Backups/Production').trim();

    const rzpActive = Boolean(document.getElementById('int-rzp-active')?.checked);
    const rzpKey = (document.getElementById('int-rzp-key')?.value || '').trim();
    const rzpSecret = (document.getElementById('int-rzp-secret')?.value || '').trim();
    const upiVpa = (document.getElementById('int-upi-vpa')?.value || '').trim();

    const swiggyRid = (document.getElementById('int-swiggy-rid')?.value || '').trim();
    const swiggySecret = (document.getElementById('int-swiggy-secret')?.value || '').trim();
    const zomatoRid = (document.getElementById('int-zomato-rid')?.value || '').trim();
    const zomatoSecret = (document.getElementById('int-zomato-secret')?.value || '').trim();

    const smtpHost = (document.getElementById('email-smtp-host')?.value || '').trim() || 'smtp.office365.com';
    const smtpPort = parseInt(document.getElementById('email-smtp-port')?.value || '587', 10) || 587;
    const smtpUser = (document.getElementById('email-smtp-user')?.value || '').trim();

    const configPayload = {
        ...existing,
        pineLabsMerchantId: pineMid,
        pineLabsApiKey: pineKey,
        oneDriveClientId: odClient,
        oneDriveTenantId: odTenant,
        smtpHost,
        smtpPort,
        smtpUser,
        swiggyWebhookSecret: swiggySecret,
        zomatoWebhookSecret: zomatoSecret,
        pine_labs: {
            ...(existing.pine_labs || {}),
            enabled: Boolean(pineMid),
            merchant_id: pineMid,
            terminal_ip: pineIp || '192.168.1.150',
            terminal_port: pinePort,
            api_key: pineKey
        },
        onedrive: {
            ...(existing.onedrive || {}),
            enabled: Boolean(odClient),
            client_id: odClient,
            tenant_id: odTenant,
            backup_folder: odFolder
        },
        smtp_email: {
            ...(existing.smtp_email || {}),
            enabled: Boolean(smtpUser),
            host: smtpHost,
            port: smtpPort,
            username: smtpUser
        },
        upi_gateway: {
            ...(existing.upi_gateway || {}),
            enabled: Boolean(upiVpa),
            vpa_id: upiVpa
        },
        razorpay: {
            active: rzpActive,
            keyId: rzpKey,
            keySecret: rzpSecret
        },
        swiggy_zomato: {
            ...(existing.swiggy_zomato || {}),
            swiggy_enabled: Boolean(swiggyRid || swiggySecret),
            swiggy_restaurant_id: swiggyRid,
            swiggy_secret: swiggySecret,
            zomato_enabled: Boolean(zomatoRid || zomatoSecret),
            zomato_restaurant_id: zomatoRid,
            zomato_secret: zomatoSecret
        }
    };

    showLoading('Saving connected service configurations...');
    try {
        const res = await apiCall('/api/business/integrations', {
            method: 'POST',
            body: JSON.stringify({ config: configPayload })
        });
        const { ok, payload: data } = await parseEnvelope(res);
        if (ok && data?.status === 'success') {
            state.integrations = configPayload;
            window.integrationsConfig = configPayload;
            // Sync Razorpay snapshot cleanly for payment terminal compatibility
            try {
                const local = JSON.parse(localStorage.getItem('sri_nathi_settings') || '{}');
                local.payment_terminals = local.payment_terminals || {};
                local.payment_terminals.razorpay = { active: rzpActive, keyId: rzpKey, keySecret: rzpSecret };
                localStorage.setItem('sri_nathi_settings', JSON.stringify(local));
            } catch (_) {}
            showSuccessOverlay('Connected services saved successfully');
        } else {
            showToast(data?.detail || 'Failed to save integrations', 'error');
        }
    } catch (_) {
        showToast('Communication error', 'error');
    } finally {
        hideLoading();
    }
};

window.testIntegrationPing = async (serviceName) => {
    const normalized = serviceName === 'pine-labs' ? 'pine_labs' : serviceName;
    showLoading(`Testing ${serviceName} gateway connection...`);
    try {
        const res = await apiCall(`/api/business/integrations/test/${encodeURIComponent(normalized)}`, {
            method: 'POST'
        });
        const { ok, payload: data } = await parseEnvelope(res);
        if (ok && data?.status === 'success') {
            const latency = data?.data?.latency_ms ?? data?.latencyMs ?? null;
            const msg = data?.data?.message || `${serviceName.toUpperCase()} connection verified`;
            showToast(latency != null ? `${msg} (${latency}ms)` : msg, 'success');
        } else {
            showToast(data?.detail || 'Gateway connection diagnostic failed', 'error');
        }
    } catch (_) {
        showToast('Diagnostic communication error', 'error');
    } finally {
        hideLoading();
    }
};
