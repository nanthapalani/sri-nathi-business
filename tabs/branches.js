import { getDB, saveDB, SecureAPIConnector, logAudit } from '/shared/db.js?v=14';
import { getIcons, showToast, showLoading, hideLoading, showSuccessOverlay } from '../utils.js';

export const renderBranchesTab = () => {
    const db = getDB();
    const icons = getIcons();
    const units = db.units || [];

    return `
        <header class="settings-header-area">
            <div class="settings-header-title">
                <h2>Business Locations & Hierarchy</h2>
                <p>Manage branch units, GSTIN registrations, FSSAI licenses, seating capacity, and geofencing.</p>
            </div>
            <div class="settings-header-actions">
                <button class="btn btn-primary" onclick="window.openBranchModal('add')">
                    ${icons.plus} Add Business Location
                </button>
            </div>
        </header>

        <div class="settings-content-area">
            <!-- Branch Location Cards Grid -->
            <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(360px, 1fr)); gap: 20px;">
                ${units.map(unit => {
                    const isActive = unit.status !== 'INACTIVE' && unit.active !== false;
                    const orgCode = unit.org_code || unit.orgCode || 'ORG_RESTAURANT';
                    const divName = unit.division_name || unit.divisionName || (orgCode === 'ORG_KUDAGU' ? 'Kudagu Coffee' : orgCode === 'ORG_DHABA' ? 'Sri Nathi Dhaba' : orgCode === 'ORG_CATERING' ? 'Sri Nathi Catering Services' : 'Sri Nathi Restaurant');
                    const billPrefix = unit.bill_prefix || unit.billPrefix || (orgCode === 'ORG_KUDAGU' ? 'KCF-' : orgCode === 'ORG_DHABA' ? 'SND-' : orgCode === 'ORG_CATERING' ? 'SNC-' : 'SNR-');
                    const kudaguCode = unit.kudagu_unit_code || unit.kudaguUnitCode || 'KCF-01';
                    const hasCatAddon = unit.has_catering_addon ?? unit.hasCateringAddon ?? false;
                    const hasKudAddon = unit.has_kudagu_addon ?? unit.hasKudaguAddon ?? true;
                    const startDate = unit.operating_start_date || unit.operatingStartDate || '2024-01-01';
                    const endDate = unit.operating_end_date || unit.operatingEndDate || '';
                    return `
                        <div class="settings-group" style="padding: 24px; display: flex; flex-direction: column; justify-content: space-between; margin-bottom: 0;">
                            <div>
                                <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 12px;">
                                    <div>
                                        <h3 style="margin: 0; font-size: 16px; font-weight: 700; color: #0f172a;">${unit.name || 'Branch Unit'}</h3>
                                        <div style="display: flex; align-items: center; gap: 6px; margin-top: 4px; flex-wrap: wrap;">
                                            <span style="font-size: 11px; font-weight: 700; padding: 2px 8px; border-radius: 4px; background: ${orgCode === 'ORG_KUDAGU' ? '#3e2723' : orgCode === 'ORG_DHABA' ? '#c2410c' : orgCode === 'ORG_CATERING' ? '#e65100' : '#10b981'}; color: #ffffff;">
                                                ${divName}
                                            </span>
                                            <span style="font-size: 11px; font-family: monospace; color: var(--text-muted); font-weight: 600;">Prefix: ${billPrefix}</span>
                                            <span style="font-size: 10.5px; font-weight: 600; padding: 1px 7px; border-radius: 4px; background: rgba(180, 83, 9, 0.12); color: #b45309;">Kudagu Unit: ${kudaguCode}</span>
                                            ${hasCatAddon ? '<span style="font-size: 10px; font-weight: 700; padding: 1px 6px; border-radius: 4px; background: rgba(245, 158, 11, 0.15); color: #b45309;">+ Catering Add-On</span>' : ''}
                                            ${hasKudAddon ? '<span style="font-size: 10px; font-weight: 700; padding: 1px 6px; border-radius: 4px; background: rgba(120, 53, 15, 0.15); color: #78350f;">+ Kudagu Add-On</span>' : ''}
                                        </div>
                                    </div>
                                    <div style="text-align: right;">
                                        <span class="status-badge ${isActive ? 'badge-active' : 'badge-danger'}">
                                            ${isActive ? 'Operational' : 'Inactive'}
                                        </span>
                                        <div style="font-size: 10px; color: var(--text-muted); margin-top: 4px; font-weight: 600;">
                                            Date Track: ${startDate} -> ${endDate || 'Active'}
                                        </div>
                                    </div>
                                </div>

                                <p style="font-size: 13px; color: #475569; margin-bottom: 16px; line-height: 1.4;">
                                    ${unit.address || 'Address not configured'}
                                </p>

                                <div style="background: #f8fafc; border: 1px solid var(--border); border-radius: 6px; padding: 12px; font-size: 12.5px; display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 16px;">
                                    <div><span style="color: var(--text-muted);">GSTIN:</span> <strong style="font-family: monospace;">${unit.gstin || '-'}</strong></div>
                                    <div><span style="color: var(--text-muted);">FSSAI:</span> <strong style="font-family: monospace;">${unit.fssai || '-'}</strong></div>
                                    <div><span style="color: var(--text-muted);">Table Capacity:</span> <strong>${unit.tableCount || unit.table_count || 12}</strong></div>
                                    <div><span style="color: var(--text-muted);">Contact:</span> <strong>${unit.phone || '-'}</strong></div>
                                </div>

                                <div style="font-size: 12px; color: var(--text-muted); display: flex; align-items: center; gap: 6px;">
                                    ${icons.branch}
                                    <span>Geofence Radius: <strong>${unit.geofenceRadius || unit.geofence_radius || 150} meters</strong></span>
                                </div>
                            </div>

                            <div style="display: flex; justify-content: flex-end; gap: 8px; margin-top: 20px; border-top: 1px solid var(--border-light); padding-top: 16px; flex-wrap: wrap;">
                                <button class="btn btn-sm btn-secondary" onclick="window.openDateTrackModal('${unit.id}')">
                                    Date Track
                                </button>
                                <button class="btn btn-sm btn-secondary" onclick="window.openBranchModal('edit', '${unit.id}')">
                                    Edit Profile
                                </button>
                                <button class="btn btn-sm btn-secondary" style="color: var(--danger);" onclick="window.toggleBranchStatus('${unit.id}', ${!isActive})">
                                    ${isActive ? 'Deactivate' : 'Activate'}
                                </button>
                            </div>
                        </div>
                    `;
                }).join('')}
            </div>
        </div>
    `;
};

