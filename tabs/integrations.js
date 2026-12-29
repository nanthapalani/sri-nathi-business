import { getDB, SecureAPIConnector } from '/shared/db.js?v=17';
import {
    infoIcon,
    API_BASE,
    escapeHTML,
    formatDateTime,
    getIcons,
    openSlideDrawer,
    closeSlideDrawer,
    renderEmptyState,
    showLoading,
    hideLoading,
    showToast
} from '../utils.js?v=3';

const getState = () => {
    if (!window._integrationsHubState) {
        window._integrationsHubState = {
            loading: false,
            loaded: false,
            subTab: 'services', // 'services' | 'email' | 'webhooks' | 'logs'
            categoryFilter: 'all',
            searchQuery: '',
            logStatusFilter: 'all',
            logRuleFilter: 'all',
            logSearch: '',
            services: [],
            summary: { total: 0, healthy: 0, degraded: 0, failed: 0, unverified: 0 },
            scope: { type: 'global', id: 'GLOBAL', is_non_transacting: false },
            emailSettings: {},
            webhookRules: [],
            webhookLogs: [],
            webhookSummary: { total_24h: 0, success_24h: 0, failed_24h: 0, success_rate_24h: 100, avg_latency_ms: 0 },
            razorpayWebhookInfo: null,
            testingMap: {},
            testingAll: false,
            drawerServiceKey: null,
            drawerProbeResult: null,
            editingRuleId: null,
            customHeaderRows: [],
            emailTestResult: null,
            emailTestMailbox: 'default',
            emailTestTo: ''
        };
    }
    return window._integrationsHubState;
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
    return fetch(fullUrl, {
        ...options,
        headers: { ...hdrs, ...(options.headers || {}) },
        cache: 'no-store'
    });
};

const parseEnvelope = async (res) => {
    const json = await res.json().catch(() => ({}));
    return {
        ok: res.ok && json.status !== 'error',
        httpStatus: res.status,
        data: json.data !== undefined ? json.data : json,
        message: json.message || json.detail || ''
    };
};

const getActiveScope = () => {
    const b = window.activeBranchScope;
    const g = window.activeOrgScope;
    if (b && b !== 'ALL') {
        const units = getDB()?.units || [];
        const u = units.find(x => String(x.id) === String(b));
        const label = u ? (window.formatLocationLabel ? window.formatLocationLabel(u) : (u.name || u.id)) : `Unit ${b}`;
        const isMgmt = ['mgmt', 'org_mgmt', 'org_ventures'].includes(String(b).toLowerCase());
        return { type: 'unit', id: String(b), label, isNonTransacting: isMgmt };
    }
    if (g && g !== 'ALL') {
        const groups = window.getDynamicBusinessGroups ? window.getDynamicBusinessGroups(true) : (getDB()?.business_groups || []);
        const grp = groups.find(x => String(x.id) === String(g) || String(x.code) === String(g));
        const label = grp ? (grp.short_name || grp.name || grp.code || grp.id) : String(g);
        const isMgmt = Boolean(grp?.is_management) || ['mgmt', 'org_mgmt', 'org_ventures'].includes(String(g).toLowerCase());
        return { type: 'group', id: String(g), label, isNonTransacting: isMgmt };
    }
    return { type: 'global', id: 'GLOBAL', label: 'All Units (Global)', isNonTransacting: false };
};

const getServiceScopeTier = (svcOrKey) => {
    if (svcOrKey && typeof svcOrKey === 'object') {
        return svcOrKey.scope_tier || (['razorpay', 'upi_gateway', 'pine_labs', 'swiggy_zomato'].includes(svcOrKey.service_key) ? 'scoped' : 'global');
    }
    const found = getState().services.find(s => s.service_key === svcOrKey);
    if (found?.scope_tier) return found.scope_tier;
    return ['razorpay', 'upi_gateway', 'pine_labs', 'swiggy_zomato'].includes(String(svcOrKey || '')) ? 'scoped' : 'global';
};

const buildScopeQS = (svcOrKey = null) => {
    const tier = svcOrKey ? getServiceScopeTier(svcOrKey) : 'scoped';
    if (tier === 'global') return 'scope_type=global&scope_id=GLOBAL';
    const sc = getActiveScope();
    return `scope_type=${encodeURIComponent(sc.type)}&scope_id=${encodeURIComponent(sc.id)}`;
};

const scopePillHTML = (svc, activeScope) => {
    const tier = getServiceScopeTier(svc);
    if (tier === 'global') {
        return `<span class="int-scope-pill global">Global</span>`;
    }
    if (activeScope.type === 'global') {
        const cnt = Number(svc.override_count || 0);
        const ov = cnt > 0 ? `<span class="int-scope-pill override">${cnt} override${cnt === 1 ? '' : 's'}</span>` : '';
        return `<span class="int-scope-pill inherited">Global Default</span>${ov}`;
    }
    if (activeScope.isNonTransacting) {
        return `<span class="int-scope-pill mgmt">Non-transacting</span>`;
    }
    if (svc.is_override) {
        return `<span class="int-scope-pill override">${svc.effective_scope_type === 'unit' ? 'Branch Override' : 'Group Override'}</span>`;
    }
    const fromLabel = svc.effective_scope_type === 'group' ? 'Group' : 'Global';
    return `<span class="int-scope-pill inherited">Inherited · ${fromLabel}</span>`;
};

const formatRelative = (iso) => {
    if (!iso) return 'Never tested';
    const ms = new Date(iso).getTime();
    if (!Number.isFinite(ms)) return 'Never tested';
    const sec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
    if (sec < 15) return 'Just now';
    if (sec < 60) return `${sec}s ago`;
    const min = Math.floor(sec / 60);
    if (min < 60) return `${min}m ago`;
    const hr = Math.floor(min / 60);
    if (hr < 24) return `${hr}h ago`;
    return `${Math.floor(hr / 24)}d ago`;
};

