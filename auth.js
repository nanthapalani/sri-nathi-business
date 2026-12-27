import { API_BASE } from './utils.js?v=2';

// Authentication Variables
let tempLoginState = null;

const getSilentGeoCoords = async () => {
    try {
        if (typeof navigator === 'undefined' || !navigator.permissions?.query || !navigator.geolocation?.getCurrentPosition) {
            return {};
        }
        const perm = await navigator.permissions.query({ name: 'geolocation' });
        if (perm?.state !== 'granted') {
            return {};
        }
        return await new Promise((resolve) => {
            let settled = false;
            const timer = setTimeout(() => {
                if (!settled) {
                    settled = true;
                    resolve({});
                }
            }, 1500);
            navigator.geolocation.getCurrentPosition(
                (pos) => {
                    if (settled) return;
                    settled = true;
                    clearTimeout(timer);
                    const lat = pos?.coords?.latitude;
                    const lon = pos?.coords?.longitude;
                    if (typeof lat === 'number' && typeof lon === 'number' && Number.isFinite(lat) && Number.isFinite(lon)) {
                        resolve({ latitude: lat, longitude: lon });
                    } else {
                        resolve({});
                    }
                },
                () => {
                    if (settled) return;
                    settled = true;
                    clearTimeout(timer);
                    resolve({});
                },
                { enableHighAccuracy: false, timeout: 1500, maximumAge: 60000 }
            );
        });
    } catch (_) {
        return {};
    }
};

window.showForgotPassword = () => {
    document.getElementById('login-container').style.display = 'none';
    document.getElementById('forgot-password-container').style.display = 'flex';
    document.getElementById('forgot-error').innerText = '';
    document.getElementById('forgot-emp-id').value = document.getElementById('login-emp-id').value;
};

window.cancelForgotPassword = () => {
    document.getElementById('forgot-password-container').style.display = 'none';
    document.getElementById('reset-password-container').style.display = 'none';
    document.getElementById('login-container').style.display = 'flex';
};

window.cancelLogin = () => {
    document.getElementById('otp-container').style.display = 'none';
    document.getElementById('login-container').style.display = 'flex';
};

window.requestPasswordResetOTP = async (event) => {
    const empId = document.getElementById('forgot-emp-id').value.trim();
    const errorEl = document.getElementById('forgot-error');
    if (!empId) {
        errorEl.innerText = "Please enter your Admin ID";
        return;
    }
    
    errorEl.innerText = "";
    const btn = document.getElementById('forgot-btn');
    
    // Check if called from the link or button
    const isLink = event && event.target && event.target.tagName === 'A';
    if(isLink) {
        event.target.innerText = "Sending...";
        event.target.style.pointerEvents = "none";
    } else {
        btn.innerText = "SENDING...";
        btn.disabled = true;
    }
    
    try {
        const res = await fetch(`${API_BASE}/api/auth/forgot-password`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ empId })
        });
        
        let data;
        try { data = await res.json(); } catch(err) { data = {}; }
        
        if (res.ok) {
            tempLoginState = { empId: data.empId, unitId: data.unitId };
            document.getElementById('forgot-password-container').style.display = 'none';
            document.getElementById('reset-password-container').style.display = 'flex';
            document.getElementById('reset-error').innerText = '';
            document.getElementById('reset-error').style.color = '#10b981'; // Green for success msg
            document.getElementById('reset-error').innerText = data.message;
            setTimeout(() => { 
                const el = document.getElementById('reset-error');
                if (el) { el.style.color = '#dc2626'; el.innerText = ''; }
            }, 5000);
            
            if(isLink) {
                event.target.innerText = "Sent!";
                setTimeout(() => {
                    event.target.innerText = "Resend OTP";
                    event.target.style.pointerEvents = "auto";
                }, 5000);
            }
        } else {
            errorEl.innerText = data.detail || "Failed to request OTP.";
            if(isLink) {
                event.target.innerText = "Resend OTP";
                event.target.style.pointerEvents = "auto";
            }
        }
    } catch(e) {
        errorEl.innerText = "Network Error";
        if(isLink) {
            event.target.innerText = "Resend OTP";
            event.target.style.pointerEvents = "auto";
        }
    } finally {
        if(!isLink) {
            btn.innerText = "SEND CODE";
            btn.disabled = false;
        }
    }
};

