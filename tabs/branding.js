import { getDB, SecureAPIConnector } from '/shared/db.js?v=17';
import { infoIcon, API_BASE, getIcons, showToast, showLoading, hideLoading, showSuccessOverlay, escapeHTML } from '../utils.js?v=2';

export const renderBrandingTab = () => {
    const icons = getIcons();
    const db = getDB();
    const dbSettings = db.business_settings || {};
    const settings = (dbSettings && Object.keys(dbSettings).length > 0) ? dbSettings : {};

    const companyName = settings.companyName || settings.company_name || '';
    const legalEntity = settings.legalEntity || settings.legal_entity || '';
    const gstin = settings.defaultGstin || settings.gstin || settings.default_gstin || '';
    const fssai = settings.fssai || settings.fssaiNumber || '';
    const receiptFooter = settings.receiptFooter || settings.receipt_footer || '';
    const currency = settings.currency || 'INR (₹)';

    const gstinValid = /^[0-9A-Z]{15}$/i.test(String(gstin).trim());
    const fssaiValid = /^[0-9]{14}$/.test(String(fssai).trim());
    const profileReady = gstinValid && fssaiValid;
    const badgeClass = profileReady ? 'badge-active' : ((gstin || fssai) ? 'badge-warning' : 'badge-inactive');
    const badgeText = profileReady ? 'Format Verified' : ((gstin || fssai) ? 'Incomplete' : 'Not Configured');
    const statusHeadline = profileReady
        ? 'GSTIN (15-char) & FSSAI (14-digit) formats valid'
        : (!gstin && !fssai
            ? 'Tax & FSSAI identifiers have not been configured yet'
            : `${!gstinValid ? 'GSTIN must be 15 alphanumeric chars. ' : ''}${!fssaiValid ? 'FSSAI must be 14 digits.' : ''}`);

    return `
        <div class="content-wrapper">
            <div class="page-header-block">
                <div class="page-title-text">
                    <h1>Corporate Brand &amp; Legal Profile ${infoIcon('Global company identity and statutory numbers stored in business_settings.')}</h1>
                </div>
                <div class="page-header-actions">
                    <button type="button" class="btn btn-primary" onclick="window.saveBrandingSettings()">
                        ${icons.check} Save Brand Profile
                    </button>
                </div>
            </div>

            <div class="bento-grid">
                <!-- 1. Business Portfolio Info Card -->
                <div class="bento-card col-span-6">
                    <div class="bento-card-header">
                        <h3>Business Profile Summary ${infoIcon('Snapshot of your active corporate display name and primary legal entity.')}</h3>
                        <span class="status-badge badge-active">Active Profile</span>
                    </div>
                    <div class="bento-card-body">
                        <div style="display: flex; align-items: center; gap: 16px;">
                            <div class="monogram-badge badge-blue" style="width: 48px; height: 48px; font-size: 18px; font-weight: 800;">
                                ${escapeHTML(companyName.substring(0, 2).toUpperCase() || 'SN')}
                            </div>
                            <div style="flex: 1; min-width: 0;">
                                <div style="font-size: 16px; font-weight: 700; color: var(--text-primary);">
                                    ${escapeHTML(companyName)}
                                </div>
                                <div style="font-size: 12.5px; color: var(--text-muted); margin-top: 3px;">
                                    Primary Entity: <strong style="color: var(--text-secondary);">${escapeHTML(legalEntity || 'Not Configured')}</strong>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>

                <!-- 2. Compliance & Verification Status -->
                <div class="bento-card col-span-6">
                    <div class="bento-card-header">
                        <h3>Compliance &amp; Identifier Status ${infoIcon('Format check confirming GSTIN (15 chars) and FSSAI (14 digits) validity.')}</h3>
                        <span class="status-badge ${badgeClass}">${badgeText}</span>
                    </div>
                    <div class="bento-card-body">
                        <div style="display: flex; justify-content: space-between; align-items: center; gap: 14px; flex-wrap: wrap;">
                            <div style="flex: 1; min-width: 200px;">
                                <strong style="font-size: 13.5px; color: var(--text-primary);">${escapeHTML(statusHeadline)}</strong>
                                <div style="font-size: 12.5px; color: var(--text-muted); margin-top: 3px; line-height: 1.45;">
                                    Stored directly in PostgreSQL (<code class="code-mono">public.business_settings</code>) for receipt headers and statutory tax reporting.
                                </div>
                            </div>
                            <button type="button" class="btn btn-sm btn-secondary" onclick="window.saveBrandingSettings()">Save &amp; Validate</button>
                        </div>
                    </div>
                </div>

                <!-- 3. Legal Business Details -->
                <div class="bento-card col-span-12">
                    <div class="bento-card-header">
                        <div>
                            <h3>Legal Business Details ${infoIcon('Master branding values used as defaults on printed receipts and reports.')}</h3>
                        </div>
                    </div>
                    <div class="bento-card-body">
                        <div class="property-row" style="flex-wrap: wrap; gap: 16px;">
                            <div style="flex: 1; min-width: 240px;">
                                <div class="property-label">Brand / Display Name ${infoIcon('Customer-facing brand name shown in headers and portals.')}</div>
                            </div>
                            <div style="width: min(340px, 100%);">
                                <input type="text" id="brand-name" class="form-input" value="${escapeHTML(companyName)}">
                            </div>
                        </div>

                        <div class="property-row" style="flex-wrap: wrap; gap: 16px;">
                            <div style="flex: 1; min-width: 240px;">
                                <div class="property-label">Legal Registered Entity Name ${infoIcon('Official company name registered for tax and compliance filings.')}</div>
                            </div>
                            <div style="width: min(340px, 100%);">
                                <input type="text" id="brand-legal" class="form-input" value="${escapeHTML(legalEntity)}" placeholder="">
                            </div>
                        </div>

                        <div class="property-row" style="flex-wrap: wrap; gap: 16px;">
                            <div style="flex: 1; min-width: 240px;">
                                <div class="property-label">Corporate Registered GSTIN ${infoIcon('Default 15-character GSTIN when a branch has no override.')}</div>
                            </div>
                            <div style="width: min(340px, 100%);">
                                <input type="text" id="brand-gstin" class="form-input code-mono" value="${escapeHTML(gstin)}" placeholder="Enter 15-digit GSTIN">
                            </div>
                        </div>

                        <div class="property-row" style="flex-wrap: wrap; gap: 16px;">
                            <div style="flex: 1; min-width: 240px;">
                                <div class="property-label">Central FSSAI License Number ${infoIcon('Default 14-digit central FSSAI license printed on receipts.')}</div>
                            </div>
                            <div style="width: min(340px, 100%);">
                                <input type="text" id="brand-fssai" class="form-input code-mono" value="${escapeHTML(fssai)}" placeholder="Enter 14-digit FSSAI number">
                            </div>
                        </div>

                        <div class="property-row" style="flex-wrap: wrap; gap: 16px;">
                            <div style="flex: 1; min-width: 240px;">
                                <div class="property-label">Primary Operating Currency ${infoIcon('Default currency format used for billing and financial summaries.')}</div>
                            </div>
                            <div style="width: min(340px, 100%);">
                                <input type="text" id="brand-currency" class="form-input" value="${escapeHTML(currency)}" placeholder="INR (₹)">
                            </div>
                        </div>

                        <div class="property-row" style="align-items: flex-start; flex-wrap: wrap; gap: 16px;">
                            <div style="flex: 1; min-width: 240px;">
                                <div class="property-label">Official Receipt Footer Text ${infoIcon('Closing line printed at the bottom of customer bills and invoices.')}</div>
                            </div>
                            <div style="width: min(340px, 100%);">
                                <textarea id="brand-receipt-footer" class="form-input" rows="3">${escapeHTML(receiptFooter)}</textarea>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    `;
};