// ==========================================
// CONTROLLERS
// ==========================================
window.openBranchModal = (mode, branchData = null) => {
    let modalEl = document.getElementById('business-modal');
    if (!modalEl) {
        modalEl = document.createElement('div');
        modalEl.id = 'business-modal';
        modalEl.className = 'modal-overlay';
        document.body.appendChild(modalEl);
    }
    
    const resolvedData = (typeof branchData === 'string')
        ? ((getDB().units || []).find(u => u.id === branchData) || {})
        : (branchData || {});
    const isEdit = mode === 'edit' && Boolean(resolvedData && resolvedData.id);
    const data = resolvedData;
    const dOrg = data.org_code || data.orgCode || 'ORG_RESTAURANT';
    const dKudagu = data.kudagu_unit_code || data.kudaguUnitCode || 'KCF-01';
    const dStart = data.operating_start_date || data.operatingStartDate || '2024-01-01';
    const dEnd = data.operating_end_date || data.operatingEndDate || '';
    const dCatAddon = data.has_catering_addon ?? data.hasCateringAddon ?? false;
    const dKudAddon = data.has_kudagu_addon ?? data.hasKudaguAddon ?? true;
    
    modalEl.innerHTML = `
        <div class="modal-card" style="max-width: 580px;">
            <div class="modal-header">
                <h3>${isEdit ? 'Edit Business Location' : 'Add New Business Location'}</h3>
                <button class="close-btn" onclick="window.closeModal()">&times;</button>
            </div>
            <div class="modal-body" style="padding: 24px;">
                <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-bottom: 14px;">
                    <div class="form-group">
                        <label class="form-label">Branch Code / Unit ID *</label>
                        <input type="text" id="branch-id" class="form-input" value="${data.id || ''}" placeholder="e.g. unit-3" ${isEdit ? 'disabled' : ''}>
                    </div>
                    <div class="form-group">
                        <label class="form-label">Location Name *</label>
                        <input type="text" id="branch-name" class="form-input" value="${data.name || ''}" placeholder="e.g. Sri Nathi - HSR Layout">
                    </div>
                </div>

                <!-- Commercial Division (Tier 1 Organization Code) -->
                <div class="form-group" style="margin-bottom: 14px;">
                    <label class="form-label">Commercial Division (Organization Code) *</label>
                    <select id="branch-org" class="form-input">
                        <option value="ORG_RESTAURANT" ${dOrg === 'ORG_RESTAURANT' ? 'selected' : ''}>Sri Nathi Restaurant (Dine-In, Meals &middot; Prefix SNR-)</option>
                        <option value="ORG_CATERING" ${dOrg === 'ORG_CATERING' ? 'selected' : ''}>Sri Nathi Catering Services (Events &amp; Banquets &middot; Prefix SNC-)</option>
                        <option value="ORG_DHABA" ${dOrg === 'ORG_DHABA' ? 'selected' : ''}>Sri Nathi Dhaba (Highway Outdoor Dining &middot; Prefix SND-)</option>
                        <option value="ORG_KUDAGU" ${dOrg === 'ORG_KUDAGU' ? 'selected' : ''}>Kudagu Coffee (Filter Coffee &amp; Bakes &middot; Prefix KCF-)</option>
                    </select>
                </div>

                <!-- Co-Located Kudagu Mapping & Date Track -->
                <div style="background: #f8fafc; border: 1px solid var(--border); border-radius: 8px; padding: 12px 14px; margin-bottom: 14px;">
                    <div style="font-size: 12px; font-weight: 700; color: #0f172a; margin-bottom: 8px;">Co-Located Kudagu Mapping &amp; Date Track</div>
                    
                    <div class="form-group" style="margin-bottom: 10px;">
                        <label class="form-label" style="font-size: 11.5px; font-weight: 600;">Mapped Kudagu Sub-Unit Code *</label>
                        <input type="text" id="branch-kudagu-code" class="form-input" value="${dKudagu}" placeholder="e.g. KCF-01 or KCF-SNR-01">
                        <div style="font-size: 10.5px; color: var(--text-muted); margin-top: 3px;">Every branch houses a co-located Kudagu unit for beverage/sweets split billing.</div>
                    </div>

                    <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px;">
                        <div class="form-group" style="margin-bottom: 0;">
                            <label class="form-label" style="font-size: 11px;">Operating Start Date *</label>
                            <input type="date" id="branch-date-start" class="form-input" value="${dStart}">
                        </div>
                        <div class="form-group" style="margin-bottom: 0;">
                            <label class="form-label" style="font-size: 11px;">Operating End Date</label>
                            <input type="date" id="branch-date-end" class="form-input" value="${dEnd}">
                        </div>
                    </div>
                </div>

                <!-- Add-On Services Section -->
                <div style="background: #f8fafc; border: 1px solid var(--border); border-radius: 8px; padding: 12px 14px; margin-bottom: 14px;">
                    <div style="font-size: 12px; font-weight: 700; color: #0f172a; margin-bottom: 6px;">Add-On Services &amp; Dual-Docket Integration</div>
                    <div style="display: flex; flex-direction: column; gap: 8px;">
                        <label style="display: flex; align-items: center; gap: 8px; font-size: 12.5px; cursor: pointer;">
                            <input type="checkbox" id="branch-addon-catering" ${dCatAddon ? 'checked' : ''}>
                            <span>Enable Catering Services Add-On (Outdoor Event Contracts billed under SNC-)</span>
                        </label>
                        <label style="display: flex; align-items: center; gap: 8px; font-size: 12.5px; cursor: pointer;">
                            <input type="checkbox" id="branch-addon-kudagu" ${dKudAddon ? 'checked' : ''}>
                            <span>Enable Kudagu Coffee Split Billing Add-On (Tea/Coffee/Snacks billed under KCF-)</span>
                        </label>
                    </div>
                </div>

                <div class="form-group" style="margin-bottom: 14px;">
                    <label class="form-label">Full Street Address</label>
                    <textarea id="branch-address" class="form-input" rows="2" placeholder="Full postal address">${data.address || ''}</textarea>
                </div>

                <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-bottom: 14px;">
                    <div class="form-group">
                        <label class="form-label">GSTIN Number</label>
                        <input type="text" id="branch-gstin" class="form-input" value="${data.gstin || ''}" placeholder="29XXXXX1234X1Z5">
                    </div>
                    <div class="form-group">
                        <label class="form-label">FSSAI License No</label>
                        <input type="text" id="branch-fssai" class="form-input" value="${data.fssai || ''}" placeholder="14-digit FSSAI number">
                    </div>
                </div>

                <div style="display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 14px; margin-bottom: 24px;">
                    <div class="form-group">
                        <label class="form-label">Phone Contact</label>
                        <input type="text" id="branch-phone" class="form-input" value="${data.phone || ''}" placeholder="Contact phone">
                    </div>
                    <div class="form-group">
                        <label class="form-label">Table Count</label>
                        <input type="number" id="branch-tables" class="form-input" value="${data.tableCount || data.table_count || 12}">
                    </div>
                    <div class="form-group">
                        <label class="form-label">Geofence (Meters)</label>
                        <input type="number" id="branch-geofence" class="form-input" value="${data.geofenceRadius || 150}">
                    </div>
                </div>

                <div style="display: flex; justify-content: flex-end; gap: 10px;">
                    <button class="btn btn-secondary" onclick="window.closeModal()">Cancel</button>
                    <button class="btn btn-primary" onclick="window.saveBranch('${mode}')">Save Location</button>
                </div>
            </div>
        </div>
    `;
    modalEl.classList.add('open');
};