window.submitNewPassword = async () => {
    const otp = document.getElementById('reset-otp').value.trim();
    const newPassword = document.getElementById('reset-new-password').value.trim();
    const errorEl = document.getElementById('reset-error');
    
    if (!otp || !newPassword) {
        errorEl.style.color = '#dc2626';
        errorEl.innerText = "Please enter the OTP and a new password";
        return;
    }
    
    if (newPassword.length < 8) {
        errorEl.style.color = '#dc2626';
        errorEl.innerText = "Password must be at least 8 characters long";
        return;
    }
    
    errorEl.innerText = "";
    const btn = document.getElementById('reset-btn');
    btn.innerText = "RESETTING...";
    btn.disabled = true;
    
    try {
        const res = await fetch(`${API_BASE}/api/auth/reset-password`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ 
                empId: tempLoginState.empId, 
                unitId: tempLoginState.unitId,
                otp: otp,
                newPassword: newPassword
            })
        });
        
        let data;
        try { data = await res.json(); } catch(err) { data = {}; }
        
        if (res.ok) {
            window.cancelForgotPassword();
            document.getElementById('login-error').style.color = '#10b981';
            document.getElementById('login-error').innerText = data.message;
            setTimeout(() => {
                const el = document.getElementById('login-error');
                if (el) { el.style.color = '#dc2626'; el.innerText = ''; }
            }, 5000);
        } else {
            errorEl.style.color = '#dc2626';
            errorEl.innerText = data.detail || "Failed to reset password.";
        }
    } catch(e) {
        errorEl.style.color = '#dc2626';
        errorEl.innerText = "Network Error";
    } finally {
        btn.innerText = "RESET PASSWORD";
        btn.disabled = false;
    }
};

const showFirstSignInPasswordChange = () => {
    ['login-container', 'otp-container', 'forgot-password-container', 'reset-password-container'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.style.display = 'none';
    });
    const el = document.getElementById('change-password-container');
    if (el) el.style.display = 'flex';
    const err = document.getElementById('change-pwd-error');
    if (err) err.innerText = '';
    const cur = document.getElementById('change-pwd-current');
    if (cur) cur.focus();
};

window.submitFirstSignInPasswordChange = async () => {
    const currentPassword = document.getElementById('change-pwd-current')?.value || '';
    const newPassword = document.getElementById('change-pwd-new')?.value || '';
    const confirmPassword = document.getElementById('change-pwd-confirm')?.value || '';
    const errorEl = document.getElementById('change-pwd-error');
    const btn = document.getElementById('change-pwd-btn');

    if (!currentPassword || !newPassword || !confirmPassword) {
        if (errorEl) errorEl.innerText = 'All password fields are required';
        return;
    }
    if (newPassword !== confirmPassword) {
        if (errorEl) errorEl.innerText = 'New passwords do not match';
        return;
    }
    if (newPassword.length < 8) {
        if (errorEl) errorEl.innerText = 'New password must be at least 8 characters';
        return;
    }

    if (errorEl) errorEl.innerText = '';
    if (btn) { btn.innerText = 'UPDATING...'; btn.disabled = true; }
    try {
        const token = localStorage.getItem('sri_nathi_jwt_token') || '';
        const res = await fetch(`${API_BASE}/api/auth/change-password`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                ...(token ? { 'Authorization': `Bearer ${token}` } : {}),
            },
            body: JSON.stringify({ currentPassword, newPassword }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            if (errorEl) errorEl.innerText = data.detail || 'Failed to update password';
            return;
        }
        try {
            const cached = JSON.parse(localStorage.getItem('sri_nathi_session_user') || '{}');
            cached.mustChangePassword = false;
            localStorage.setItem('sri_nathi_session_user', JSON.stringify(cached));
            if (window.state?.currentUser) window.state.currentUser.mustChangePassword = false;
        } catch (_) {}
        ['change-pwd-current', 'change-pwd-new', 'change-pwd-confirm'].forEach(id => {
            const inp = document.getElementById(id);
            if (inp) inp.value = '';
        });
        const screen = document.getElementById('change-password-container');
        if (screen) screen.style.display = 'none';
        triggerBootSequence(window.renderAppCallback);
    } catch (_) {
        if (errorEl) errorEl.innerText = 'Network Error';
    } finally {
        if (btn) { btn.innerText = 'UPDATE PASSWORD'; btn.disabled = false; }
    }
};