const SERVICE_META = {
    razorpay: {
        short: 'Razorpay',
        categoryLabel: 'Payments',
        accent: '#2563eb',
        desc: 'Online checkout, Customer Portal payments, refunds, and webhook verification.',
        fields: [
            { key: 'key_id', label: 'Key ID', type: 'text', placeholder: 'rzp_test_... or rzp_live_...', mono: true },
            { key: 'currency', label: 'Currency', type: 'text', placeholder: 'INR' },
            { key: 'auto_capture', label: 'Auto-capture authorized payments', type: 'checkbox' }
        ],
        secretFields: [
            { key: 'key_secret', label: 'Key Secret', placeholder: 'Enter new Razorpay Key Secret' },
            { key: 'webhook_secret', label: 'Webhook Secret (for Customer Portal)', placeholder: 'whsec_...' }
        ]
    },
    upi_gateway: {
        short: 'UPI Direct',
        categoryLabel: 'Payments',
        accent: '#059669',
        desc: 'Direct merchant UPI VPA validation and QR settlement configuration.',
        fields: [
            { key: 'vpa_id', label: 'Merchant VPA ID', type: 'text', placeholder: 'srinathi@icici', mono: true },
            { key: 'merchant_name', label: 'Merchant Display Name', type: 'text', placeholder: 'Sri Nathi Foods Pvt Ltd' },
            { key: 'auto_settle', label: 'Auto-reconcile UPI settlements', type: 'checkbox' }
        ],
        secretFields: [
            { key: 'merchant_salt', label: 'Merchant Salt / Hash Key', placeholder: 'Optional gateway salt' }
        ]
    },
    pine_labs: {
        short: 'Pine Labs POS',
        categoryLabel: 'POS & Delivery',
        accent: '#d97706',
        desc: 'In-store Cloud POS terminal TCP handshake and merchant binding.',
        fields: [
            { key: 'merchant_id', label: 'Merchant ID', type: 'text', placeholder: 'MERCHANT_SRI_NATHI_01', mono: true },
            { key: 'terminal_ip', label: 'Terminal IP Address', type: 'text', placeholder: '192.168.1.150', mono: true },
            { key: 'terminal_port', label: 'Terminal Port', type: 'number', placeholder: '8080' }
        ],
        secretFields: [
            { key: 'api_key', label: 'POS API Key', placeholder: 'PL_LIVE_...' }
        ]
    },
    onedrive: {
        short: 'OneDrive Archive',
        categoryLabel: 'Email & Cloud',
        accent: '#0284c7',
        desc: 'Automated Microsoft Graph OAuth backup uploads to OneDrive.',
        fields: [
            { key: 'tenant_id', label: 'Azure Tenant ID', type: 'text', placeholder: '', mono: true },
            { key: 'client_id', label: 'Azure App Client ID', type: 'text', placeholder: '', mono: true },
            { key: 'backup_folder', label: 'Target Archive Folder', type: 'text', placeholder: '', mono: true },
            { key: 'auto_sync_interval_mins', label: 'Sync Interval (minutes)', type: 'number', placeholder: '30' }
        ],
        secretFields: [
            { key: 'client_secret', label: 'Azure Client Secret', placeholder: 'Enter client secret' }
        ]
    },
    smtp_email: {
        short: 'SMTP Email',
        categoryLabel: 'Email & Cloud',
        accent: '#7c3aed',
        desc: 'Outbound SMTP relay for transactional alerts, OTPs, and reports.',
        fields: [
            { key: 'host', label: 'SMTP Host', type: 'text', placeholder: 'smtp.office365.com', mono: true },
            { key: 'port', label: 'SMTP Port', type: 'number', placeholder: '587' },
            { key: 'username', label: 'SMTP Username', type: 'text', placeholder: 'notifications@srinathi.in', mono: true },
            { key: 'sender_name', label: 'Sender Display Name', type: 'text', placeholder: 'Sri Nathi Notifications' },
            { key: 'use_tls', label: 'Use STARTTLS encryption', type: 'checkbox' }
        ],
        secretFields: [
            { key: 'password', label: 'SMTP Password / App Secret', placeholder: 'Enter SMTP password' }
        ]
    },
    swiggy_zomato: {
        short: 'Swiggy & Zomato',
        categoryLabel: 'POS & Delivery',
        accent: '#dc2626',
        desc: 'Delivery aggregator restaurant IDs and inbound webhook signature secrets.',
        fields: [
            { key: 'swiggy_enabled', label: 'Enable Swiggy ingestion', type: 'checkbox' },
            { key: 'swiggy_restaurant_id', label: 'Swiggy Restaurant ID', type: 'text', placeholder: 'SW-KAR-8921', mono: true },
            { key: 'zomato_enabled', label: 'Enable Zomato ingestion', type: 'checkbox' },
            { key: 'zomato_restaurant_id', label: 'Zomato Restaurant ID', type: 'text', placeholder: 'ZO-KAR-4412', mono: true },
            { key: 'auto_accept_orders', label: 'Auto-accept verified partner orders', type: 'checkbox' }
        ],
        secretFields: [
            { key: 'swiggy_webhook_secret', label: 'Swiggy Webhook Secret', placeholder: 'HMAC verification secret' },
            { key: 'zomato_webhook_secret', label: 'Zomato Webhook Secret', placeholder: 'HMAC verification secret' }
        ]
    },
    endpoint_central: {
        short: 'Endpoint Central',
        categoryLabel: 'POS & Delivery',
        accent: '#0ea5e9',
        desc: '',
        fields: [
            { key: 'base_url', label: 'Server URL', type: 'text', placeholder: 'https://127.0.0.1:8383', mono: true },
            { key: 'verify_tls', label: 'Verify TLS Certificate', type: 'checkbox' },
            { key: 'sync_interval_minutes', label: 'Sync Interval (minutes)', type: 'number', placeholder: '15' },
            { key: 'auto_prompt_lock_on_revoke', label: 'Prompt device lock on user revoke', type: 'checkbox' },
            { key: 'enable_email_alerts', label: 'Email alerts on offline / low battery', type: 'checkbox' },
            { key: 'alert_email', label: 'Alert Recipient Email', type: 'text', placeholder: '', mono: true },
            { key: 'remote_control_url_template', label: 'Remote Viewer URL Template', type: 'text', placeholder: '', mono: true }
        ],
        secretFields: [
            { key: 'api_key', label: 'API Technician Key', placeholder: '' }
        ]
    },
    biometric_clocks: {
        short: 'Punch Clocks',
        categoryLabel: 'Biometric Clocks',
        accent: '#10b981',
        desc: '',
        vendorGroups: [
            {
                prefix: 'matrix', label: 'Matrix COSEC',
                fields: [
                    { key: 'matrix_base_url', label: 'COSEC API Base URL', type: 'text', mono: true },
                    { key: 'matrix_username', label: 'API Username', type: 'text' },
                ],
                secret: { key: 'matrix_api_key', label: 'API Key / Password' },
            },
            {
                prefix: 'timewatch', label: 'TimeWatch',
                fields: [
                    { key: 'timewatch_base_url', label: 'TimeWatch API Base URL', type: 'text', mono: true },
                    { key: 'timewatch_merchant_key', label: 'Merchant Key / Client ID', type: 'text', mono: true },
                ],
                secret: { key: 'timewatch_api_key', label: 'TimeWatch API Key' },
            },
            {
                prefix: 'essl', label: 'eSSL / ZKTeco',
                fields: [
                    { key: 'essl_base_url', label: 'BioTime / eTimeTrackLite URL', type: 'text', mono: true },
                    { key: 'essl_adms', label: 'ADMS /iclock/cdata push enabled', type: 'checkbox' },
                ],
                secret: { key: 'essl_api_key', label: 'API Token / Key' },
            },
            {
                prefix: 'hikvision', label: 'Hikvision MinMoe',
                fields: [
                    { key: 'hikvision_base_url', label: 'ISAPI / HikCentral URL', type: 'text', mono: true },
                    { key: 'hikvision_username', label: 'Username', type: 'text' },
                ],
                secret: { key: 'hikvision_api_key', label: 'Password / Token' },
            },
            {
                prefix: 'realtime', label: 'Realtime Biometrics',
                fields: [
                    { key: 'realtime_base_url', label: 'Realtime API Base URL', type: 'text', mono: true },
                    { key: 'realtime_adms', label: 'ADMS push enabled', type: 'checkbox' },
                ],
                secret: { key: 'realtime_api_key', label: 'API Token' },
            },
            {
                prefix: 'biomax', label: 'BioMax',
                fields: [
                    { key: 'biomax_base_url', label: 'BioMax API Base URL', type: 'text', mono: true },
                    { key: 'biomax_adms', label: 'ADMS push enabled', type: 'checkbox' },
                ],
                secret: { key: 'biomax_api_key', label: 'API Token' },
            },
            {
                prefix: 'generic', label: 'Generic ADMS / Custom REST',
                fields: [
                    { key: 'generic_base_url', label: 'API Base URL', type: 'text', mono: true },
                    { key: 'generic_auth_header', label: 'Auth Header Name', type: 'text', mono: true },
                ],
                secret: { key: 'generic_api_key', label: 'API Key / Bearer Token' },
            },
        ],
        fields: [
            { key: 'verify_tls', label: 'Verify TLS Certificate', type: 'checkbox' },
        ],
        secretFields: [],
    },
    whatsapp_business: {
        short: 'WhatsApp',
        categoryLabel: 'Email & Cloud',
        accent: '#22c55e',
        desc: '',
        fields: [
            { key: 'phone_number_id', label: 'Meta Phone Number ID', type: 'text', placeholder: '', mono: true },
            { key: 'waba_id', label: 'WhatsApp Business Account ID (WABA)', type: 'text', placeholder: '', mono: true },
            { key: 'graph_version', label: 'Graph API Version', type: 'text', placeholder: 'v21.0', mono: true },
            { key: 'default_language', label: 'Default Template Language (en / ta)', type: 'text', placeholder: 'en', mono: true },
            { key: 'public_base_url', label: 'Customer Feedback Base URL', type: 'text', placeholder: 'https://srinathi.in', mono: true },
            { key: 'invoice_ready_enabled', label: 'Enable Invoices / Bills notification', type: 'checkbox' },
            { key: 'invoice_ready_template', label: 'Invoice Template Name', type: 'text', placeholder: '', mono: true },
            { key: 'order_dispatched_enabled', label: 'Enable Dispatch Alerts', type: 'checkbox' },
            { key: 'order_dispatched_template', label: 'Dispatch Template Name', type: 'text', placeholder: '', mono: true },
            { key: 'event_reminder_t1_enabled', label: 'Enable T-1 Day Order Reminder', type: 'checkbox' },
            { key: 'event_reminder_t1_template', label: 'Reminder Template Name', type: 'text', placeholder: '', mono: true },
            { key: 'post_event_feedback_enabled', label: 'Enable Post-Event Feedback', type: 'checkbox' },
            { key: 'post_event_feedback_template', label: 'Feedback Template Name', type: 'text', placeholder: '', mono: true },
            { key: 'marketing_broadcast_enabled', label: 'Enable Marketing Broadcasts (opt-in only)', type: 'checkbox' },
            { key: 'marketing_broadcast_template', label: 'Marketing Template Name', type: 'text', placeholder: '', mono: true },
        ],
        secretFields: [
            { key: 'access_token', label: 'Permanent System User Access Token', placeholder: '' },
            { key: 'webhook_verify_token', label: 'Webhook Verify Token', placeholder: '' },
            { key: 'app_secret', label: 'Meta App Secret (HMAC)', placeholder: '' },
        ],
    },
    ai_marketing_agent: {
        short: 'Marketing AI',
        categoryLabel: 'Email & Cloud',
        accent: '#a855f7',
        desc: '',
        fields: [
            { key: 'provider', label: 'Provider', type: 'text', placeholder: 'claude', mono: true },
            { key: 'model_id', label: 'Claude Model ID (claude-haiku-4-5 / claude-sonnet-4-5)', type: 'text', placeholder: 'claude-haiku-4-5', mono: true },
            { key: 'weekly_digest_enabled', label: 'Enable Weekly Email Digest', type: 'checkbox' },
            { key: 'weekly_digest_day', label: 'Weekly Digest Day', type: 'text', placeholder: 'monday' },
            { key: 'weekly_digest_time', label: 'Weekly Digest Time (HH:MM)', type: 'text', placeholder: '08:00', mono: true },
            { key: 'daily_alert_enabled', label: 'Enable Daily High-Priority Alerts', type: 'checkbox' },
            { key: 'daily_alert_time', label: 'Daily Alert Time (HH:MM)', type: 'text', placeholder: '08:30', mono: true },
            { key: 'recipient_emails', label: 'Digest Recipient Email(s)', type: 'text', placeholder: 'nanthapalanivel@srinathi.in', mono: true },
            { key: 'monthly_token_budget', label: 'Monthly Token Cap', type: 'number', placeholder: '500000' },
            { key: 'language_mode', label: 'Language Mode (en_and_ta / en)', type: 'text', placeholder: 'en_and_ta', mono: true },
        ],
        secretFields: [
            { key: 'anthropic_api_key', label: 'Anthropic Claude API Key', placeholder: '' },
        ],
    }
};

const EVENT_TYPE_OPTIONS = [
    'payment.captured',
    'payment.failed',
    'order.paid',
    'POS_BILL',
    'CATERING_BOOKED',
    'USER_LOCKED',
    'SESSION_REVOKED',
    'GROUP_UPDATED',
    'LOCATION_UPDATED',
    'BACKUP_COMPLETED'
];

const statusBadgeHTML = (status, latencyMs = null, enabled = true) => {
    if (!enabled) {
        return `<span class="int-status-pill disabled"><span class="int-dot"></span>Disabled</span>`;
    }
    const st = String(status || 'UNVERIFIED').toUpperCase();
    const lat = latencyMs !== null && latencyMs !== undefined ? ` · ${latencyMs}ms` : '';
    if (st === 'HEALTHY') {
        return `<span class="int-status-pill healthy"><span class="int-dot"></span>Healthy${lat}</span>`;
    }
    if (st === 'DEGRADED') {
        return `<span class="int-status-pill degraded"><span class="int-dot"></span>Degraded${lat}</span>`;
    }
    if (st === 'FAILED') {
        return `<span class="int-status-pill failed"><span class="int-dot"></span>Failed${lat}</span>`;
    }
    return `<span class="int-status-pill unverified"><span class="int-dot"></span>Unverified</span>`;
};

