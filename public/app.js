// ==================== Browser Phone Application ====================
// Complete Production Version - with Twilio SDK loading detection

class BrowserPhone {
    constructor() {
        this.device = null;
        this.currentCall = null;
        this.identity = null;
        this.isInitialized = false;
        this.isMuted = false;
        this.callStartTime = null;
        this.callTimer = null;
        this.lastDialedNumber = null;
        this.currentRingtone = null;
        this.currentToken = null;
        this.tokenRefreshInterval = null;
        this.registrationRetryCount = 0;
        this.maxRetries = 3;
        this.twilioReady = false;

        // Bind methods
        this.handlePageVisibility = this.handlePageVisibility.bind(this);
        this.handleBeforeUnload = this.handleBeforeUnload.bind(this);

        // Wait for Twilio SDK to load
        this.waitForTwilio();
    }

    // ==================== WAIT FOR TWILIO SDK ====================

    waitForTwilio() {
        console.log('Waiting for Twilio SDK to load...');

        // Check if Twilio is already loaded
        if (typeof Twilio !== 'undefined' && Twilio.Device) {
            console.log('Twilio SDK already loaded');
            this.twilioReady = true;
            this.init();
            return;
        }

        // Wait for Twilio to be defined
        let attempts = 0;
        const maxAttempts = 50; // 5 seconds max (50 * 100ms)

        const checkTwilio = setInterval(() => {
            attempts++;

            if (typeof Twilio !== 'undefined' && Twilio.Device) {
                console.log('Twilio SDK loaded successfully');
                clearInterval(checkTwilio);
                this.twilioReady = true;
                this.init();
            } else if (attempts >= maxAttempts) {
                clearInterval(checkTwilio);
                console.error('Twilio SDK failed to load after 5 seconds');
                this.updateStatus('SDK Load Failed', 'error');
                this.showToast('Failed to load Twilio SDK. Please check your internet connection and refresh.', 'error');
            } else if (attempts % 10 === 0) {
                console.log(`Still waiting for Twilio SDK... (${attempts * 100}ms)`);
            }
        }, 100);

        // Also listen for script load event as backup
        const script = document.querySelector('script[src*="twilio.js"]');
        if (script) {
            script.onload = () => {
                if (!this.twilioReady) {
                    console.log('Twilio SDK loaded via onload event');
                    clearInterval(checkTwilio);
                    this.twilioReady = true;
                    this.init();
                }
            };
            script.onerror = () => {
                console.error('Failed to load Twilio SDK script');
                this.updateStatus('SDK Load Failed', 'error');
                this.showToast('Failed to load Twilio SDK. Please check your internet connection.', 'error');
            };
        }
    }

    // ==================== INITIALIZATION ====================

    async init() {
        console.log('Initializing Browser Phone...');
        this.updateStatus('Initializing...', 'info');
        this.showToast('Initializing phone...', 'info');

        await this.setupEventListeners();
        await this.checkBrowserSupport();
        await this.getAccessToken();

        // Set up token refresh (50 minutes before expiry)
        this.setupTokenRefresh();

        // Monitor page visibility
        document.addEventListener('visibilitychange', this.handlePageVisibility);
        window.addEventListener('beforeunload', this.handleBeforeUnload);
    }

    async checkBrowserSupport() {
        // Check for WebRTC support
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
            this.showToast('Your browser does not support WebRTC. Please use Chrome, Firefox, or Edge.', 'error');
            throw new Error('WebRTC not supported');
        }

        // Check for AudioContext support
        if (!window.AudioContext && !window.webkitAudioContext) {
            this.showToast('Your browser does not support AudioContext.', 'error');
            throw new Error('AudioContext not supported');
        }