window.attemptLogin = async () => {
    const empId = document.getElementById('login-emp-id').value.trim();
    const password = document.getElementById('login-password').value.trim();
    const errorEl = document.getElementById('login-error');
    
    if (!empId || !password) {
        errorEl.innerText = "Please enter Admin ID and Password";
        return;
    }
    
    errorEl.innerText = "";
    document.getElementById('login-btn').innerText = "Verifying...";
    
    try {
        const geo = await getSilentGeoCoords();
        const res = await fetch(`${API_BASE}/api/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ empId, password, targetPortal: 'admin_console', require_2fa: true, ...geo })
        });
        
        let data;
        try { data = await res.json(); } catch(err) { data = {}; }

        if (res.ok && data.status === 'success') {
            const userObj = data.user || data.employee;
            localStorage.setItem('sri_nathi_session_token', data.sessionToken);
            localStorage.setItem('sri_nathi_jwt_token', data.token);
            localStorage.setItem('sri_nathi_session_user', JSON.stringify(userObj));
            
            // Trigger Boot Sequence directly for management bypass / single-factor users
            document.getElementById('login-container').style.display = 'none';
            if (document.getElementById('otp-container')) {
                document.getElementById('otp-container').style.display = 'none';
            }
            if (userObj && userObj.mustChangePassword) {
                showFirstSignInPasswordChange();
                return;
            }
            triggerBootSequence(window.renderAppCallback);
        } else if (res.ok && data.status === '2fa_required') {
            tempLoginState = data;
            document.getElementById('login-container').style.display = 'none';
            document.getElementById('otp-container').style.display = 'flex';
        } else {
            errorEl.innerText = data.detail || "Authentication failed";
            document.getElementById('login-btn').innerText = "Login Securely";
        }
    } catch (e) {
        errorEl.innerText = "Network Error";
        document.getElementById('login-btn').innerText = "Login Securely";
    }
};

window.resendLoginOTP = async (event) => {
    const errorEl = document.getElementById('otp-error');
    errorEl.innerText = "";
    
    // attemptLogin reads the existing empId and password inputs and fires the API request
    await window.attemptLogin();
    
    if(event && event.target) {
        const originalText = event.target.innerText;
        event.target.innerText = "Sent!";
        event.target.style.pointerEvents = "none";
        setTimeout(() => {
            event.target.innerText = originalText;
            event.target.style.pointerEvents = "auto";
        }, 5000); // disable for 5 seconds to prevent spam
    }
};

window.verifyOTP = async () => {
    const otp = document.getElementById('login-otp').value.trim();
    const errorEl = document.getElementById('otp-error');
    
    if (!otp || otp.length !== 6) {
        errorEl.innerText = "Enter a valid 6-digit code";
        return;
    }
    
    errorEl.innerText = "";
    document.getElementById('otp-btn').innerText = "Verifying...";
    
    try {
        const geo = await getSilentGeoCoords();
        const res = await fetch(`${API_BASE}/api/auth/verify_otp`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ 
                empId: tempLoginState.empId, 
                unitId: tempLoginState.unitId,
                otp: otp,
                ...geo
            })
        });
        
        let data;
        try { data = await res.json(); } catch(err) { data = {}; }
        
        if (res.ok && data.status === 'success') {
            const userObj = data.user || data.employee;
            localStorage.setItem('sri_nathi_session_token', data.sessionToken);
            localStorage.setItem('sri_nathi_jwt_token', data.token);
            localStorage.setItem('sri_nathi_session_user', JSON.stringify(userObj));
            
            // Trigger Boot Sequence
            document.getElementById('otp-container').style.display = 'none';
            document.getElementById('login-container').style.display = 'none';
            if (userObj && userObj.mustChangePassword) {
                showFirstSignInPasswordChange();
                return;
            }
            triggerBootSequence(window.renderAppCallback);
        } else {
            errorEl.innerText = data.detail || "Incorrect OTP";
            document.getElementById('otp-btn').innerText = "Verify Identity";
        }
    } catch (e) {
        errorEl.innerText = "Network Error";
        document.getElementById('otp-btn').innerText = "Verify Identity";
    }
};

export const triggerBootSequence = (renderCallback) => {
    const bootLoader = document.getElementById('boot-loader');
    if (bootLoader) bootLoader.style.display = 'none';
    
    // Only connect WebSocket and fetch CORE_BOOT_KEYS after a valid login session is established
    if (typeof window.ensureWebSocketConnected === 'function') {
        window.ensureWebSocketConnected();
    }
    if (window.fetchDatabaseState) {
        window.fetchDatabaseState();
    }
    
    if (renderCallback) renderCallback();
};

export const initAuth = async (renderCallback) => {
    window.renderAppCallback = renderCallback;
    // Strip legacy ?logout=1&cb=... query parameters so the URL stays clean
    try {
        const sp = new URLSearchParams(window.location.search);
        if (sp.has('logout') || sp.has('cb')) {
            sp.delete('logout');
            sp.delete('cb');
            const qs = sp.toString();
            window.history.replaceState({}, '', window.location.pathname + (qs ? `?${qs}` : '') + window.location.hash);
        }
    } catch (_) {}
    const token = localStorage.getItem('sri_nathi_jwt_token');
    const cachedUserRaw = localStorage.getItem('sri_nathi_session_user');
    const hasLocalExp = (() => {
        if (!token) return true;
        try {
            const parts = token.split('.');
            if (parts.length !== 3) return false;
            const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
            const payload = JSON.parse(atob(b64 + '='.repeat((4 - b64.length % 4) % 4)));
            return Boolean(payload.exp && Date.now() >= payload.exp * 1000);
        } catch (_) {
            return false;
        }
    })();

    if (token && !hasLocalExp) {
        try {
            const res = await fetch('/api/auth/session', {
                headers: { 'Authorization': `Bearer ${token}` }
            });
            if (res.ok) {
                const data = await res.json();
                const userObj = data.user || data.employee;
                if (userObj) {
                    localStorage.setItem('sri_nathi_session_user', JSON.stringify(userObj));
                }
                if (window.state && userObj) {
                    window.state.currentUser = userObj;
                    window.state.allowedRoutes = data.allowedRoutes || [];
                    window.state.activeUnitId = userObj.unitId || 'unit-1';
                }
                const loginContainer = document.getElementById('login-container');
                if (loginContainer) loginContainer.style.display = 'none';
                if (userObj && userObj.mustChangePassword) {
                    const bootLoader = document.getElementById('boot-loader');
                    if (bootLoader) bootLoader.style.display = 'none';
                    showFirstSignInPasswordChange();
                    return;
                }
                triggerBootSequence(renderCallback);
                return;
            }
            if (res.status !== 401 && res.status !== 403 && cachedUserRaw) {
                // Transient server/proxy error (e.g. restart/502): do not revoke valid unexpired session
                const cachedUser = JSON.parse(cachedUserRaw);
                if (window.state) {
                    window.state.currentUser = cachedUser;
                    window.state.activeUnitId = cachedUser.unitId || 'unit-1';
                }
                const loginContainer = document.getElementById('login-container');
                if (loginContainer) loginContainer.style.display = 'none';
                if (cachedUser && cachedUser.mustChangePassword) {
                    const bootLoader = document.getElementById('boot-loader');
                    if (bootLoader) bootLoader.style.display = 'none';
                    showFirstSignInPasswordChange();
                    return;
                }
                triggerBootSequence(renderCallback);
                return;
            }
        } catch (e) {
            if (cachedUserRaw) {
                try {
                    const cachedUser = JSON.parse(cachedUserRaw);
                    if (window.state) {
                        window.state.currentUser = cachedUser;
                        window.state.activeUnitId = cachedUser.unitId || 'unit-1';
                    }
                    const loginContainer = document.getElementById('login-container');
                    if (loginContainer) loginContainer.style.display = 'none';
                    triggerBootSequence(renderCallback);
                    return;
                } catch (_) {}
            }
        }
    }
    // If not authenticated or expired/revoked (401/403), reveal standalone login screen on this domain
    const bootLoader = document.getElementById('boot-loader');
    if (bootLoader) bootLoader.style.display = 'none';
    const loginContainer = document.getElementById('login-container');
    if (loginContainer) loginContainer.style.display = 'flex';
};