window.saveBranch = async (mode) => {
    const id = document.getElementById('branch-id').value.trim();
    const name = document.getElementById('branch-name').value.trim();
    const address = document.getElementById('branch-address').value.trim();
    const gstin = document.getElementById('branch-gstin').value.trim();
    const fssai = document.getElementById('branch-fssai').value.trim();
    const phone = document.getElementById('branch-phone').value.trim();
    const tableCount = parseInt(document.getElementById('branch-tables').value || 12);
    const geofenceRadius = parseInt(document.getElementById('branch-geofence').value || 150);

    if (!id || !name) {
        showToast('Branch code and name are required', 'error');
        return;
    }

    const orgCode = document.getElementById('branch-org').value;
    const hasCateringAddon = document.getElementById('branch-addon-catering').checked;
    const hasKudaguAddon = document.getElementById('branch-addon-kudagu').checked;
    const kudaguUnitCode = document.getElementById('branch-kudagu-code')?.value.trim() || 'KCF-01';
    const operatingStartDate = document.getElementById('branch-date-start')?.value || '2024-01-01';
    const operatingEndDate = document.getElementById('branch-date-end')?.value || null;

    const orgMeta = {
        ORG_RESTAURANT: { division_name: 'Sri Nathi Restaurant', legal_entity: 'Sri Nathi Restaurant', bill_prefix: 'SNR-' },
        ORG_CATERING: { division_name: 'Sri Nathi Catering Services', legal_entity: 'Sri Nathi Catering Services', bill_prefix: 'SNC-' },
        ORG_DHABA: { division_name: 'Sri Nathi Dhaba', legal_entity: 'Sri Nathi Dhaba', bill_prefix: 'SND-' },
        ORG_KUDAGU: { division_name: 'Kudagu Coffee', legal_entity: 'Kudagu Coffee', bill_prefix: 'KCF-' }
    }[orgCode] || { division_name: 'Sri Nathi Restaurant', legal_entity: 'Sri Nathi Restaurant', bill_prefix: 'SNR-' };

    const payload = { 
        id, 
        code: (getDB().units || []).find(u => u.id === id)?.code || id.toUpperCase(),
        name, 
        address, 
        gstin, 
        fssai, 
        phone, 
        table_count: tableCount, 
        geofence_radius: geofenceRadius,
        org_code: orgCode,
        division_name: orgMeta.division_name,
        legal_entity: orgMeta.legal_entity,
        bill_prefix: orgMeta.bill_prefix,
        has_catering_addon: hasCateringAddon,
        has_kudagu_addon: hasKudaguAddon,
        kudagu_unit_code: kudaguUnitCode,
        operating_start_date: operatingStartDate,
        operating_end_date: operatingEndDate,
        active: true, 
        status: 'ACTIVE' 
    };

    showLoading('Saving branch location record...');
    try {
        const db = getDB();
        db.units = db.units || [];
        const idx = db.units.findIndex(u => u.id === id);
        if (idx >= 0) db.units[idx] = { ...db.units[idx], ...payload };
        else db.units.push(payload);

        await SecureAPIConnector.upsert('units', id, [payload]);
        await saveDB(db);
        window.closeModal();
        showSuccessOverlay('Business location saved successfully');
    } catch (e) {
        showToast('Failed to save business location', 'error');
    } finally {
        hideLoading();
        if (window.renderTabContentDOM) window.renderTabContentDOM();
    }
};