        console.log('Browser support check passed');
    }

    async checkMicrophonePermission() {
        try {
            console.log('Checking microphone permission...');
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            // Stop the stream immediately after getting permission
            stream.getTracks().forEach(track => track.stop());
            console.log('Microphone permission granted');
            return true;
        } catch (error) {
            console.error('Microphone permission denied:', error);
            if (error.name === 'NotAllowedError') {
                this.showToast('Microphone access is required. Please grant permission and refresh the page.', 'error');
            } else if (error.name === 'NotFoundError') {
                this.showToast('No microphone found. Please connect a microphone and refresh.', 'error');
            } else {
                this.showToast('Microphone error: ' + error.message, 'error');
            }
            return false;
        }
    }

    // ==================== TOKEN MANAGEMENT ====================

    setupTokenRefresh() {
        if (this.tokenRefreshInterval) {
            clearInterval(this.tokenRefreshInterval);
        }

        this.tokenRefreshInterval = setInterval(async () => {
            console.log('Refreshing access token...');
            const success = await this.refreshToken();
            if (success && this.device && this.currentToken) {
                try {
                    this.device.updateToken(this.currentToken);
                    console.log('Token refreshed successfully');
                } catch (error) {
                    console.error('Failed to update token:', error);
                    await this.reinitialize();
                }
            }
        }, 3000000); // 50 minutes
    }

    async refreshToken() {
        try {
            const identityName = this.identity || `browser_${Date.now()}`;
            const response = await fetch('/token', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ identity: identityName })
            });

            const data = await response.json();

            if (!data.success) {
                throw new Error(data.error || 'Failed to refresh token');
            }

            this.currentToken = data.token;
            if (!this.identity) {
                this.identity = data.identity;
            }
            return true;

        } catch (error) {
            console.error('Token refresh error:', error);
            return false;
        }
    }

    async getAccessToken() {
        try {
            console.log('Requesting access token...');

            // Check microphone permission first
            const hasMicPermission = await this.checkMicrophonePermission();
            if (!hasMicPermission) {
                this.showToast('Cannot proceed without microphone access', 'error');
                this.updateStatus('Microphone Required', 'error');
                return;
            }

            // Clean up existing device if any
            await this.cleanupDevice();

            const response = await fetch('/token', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ identity: `browser_${Date.now()}_${Math.random().toString(36).substr(2, 6)}` })
            });

            if (!response.ok) {
                throw new Error(`HTTP ${response.status}: ${response.statusText}`);
            }

            const data = await response.json();

            if (!data.success) {
                throw new Error(data.error || 'Failed to get token');
            }

            console.log('Token received successfully');
            this.identity = data.identity;
            this.currentToken = data.token;

            await this.setupDevice(data.token);

        } catch (error) {
            console.error('Token error:', error);
            this.showToast('Failed to initialize: ' + error.message, 'error');
            this.updateStatus('Connection Failed', 'error');
            this.updateUI(false);

            if (this.registrationRetryCount < this.maxRetries) {
                this.registrationRetryCount++;
                const delay = 5000 * this.registrationRetryCount;
                console.log(`Retrying initialization in ${delay / 1000} seconds...`);
                setTimeout(() => this.getAccessToken(), delay);
            }
        }
    }

    // ==================== DEVICE SETUP ====================

    async cleanupDevice() {
        if (this.device) {
            try {
                console.log('Cleaning up existing device...');
                if (this.currentCall) {
                    try {
                        this.currentCall.disconnect();
                    } catch (e) { }
                    this.currentCall = null;
                }
                this.device.destroy();
                console.log('Device destroyed successfully');
            } catch (error) {
                console.error('Error destroying device:', error);
            }
            this.device = null;
        }

        this.isInitialized = false;
        this.isMuted = false;
        this.endCallTimer();
    }

    async setupDevice(token) {
        try {
            // Double-check Twilio is defined
            if (typeof Twilio === 'undefined') {
                throw new Error('Twilio SDK not loaded. Please refresh the page.');
            }

            if (!Twilio.Device) {
                throw new Error('Twilio.Device not available. SDK may be corrupted.');
            }

            console.log('Setting up Twilio Device...');
            await this.cleanupDevice();

            // Create new device with debug logging
            this.device = new Twilio.Device(token, {
                logLevel: 1,
                codecPreferences: ['opus', 'pcmu'],
                dscp: true,
                edge: 'roaming',
                allowIncomingWhileBusy: true,
                appName: 'BrowserPhone',
                appVersion: '2.0.0',
                closeProtection: true,
                enableIceRestart: true
            });

            this.setupDeviceEvents();

            // Add timeout for registration
            const registrationPromise = this.device.register();
            const timeoutPromise = new Promise((_, reject) => {
                setTimeout(() => reject(new Error('Registration timeout (15 seconds)')), 15000);
            });

            await Promise.race([registrationPromise, timeoutPromise]);

            this.registrationRetryCount = 0;
            console.log('Device setup completed successfully');

        } catch (error) {
            console.error('Device setup error:', error);
            this.showToast('Device setup failed: ' + error.message, 'error');

            if (this.registrationRetryCount < this.maxRetries) {
                this.registrationRetryCount++;
                const delay = 3000 * this.registrationRetryCount;
                console.log(`Retrying setup in ${delay / 1000} seconds...`);
                setTimeout(() => this.getAccessToken(), delay);
            }
        }
    }

    setupDeviceEvents() {
        if (!this.device) return;

        this.device.on('registered', () => {
            console.log('✅ Device registered successfully');
            this.isInitialized = true;
            this.updateStatus('Ready to Call', 'ready');
            this.showToast('Phone ready! You can now make and receive calls', 'success');
            this.updateUI(true);

            const clientIdSpan = document.getElementById('clientId');
            if (clientIdSpan) {
                clientIdSpan.textContent = this.identity;
            }
        });

        this.device.on('unregistered', () => {
            console.log('⚠️ Device unregistered');
            this.isInitialized = false;
            this.updateStatus('Offline - Reconnecting...', 'error');
            this.updateUI(false);

            setTimeout(() => {
                if (this.device && !this.isInitialized) {
                    console.log('Attempting to re-register...');
                    this.device.register().catch(e => console.error('Re-registration failed:', e));
                }
            }, 5000);
        });

        this.device.on('incoming', (call) => {
            console.log('📞 Incoming call from:', call.parameters.From);
            this.handleIncomingCall(call);
        });

        this.device.on('connect', (call) => {
            console.log('🔗 Call connected');
            this.currentCall = call;
            this.setupCallEvents(call);
            this.updateStatus('Connected', 'connected');
            this.startCallTimer();
            this.updateUI(true, true);
            this.showToast('Call connected', 'success');
        });

        this.device.on('disconnect', () => {
            console.log('🔌 Call disconnected');
            this.endCallTimer();
            this.currentCall = null;
            this.isMuted = false;
            this.updateStatus('Ready to Call', 'ready');
            this.updateUI(true, false);

            const muteBtn = document.getElementById('muteBtn');
            if (muteBtn) {
                muteBtn.classList.remove('active');
                muteBtn.innerHTML = '🎤 Mute';
            }

            if (this.callStartTime && this.lastDialedNumber) {
                const duration = Math.floor((Date.now() - this.callStartTime) / 1000);
                const minutes = Math.floor(duration / 60);
                const seconds = duration % 60;
                this.showToast(`Call ended - Duration: ${minutes}:${seconds.toString().padStart(2, '0')}`, 'info');
                this.addToCallHistory(this.lastDialedNumber, duration);
                this.callStartTime = null;
                this.lastDialedNumber = null;
            }
        });

        this.device.on('error', (error) => {
            console.error('❌ Device error:', error);
            let errorMessage = 'Phone error occurred';

            if (error.code === 31205) {
                errorMessage = 'Invalid or expired token. Refreshing...';
                this.refreshToken();
            } else if (error.code === 31402) {
                errorMessage = 'Microphone access denied or not available';
            } else if (error.code === 31005) {
                errorMessage = 'Network connection issue. Check your internet.';
            } else {
                errorMessage = error.message || 'Unknown device error';
            }

            this.showToast(errorMessage, 'error');
            this.updateStatus('Error: ' + errorMessage, 'error');
        });

        this.device.on('cancel', () => {
            console.log('❌ Call cancelled');
            this.showToast('Call cancelled', 'info');
            this.updateStatus('Ready', 'ready');
        });
    }

    setupCallEvents(call) {
        if (!call) return;

        call.on('accept', () => {
            console.log('Call accepted');
        });

        call.on('disconnect', () => {
            console.log('Call disconnected');
            if (this.currentCall === call) {
                this.currentCall = null;
            }
        });

        call.on('cancel', () => {
            console.log('Call cancelled');
            this.showToast('Call cancelled', 'info');
        });

        call.on('reject', () => {
            console.log('Call rejected');
            this.showToast('Call rejected', 'info');
        });
    }

    // ==================== CALL HANDLING ====================

    async handleIncomingCall(call) {
        this.currentCall = call;
        const callerId = call.parameters.From || 'Unknown';

        console.log('Handling incoming call from:', callerId);

        this.playRingtone();
        this.showIncomingModal(callerId);
        this.updateStatus('Incoming Call...', 'ringing');

        if (navigator.vibrate) {
            navigator.vibrate([200, 100, 200, 100, 200]);
        }

        const acceptHandler = async () => {
            console.log('User accepted call');
            await this.acceptCall(call);
            this.hideIncomingModal();
            this.stopRingtone();
        };

        const rejectHandler = () => {
            console.log('User rejected call');
            this.rejectCall(call);
            this.hideIncomingModal();
            this.stopRingtone();
        };

        const acceptBtn = document.getElementById('acceptCallBtn');
        const rejectBtn = document.getElementById('rejectCallBtn');

        if (acceptBtn && rejectBtn) {
            const newAcceptBtn = acceptBtn.cloneNode(true);
            const newRejectBtn = rejectBtn.cloneNode(true);
            acceptBtn.parentNode.replaceChild(newAcceptBtn, acceptBtn);
            rejectBtn.parentNode.replaceChild(newRejectBtn, rejectBtn);

            newAcceptBtn.onclick = acceptHandler;
            newRejectBtn.onclick = rejectHandler;
        }

        setTimeout(() => {
            if (call && call.status() === 'pending') {
                console.log('Auto-rejecting call after timeout');
                this.rejectCall(call);
                this.hideIncomingModal();
                this.stopRingtone();
                this.showToast('Missed call from ' + callerId, 'info');
            }
        }, 30000);
    }

    async acceptCall(call) {
        try {
            await call.accept();
            this.setupCallEvents(call);
            this.updateStatus('Connected', 'connected');
            this.startCallTimer();
            this.updateUI(true, true);
            this.callStartTime = Date.now();
        } catch (error) {
            console.error('Accept call error:', error);
            this.showToast('Failed to accept call: ' + error.message, 'error');
        }
    }

    rejectCall(call) {
        try {
            call.reject();
            this.currentCall = null;
            this.updateStatus('Ready', 'ready');
        } catch (error) {
            console.error('Reject call error:', error);
        }
    }

    async makeCall() {
        if (!this.isInitialized) {
            this.showToast('Phone not ready. Please wait.', 'error');
            return;
        }

        const phoneNumber = document.getElementById('phoneNumber').value.trim();

        if (!phoneNumber) {
            this.showToast('Please enter a phone number', 'warning');
            return;
        }

        const e164Regex = /^\+[1-9]\d{6,14}$/;
        if (!e164Regex.test(phoneNumber)) {
            this.showToast('Invalid format. Use + followed by country code (e.g., +1234567890)', 'error');
            return;
        }

        this.lastDialedNumber = phoneNumber;

        try {
            console.log('Making call to:', phoneNumber);
            this.updateStatus('Calling...', 'calling');

            const call = await this.device.connect({ params: { To: phoneNumber } });
            this.currentCall = call;
            this.setupCallEvents(call);
            this.updateUI(true, true);
            this.callStartTime = Date.now();
            this.showToast(`Calling ${phoneNumber}...`, 'info');

        } catch (error) {
            console.error('Call error:', error);
            this.showToast('Failed to make call: ' + error.message, 'error');
            this.updateStatus('Ready', 'ready');
            this.updateUI(true, false);
        }
    }

    hangUp() {
        if (this.currentCall) {
            console.log('Hanging up call');
            this.currentCall.disconnect();
            this.currentCall = null;
            this.isMuted = false;
            this.updateStatus('Ready', 'ready');
            this.showToast('Call ended', 'info');
        }
    }

    // ==================== DTMF / MUTE / TIMER ====================

    toggleMute() {
        if (!this.currentCall) {
            this.showToast('No active call to mute', 'warning');
            return;
        }

        this.isMuted = !this.isMuted;
        this.currentCall.mute(this.isMuted);

        const muteBtn = document.getElementById('muteBtn');
        if (this.isMuted) {
            muteBtn.classList.add('active');
            muteBtn.innerHTML = '🔇 Unmute';
            this.showToast('Microphone muted', 'info');
        } else {
            muteBtn.classList.remove('active');
            muteBtn.innerHTML = '🎤 Mute';
            this.showToast('Microphone unmuted', 'info');
        }
    }

    sendDTMF(digit) {
        if (this.currentCall && this.currentCall.status() === 'open') {
            this.currentCall.sendDigits(digit);
            this.showToast(`Sent: ${digit}`, 'info');

            const btn = document.getElementById(`dtmf-${digit}`);
            if (btn) {
                btn.style.transform = 'scale(0.95)';
                setTimeout(() => {
                    btn.style.transform = 'scale(1)';
                }, 150);
            }
        } else {
            this.showToast('No active call', 'warning');
        }
    }

    async sendCustomDTMF() {
        if (!this.currentCall || this.currentCall.status() !== 'open') {
            this.showToast('No active call', 'warning');
            return;
        }

        const digits = prompt('Enter DTMF digits (0-9, *, #):', '');
        if (digits && digits.length > 0) {
            this.currentCall.sendDigits(digits);
            this.showToast(`Sent: ${digits}`, 'info');
        }
    }

    startCallTimer() {
        if (this.callTimer) clearInterval(this.callTimer);

        let seconds = 0;
        this.callTimer = setInterval(() => {
            seconds++;
            const mins = Math.floor(seconds / 60);
            const secs = seconds % 60;
            const timerEl = document.getElementById('callTimer');
            if (timerEl) {
                timerEl.textContent = `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
            }
        }, 1000);
    }

    endCallTimer() {
        if (this.callTimer) {
            clearInterval(this.callTimer);
            this.callTimer = null;
        }
        const timerEl = document.getElementById('callTimer');
        if (timerEl) {
            timerEl.textContent = '00:00';
        }
    }

    // ==================== RINGTONE ====================

    playRingtone() {
        this.stopRingtone();

        try {
            const AudioContextClass = window.AudioContext || window.webkitAudioContext;
            const audioContext = new AudioContextClass();

            if (audioContext.state === 'suspended') {
                audioContext.resume();
            }

            const oscillator = audioContext.createOscillator();
            const gainNode = audioContext.createGain();

            oscillator.connect(gainNode);
            gainNode.connect(audioContext.destination);

            oscillator.frequency.value = 440;
            gainNode.gain.value = 0.2;

            oscillator.start();

            let isOn = true;
            const patternInterval = setInterval(() => {
                if (!this.currentRingtone) {
                    clearInterval(patternInterval);
                    return;
                }
                isOn = !isOn;
                gainNode.gain.value = isOn ? 0.2 : 0;
            }, 1000);

            this.currentRingtone = {
                oscillator,
                gainNode,
                audioContext,
                patternInterval,
                stop: () => {
                    clearInterval(patternInterval);
                    try {
                        oscillator.stop();
                        audioContext.close();
                    } catch (e) { }
                }
            };
        } catch (error) {
            console.error('Ringtone error:', error);
        }
    }

    stopRingtone() {
        if (this.currentRingtone) {
            try {
                this.currentRingtone.stop();
            } catch (e) { }
            this.currentRingtone = null;
        }
    }

    // ==================== UI HELPERS ====================

    showIncomingModal(callerId) {
        const modal = document.getElementById('incomingModal');
        const callerIdSpan = document.getElementById('incomingCallerId');
        if (modal && callerIdSpan) {
            callerIdSpan.textContent = callerId;
            modal.style.display = 'flex';
        }
    }

    hideIncomingModal() {
        const modal = document.getElementById('incomingModal');
        if (modal) {
            modal.style.display = 'none';
        }
    }

    showToast(message, type = 'info') {
        const toast = document.getElementById('toast');
        if (!toast) return;

        toast.textContent = message;
        toast.className = `toast ${type}`;
        toast.style.display = 'block';

        if (this.toastTimeout) clearTimeout(this.toastTimeout);

        this.toastTimeout = setTimeout(() => {
            toast.style.display = 'none';
        }, 3000);
    }

    addToCallHistory(number, duration) {
        const historyList = document.getElementById('callHistory');
        if (!historyList) return;

        if (historyList.children.length === 1 &&
            historyList.children[0].textContent.includes('No calls yet')) {
            historyList.innerHTML = '';
        }

        const item = document.createElement('li');
        item.className = 'history-item';
        const minutes = Math.floor(duration / 60);
        const seconds = duration % 60;
        const timestamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

        item.innerHTML = `
            <strong>${number}</strong>
            <span>${minutes}:${seconds.toString().padStart(2, '0')}</span>
            <small>${timestamp}</small>
        `;

        historyList.insertBefore(item, historyList.firstChild);

        while (historyList.children.length > 20) {
            historyList.removeChild(historyList.lastChild);
        }
    }

    updateStatus(message, state) {
        const statusEl = document.getElementById('callStatus');
        if (statusEl) {
            statusEl.textContent = message;
            statusEl.className = `status ${state}`;
        }
    }

    updateUI(initialized, inCall = false) {
        const callBtn = document.getElementById('callBtn');
        const hangupBtn = document.getElementById('hangupBtn');
        const muteBtn = document.getElementById('muteBtn');
        const dtmfBtns = document.querySelectorAll('.dtmf-btn');
        const customDtmfBtn = document.getElementById('dtmf-custom');
        const phoneInput = document.getElementById('phoneNumber');

        if (initialized && !inCall) {
            if (callBtn) callBtn.disabled = false;
            if (hangupBtn) hangupBtn.disabled = true;
            if (muteBtn) muteBtn.disabled = true;
            if (phoneInput) phoneInput.disabled = false;
            dtmfBtns.forEach(btn => btn.disabled = true);
            if (customDtmfBtn) customDtmfBtn.disabled = true;
        } else if (initialized && inCall) {
            if (callBtn) callBtn.disabled = true;
            if (hangupBtn) hangupBtn.disabled = false;
            if (muteBtn) muteBtn.disabled = false;
            if (phoneInput) phoneInput.disabled = true;
            dtmfBtns.forEach(btn => btn.disabled = false);
            if (customDtmfBtn) customDtmfBtn.disabled = false;
        } else {
            if (callBtn) callBtn.disabled = true;
            if (hangupBtn) hangupBtn.disabled = true;
            if (muteBtn) muteBtn.disabled = true;
            if (phoneInput) phoneInput.disabled = true;
            dtmfBtns.forEach(btn => btn.disabled = true);
            if (customDtmfBtn) customDtmfBtn.disabled = true;
        }
    }

    async reinitialize() {
        console.log('Reinitializing phone...');
        await this.cleanupDevice();
        await this.getAccessToken();
    }

    handlePageVisibility() {
        if (!document.hidden && !this.isInitialized && this.device) {
            console.log('Page visible - reconnecting...');
            this.device.register().catch(e => console.error('Reconnect failed:', e));
        }
    }

    handleBeforeUnload() {
        if (this.currentCall) {
            return 'You have an active call. Are you sure you want to leave?';
        }
        this.cleanup();
    }

    cleanup() {
        if (this.tokenRefreshInterval) {
            clearInterval(this.tokenRefreshInterval);
            this.tokenRefreshInterval = null;
        }

        if (this.callTimer) {
            clearInterval(this.callTimer);
            this.callTimer = null;
        }

        this.stopRingtone();

        if (this.device) {
            try {
                this.device.destroy();
            } catch (e) { }
            this.device = null;
        }

        if (this.currentCall) {
            try {
                this.currentCall.disconnect();
            } catch (e) { }
            this.currentCall = null;
        }

        document.removeEventListener('visibilitychange', this.handlePageVisibility);
        window.removeEventListener('beforeunload', this.handleBeforeUnload);
    }

    // ==================== EVENT LISTENERS ====================

    setupEventListeners() {
        const callBtn = document.getElementById('callBtn');
        const hangupBtn = document.getElementById('hangupBtn');
        const muteBtn = document.getElementById('muteBtn');
        const phoneInput = document.getElementById('phoneNumber');

        if (callBtn) callBtn.onclick = () => this.makeCall();
        if (hangupBtn) hangupBtn.onclick = () => this.hangUp();
        if (muteBtn) muteBtn.onclick = () => this.toggleMute();

        const digits = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '0', '#'];
        digits.forEach(digit => {
            const btn = document.getElementById(`dtmf-${digit}`);
            if (btn) {
                btn.onclick = () => this.sendDTMF(digit);
            }
        });

        const customBtn = document.getElementById('dtmf-custom');
        if (customBtn) {
            customBtn.onclick = () => this.sendCustomDTMF();
        }

        if (phoneInput) {
            phoneInput.onkeypress = (e) => {
                if (e.key === 'Enter') this.makeCall();
            };
        }
    }
}

// ==================== INITIALIZE APP ====================
// Don't initialize immediately - let waitForTwilio handle it
console.log('App script loaded, waiting for Twilio SDK...');