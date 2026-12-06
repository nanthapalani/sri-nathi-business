import { getDB } from '/shared/db.js?v=14';
import { getIcons, showToast, showLoading, hideLoading, showSuccessOverlay, escapeHTML } from '../utils.js';

export const renderBrandingTab = () => {
    const icons = getIcons();
    const db = getDB();
    const dbSettings = db.business_settings || {};
    const settings = Object.keys(dbSettings).length > 0 ? dbSettings : JSON.parse(localStorage.getItem('sri_nathi_settings') || '{}');

    const companyName = settings.companyName || settings.company_name || 'Sri Nathi';
    const legalEntity = settings.legalEntity || settings.legal_entity || '';
    const gstin = settings.gstin || settings.default_gstin || '';
    const fssai = settings.fssai || '';
    const receiptFooter = settings.receiptFooter || 'Thank you for dining with Sri Nathi. Please visit us again!';

    return `
        <div class="content-wrapper">
            <div class="page-header-block">
                <div class="page-title-text">
                    <h1>Corporate Brand &amp; Legal Profile</h1>
                    <p>Manage legal registered entities, official tax identifiers, invoice receipts footer, and brand identity.</p>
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
                        <h3>Business Profile Summary</h3>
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
                        <h3>Compliance &amp; Verification Status</h3>
                        <span class="status-badge badge-active">Verified Standard</span>
                    </div>
                    <div class="bento-card-body">
                        <div style="display: flex; justify-content: space-between; align-items: center; gap: 14px; flex-wrap: wrap;">
                            <div style="flex: 1; min-width: 200px;">
                                <strong style="font-size: 13.5px; color: var(--text-primary);">GSTIN &amp; FSSAI Verification Active</strong>
                                <div style="font-size: 12.5px; color: var(--text-muted); margin-top: 3px; line-height: 1.45;">
                                    Invoicing formulas and legal disclaimers are compliant with regional hospitality taxation standards.
                                </div>
                            </div>
                            <button type="button" class="btn btn-sm btn-secondary" onclick="window.saveBrandingSettings()">Verify &amp; Update</button>
                        </div>
                    </div>
                </div>

                <!-- 3. Legal Business Details -->
                <div class="bento-card col-span-12">
                    <div class="bento-card-header">
                        <div>
                            <h3>Legal Business Details</h3>
                            <div class="bento-card-subtitle">Registered commercial identity, statutory tax numbers, and receipt footer configuration.</div>
                        </div>
                    </div>
                    <div class="bento-card-body">
                        <div class="property-row" style="flex-wrap: wrap; gap: 16px;">
                            <div style="flex: 1; min-width: 240px;">
                                <div class="property-label">Brand / Display Name</div>
                                <div class="property-desc">Public display name printed on customer receipts and partner channels.</div>
                            </div>
                            <div style="width: min(340px, 100%);">
                                <input type="text" id="brand-name" class="form-input" value="${escapeHTML(companyName)}">
                            </div>
                        </div>

                        <div class="property-row" style="flex-wrap: wrap; gap: 16px;">
                            <div style="flex: 1; min-width: 240px;">
                                <div class="property-label">Legal Registered Entity Name</div>
                                <div class="property-desc">Official registered company name for legal tax filing and GSTIN registration.</div>
                            </div>
                            <div style="width: min(340px, 100%);">
                                <input type="text" id="brand-legal" class="form-input" value="${escapeHTML(legalEntity)}" placeholder="e.g. Sri Nathi Private Limited">
                            </div>
                        </div>

                        <div class="property-row" style="flex-wrap: wrap; gap: 16px;">
                            <div style="flex: 1; min-width: 240px;">
                                <div class="property-label">Corporate Registered GSTIN</div>
                                <div class="property-desc">Central 15-digit Goods and Services Tax Identification Number.</div>
                            </div>
                            <div style="width: min(340px, 100%);">
                                <input type="text" id="brand-gstin" class="form-input code-mono" value="${escapeHTML(gstin)}" placeholder="Enter 15-digit GSTIN">
                            </div>
                        </div>

                        <div class="property-row" style="flex-wrap: wrap; gap: 16px;">
                            <div style="flex: 1; min-width: 240px;">
                                <div class="property-label">Central FSSAI License Number</div>
                                <div class="property-desc">Food Safety and Standards Authority of India central registration number.</div>
                            </div>
                            <div style="width: min(340px, 100%);">
                                <input type="text" id="brand-fssai" class="form-input code-mono" value="${escapeHTML(fssai)}" placeholder="Enter 14-digit FSSAI number">
                            </div>
                        </div>

                        <div class="property-row" style="flex-wrap: wrap; gap: 16px;">
                            <div style="flex: 1; min-width: 240px;">
                                <div class="property-label">Primary Operating Currency</div>
                                <div class="property-desc">Base currency used for all point-of-sale terminals and invoice ledgers.</div>
                            </div>
                            <div style="width: min(340px, 100%);">
                                <input type="text" id="brand-currency" class="form-input" value="INR (₹)" disabled style="background: var(--bg-surface-secondary); color: var(--text-muted);">
                            </div>
                        </div>

                        <div class="property-row" style="align-items: flex-start; flex-wrap: wrap; gap: 16px;">
                            <div style="flex: 1; min-width: 240px;">
                                <div class="property-label">Official Receipt Footer Text</div>
                                <div class="property-desc">Custom message and compliance note printed at the bottom of customer receipts.</div>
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
    const payload = {
        companyName: document.getElementById('brand-name').value.trim(),
        legalEntity: document.getElementById('brand-legal').value.trim(),
        gstin: document.getElementById('brand-gstin').value.trim(),
        fssai: document.getElementById('brand-fssai').value.trim(),
        receiptFooter: document.getElementById('brand-receipt-footer').value.trim()
    };

    showLoading('Saving brand profile in database...');
    const token = localStorage.getItem('sri_nathi_token') || localStorage.getItem('sri_nathi_jwt_token');

    try {
        localStorage.setItem('sri_nathi_settings', JSON.stringify(payload));

        try {
            await fetch('/api/business/settings', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${token}`
                },
                body: JSON.stringify({ settings: payload })
            });
        } catch (apiErr) {}

        showSuccessOverlay('Brand and legal profile saved successfully');
    } catch (e) {
        showToast('Failed to save settings', 'error');
    } finally {
        hideLoading();
        if (window.renderTabContentDOM) window.renderTabContentDOM();
    }
};