window.saveBrandingSettings = async () => {
    const db = getDB();
    const currentId = db.business_settings?.id || 'sri_nathi';
    const payload = {
        id: currentId,
        companyName: document.getElementById('brand-name').value.trim(),
        legalEntity: document.getElementById('brand-legal').value.trim(),
        gstin: document.getElementById('brand-gstin').value.trim().toUpperCase(),
        fssai: document.getElementById('brand-fssai').value.trim(),
        currency: (document.getElementById('brand-currency')?.value || 'INR (₹)').trim(),
        receiptFooter: document.getElementById('brand-receipt-footer').value.trim()
    };

    if (!payload.companyName) {
        showToast('Brand / Display Name is required', 'error');
        return;
    }

    showLoading('Saving brand profile to PostgreSQL...');
    try {
        const url = `${API_BASE}/api/business/settings`;
        const bodyStr = JSON.stringify({ settings: payload });
        const headers = SecureAPIConnector?.getHeaders
            ? SecureAPIConnector.getHeaders('POST', url, bodyStr)
            : { 'Content-Type': 'application/json' };
        if (!headers['Authorization']) {
            const token = localStorage.getItem('sri_nathi_jwt_token') || localStorage.getItem('sri_nathi_token');
            if (token) headers['Authorization'] = `Bearer ${token}`;
        }

        const res = await fetch(url, { method: 'POST', headers, body: bodyStr });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || (json.status && json.status !== 'success')) {
            showToast(json.detail || json.message || `Save failed (HTTP ${res.status})`, 'error');
            return;
        }

        db.business_settings = {
            ...(db.business_settings || {}),
            id: currentId,
            companyName: payload.companyName,
            company_name: payload.companyName,
            legalEntity: payload.legalEntity,
            legal_entity: payload.legalEntity,
            defaultGstin: payload.gstin,
            default_gstin: payload.gstin,
            fssai: payload.fssai,
            currency: payload.currency,
            receiptFooter: payload.receiptFooter,
            receipt_footer: payload.receiptFooter
        };
        showSuccessOverlay('Brand and legal profile saved to PostgreSQL');
    } catch (e) {
        showToast(e?.message || 'Failed to save settings', 'error');
    } finally {
        hideLoading();
        if (window.renderTabContentDOM) window.renderTabContentDOM();
    }
};