const serviceSummaryLine = (svc) => {
    const c = svc.config || {};
    switch (svc.service_key) {
        case 'razorpay': return c.key_id || 'Key ID not set';
        case 'upi_gateway': return c.vpa_id || 'VPA not configured';
        case 'pine_labs': return c.terminal_ip ? `${c.terminal_ip}:${c.terminal_port || 8080}` : 'Terminal IP not set';
        case 'onedrive': return c.tenant_id ? (c.backup_folder || c.tenant_id) : 'Azure app not linked';
        case 'smtp_email': return c.host ? `${c.host}:${c.port || 587}` : 'SMTP host not set';
        case 'swiggy_zomato': {
            const parts = [];
            if (c.swiggy_enabled) parts.push(`Swiggy ${c.swiggy_restaurant_id || '(no ID)'}`);
            if (c.zomato_enabled) parts.push(`Zomato ${c.zomato_restaurant_id || '(no ID)'}`);
            return parts.length ? parts.join(' · ') : 'No partners enabled';
        }
        case 'endpoint_central':
            return c.base_url ? String(c.base_url).replace(/^https?:\/\//, '') : 'https://127.0.0.1:8383';
        case 'biometric_clocks': {
            const on = [];
            if (c.matrix_enabled) on.push('Matrix');
            if (c.timewatch_enabled) on.push('TimeWatch');
            if (c.essl_enabled) on.push('eSSL');
            if (c.hikvision_enabled) on.push('Hikvision');
            if (c.realtime_enabled) on.push('Realtime');
            if (c.biomax_enabled) on.push('BioMax');
            if (c.generic_enabled) on.push('Generic');
            return on.length ? on.join(' · ') : 'No vendors enabled';
        }
        case 'whatsapp_business':
            return c.phone_number_id ? `Phone ID ${c.phone_number_id}` : 'Meta Phone ID not set';
        case 'ai_marketing_agent':
            return `${c.model_id || 'claude-haiku-4-5'} · ${c.weekly_digest_enabled ? 'Weekly ON' : 'Weekly OFF'}`;
        default:
            return '-';
    }
};

const serviceIcon = (key, icons) => {
    if (key === 'razorpay' || key === 'upi_gateway') return icons.creditCard;
    if (key === 'pine_labs') return icons.pos || icons.server || icons.creditCard;
    if (key === 'onedrive') return icons.cloud;
    if (key === 'smtp_email') return icons.mail;
    if (key === 'swiggy_zomato') return icons.truck || icons.webhook;
    if (key === 'endpoint_central') return icons.server || icons.shield || icons.integrations;
    if (String(key || '').startsWith('biometric_')) return icons.clock || icons.shield || icons.sessions;
    if (key === 'whatsapp_business') return icons.mail || icons.webhook || icons.integrations;
    if (key === 'ai_marketing_agent') return icons.activity || icons.integrations;
    return icons.integrations;
};

const rerender = () => {
    if (window.currentTab === 'integrations' && window.renderTabContentDOM) {
        window.renderTabContentDOM();
    }
};

export const loadIntegrationsData = async (force = false) => {
    const st = getState();
    if (st.loading && !force) return;
    st.loading = true;
    if (!st.loaded) rerender();

    const reqScope = getActiveScope();
    try {
        const [intRes, emailRes, rulesRes, logsRes, rzpInfoRes] = await Promise.allSettled([
            apiCall(`/api/business/integrations?${buildScopeQS('scoped')}`).then(parseEnvelope),
            apiCall('/api/business/email-settings').then(parseEnvelope),
            apiCall('/api/business/webhooks/rules').then(parseEnvelope),
            apiCall('/api/business/webhooks/logs?limit=100').then(parseEnvelope),
            apiCall('/api/business/integrations/razorpay/webhook-info').then(parseEnvelope)
        ]);

        if (intRes.status === 'fulfilled' && intRes.value.ok) {
            const d = intRes.value.data || {};
            st.services = Array.isArray(d.services) ? d.services : [];
            st.summary = d.summary || st.summary;
            st.scope = d.scope || { type: reqScope.type, id: reqScope.id, is_non_transacting: reqScope.isNonTransacting };
        }
        if (emailRes.status === 'fulfilled' && emailRes.value.ok) {
            st.emailSettings = emailRes.value.data || {};
        }
        if (rulesRes.status === 'fulfilled' && rulesRes.value.ok) {
            st.webhookRules = Array.isArray(rulesRes.value.data) ? rulesRes.value.data : [];
        }
        if (logsRes.status === 'fulfilled' && logsRes.value.ok) {
            const d = logsRes.value.data || {};
            st.webhookLogs = Array.isArray(d.logs) ? d.logs : (Array.isArray(d) ? d : []);
            if (d.summary) st.webhookSummary = d.summary;
        }
        if (rzpInfoRes.status === 'fulfilled' && rzpInfoRes.value.ok) {
            const info = rzpInfoRes.value.data || null;
            if (info && typeof info.callback_url === 'string' && /:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//i.test(info.callback_url)) {
                info.callback_url = `${window.location.origin}/api/webhooks/razorpay`;
            }
            st.razorpayWebhookInfo = info;
        }
        st.loaded = true;
    } catch (err) {
        showToast(err?.message || 'Failed to load Connected Services', 'error');
    } finally {
        st.loading = false;
        rerender();
    }
};
window.refreshIntegrationsData = () => loadIntegrationsData(true);

const renderServiceCardHTML = (svc, st, icons, activeScope) => {
    const meta = SERVICE_META[svc.service_key] || { accent: '#2563eb', desc: '', categoryLabel: svc.category };
    const isTesting = Boolean(st.testingMap[svc.service_key] || st.testingAll);
    const secOk = svc.secrets_configured_count > 0;
    const isScoped = getServiceScopeTier(svc) === 'scoped';
    const isLockedMgmt = isScoped && activeScope.isNonTransacting;
    const modePill = svc.service_key === 'razorpay'
        ? `<span class="int-mode-pill ${svc.mode === 'LIVE' ? 'live' : (svc.mode === 'TEST' ? 'test' : '')}">${escapeHTML(svc.mode || 'UNCONFIGURED')}</span>`
        : '';
    return `
        <article class="int-service-card ${svc.enabled && !isLockedMgmt ? '' : 'is-disabled'}" style="--svc-accent: ${meta.accent};">
            <div class="int-card-accent"></div>
            <div class="int-card-top">
                <div class="int-card-icon" style="background: ${meta.accent}18; color: ${meta.accent};">
                    ${serviceIcon(svc.service_key, icons)}
                </div>
                <div style="flex:1; min-width:0;">
                    <h3 class="int-card-title">${escapeHTML(svc.display_name)}</h3>
                    <div class="int-card-cat" style="flex-wrap:wrap;">
                        <span>${escapeHTML(meta.categoryLabel || svc.category)}</span>
                        ${modePill}
                        ${scopePillHTML(svc, activeScope)}
                    </div>
                </div>
                <label class="int-switch" title="${isLockedMgmt ? 'Non-transacting management group' : (svc.enabled ? 'Disable service' : 'Enable service')}">
                    <input type="checkbox" ${svc.enabled && !isLockedMgmt ? 'checked' : ''} ${isLockedMgmt ? 'disabled' : ''} onchange="window.toggleServiceEnabled('${escapeHTML(svc.service_key)}', this.checked)">
                    <span class="int-switch-slider"></span>
                </label>
            </div>

            <div class="int-card-meta">
                <code class="code-mono int-card-endpoint" title="${escapeHTML(isLockedMgmt ? 'Non-transacting entity' : serviceSummaryLine(svc))}">${escapeHTML(isLockedMgmt ? 'Disabled for management group' : serviceSummaryLine(svc))}</code>
                <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; margin-top:8px; flex-wrap:wrap;">
                    ${statusBadgeHTML(svc.last_test_status, svc.last_test_latency_ms, svc.enabled && !isLockedMgmt)}
                    <span class="int-vault-chip ${secOk ? 'ok' : ''}">
                        ${icons.lock} ${svc.secrets_configured_count}/${svc.secrets_total_count} secrets
                    </span>
                </div>
            </div>

            <div class="int-card-footer">
                <span class="int-card-tested" title="${escapeHTML(svc.last_test_message || '')}">
                    ${escapeHTML(formatRelative(svc.last_tested_at))}
                </span>
                <div style="display:flex; align-items:center; gap:6px;">
                    <button type="button" class="btn btn-sm btn-secondary" onclick="window.openServiceProbeHistory('${escapeHTML(svc.service_key)}')" title="View probe history">
                        ${icons.activity}
                    </button>
                    <button type="button" class="btn btn-sm btn-secondary ${isTesting ? 'is-testing' : ''}" onclick="window.testSingleService('${escapeHTML(svc.service_key)}')" ${isTesting || isLockedMgmt ? 'disabled' : ''}>
                        ${icons.refresh} ${isTesting ? 'Probing…' : 'Test'}
                    </button>
                    <button type="button" class="btn btn-sm btn-secondary" onclick="window.openServiceConfigDrawer('${escapeHTML(svc.service_key)}')" ${isLockedMgmt ? 'disabled' : ''}>
                        Configure
                    </button>
                </div>
            </div>
        </article>
    `;
};

const renderServicesGrid = (st, icons) => {
    const q = (st.searchQuery || '').trim().toLowerCase();
    const cat = st.categoryFilter || 'all';
    const rawScope = getActiveScope();
    const activeScope = {
        ...rawScope,
        isNonTransacting: Boolean(rawScope.isNonTransacting || (st.scope && st.scope.type === rawScope.type && st.scope.id === rawScope.id && st.scope.is_non_transacting))
    };

    const filtered = st.services.filter(svc => {
        if (cat !== 'all' && svc.category !== cat) return false;
        if (!q) return true;
        const meta = SERVICE_META[svc.service_key] || {};
        return [svc.display_name, svc.service_key, meta.desc, serviceSummaryLine(svc)]
            .filter(Boolean).join(' ').toLowerCase().includes(q);
    });

    const globalServices = filtered.filter(svc => getServiceScopeTier(svc) === 'global');
    const scopedServices = filtered.filter(svc => getServiceScopeTier(svc) === 'scoped');

    const categories = [
        { id: 'all', label: 'All Services' },
        { id: 'payments', label: 'Payments' },
        { id: 'email_cloud', label: 'Email & Cloud' },
        { id: 'pos_delivery', label: 'POS & Delivery' },
        { id: 'biometric', label: 'Biometric Clocks' }
    ];

    if (!st.loaded && st.loading) {
        return `<div class="int-card-grid">${[1,2,3,4,5,6].map(() => `<div class="int-skeleton-card"></div>`).join('')}</div>`;
    }

    const branchScopeLabel = activeScope.type === 'global'
        ? 'Global Defaults'
        : `${activeScope.type === 'unit' ? 'Branch' : 'Group'}: ${activeScope.label}`;

    return `
        <div class="filter-bar" style="margin-bottom: 16px;">
            <div class="filter-bar-left" style="gap: 6px; flex-wrap: wrap;">
                ${categories.map(c => `
                    <button type="button" class="pill-btn ${cat === c.id ? 'active' : ''}" onclick="window.setIntCategoryFilter('${c.id}')">
                        ${escapeHTML(c.label)}
                    </button>
                `).join('')}
            </div>
            <div class="filter-bar-right">
                <input type="text"
                       class="form-input"
                       style="width: 240px; padding: 6px 12px; font-size: 12.5px;"
                       placeholder="Search gateways & services..."
                       value="${escapeHTML(st.searchQuery)}"
                       oninput="window.setIntSearchQuery(this.value)">
            </div>
        </div>

        ${!filtered.length ? renderEmptyState('No matching services', 'Try clearing your category filter or search query.') : `
            ${globalServices.length ? `
                <div class="int-section-hdr">
                    <div class="int-section-title">
                        <span>Global Services</span>
                        ${infoIcon('Shared credentials across all business groups and branches.')}
                        <span class="int-scope-pill global">Shared · All Units</span>
                    </div>
                </div>
                <div class="int-card-grid" style="margin-bottom: 22px;">
                    ${globalServices.map(svc => renderServiceCardHTML(svc, st, icons, activeScope)).join('')}
                </div>
            ` : ''}

            ${scopedServices.length ? `
                <div class="int-section-hdr">
                    <div class="int-section-title">
                        <span>Branch &amp; Group Services</span>
                        ${infoIcon('Uses the top-bar filter. Branches inherit Group or Global credentials unless overridden.')}
                        <span class="int-scope-pill ${activeScope.isNonTransacting ? 'mgmt' : (activeScope.type === 'global' ? 'inherited' : 'override')}">${escapeHTML(branchScopeLabel)}</span>
                    </div>
                </div>
                <div class="int-card-grid">
                    ${scopedServices.map(svc => renderServiceCardHTML(svc, st, icons, activeScope)).join('')}
                </div>
            ` : ''}
        `}
    `;
};

const renderEmailRoutingSubTab = (st, icons) => {
    const es = st.emailSettings || {};
    const routes = [
        { key: 'default', label: 'Default / System Sender', email: es.from_email || es.default_sender || 'notifications@srinathi.in', desc: 'General enterprise alerts & OTP notifications' },
        { key: 'reports', label: 'Scheduled Reports', email: es.reports_sender || es.from_email || 'reports@srinathi.in', desc: 'Executive PDF/CSV report digests' },
        { key: 'transactions', label: 'Billing & Receipts', email: es.transactions_sender || es.from_email || 'billing@srinathi.in', desc: 'Customer invoices & payment confirmations' },
        { key: 'alerts', label: 'Security & IT Alerts', email: es.alerts_sender || es.from_email || 'alerts@srinathi.in', desc: 'Lockouts, failed webhooks & system incidents' }
    ];
    return `
        <div class="bento-grid">
            <div class="bento-card col-span-7">
                <div class="bento-card-header">
                    <div>
                        <h3>Microsoft 365 Shared Mailboxes (&ldquo;Send As&rdquo;) ${infoIcon('Sender aliases mapped to info@srinathi.in via Send-As permissions.')}</h3>
                    </div>
                    <button type="button" class="btn btn-sm btn-secondary" onclick="window.openServiceConfigDrawer('smtp_email')">
                        ${icons.settings || icons.refresh} SMTP Settings
                    </button>
                </div>
                <div class="bento-card-body">
                    ${routes.map(r => `
                        <div class="property-row" style="padding: 12px 0;">
                            <div style="min-width:0;">
                                <div class="property-label">${escapeHTML(r.label)}</div>
                                <div class="property-desc"><code class="code-mono">${escapeHTML(r.email)}</code></div>
                            </div>
                            <button type="button" class="btn btn-sm btn-secondary" onclick="window.selectEmailTestRoute('${r.key}')">
                                Send Test
                            </button>
                        </div>
                    `).join('')}
                </div>
            </div>
            <div class="bento-card col-span-5">
                <div class="bento-card-header">
                    <div>
                        <h3>Live Route Tester ${infoIcon('Sends a real verification email through the chosen mailbox route.')}</h3>
                    </div>
                </div>
                <div class="bento-card-body">
                    <div class="form-group" style="margin-bottom: 12px;">
                        <label class="form-label">Mailbox Route ${infoIcon('Which shared mailbox identity appears as the sender (From:).')}</label>
                        <select id="int-email-test-route" class="form-select" onchange="window.setEmailTestField('route', this.value)">
                            ${routes.map(r => `<option value="${r.key}" ${st.emailTestMailbox === r.key ? 'selected' : ''}>${escapeHTML(r.label)}</option>`).join('')}
                        </select>
                    </div>
                    <div class="form-group" style="margin-bottom: 14px;">
                        <label class="form-label">Recipient Email ${infoIcon('Destination email address that will receive the test message.')}</label>
                        <input id="int-email-test-to" type="email" class="form-input" placeholder="admin@srinathi.in" value="${escapeHTML(st.emailTestTo || '')}" oninput="window.setEmailTestField('to', this.value)">
                    </div>
                    <button type="button" class="btn btn-primary" style="width:100%;" onclick="window.dispatchEmailTest()">
                        ${icons.mail} Send Verification Email
                    </button>
                    ${st.emailTestResult ? `
                        <div class="int-probe-banner ${st.emailTestResult.ok ? 'ok' : 'err'}" style="margin-top: 12px;">
                            ${escapeHTML(st.emailTestResult.message)}
                        </div>
                    ` : ''}
                </div>
            </div>
        </div>
    `;
};

const renderWebhookStudioSubTab = (st, icons) => {
    const rules = st.webhookRules || [];
    return `
        <div class="bento-card">
            <div class="bento-card-header" style="flex-wrap:wrap;">
                <div>
                    <h3>Outbound Webhook Rules ${infoIcon('Event-driven HTTP callbacks pushed to external tools when events occur.')}</h3>
                </div>
                <button type="button" class="btn btn-primary" onclick="window.openWebhookRuleModal(null)">
                    + New Webhook Rule
                </button>
            </div>
            <div class="bento-card-body" style="padding:0;">
                ${!rules.length ? `
                    <div style="padding:24px;">
                        ${renderEmptyState('No webhook rules configured', 'Create your first outbound event rule to push real-time notifications.', `<button type="button" class="btn btn-primary" onclick="window.openWebhookRuleModal(null)">+ New Webhook Rule</button>`)}
                    </div>
                ` : `
                    <div style="overflow-x:auto;">
                        <table class="corp-table">
                            <thead>
                                <tr>
                                    <th>Rule / Event</th>
                                    <th>Method &amp; Endpoint</th>
                                    <th>Security</th>
                                    <th>Last Delivery</th>
                                    <th>Status</th>
                                    <th style="text-align:right;">Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                ${rules.map(r => {
                                    const safeId = escapeHTML(r.id);
                                    const sc = r.last_status_code;
                                    const scBadge = sc
                                        ? `<span class="int-http-badge ${sc >= 200 && sc < 300 ? 'ok' : (sc >= 400 && sc < 500 ? 'warn' : 'err')}">${sc}</span>`
                                        : `<span style="color:var(--text-muted); font-size:12px;">-</span>`;
                                    return `
                                        <tr>
                                            <td>
                                                <div style="font-weight:600; color:var(--text-primary);">${escapeHTML(r.name)}</div>
                                                <span class="portal-badge portal-badge-blue" style="margin-top:3px; font-size:10.5px;">${escapeHTML(r.event_type)}</span>
                                            </td>
                                            <td>
                                                <div style="display:flex; align-items:center; gap:6px;">
                                                    <span class="int-method-badge">${escapeHTML(r.http_method || 'POST')}</span>
                                                    <code class="code-mono" style="font-size:11.5px; max-width:260px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;" title="${escapeHTML(r.endpoint_url)}">${escapeHTML(r.endpoint_url)}</code>
                                                </div>
                                                <div style="font-size:11px; color:var(--text-muted); margin-top:2px;">Timeout ${r.timeout_seconds || 10}s · ${r.retry_count ?? 3} retries</div>
                                            </td>
                                            <td>
                                                ${r.has_signing_secret
                                                    ? `<span class="int-vault-chip ok">${icons.lock} HMAC Signed</span>`
                                                    : `<span class="int-vault-chip">Unsigned</span>`}
                                            </td>
                                            <td class="tabular-nums" style="font-size:12px; white-space:nowrap;">
                                                ${scBadge}
                                                <span style="color:var(--text-muted); margin-left:6px;">${r.last_triggered_at ? escapeHTML(formatRelative(r.last_triggered_at)) : 'Never'}</span>
                                            </td>
                                            <td>
                                                <label class="int-switch">
                                                    <input type="checkbox" ${r.is_active ? 'checked' : ''} onchange="window.toggleWebhookRuleActive('${safeId}', this.checked)">
                                                    <span class="int-switch-slider"></span>
                                                </label>
                                            </td>
                                            <td style="text-align:right; white-space:nowrap;">
                                                <button type="button" class="btn btn-sm btn-secondary" onclick="window.testWebhookRuleLive('${safeId}')">Test Live</button>
                                                <button type="button" class="btn btn-sm btn-secondary" style="margin-left:4px;" onclick="window.rotateWebhookRuleSecret('${safeId}')" title="Rotate HMAC secret">${icons.lock}</button>
                                                <button type="button" class="btn btn-sm btn-secondary" style="margin-left:4px;" onclick="window.openWebhookRuleModal('${safeId}')">Edit</button>
                                                <button type="button" class="btn btn-sm btn-secondary" style="margin-left:4px; color:var(--danger); border-color:var(--danger-border);" onclick="window.deleteWebhookRuleConfirm('${safeId}', '${escapeHTML(String(r.name).replace(/'/g, "\\'"))}')">Delete</button>
                                            </td>
                                        </tr>
                                    `;
                                }).join('')}
                            </tbody>
                        </table>
                    </div>
                `}
            </div>
        </div>
    `;
};

const renderDeliveryLogsSubTab = (st, icons) => {
    const logs = st.webhookLogs || [];
    const q = (st.logSearch || '').trim().toLowerCase();
    const filtered = logs.filter(l => {
        const code = Number(l.response_status || 0);
        const isOk = code >= 200 && code < 300;
        if (st.logStatusFilter === 'success' && !isOk) return false;
        if (st.logStatusFilter === 'failed' && isOk) return false;
        if (st.logRuleFilter !== 'all' && String(l.rule_id) !== st.logRuleFilter) return false;
        if (!q) return true;
        return [l.id, l.rule_name, l.event_type, l.response_body, String(l.response_status)]
            .filter(Boolean).join(' ').toLowerCase().includes(q);
    });

    return `
        <div class="bento-card">
            <div class="bento-card-header" style="flex-wrap:wrap;">
                <div>
                    <h3>Webhook Delivery Logs &amp; Replay ${infoIcon('History of webhook attempts with one-click retry for failed payloads.')}</h3>
                </div>
                <button type="button" class="btn btn-secondary" onclick="window.replayAllFailedWebhooks()">
                    ${icons.refresh} Replay Failed (24h)
                </button>
            </div>
            <div style="padding:12px 20px; border-bottom:1px solid var(--border-light); display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap;">
                <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
                    ${['all','success','failed'].map(f => `
                        <button type="button" class="pill-btn ${st.logStatusFilter === f ? 'active' : ''}" onclick="window.setWebhookLogFilter('${f}')">
                            ${f === 'all' ? 'All' : (f === 'success' ? 'Succeeded' : 'Failed')}
                        </button>
                    `).join('')}
                    <select class="form-select" style="width:auto; padding:4px 10px; font-size:12px;" onchange="window.setWebhookLogRuleFilter(this.value)">
                        <option value="all">All Rules</option>
                        ${(st.webhookRules || []).map(r => `<option value="${escapeHTML(r.id)}" ${st.logRuleFilter === r.id ? 'selected' : ''}>${escapeHTML(r.name)}</option>`).join('')}
                    </select>
                </div>
                <input type="text" class="form-input" style="width:220px; padding:5px 10px; font-size:12px;" placeholder="Filter logs..." value="${escapeHTML(st.logSearch)}" oninput="window.setWebhookLogSearch(this.value)">
            </div>
            <div class="bento-card-body" style="padding:0;">
                ${!filtered.length ? `
                    <div style="padding:24px;">${renderEmptyState('No matching delivery logs', 'Deliveries will appear here when webhook rules trigger or are tested.')}</div>
                ` : `
                    <div style="overflow-x:auto;">
                        <table class="corp-table">
                            <thead>
                                <tr>
                                    <th>HTTP</th>
                                    <th>Rule / Event</th>
                                    <th>Latency</th>
                                    <th>Attempt</th>
                                    <th>Timestamp</th>
                                    <th style="text-align:right;">Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                ${filtered.map(l => {
                                    const code = Number(l.response_status || 0);
                                    const cls = code >= 200 && code < 300 ? 'ok' : (code >= 400 && code < 500 ? 'warn' : 'err');
                                    return `
                                        <tr>
                                            <td><span class="int-http-badge ${cls}">${code || 'ERR'}</span></td>
                                            <td>
                                                <div style="font-weight:600; color:var(--text-primary);">${escapeHTML(l.rule_name || l.rule_id || '-')}</div>
                                                <div style="font-size:11px; color:var(--text-muted);">${escapeHTML(l.event_type || '')} · <code class="code-mono">${escapeHTML(l.id)}</code></div>
                                            </td>
                                            <td class="tabular-nums" style="font-size:12px;">${l.latency_ms != null ? `${l.latency_ms} ms` : '-'}</td>
                                            <td class="tabular-nums" style="font-size:12px;">#${l.attempt_number || 1}</td>
                                            <td class="tabular-nums" style="font-size:12px; color:var(--text-muted); white-space:nowrap;">${escapeHTML(formatDateTime(l.created_at))}</td>
                                            <td style="text-align:right; white-space:nowrap;">
                                                <button type="button" class="btn btn-sm btn-secondary" onclick="window.inspectWebhookDelivery('${escapeHTML(l.id)}')">Inspect</button>
                                                <button type="button" class="btn btn-sm btn-secondary" style="margin-left:4px;" onclick="window.replaySingleWebhook('${escapeHTML(l.id)}')">Replay</button>
                                            </td>
                                        </tr>
                                    `;
                                }).join('')}
                            </tbody>
                        </table>
                    </div>
                `}
            </div>
        </div>
    `;
};

export const renderIntegrationsTab = () => {
    const icons = getIcons();
    const st = getState();
    if (!st.loaded && !st.loading) {
        setTimeout(() => loadIntegrationsData(false), 10);
    }

    const total = st.services.length;
    const healthy = st.services.filter(s => s.last_test_status === 'HEALTHY').length;
    const ws = st.webhookSummary || {};
    const failedLogs = Number(ws.failed_24h ?? st.webhookLogs.filter(l => {
        const c = Number(l.response_status || 0);
        return c < 200 || c >= 300;
    }).length);

    let bodyHTML = '';
    if (st.subTab === 'email') bodyHTML = renderEmailRoutingSubTab(st, icons);
    else if (st.subTab === 'webhooks') bodyHTML = renderWebhookStudioSubTab(st, icons);
    else if (st.subTab === 'logs') bodyHTML = renderDeliveryLogsSubTab(st, icons);
    else bodyHTML = renderServicesGrid(st, icons);

    return `
        <div class="content-wrapper">
            <div class="page-header-block">
                <div class="page-title-text">
                    <h1>Connected Services &amp; Gateways ${infoIcon('Encrypted vault for third-party APIs, email routing, and outbound webhooks.')}</h1>
                </div>
                <div class="page-header-actions">
                    <button type="button" class="btn btn-secondary" onclick="window.exportRedactedIntegrations()" title="Download config without secrets">
                        ${icons.download} Export Redacted
                    </button>
                    <button type="button" class="btn btn-secondary" onclick="window.refreshIntegrationsData()">
                        ${icons.refresh} Refresh
                    </button>
                    <button type="button" class="btn btn-primary" onclick="window.testAllServicesSweep()" ${st.testingAll ? 'disabled' : ''}>
                        ${icons.activity} ${st.testingAll ? 'Probing All…' : 'Test All Services'}
                    </button>
                </div>
            </div>

            <!-- 4-Card Health KPI Strip -->
            <div class="kpi-stamp-strip">
                <div class="kpi-stamp-card" style="cursor:pointer;" onclick="window.setIntSubTab('services')">
                    <div class="kpi-stamp-icon" style="${healthy === total && total > 0 ? 'background:var(--success-bg); color:var(--success); border-color:var(--success-border);' : ''}">${icons.integrations}</div>
                    <div class="kpi-stamp-meta">
                        <div class="kpi-stamp-val tabular-nums">${healthy} / ${total || 6}</div>
                        <div class="kpi-stamp-label">Services Healthy (Vault Encrypted) ${infoIcon('Configured services that passed their latest live connectivity probe.')}</div>
                    </div>
                </div>
                <div class="kpi-stamp-card" style="cursor:pointer;" onclick="window.setIntSubTab('email')">
                    <div class="kpi-stamp-icon">${icons.mail}</div>
                    <div class="kpi-stamp-meta">
                        <div class="kpi-stamp-val">4 Routes</div>
                        <div class="kpi-stamp-label">M365 Shared Mailboxes ${infoIcon('Configured Microsoft 365 Send-As sender routes sharing one SMTP login.')}</div>
                    </div>
                </div>
                <div class="kpi-stamp-card" style="cursor:pointer;" onclick="window.setIntSubTab('webhooks')">
                    <div class="kpi-stamp-icon">${icons.webhook}</div>
                    <div class="kpi-stamp-meta">
                        <div class="kpi-stamp-val tabular-nums">${ws.success_rate_24h ?? 100}%</div>
                        <div class="kpi-stamp-label">Webhook Success (${ws.total_24h || 0} in 24h)</div>
                    </div>
                </div>
                <div class="kpi-stamp-card" style="cursor:pointer;" onclick="window.setIntSubTab('logs'); window.setWebhookLogFilter('failed');">
                    <div class="kpi-stamp-icon" style="${failedLogs > 0 ? 'background:var(--danger-bg); color:var(--danger); border-color:var(--danger-border);' : ''}">${icons.activity}</div>
                    <div class="kpi-stamp-meta">
                        <div class="kpi-stamp-val tabular-nums" style="color:${failedLogs > 0 ? 'var(--danger)' : 'var(--text-primary)'};">${failedLogs} Failed</div>
                        <div class="kpi-stamp-label">Delivery Failures (24h) ${infoIcon('Failed outbound webhook attempts recorded in the last 24 hours.')}</div>
                    </div>
                </div>
            </div>

            <!-- 4-Tab Segmented Workspace Switcher -->
            <div class="int-subtab-bar" role="tablist">
                <button type="button" class="int-subtab-btn ${st.subTab === 'services' ? 'active' : ''}" onclick="window.setIntSubTab('services')">
                    ${icons.integrations} Gateways &amp; Services
                </button>
                <button type="button" class="int-subtab-btn ${st.subTab === 'email' ? 'active' : ''}" onclick="window.setIntSubTab('email')">
                    ${icons.mail} Email Routing (M365)
                </button>
                <button type="button" class="int-subtab-btn ${st.subTab === 'webhooks' ? 'active' : ''}" onclick="window.setIntSubTab('webhooks')">
                    ${icons.webhook} Webhook Studio <span class="tabular-nums" style="opacity:0.7;">(${st.webhookRules.length})</span>
                </button>
                <button type="button" class="int-subtab-btn ${st.subTab === 'logs' ? 'active' : ''}" onclick="window.setIntSubTab('logs')">
                    ${icons.activity} Delivery Logs <span class="tabular-nums" style="opacity:0.7;">(${st.webhookLogs.length})</span>
                </button>
            </div>

            ${bodyHTML}
        </div>
    `;
};

// ==========================================
// INTERACTION HANDLERS
// ==========================================
window.setIntSubTab = (tab) => { getState().subTab = tab; rerender(); };
window.setIntCategoryFilter = (cat) => { getState().categoryFilter = cat; rerender(); };
window.setIntSearchQuery = (q) => { getState().searchQuery = q; rerender(); };
window.setWebhookLogFilter = (f) => { getState().logStatusFilter = f; rerender(); };
window.setWebhookLogRuleFilter = (r) => { getState().logRuleFilter = r; rerender(); };
window.setWebhookLogSearch = (q) => { getState().logSearch = q; rerender(); };
window.selectEmailTestRoute = (key) => { getState().emailTestMailbox = key; rerender(); };
window.setEmailTestField = (field, val) => {
    const st = getState();
    if (field === 'route') st.emailTestMailbox = val;
    if (field === 'to') st.emailTestTo = val;
};

window.copyTextFeedback = async (text, label = 'Copied') => {
    try {
        await navigator.clipboard.writeText(text);
        showToast(`${label} to clipboard`, 'success');
    } catch (_) {
        showToast(text, 'info');
    }
};

window.toggleServiceEnabled = async (serviceKey, enabled) => {
    const res = await apiCall(`/api/business/integrations/${encodeURIComponent(serviceKey)}?${buildScopeQS(serviceKey)}`, {
        method: 'PUT',
        body: JSON.stringify({ enabled: Boolean(enabled) })
    }).then(parseEnvelope);
    if (!res.ok) {
        showToast(res.message || 'Failed to update toggle', 'error');
    } else {
        showToast(`${SERVICE_META[serviceKey]?.short || serviceKey} ${enabled ? 'enabled' : 'disabled'}`, 'success');
        await loadIntegrationsData(true);
        return;
    }
    rerender();
};

window.testSingleService = async (serviceKey) => {
    const st = getState();
    st.testingMap[serviceKey] = true;
    rerender();
    try {
        const res = await apiCall(`/api/business/integrations/test/${encodeURIComponent(serviceKey)}?${buildScopeQS(serviceKey)}`, { method: 'POST' }).then(parseEnvelope);
        const d = res.data || {};
        const svc = st.services.find(s => s.service_key === serviceKey);
        if (svc) {
            svc.last_test_status = d.status || (res.ok ? 'HEALTHY' : 'FAILED');
            svc.last_test_latency_ms = d.latency_ms ?? null;
            svc.last_test_message = d.message || res.message;
            svc.last_tested_at = new Date().toISOString();
        }
        st.drawerProbeResult = { service_key: serviceKey, status: d.status || (res.ok ? 'HEALTHY' : 'FAILED'), message: d.message || res.message, latency_ms: d.latency_ms };
        showToast(d.message || res.message || 'Probe completed', d.status === 'HEALTHY' ? 'success' : (d.status === 'FAILED' ? 'error' : 'info'));
        if (st.drawerServiceKey === serviceKey) window.openServiceConfigDrawer(serviceKey);
    } catch (err) {
        showToast(err?.message || 'Probe failed', 'error');
    } finally {
        delete st.testingMap[serviceKey];
        rerender();
    }
};

window.testAllServicesSweep = async () => {
    const st = getState();
    st.testingAll = true;
    rerender();
    try {
        const res = await apiCall(`/api/business/integrations/test-all?${buildScopeQS('scoped')}`, { method: 'POST' }).then(parseEnvelope);
        if (res.ok && Array.isArray(res.data?.results)) {
            res.data.results.forEach(r => {
                const svc = st.services.find(s => s.service_key === r.service_key);
                if (svc) {
                    svc.last_test_status = r.status;
                    svc.last_test_latency_ms = r.latency_ms;
                    svc.last_test_message = r.message;
                    svc.last_tested_at = new Date().toISOString();
                }
            });
            showToast(`Probed ${res.data.results.length} connected services`, 'success');
        } else {
            showToast(res.message || 'Sweep failed', 'error');
        }
    } finally {
        st.testingAll = false;
        rerender();
    }
};

window.exportRedactedIntegrations = async () => {
    const res = await apiCall('/api/business/integrations/export-redacted');
    if (!res.ok) { showToast('Export failed', 'error'); return; }
    const blob = await res.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `sri-nathi-integrations-redacted-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    showToast('Exported redacted config (no secrets)', 'success');
};

window.openServiceConfigDrawer = (serviceKey) => {
    const st = getState();
    const svc = st.services.find(s => s.service_key === serviceKey);
    const meta = SERVICE_META[serviceKey];
    if (!svc || !meta) return;
    st.drawerServiceKey = serviceKey;
    const cfg = svc.config || {};
    const secrets = svc.secrets || {};
    const probe = st.drawerProbeResult && st.drawerProbeResult.service_key === serviceKey ? st.drawerProbeResult : null;

    const fieldsHTML = meta.fields.map(f => {
        if (f.type === 'checkbox') {
            return `
                <label class="int-check-row">
                    <input type="checkbox" id="drawer-cfg-${f.key}" ${cfg[f.key] ? 'checked' : ''}>
                    <span>${escapeHTML(f.label)}</span>
                </label>
            `;
        }
        return `
            <div class="form-group" style="margin-bottom:12px;">
                <label class="form-label">${escapeHTML(f.label)}</label>
                <input type="${f.type}" id="drawer-cfg-${f.key}" class="form-input ${f.mono ? 'code-mono' : ''}" value="${escapeHTML(cfg[f.key] ?? '')}" placeholder="${escapeHTML(f.placeholder || '')}" autocomplete="off">
            </div>
        `;
    }).join('');

    const vendorGroupsHTML = Array.isArray(meta.vendorGroups) ? meta.vendorGroups.map(vg => {
        const enabledKey = `${vg.prefix}_enabled`;
        const isOn = Boolean(cfg[enabledKey]);
        const sState = secrets[vg.secret.key] || { configured: false, masked: '' };
        return `
            <div style="border:1px solid ${isOn ? 'rgba(34,197,94,0.32)' : 'var(--border)'}; border-radius:8px; margin-bottom:10px; overflow:hidden; background:var(--bg-surface);">
                <div style="display:flex; align-items:center; justify-content:space-between; padding:10px 12px; background:var(--bg-surface-secondary);">
                    <strong style="font-size:12.5px; color:var(--text-primary);">${escapeHTML(vg.label)}</strong>
                    <label class="int-switch" style="transform:scale(0.88);">
                        <input type="checkbox" id="drawer-cfg-${enabledKey}" ${isOn ? 'checked' : ''} onchange="const b=document.getElementById('drawer-vg-${vg.prefix}'); if(b) b.style.display=this.checked?'block':'none';">
                        <span class="int-switch-slider"></span>
                    </label>
                </div>
                <div id="drawer-vg-${vg.prefix}" style="display:${isOn ? 'block' : 'none'}; padding:12px; border-top:1px solid var(--border);">
                    ${vg.fields.map(f => f.type === 'checkbox'
                        ? `<label class="int-check-row" style="margin-bottom:8px;"><input type="checkbox" id="drawer-cfg-${f.key}" ${cfg[f.key] ? 'checked' : ''}><span>${escapeHTML(f.label)}</span></label>`
                        : `<div class="form-group" style="margin-bottom:8px;"><label class="form-label">${escapeHTML(f.label)}</label><input type="${f.type}" id="drawer-cfg-${f.key}" class="form-input ${f.mono ? 'code-mono' : ''}" value="${escapeHTML(cfg[f.key] ?? '')}"></div>`
                    ).join('')}
                    <div class="form-group" style="margin-bottom:0;">
                        <div style="display:flex; justify-content:space-between; align-items:center;">
                            <label class="form-label" style="margin:0;">${escapeHTML(vg.secret.label)}</label>
                            ${sState.configured ? `<span class="int-vault-chip ok">Stored ${escapeHTML(sState.masked)}</span>` : `<span class="int-vault-chip">Not set</span>`}
                        </div>
                        <div style="display:flex; gap:6px; margin-top:4px;">
                            <input type="password" id="drawer-sec-${vg.secret.key}" class="form-input code-mono" placeholder="${sState.configured ? 'Leave blank to keep stored secret' : ''}" autocomplete="new-password">
                            ${sState.configured ? `<button type="button" class="btn btn-sm btn-secondary" style="color:var(--danger);" onclick="window.clearServiceSecret('${serviceKey}', '${vg.secret.key}')">Clear</button>` : ''}
                        </div>
                    </div>
                </div>
            </div>
        `;
    }).join('') : '';

    const secretsHTML = meta.secretFields.map(sf => {
        const sState = secrets[sf.key] || { configured: false, masked: '' };
        return `
            <div class="form-group" style="margin-bottom:12px;">
                <div style="display:flex; justify-content:space-between; align-items:center; gap:6px;">
                    <label class="form-label" style="margin:0;">${escapeHTML(sf.label)}</label>
                    ${sState.configured ? `<span class="int-vault-chip ok">Stored ${escapeHTML(sState.masked)}</span>` : `<span class="int-vault-chip">Not set</span>`}
                </div>
                <div style="display:flex; gap:6px; margin-top:5px;">
                    <input type="password" id="drawer-sec-${sf.key}" class="form-input code-mono" placeholder="${sState.configured ? 'Leave blank to keep stored secret' : escapeHTML(sf.placeholder || '')}" autocomplete="new-password">
                    ${sState.configured ? `<button type="button" class="btn btn-sm btn-secondary" style="color:var(--danger);" onclick="window.clearServiceSecret('${serviceKey}', '${sf.key}')">Clear</button>` : ''}
                </div>
            </div>
        `;
    }).join('');

    const rzpExtraHTML = (serviceKey === 'razorpay' && st.razorpayWebhookInfo) ? `
        <div class="int-drawer-section">
            <div class="int-drawer-section-title">Customer Portal Webhook Setup</div>
            <div style="display:flex; gap:6px; align-items:center;">
                <code class="code-mono" style="flex:1; font-size:11.5px; padding:7px 9px; background:var(--bg-surface-secondary); border:1px solid var(--border); border-radius:6px; overflow:hidden; text-overflow:ellipsis;">${escapeHTML(st.razorpayWebhookInfo.callback_url)}</code>
                <button type="button" class="btn btn-sm btn-secondary" onclick="window.copyTextFeedback('${escapeHTML(st.razorpayWebhookInfo.callback_url)}', 'Callback URL copied')">Copy</button>
            </div>
            <ul style="margin:8px 0 0 16px; font-size:11.5px; color:var(--text-muted); line-height:1.55;">
                ${(st.razorpayWebhookInfo.setup_steps || []).map(x => `<li>${escapeHTML(x)}</li>`).join('')}
            </ul>
        </div>
    ` : '';

    const waExtraHTML = (serviceKey === 'whatsapp_business') ? `
        <div class="int-drawer-section">
            <div class="int-drawer-section-title">Meta Webhook Callback URL</div>
            <div style="display:flex; gap:6px; align-items:center;">
                <code class="code-mono" style="flex:1; font-size:11.5px; padding:7px 9px; background:var(--bg-surface-secondary); border:1px solid var(--border); border-radius:6px; overflow:hidden; text-overflow:ellipsis;">${escapeHTML(`${window.location.origin}/api/webhooks/whatsapp`)}</code>
                <button type="button" class="btn btn-sm btn-secondary" onclick="window.copyTextFeedback('${escapeHTML(`${window.location.origin}/api/webhooks/whatsapp`)}', 'Webhook URL copied')">Copy</button>
            </div>
        </div>
        <div class="int-drawer-section">
            <div class="int-drawer-section-title">Send Test Template</div>
            <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px; margin-bottom:8px;">
                <input type="text" id="wa-test-phone" class="form-input code-mono" placeholder="10-digit mobile" autocomplete="off">
                <input type="text" id="wa-test-template" class="form-input code-mono" value="hello_world" placeholder="Template name" autocomplete="off">
            </div>
            <div style="display:flex; gap:8px;">
                <button type="button" class="btn btn-sm btn-secondary" onclick="window.sendWhatsAppTestMsg()">Send Test</button>
                <button type="button" class="btn btn-sm btn-secondary" onclick="window.openWhatsAppLogsDrawer()">Message Logs</button>
                <button type="button" class="btn btn-sm btn-secondary" onclick="window.openWhatsAppFeedbackDrawer()">Feedback</button>
            </div>
        </div>
    ` : '';

    const probeBannerHTML = probe ? `
        <div class="int-probe-banner ${probe.status === 'HEALTHY' ? 'ok' : (probe.status === 'FAILED' ? 'err' : 'warn')}">
            <strong>${escapeHTML(probe.status)}${probe.latency_ms != null ? ` (${probe.latency_ms}ms)` : ''}:</strong> ${escapeHTML(probe.message || '')}
        </div>
    ` : (svc.last_test_message ? `
        <div class="int-probe-banner ${svc.last_test_status === 'HEALTHY' ? 'ok' : (svc.last_test_status === 'FAILED' ? 'err' : 'warn')}">
            <strong>Last Probe (${escapeHTML(svc.last_test_status)}):</strong> ${escapeHTML(svc.last_test_message)}
        </div>
    ` : '');

    const activeScope = getActiveScope();
    const tier = getServiceScopeTier(svc);
    const isScopedSub = tier === 'scoped' && activeScope.type !== 'global';
    const isInheritedView = isScopedSub && Boolean(svc.is_inherited) && !svc.is_override;
    const scopeSubtitle = tier === 'global'
        ? `${meta.categoryLabel} · Global (All Units)`
        : (isScopedSub ? `${meta.categoryLabel} · ${activeScope.type === 'unit' ? 'Branch' : 'Group'}: ${activeScope.label}` : `${meta.categoryLabel} · Global Default`);
    const inheritBannerHTML = isScopedSub ? `
        <div class="int-drawer-section" style="border-top:none; padding-top:0;">
            <div style="display:flex; align-items:center; justify-content:space-between; gap:10px; padding:10px 12px; border:1px solid var(--border); border-radius:8px; background:var(--bg-surface-secondary);">
                <div style="min-width:0;">
                    <div style="font-size:12px; font-weight:600; color:var(--text-primary);">Inherit from ${svc.effective_scope_type === 'group' ? 'Group' : 'Global'}</div>
                    <div style="font-size:11px; color:var(--text-muted);">${svc.is_override ? 'Using custom override for this scope' : `Active source: ${svc.effective_scope_type === 'group' ? 'Group' : 'Global'}`}</div>
                </div>
                <label class="int-switch">
                    <input type="checkbox" id="drawer-svc-inherit" ${isInheritedView ? 'checked' : ''} onchange="const b=document.getElementById('drawer-scoped-fields'); if(b){ b.style.opacity=this.checked?'0.45':'1'; b.style.pointerEvents=this.checked?'none':'auto'; }">
                    <span class="int-switch-slider"></span>
                </label>
            </div>
        </div>
    ` : '';

    openSlideDrawer(
        svc.display_name,
        scopeSubtitle,
        `
            ${probeBannerHTML}
            ${inheritBannerHTML}
            <div id="drawer-scoped-fields" style="${isInheritedView ? 'opacity:0.45; pointer-events:none;' : ''}">
                <div class="int-drawer-section">
                    <div class="int-drawer-section-title">Connection Settings</div>
                    <label class="int-check-row" style="margin-bottom:12px;">
                        <input type="checkbox" id="drawer-svc-enabled" ${svc.enabled ? 'checked' : ''}>
                        <span><strong>Service Enabled</strong></span>
                    </label>
                    ${fieldsHTML}
                </div>
                ${vendorGroupsHTML ? `
                    <div class="int-drawer-section">
                        <div class="int-drawer-section-title">Biometric Vendors (Toggle to Configure)</div>
                        ${vendorGroupsHTML}
                    </div>
                ` : `
                    <div class="int-drawer-section">
                        <div class="int-drawer-section-title">Encrypted Secrets (MultiFernet)</div>
                        ${secretsHTML}
                    </div>
                `}
            </div>
            ${rzpExtraHTML}
            ${waExtraHTML}
        `,
        `
            ${isScopedSub && svc.is_override ? `<button type="button" class="btn btn-secondary" style="color:var(--danger); border-color:var(--danger-border); margin-right:auto;" onclick="window.revertServiceOverride('${serviceKey}')">Revert Override</button>` : ''}
            <button type="button" class="btn btn-secondary" onclick="window.testSingleService('${serviceKey}')">Test Connection</button>
            <button type="button" class="btn btn-primary" onclick="window.saveServiceConfigDrawer('${serviceKey}')">Save ${escapeHTML(meta.short)}</button>
        `
    );
};

window.sendWhatsAppTestMsg = async () => {
    const to_phone = document.getElementById('wa-test-phone')?.value.trim() || '';
    const template_name = document.getElementById('wa-test-template')?.value.trim() || 'hello_world';
    const language = document.getElementById('drawer-cfg-default_language')?.value.trim() || 'en';
    if (!to_phone) return showToast('Enter a recipient mobile number', 'error');
    showLoading('Sending WhatsApp test...');
    try {
        const res = await apiCall('/api/business/whatsapp/test', {
            method: 'POST',
            body: JSON.stringify({ to_phone, template_name, language }),
        }).then(parseEnvelope);
        showToast(res.message || (res.ok ? 'Test sent' : 'Test failed'), res.ok ? 'success' : 'error');
    } finally { hideLoading(); }
};

window.openWhatsAppLogsDrawer = async () => {
    openSlideDrawer('WhatsApp Delivery Logs', '', '<div style="padding:16px;color:var(--text-muted);">Loading...</div>', '<button type="button" class="btn btn-secondary" onclick="window.openServiceConfigDrawer(\'whatsapp_business\')">Back</button>');
    const res = await apiCall('/api/business/whatsapp/logs?limit=100').then(parseEnvelope);
    const rows = res.data?.logs || [];
    const s = res.data?.summary || {};
    const html = `
        <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:12px;">
            <div class="bento-card" style="padding:10px;"><div style="font-size:16px;font-weight:700;">${s.sent_24h || 0}</div><div style="font-size:10.5px;color:var(--text-muted);">Sent (24h)</div></div>
            <div class="bento-card" style="padding:10px;"><div style="font-size:16px;font-weight:700;color:${(s.failed_24h || 0) > 0 ? 'var(--danger)' : 'var(--text-primary)'};">${s.failed_24h || 0}</div><div style="font-size:10.5px;color:var(--text-muted);">Failed (24h)</div></div>
            <div class="bento-card" style="padding:10px;"><div style="font-size:16px;font-weight:700;color:#4ade80;">${s.opted_in_customers || 0}</div><div style="font-size:10.5px;color:var(--text-muted);">Opted-In</div></div>
        </div>
        ${rows.length ? `<table class="corp-table"><thead><tr><th>Time</th><th>Phone</th><th>Event</th><th>Status</th></tr></thead><tbody>${rows.map(r => `<tr><td class="code-mono" style="font-size:11px;">${escapeHTML(formatDateTime(r.created_at))}</td><td class="code-mono" style="font-size:11px;">+${escapeHTML(r.phone_e164)}</td><td>${escapeHTML(r.event_type)}</td><td><span class="status-badge ${['sent','delivered','read'].includes(r.status) ? 'badge-active' : 'badge-danger'}">${escapeHTML(r.status)}</span></td></tr>`).join('')}</tbody></table>` : renderEmptyState('No WhatsApp messages sent yet', '')}
    `;
    openSlideDrawer(`WhatsApp Delivery Logs (${rows.length})`, '', html, '<button type="button" class="btn btn-secondary" onclick="window.openServiceConfigDrawer(\'whatsapp_business\')">Back</button>');
};

window.openWhatsAppFeedbackDrawer = async () => {
    openSlideDrawer('Post-Event Customer Feedback', '', '<div style="padding:16px;color:var(--text-muted);">Loading...</div>', '<button type="button" class="btn btn-secondary" onclick="window.openServiceConfigDrawer(\'whatsapp_business\')">Back</button>');
    const res = await apiCall('/api/business/whatsapp/feedback?limit=100').then(parseEnvelope);
    const rows = res.data?.feedback || [];
    const s = res.data?.summary || {};
    const html = `
        <div style="margin-bottom:12px;font-size:12.5px;color:var(--text-secondary);">Average Rating: <strong>${s.avg_rating != null ? `${s.avg_rating} / 5` : '-'}</strong> (${s.count || 0} responses)</div>
        ${rows.length ? `<table class="corp-table"><thead><tr><th>Customer</th><th>Event</th><th>Rating</th><th>Comment</th></tr></thead><tbody>${rows.map(r => `<tr><td>${escapeHTML(r.customer_name || r.customer_id || '-')}</td><td class="code-mono" style="font-size:11px;">${escapeHTML(r.booking_ref_number || r.catering_order_id || '-')}</td><td><strong>${r.rating != null ? `${r.rating}/5` : 'Pending'}</strong></td><td style="font-size:11.5px;">${escapeHTML(r.comment || '-')}</td></tr>`).join('')}</tbody></table>` : renderEmptyState('No feedback submitted yet', '')}
    `;
    openSlideDrawer(`Post-Event Feedback (${rows.length})`, '', html, '<button type="button" class="btn btn-secondary" onclick="window.openServiceConfigDrawer(\'whatsapp_business\')">Back</button>');
};

window.saveServiceConfigDrawer = async (serviceKey) => {
    const meta = SERVICE_META[serviceKey];
    if (!meta) return;
    const enabled = Boolean(document.getElementById('drawer-svc-enabled')?.checked);
    const config = {};
    meta.fields.forEach(f => {
        const el = document.getElementById(`drawer-cfg-${f.key}`);
        if (!el) return;
        if (f.type === 'checkbox') config[f.key] = Boolean(el.checked);
        else if (f.type === 'number') config[f.key] = Number(el.value || 0);
        else config[f.key] = el.value.trim();
    });
    const secrets = {};
    meta.secretFields.forEach(sf => {
        const el = document.getElementById(`drawer-sec-${sf.key}`);
        if (el && el.value.trim()) secrets[sf.key] = el.value.trim();
    });
    if (Array.isArray(meta.vendorGroups)) {
        meta.vendorGroups.forEach(vg => {
            const tog = document.getElementById(`drawer-cfg-${vg.prefix}_enabled`);
            if (tog) config[`${vg.prefix}_enabled`] = Boolean(tog.checked);
            vg.fields.forEach(f => {
                const el = document.getElementById(`drawer-cfg-${f.key}`);
                if (!el) return;
                config[f.key] = f.type === 'checkbox' ? Boolean(el.checked) : el.value.trim();
            });
            const sel = document.getElementById(`drawer-sec-${vg.secret.key}`);
            if (sel && sel.value.trim()) secrets[vg.secret.key] = sel.value.trim();
        });
    }

    const activeScope = getActiveScope();
    const isScopedSub = getServiceScopeTier(serviceKey) === 'scoped' && activeScope.type !== 'global';
    const inheritEl = document.getElementById('drawer-svc-inherit');
    const payload = { enabled, config, secrets };
    if (isScopedSub && inheritEl) {
        payload.inherit_parent = Boolean(inheritEl.checked);
    }

    showLoading(`Saving ${meta.short}...`);
    try {
        const res = await apiCall(`/api/business/integrations/${encodeURIComponent(serviceKey)}?${buildScopeQS(serviceKey)}`, {
            method: 'PUT',
            body: JSON.stringify(payload)
        }).then(parseEnvelope);
        if (!res.ok) {
            showToast(res.message || 'Save failed', 'error');
            return;
        }
        showToast(`${meta.short} saved securely`, 'success');
        await loadIntegrationsData(true);
        window.openServiceConfigDrawer(serviceKey);
    } finally {
        hideLoading();
    }
};

window.revertServiceOverride = async (serviceKey) => {
    const activeScope = getActiveScope();
    if (activeScope.type === 'global') return;
    if (!confirm(`Revert ${SERVICE_META[serviceKey]?.short || serviceKey} override for "${activeScope.label}" back to inherited parent?`)) return;
    showLoading('Reverting override...');
    try {
        const res = await apiCall(`/api/business/integrations/${encodeURIComponent(serviceKey)}/override?${buildScopeQS(serviceKey)}`, {
            method: 'DELETE'
        }).then(parseEnvelope);
        if (!res.ok) {
            showToast(res.message || 'Failed to revert override', 'error');
            return;
        }
        showToast('Reverted to parent credentials', 'success');
        await loadIntegrationsData(true);
        window.openServiceConfigDrawer(serviceKey);
    } finally {
        hideLoading();
    }
};

window.clearServiceSecret = async (serviceKey, secretKey) => {
    if (!confirm(`Clear stored secret "${secretKey}" for ${serviceKey}?`)) return;
    const res = await apiCall(`/api/business/integrations/${encodeURIComponent(serviceKey)}?${buildScopeQS(serviceKey)}`, {
        method: 'PUT',
        body: JSON.stringify({ clear_secrets: [secretKey] })
    }).then(parseEnvelope);
    if (res.ok) {
        showToast(`Cleared ${secretKey}`, 'success');
        await loadIntegrationsData(true);
        window.openServiceConfigDrawer(serviceKey);
    } else {
        showToast(res.message || 'Failed to clear secret', 'error');
    }
};

window.openServiceProbeHistory = async (serviceKey) => {
    const svc = getState().services.find(s => s.service_key === serviceKey);
    openSlideDrawer(
        `${svc?.display_name || serviceKey} — Probe History`,
        'Last 20 connectivity checks from PostgreSQL',
        `<div style="padding:28px; text-align:center; color:var(--text-muted);">Loading probe history…</div>`,
        `<button type="button" class="btn btn-secondary" onclick="window.closeSlideDrawer()">Close</button>`
    );
    const res = await apiCall(`/api/business/integrations/${encodeURIComponent(serviceKey)}/history`).then(parseEnvelope);
    const rows = Array.isArray(res.data) ? res.data : [];
    const body = rows.length
        ? `<div class="timeline-diff">${rows.map(r => `
            <div class="timeline-diff-item">
                <span class="timeline-diff-dot" style="background:${r.status === 'HEALTHY' ? 'var(--success)' : (r.status === 'FAILED' ? 'var(--danger)' : 'var(--warning)')};"></span>
                <div class="timeline-diff-meta">
                    <strong>${escapeHTML(r.status)}${r.latency_ms != null ? ` · ${r.latency_ms}ms` : ''}</strong>
                    <span class="tabular-nums">${escapeHTML(formatDateTime(r.created_at))}</span>
                </div>
                <div style="font-size:12px; color:var(--text-secondary); margin-top:4px;">${escapeHTML(r.message || '-')}</div>
                <div style="font-size:11px; color:var(--text-muted); margin-top:2px;">By ${escapeHTML(r.tested_by || 'admin')}</div>
            </div>
        `).join('')}</div>`
        : renderEmptyState('No probe history yet', 'Click Test on this service to run a live check.');
    openSlideDrawer(`${svc?.display_name || serviceKey} — Probe History`, 'Last 20 connectivity checks', body, `<button type="button" class="btn btn-secondary" onclick="window.closeSlideDrawer()">Close</button>`);
};

window.dispatchEmailTest = async () => {
    const st = getState();
    const to = (document.getElementById('int-email-test-to')?.value || st.emailTestTo || '').trim();
    const route = document.getElementById('int-email-test-route')?.value || st.emailTestMailbox || 'default';
    if (!to) { showToast('Enter a recipient email address', 'error'); return; }
    showLoading('Sending verification email...');
    try {
        const res = await apiCall('/api/business/email-settings/test', {
            method: 'POST',
            body: JSON.stringify({ mailbox_type: route, to_email: to })
        }).then(parseEnvelope);
        st.emailTestResult = { ok: res.ok, message: res.message || (res.ok ? 'Verification email sent!' : 'Failed to send email') };
        showToast(st.emailTestResult.message, res.ok ? 'success' : 'error');
        rerender();
    } finally {
        hideLoading();
    }
};

// Webhook Studio Handlers
window.openWebhookRuleModal = (ruleId = null) => {
    const st = getState();
    const existing = ruleId ? st.webhookRules.find(r => r.id === ruleId) : null;
    st.editingRuleId = existing ? existing.id : null;
    const headersObj = existing?.headers && typeof existing.headers === 'object' ? existing.headers : {};
    st.customHeaderRows = Object.entries(headersObj).map(([k, v]) => ({ k, v }));

    openSlideDrawer(
        existing ? 'Edit Webhook Rule' : 'New Webhook Rule',
        'Configure event trigger, endpoint, retry policy, and HMAC signing',
        `
            <div class="form-group" style="margin-bottom:12px;">
                <label class="form-label">Rule Name * ${infoIcon('Friendly label identifying this webhook subscription.')}</label>
                <input id="wh-rule-name" class="form-input" value="${escapeHTML(existing?.name || '')}" placeholder="">
            </div>
            <div style="display:grid; grid-template-columns:1fr 120px; gap:10px; margin-bottom:12px;">
                <div class="form-group">
                    <label class="form-label">Event Type * ${infoIcon('Platform event that triggers this webhook POST request.')}</label>
                    <select id="wh-rule-event" class="form-select">
                        ${EVENT_TYPE_OPTIONS.map(ev => `<option value="${ev}" ${existing?.event_type === ev ? 'selected' : ''}>${ev}</option>`).join('')}
                    </select>
                </div>
                <div class="form-group">
                    <label class="form-label">Method ${infoIcon('HTTP verb sent to the target endpoint (typically POST).')}</label>
                    <select id="wh-rule-method" class="form-select">
                        ${['POST','PUT','GET'].map(m => `<option value="${m}" ${(existing?.http_method || 'POST') === m ? 'selected' : ''}>${m}</option>`).join('')}
                    </select>
                </div>
            </div>
            <div class="form-group" style="margin-bottom:12px;">
                <label class="form-label">Endpoint URL (HTTPS recommended) * ${infoIcon('External HTTPS URL receiving the JSON event payload.')}</label>
                <input id="wh-rule-url" class="form-input code-mono" value="${escapeHTML(existing?.endpoint_url || '')}" placeholder="https://hooks.example.com/sri-nathi">
            </div>
            <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px; margin-bottom:12px;">
                <div class="form-group">
                    <label class="form-label">Timeout (seconds) ${infoIcon('Maximum wait time before aborting an unresponsive webhook target.')}</label>
                    <input id="wh-rule-timeout" type="number" min="1" max="30" class="form-input" value="${existing?.timeout_seconds || 10}">
                </div>
                <div class="form-group">
                    <label class="form-label">Max Retries ${infoIcon('Automatic retry attempts if the remote endpoint fails or times out.')}</label>
                    <input id="wh-rule-retries" type="number" min="0" max="5" class="form-input" value="${existing?.retry_count ?? 3}">
                </div>
            </div>
            <div class="form-group" style="margin-bottom:12px;">
                <label class="form-label">HMAC Signing Secret ${existing?.has_signing_secret ? '(Configured — leave blank to keep)' : '(Optional)'}</label>
                <input id="wh-rule-secret" type="password" class="form-input code-mono" placeholder="${existing?.has_signing_secret ? 'Leave blank to keep existing secret' : 'whsec_...'}" autocomplete="new-password">
            </div>
            <div class="form-group">
                <label class="form-label">Custom Headers (optional JSON object) ${infoIcon('Extra HTTP headers (as JSON) attached to every delivery request.')}</label>
                <textarea id="wh-rule-headers" class="form-input code-mono" rows="3" placeholder='{"X-Source": "sri-nathi"}'>${escapeHTML(JSON.stringify(headersObj, null, 2))}</textarea>
            </div>
        `,
        `
            <button type="button" class="btn btn-secondary" onclick="window.closeSlideDrawer()">Cancel</button>
            <button type="button" class="btn btn-primary" onclick="window.saveWebhookRuleForm()">${existing ? 'Save Changes' : 'Create Rule'}</button>
        `
    );
};

window.saveWebhookRuleForm = async () => {
    const st = getState();
    const name = (document.getElementById('wh-rule-name')?.value || '').trim();
    const event_type = document.getElementById('wh-rule-event')?.value || 'payment.captured';
    const http_method = document.getElementById('wh-rule-method')?.value || 'POST';
    const endpoint_url = (document.getElementById('wh-rule-url')?.value || '').trim();
    const timeout_seconds = Number(document.getElementById('wh-rule-timeout')?.value || 10);
    const retry_count = Number(document.getElementById('wh-rule-retries')?.value ?? 3);
    const signing_secret = (document.getElementById('wh-rule-secret')?.value || '').trim();
    let headers = {};
    try {
        const rawH = (document.getElementById('wh-rule-headers')?.value || '{}').trim();
        headers = rawH ? JSON.parse(rawH) : {};
    } catch (_) {
        showToast('Custom Headers must be valid JSON', 'error');
        return;
    }
    if (!name || !endpoint_url) { showToast('Name and Endpoint URL are required', 'error'); return; }

    const body = { name, event_type, http_method, endpoint_url, timeout_seconds, retry_count, headers };
    if (signing_secret) body.signing_secret = signing_secret;

    const url = st.editingRuleId
        ? `/api/business/webhooks/rules/${encodeURIComponent(st.editingRuleId)}`
        : '/api/business/webhooks/rules';
    const method = st.editingRuleId ? 'PUT' : 'POST';
    const res = await apiCall(url, { method, body: JSON.stringify(body) }).then(parseEnvelope);
    if (!res.ok) { showToast(res.message || 'Failed to save rule', 'error'); return; }
    showToast(st.editingRuleId ? 'Webhook rule updated' : 'Webhook rule created', 'success');
    closeSlideDrawer();
    await loadIntegrationsData(true);
};

window.toggleWebhookRuleActive = async (ruleId, isActive) => {
    const res = await apiCall(`/api/business/webhooks/rules/${encodeURIComponent(ruleId)}`, {
        method: 'PUT',
        body: JSON.stringify({ is_active: Boolean(isActive) })
    }).then(parseEnvelope);
    if (res.ok) {
        const rule = getState().webhookRules.find(r => r.id === ruleId);
        if (rule) rule.is_active = Boolean(isActive);
        showToast(`Rule ${isActive ? 'enabled' : 'paused'}`, 'success');
    } else {
        showToast(res.message || 'Update failed', 'error');
    }
    rerender();
};

window.deleteWebhookRuleConfirm = async (ruleId, name) => {
    if (!confirm(`Delete webhook rule "${name}" and its delivery logs?`)) return;
    const res = await apiCall(`/api/business/webhooks/rules/${encodeURIComponent(ruleId)}`, { method: 'DELETE' }).then(parseEnvelope);
    if (res.ok) {
        showToast('Webhook rule deleted', 'success');
        await loadIntegrationsData(true);
    } else {
        showToast(res.message || 'Delete failed', 'error');
    }
};

window.rotateWebhookRuleSecret = async (ruleId) => {
    if (!confirm('Generate a new HMAC signing secret? Any receiver using the old secret must be updated.')) return;
    const res = await apiCall(`/api/business/webhooks/rules/${encodeURIComponent(ruleId)}/rotate-secret`, { method: 'POST' }).then(parseEnvelope);
    if (!res.ok) { showToast(res.message || 'Rotation failed', 'error'); return; }
    const sec = res.data?.signing_secret || '';
    openSlideDrawer(
        'New Webhook Signing Secret',
        'Store this securely — it will NOT be shown again',
        `
            <div class="int-probe-banner warn" style="margin-bottom:14px;">
                Copy this secret now and configure your receiver to verify <code>X-SriNathi-Signature</code> (HMAC-SHA256).
            </div>
            <div style="display:flex; gap:8px; align-items:center;">
                <code class="code-mono" style="flex:1; padding:10px; background:var(--bg-surface-secondary); border:1px solid var(--border); border-radius:8px; word-break:break-all;">${escapeHTML(sec)}</code>
                <button type="button" class="btn btn-primary" onclick="window.copyTextFeedback('${escapeHTML(sec)}', 'Signing secret copied')">Copy</button>
            </div>
        `,
        `<button type="button" class="btn btn-secondary" onclick="window.closeSlideDrawer()">Done</button>`
    );
    await loadIntegrationsData(true);
};

window.testWebhookRuleLive = async (ruleId) => {
    showLoading('Executing live webhook probe...');
    try {
        const res = await apiCall(`/api/business/webhooks/rules/${encodeURIComponent(ruleId)}/test`, { method: 'POST' }).then(parseEnvelope);
        const d = res.data || {};
        openSlideDrawer(
            'Live Webhook Test Result',
            `HTTP ${d.status_code ?? 'ERR'} · ${d.latency_ms ?? 0}ms · ${d.signed ? 'HMAC Signed' : 'Unsigned'}`,
            `
                <div class="int-probe-banner ${d.status === 'success' ? 'ok' : 'err'}" style="margin-bottom:12px;">
                    <strong>${escapeHTML((d.status || 'failed').toUpperCase())}</strong> — HTTP ${escapeHTML(String(d.status_code ?? 0))} in ${escapeHTML(String(d.latency_ms ?? 0))} ms
                </div>
                <div class="form-label" style="margin-bottom:6px;">Response Preview</div>
                <pre class="int-json-pre">${escapeHTML(d.response_preview || '(empty response body)')}</pre>
            `,
            `<button type="button" class="btn btn-secondary" onclick="window.closeSlideDrawer()">Close</button>`
        );
        await loadIntegrationsData(true);
    } finally {
        hideLoading();
    }
};

window.inspectWebhookDelivery = (logId) => {
    const l = getState().webhookLogs.find(x => x.id === logId);
    if (!l) return;
    const payloadStr = typeof l.payload === 'string' ? l.payload : JSON.stringify(l.payload || {}, null, 2);
    openSlideDrawer(
        `Delivery ${l.id}`,
        `HTTP ${l.response_status || 'ERR'} · ${l.latency_ms ?? '-'}ms · Attempt #${l.attempt_number || 1}`,
        `
            <div class="form-label" style="margin-bottom:6px;">Request Payload</div>
            <pre class="int-json-pre" style="margin-bottom:14px;">${escapeHTML(payloadStr)}</pre>
            <div class="form-label" style="margin-bottom:6px;">Response Body</div>
            <pre class="int-json-pre">${escapeHTML(l.response_body || '(empty)')}</pre>
        `,
        `
            <button type="button" class="btn btn-secondary" onclick="window.replaySingleWebhook('${escapeHTML(l.id)}')">Replay</button>
            <button type="button" class="btn btn-primary" onclick="window.closeSlideDrawer()">Close</button>
        `
    );
};

window.replaySingleWebhook = async (logId) => {
    const res = await apiCall(`/api/business/webhooks/logs/${encodeURIComponent(logId)}/replay`, { method: 'POST' }).then(parseEnvelope);
    showToast(res.ok ? 'Webhook replay queued' : (res.message || 'Replay failed'), res.ok ? 'success' : 'error');
};

window.replayAllFailedWebhooks = async () => {
    const res = await apiCall('/api/business/webhooks/logs/replay-failed', { method: 'POST' }).then(parseEnvelope);
    showToast(res.message || (res.ok ? 'Failed deliveries queued' : 'Bulk replay failed'), res.ok ? 'success' : 'error');
};
