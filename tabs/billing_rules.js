import { getIcons, showToast, showLoading, hideLoading, showSuccessOverlay, escapeHTML } from '../utils.js';

const formatInvoicePreview = (prefix, seq) => {
    const now = new Date();
    const yyyy = String(now.getFullYear());
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const resolvedPrefix = (prefix || 'SN-{BRANCH}-{YYYY}/')
        .replace(/\{BRANCH\}/g, 'MAIN')
        .replace(/\{YYYY\}/g, yyyy)
        .replace(/\{MM\}/g, mm);
    return `${resolvedPrefix}${String(seq || 1001).padStart(6, '0')}`;
};

export const renderBillingRulesTab = () => {
    const icons = getIcons();
    const config = window.billingConfig || {
        invoicePrefixFormula: 'SN-{BRANCH}-{YYYY}/',
        nextInvoiceSeq: 1001,
        defaultGstRate: 5.0,
        enableDineInServiceCharge: false,
        dineInServiceChargeRate: 2.5,
        packagingFeeTakeaway: 10.0,
        deliverySurcharge: 15.0,
        cashierMaxDiscountPercent: 5.0,
        managerMaxDiscountPercent: 20.0,
        roundOffMode: 'NEAREST_RUPEE',
        autoDiscountThreshold: 2000.0,
        autoDiscountPercent: 5.0
    };

    const roundMode = config.roundOffMode || 'NEAREST_RUPEE';
    const previewCode = formatInvoicePreview(config.invoicePrefixFormula, config.nextInvoiceSeq);

    return `
        <div class="content-wrapper">
            <div class="page-header-block">
                <div class="page-title-text">
                    <h1>Tax, Billing &amp; Invoicing Policies</h1>
                    <p>Configure automated invoice numbering sequences, GST tax tiers, surcharge fees, and discount authorization limits.</p>
                </div>
                <div class="page-header-actions">
                    <button type="button" class="btn btn-primary" onclick="window.saveBillingRules()">
                        ${icons.check} Save Policies
                    </button>
                </div>
            </div>

            <div class="bento-grid">
                <!-- Invoice Sequencing Section -->
                <div class="bento-card col-span-12">
                    <div class="bento-card-header">
                        <div>
                            <h3>Automated Invoice Numbering Sequence</h3>
                            <div class="bento-card-subtitle">
                                Define the prefix structure used by Point of Sale registers when generating official tax invoices.
                            </div>
                        </div>
                        <span class="status-badge badge-active">POS Synchronized</span>
                    </div>
                    <div class="bento-card-body">
                        <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 16px; margin-bottom: 16px;">
                            <div class="form-group">
                                <label class="form-label">Invoice Prefix Formula</label>
                                <input type="text" id="bill-prefix" class="form-input code-mono" value="${escapeHTML(config.invoicePrefixFormula || 'SN-{BRANCH}-{YYYY}/')}" placeholder="SN-{BRANCH}-{YYYY}/" oninput="window.updateBillingPreview()">
                                <div style="font-size: 11.5px; color: var(--text-muted); margin-top: 2px;">Supported tokens: <code>{BRANCH}</code>, <code>{YYYY}</code>, <code>{MM}</code></div>
                            </div>
                            <div class="form-group">
                                <label class="form-label">Next Sequence Index</label>
                                <input type="number" id="bill-seq" class="form-input tabular-nums" value="${escapeHTML(config.nextInvoiceSeq || 1001)}" oninput="window.updateBillingPreview()">
                            </div>
                        </div>

                        <div style="background: var(--bg-surface-secondary); border: 1px solid var(--border); border-radius: var(--radius-sm); padding: 12px 16px; font-size: 13px; color: var(--text-secondary); display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap;">
                            <span>Generated Invoice Example:</span>
                            <strong id="bill-prefix-preview" class="code-mono" style="font-family: monospace; font-size: 14px; color: var(--accent);">${escapeHTML(previewCode)}</strong>
                        </div>
                    </div>
                </div>

                <!-- Tax Slabs & Surcharges -->
                <div class="bento-card col-span-6">
                    <div class="bento-card-header">
                        <div>
                            <h3>Tax Slabs &amp; Operational Surcharges</h3>
                            <div class="bento-card-subtitle">
                                Standard statutory GST rates and mandatory packaging or delivery surcharges.
                            </div>
                        </div>
                    </div>
                    <div class="bento-card-body">
                        <div style="display: grid; grid-template-columns: 1fr; gap: 14px;">
                            <div class="form-group">
                                <label class="form-label">Default GST Tax Tier</label>
                                <select id="bill-gst-tier" class="form-select">
                                    <option value="5.0" ${config.defaultGstRate == 5 ? 'selected' : ''}>5.0% (Standard F&amp;B GST)</option>
                                    <option value="12.0" ${config.defaultGstRate == 12 ? 'selected' : ''}>12.0% (Packaged Food GST)</option>
                                    <option value="18.0" ${config.defaultGstRate == 18 ? 'selected' : ''}>18.0% (Outdoor Catering GST)</option>
                                    <option value="0.0" ${config.defaultGstRate == 0 ? 'selected' : ''}>0.0% (Exempt)</option>
                                </select>
                            </div>
                            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px;">
                                <div class="form-group">
                                    <label class="form-label">Takeaway Packaging Fee (₹)</label>
                                    <input type="number" id="bill-packaging" class="form-input tabular-nums" value="${escapeHTML(config.packagingFeeTakeaway ?? 10)}" step="1">
                                </div>
                                <div class="form-group">
                                    <label class="form-label">Delivery Handling Fee (₹)</label>
                                    <input type="number" id="bill-delivery" class="form-input tabular-nums" value="${escapeHTML(config.deliverySurcharge ?? 15)}" step="1">
                                </div>
                            </div>
                            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px;">
                                <div class="form-group">
                                    <label class="form-label">Dine-in Service Charge (%)</label>
                                    <input type="number" id="bill-service-charge" class="form-input tabular-nums" value="${escapeHTML(config.dineInServiceChargeRate ?? 2.5)}" step="0.5">
                                </div>
                                <div class="form-group">
                                    <label class="form-label">Invoice Currency Round-off</label>
                                    <select id="bill-round-off" class="form-select">
                                        <option value="NEAREST_RUPEE" ${roundMode === 'NEAREST_RUPEE' ? 'selected' : ''}>Round to Nearest ₹1.00</option>
                                        <option value="ROUND_UP" ${roundMode === 'ROUND_UP' ? 'selected' : ''}>Always Round Up (+ ₹1.00)</option>
                                        <option value="EXACT_PAISE" ${roundMode === 'EXACT_PAISE' ? 'selected' : ''}>Exact (2 Decimal Places)</option>
                                    </select>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>

                <!-- Discount Authorization Limits -->
                <div class="bento-card col-span-6">
                    <div class="bento-card-header">
                        <div>
                            <h3>Discount Governance &amp; Authorization</h3>
                            <div class="bento-card-subtitle">
                                Maximum allowable discount percentages granted by staff roles without executive escalation.
                            </div>
                        </div>
                    </div>
                    <div class="bento-card-body">
                        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-bottom: 14px;">
                            <div class="form-group">
                                <label class="form-label">Cashier Max Discount (%)</label>
                                <input type="number" id="bill-cashier-discount" class="form-input tabular-nums" value="${escapeHTML(config.cashierMaxDiscountPercent ?? 5)}" max="20">
                            </div>
                            <div class="form-group">
                                <label class="form-label">Manager Max Discount (%)</label>
                                <input type="number" id="bill-manager-discount" class="form-input tabular-nums" value="${escapeHTML(config.managerMaxDiscountPercent ?? 20)}" max="50">
                            </div>
                        </div>

                        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 14px;">
                            <div class="form-group">
                                <label class="form-label">Auto-Discount Order Threshold (₹)</label>
                                <input type="number" id="bill-auto-threshold" class="form-input tabular-nums" value="${escapeHTML(config.autoDiscountThreshold ?? 2000)}">
                            </div>
                            <div class="form-group">
                                <label class="form-label">Auto-Discount Applied (%)</label>
                                <input type="number" id="bill-auto-discount" class="form-input tabular-nums" value="${escapeHTML(config.autoDiscountPercent ?? 5)}">
                            </div>
                        </div>

                        <div style="margin-top: 18px; padding: 12px 14px; border-radius: var(--radius-sm); background: var(--bg-surface-secondary); border: 1px solid var(--border); font-size: 12px; color: var(--text-muted); line-height: 1.5;">
                            Discounts exceeding the Cashier threshold require Manager PIN override on POS terminals.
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
window.updateBillingPreview = () => {
    const prefix = document.getElementById('bill-prefix')?.value || 'SN-{BRANCH}-{YYYY}/';
    const seq = document.getElementById('bill-seq')?.value || 1001;
    const el = document.getElementById('bill-prefix-preview');
    if (el) el.textContent = formatInvoicePreview(prefix, seq);
};

window.saveBillingRules = async () => {
    const payload = {
        invoicePrefixFormula: document.getElementById('bill-prefix').value.trim(),
        nextInvoiceSeq: parseInt(document.getElementById('bill-seq').value || 1001),
        defaultGstRate: parseFloat(document.getElementById('bill-gst-tier').value || 5.0),
        packagingFeeTakeaway: parseFloat(document.getElementById('bill-packaging').value || 0),
        deliverySurcharge: parseFloat(document.getElementById('bill-delivery').value || 0),
        dineInServiceChargeRate: parseFloat(document.getElementById('bill-service-charge').value || 0),
        roundOffMode: document.getElementById('bill-round-off').value,
        cashierMaxDiscountPercent: parseFloat(document.getElementById('bill-cashier-discount').value || 5),
        managerMaxDiscountPercent: parseFloat(document.getElementById('bill-manager-discount').value || 20),
        autoDiscountThreshold: parseFloat(document.getElementById('bill-auto-threshold').value || 2000),
        autoDiscountPercent: parseFloat(document.getElementById('bill-auto-discount').value || 5)
    };

    showLoading('Updating tax and billing policies in database...');
    const token = localStorage.getItem('sri_nathi_token') || localStorage.getItem('sri_nathi_jwt_token');

    try {
        const res = await fetch('/api/business/billing-rules', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${token}`
            },
            body: JSON.stringify({ rules: payload })
        });
        const data = await res.json();
        if (res.ok && data.status === 'success') {
            window.billingConfig = payload;
            showSuccessOverlay('Tax & Billing policies saved successfully');
        } else {
            showToast(data.detail || 'Failed to update billing policies', 'error');
        }
    } catch (e) {
        showToast('Communication error during policy save', 'error');
    } finally {
        hideLoading();
    }
};