window.toggleBranchStatus = async (branchId, newStatus) => {
    const db = getDB();
    if (db.units) {
        const unit = db.units.find(u => u.id === branchId);
        if (unit) {
            unit.active = newStatus;
            unit.status = newStatus ? 'ACTIVE' : 'INACTIVE';
            showLoading('Updating location operating status...');
            try {
                await SecureAPIConnector.upsert('units', branchId, [unit]);
                await saveDB(db);
                showToast(`Location ${newStatus ? 'activated' : 'deactivated'} successfully`, 'success');
            } catch (e) {
                showToast('Failed to update status', 'error');
            } finally {
                hideLoading();
                if (window.renderTabContentDOM) window.renderTabContentDOM();
            }
        }
    }
};

window.openDateTrackModal = (unitId) => {
    const db = getDB();
    const unit = (db.units || []).find(u => u.id === unitId);
    if (!unit) return;

    let modalEl = document.getElementById('business-modal');
    if (!modalEl) {
        modalEl = document.createElement('div');
        modalEl.id = 'business-modal';
        modalEl.className = 'modal-overlay';
        document.body.appendChild(modalEl);
    }

    const todayStr = new Date().toISOString().split('T')[0];

    modalEl.innerHTML = `
        <div class="modal-card" style="max-width: 440px;">
            <div class="modal-header">
                <h3>Date Track Control &middot; ${unit.name || unitId}</h3>
                <button class="close-btn" onclick="window.closeModal()">&times;</button>
            </div>
            <div class="modal-body" style="padding: 24px;">
                <p style="font-size: 12.5px; color: #475569; margin: 0 0 16px 0; line-height: 1.5;">
                    Configure the commercial start and end date tracking window for this unit and its co-located Kudagu sub-entity (${unit.kudagu_unit_code || 'KCF-01'}).
                </p>

                <div class="form-group" style="margin-bottom: 14px;">
                    <label class="form-label" style="font-weight: 600;">Operating Start Date *</label>
                    <div style="display: flex; gap: 8px;">
                        <input type="date" id="track-date-start" class="form-input" value="${unit.operating_start_date || '2024-01-01'}" style="flex: 1;">
                        <button type="button" class="btn btn-sm btn-secondary" onclick="document.getElementById('track-date-start').value='${todayStr}'">Set Today</button>
                    </div>
                </div>

                <div class="form-group" style="margin-bottom: 18px;">
                    <label class="form-label" style="font-weight: 600;">Operating End Date (Leave empty if Active)</label>
                    <div style="display: flex; gap: 8px;">
                        <input type="date" id="track-date-end" class="form-input" value="${unit.operating_end_date || ''}" style="flex: 1;">
                        <button type="button" class="btn btn-sm btn-secondary" onclick="document.getElementById('track-date-end').value='${todayStr}'">End Today</button>
                        <button type="button" class="btn btn-sm btn-secondary" onclick="document.getElementById('track-date-end').value=''">Clear</button>
                    </div>
                </div>

                <div style="display: flex; justify-content: flex-end; gap: 10px; border-top: 1px solid var(--border-light); padding-top: 16px;">
                    <button type="button" class="btn btn-secondary" onclick="window.closeModal()">Cancel</button>
                    <button type="button" class="btn btn-primary" onclick="window.saveDateTrack('${unit.id}')">Save Date Track</button>
                </div>
            </div>
        </div>
    `;
    modalEl.classList.add('open');
};

window.saveDateTrack = async (unitId) => {
    const startVal = document.getElementById('track-date-start')?.value || '2024-01-01';
    const endVal = document.getElementById('track-date-end')?.value || null;

    const db = getDB();
    const idx = (db.units || []).findIndex(u => u.id === unitId);
    if (idx < 0) return;

    db.units[idx].operating_start_date = startVal;
    db.units[idx].operating_end_date = endVal;

    showLoading('Saving unit date track window...');
    try {
        await SecureAPIConnector.upsert('units', unitId, [db.units[idx]]);
        await saveDB(db);
        window.closeModal();
        showSuccessOverlay('Date track window updated successfully');
    } catch (e) {
        showToast('Failed to update date track window', 'error');
    } finally {
        hideLoading();
        if (window.renderTabContentDOM) window.renderTabContentDOM();
    }
};
