// ==========================================
// CONFIGURATION
// ==========================================
// Replace with your keys. 
// Do not expose these in a public repository!
const GEMINI_API_KEY = 'AIzaSyAi29RnUyHOr4ZBlrlRf7R38mWJRrKa_mE'; // The key you provided

// You will need to provide these later for Supabase Auth/DB to work
const SUPABASE_URL = 'YOUR_SUPABASE_URL';
const SUPABASE_ANON_KEY = 'YOUR_SUPABASE_ANON_KEY';

// ==========================================
// APPLICATION LOGIC
// ==========================================
class PhishGuardApp {
    constructor() {
        this.currentUser = null;
        this.currentView = 'home';
        this.scanType = 'url'; // 'url' or 'text'
        this.supabase = null;
        
        // Try initialize Supabase
        if(SUPABASE_URL !== 'YOUR_SUPABASE_URL' && SUPABASE_ANON_KEY !== 'YOUR_SUPABASE_ANON_KEY') {
            try {
                this.supabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
            } catch (e) {
                console.error("Supabase init failed", e);
            }
        }

        this.init();
    }

    async init() {
        // Setup Event Listeners for Mobile Menu
        document.getElementById('mobileMenuBtn')?.addEventListener('click', () => {
            const menu = document.getElementById('mobileMenu');
            menu.classList.toggle('hidden');
        });

        // Check Auth Session
        if (this.supabase) {
            const { data: { session } } = await this.supabase.auth.getSession();
            if (session) {
                this.currentUser = session.user;
            }
            // Listen for auth changes
            this.supabase.auth.onAuthStateChange((event, session) => {
                this.currentUser = session?.user || null;
                this.updateAuthUI();
            });
        }
        
        this.updateAuthUI();

        // Handle URL Hash routing
        window.addEventListener('hashchange', () => this.handleRouting());
        this.handleRouting();
    }

    // --- NAVIGATION ---
    handleRouting() {
        const hash = window.location.hash.replace('#', '') || 'home';
        const validRoutes = ['home', 'dashboard', 'history'];
        if(validRoutes.includes(hash)) {
            this.navigateTo(hash, false);
        } else {
            this.navigateTo('home', false);
        }
    }

    navigateTo(viewId, updateHash = true) {
        // Hide all views
        document.querySelectorAll('.view-section').forEach(el => {
            el.classList.add('hidden');
            el.classList.remove('flex'); // for home view
        });

        // Show target view
        const target = document.getElementById(`view-${viewId}`);
        if (target) {
            target.classList.remove('hidden');
            if (viewId === 'home') target.classList.add('flex');
            this.currentView = viewId;
        }

        // Close mobile menu if open
        document.getElementById('mobileMenu')?.classList.add('hidden');

        // Update URL hash
        if (updateHash) {
            window.location.hash = viewId;
        }

        // Handle History View Auth
        if (viewId === 'history') {
            if (!this.currentUser) {
                document.getElementById('historyAuthRequired').classList.remove('hidden');
                document.getElementById('historyContent').classList.add('hidden');
            } else {
                document.getElementById('historyAuthRequired').classList.add('hidden');
                this.fetchHistory();
            }
        }
    }

    // --- SCAN LOGIC ---
    switchScanType(type) {
        this.scanType = type;
        const input = document.getElementById('scanInput');
        const icon = document.getElementById('inputIcon');
        
        if (type === 'url') {
            document.getElementById('tabUrl').classList.add('bg-white/10', 'text-white');
            document.getElementById('tabUrl').classList.remove('text-gray-400');
            document.getElementById('tabText').classList.add('text-gray-400');
            document.getElementById('tabText').classList.remove('bg-white/10', 'text-white');
            
            input.placeholder = "https://example.com/login...";
            icon.innerHTML = '<i class="fa-solid fa-link"></i>';
        } else {
            document.getElementById('tabText').classList.add('bg-white/10', 'text-white');
            document.getElementById('tabText').classList.remove('text-gray-400');
            document.getElementById('tabUrl').classList.add('text-gray-400');
            document.getElementById('tabUrl').classList.remove('bg-white/10', 'text-white');
            
            input.placeholder = "Paste suspicious email content or text message here...";
            icon.innerHTML = '<i class="fa-solid fa-file-lines"></i>';
        }
    }

    async startScan() {
        const inputStr = document.getElementById('scanInput').value.trim();
        if (!inputStr) {
            this.showToast('Please enter content to scan', 'error');
            return;
        }

        // Setup UI for scanning
        document.getElementById('resultCard').classList.add('hidden');
        document.getElementById('loadingState').classList.remove('hidden');
        document.getElementById('loadingState').classList.add('flex');
        document.getElementById('scanBtn').disabled = true;
        
        const laser = document.getElementById('scannerLaser');
        laser.classList.remove('hidden');
        laser.classList.add('animate-scan-laser');

        try {
            // Call Gemini API
            const result = await this.analyzeWithGemini(inputStr, this.scanType);
            
            // Show result
            this.renderResult(result, inputStr);
            
            // Save to DB if logged in
            if (this.currentUser && this.supabase) {
                this.saveScan(inputStr, this.scanType, result);
            } else {
                document.getElementById('authPromoDashboard').classList.remove('hidden');
            }
            
        } catch (error) {
            console.error(error);
            this.showToast(error.message || 'Error occurred during scan', 'error');
        } finally {
            document.getElementById('loadingState').classList.add('hidden');
            document.getElementById('loadingState').classList.remove('flex');
            document.getElementById('scanBtn').disabled = false;
            laser.classList.add('hidden');
            laser.classList.remove('animate-scan-laser');
        }
    }

    async analyzeWithGemini(content, type) {
        if (!GEMINI_API_KEY || GEMINI_API_KEY.includes('YOUR_KEY')) {
            throw new Error("Gemini API Key missing. Please configure script.js");
        }

        const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${GEMINI_API_KEY}`;
        
        const sysInstruction = `You are a cybersecurity expert analyzing content for phishing and scams. 
Respond ONLY with a valid JSON object matching this exact schema:
{
  "risk_score": <number 0-100>,
  "threat_level": "<one of: Safe, Suspicious, Dangerous>",
  "reasons": ["short reason 1", "short reason 2", "short reason 3"]
}
Do not include markdown or backticks in the response. Just the JSON object.`;

        const userPrompt = `Analyze this ${type === 'url' ? 'URL' : 'email/message'} for phishing indicators:\n\n${content}`;

        const requestBody = {
            contents: [
                { role: "user", parts: [{ text: sysInstruction + "\n\n" + userPrompt }] }
            ],
            generationConfig: {
                temperature: 0.1,
                response_mime_type: "application/json"
            }
        };

        const response = await fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(requestBody)
        });

        if (!response.ok) {
            throw new Error(`API Error: ${response.status}`);
        }

        const data = await response.json();
        
        try {
            const rawText = data.candidates[0].content.parts[0].text;
            // Clean up if it returned markdown json blocks by accident
            const cleanText = rawText.replace(/```json/g, '').replace(/```/g, '').trim();
            const resultObj = JSON.parse(cleanText);
            
            // Basic validation
            if (typeof resultObj.risk_score !== 'number') throw new Error("Invalid score");
            return resultObj;
            
        } catch (e) {
            console.error("Parse error:", e, data);
            throw new Error("Failed to parse AI response. Try again.");
        }
    }

    renderResult(result, inputStr) {
        // Show Card
        const card = document.getElementById('resultCard');
        card.classList.remove('hidden');
        
        // Populate display
        const displayDiv = document.getElementById('scannedContentDisplay');
        displayDiv.textContent = inputStr.length > 150 ? inputStr.substring(0, 150) + '...' : inputStr;
        
        // Update Circle
        const score = Math.max(0, Math.min(100, result.risk_score));
        let colorClass = 'text-neonGreen';
        let strokeClass = 'var(--neon-green)';
        let badgeClass = 'badge-safe';
        
        if (score > 35) {
            colorClass = 'text-neonYellow';
            strokeClass = 'var(--neon-yellow)';
            badgeClass = 'badge-suspicious';
        }
        if (score > 75) {
            colorClass = 'text-neonRed';
            strokeClass = 'var(--neon-red)';
            badgeClass = 'badge-dangerous';
        }

        // Animate Circle
        const circle = document.getElementById('scoreCircle');
        const circumference = 2 * Math.PI * 45; // 283
        const offset = circumference - (score / 100) * circumference;
        
        // Reset circle first
        circle.style.transition = 'none';
        circle.style.strokeDashoffset = circumference;
        circle.style.stroke = strokeClass;
        
        // Trigger reflow
        void circle.offsetWidth;
        
        // Animate
        circle.style.transition = 'stroke-dashoffset 1.5s ease-out';
        circle.style.strokeDashoffset = offset;
        
        // Animate Number
        this.animateNumber('scoreValue', score);
        
        // Update Badge
        const badge = document.getElementById('threatBadge');
        badge.className = `mt-4 px-4 py-1.5 rounded-full text-sm font-bold tracking-wider uppercase border ${badgeClass}`;
        badge.textContent = result.threat_level;
        
        // Border of card
        card.className = `hidden glass-card rounded-2xl p-6 md:p-8 border-l-4 animate-slide-up transition-all duration-500`;
        card.style.borderLeftColor = strokeClass;
        card.style.boxShadow = `0 8px 32px 0 rgba(0,0,0,0.3), inset 2px 0 15px -5px ${strokeClass}`;

        // Reasons
        const reasonsList = document.getElementById('reasonsList');
        reasonsList.innerHTML = '';
        
        if (Array.isArray(result.reasons) && result.reasons.length > 0) {
            result.reasons.forEach(r => {
                const li = document.createElement('li');
                li.className = 'flex items-start gap-3';
                
                let iconColor = 'text-green-500';
                if(score > 35) iconColor = 'text-yellow-500';
                if(score > 75) iconColor = 'text-red-500';
                
                li.innerHTML = `
                    <i class="fa-solid fa-circle-exclamation ${iconColor} mt-1"></i>
                    <span class="text-gray-200">${r}</span>
                `;
                reasonsList.appendChild(li);
            });
        } else {
            reasonsList.innerHTML = '<li class="text-gray-400">No specific reasons provided by model.</li>';
        }

        document.getElementById('scanTimestamp').textContent = new Date().toLocaleString();
    }

    animateNumber(id, end) {
        const obj = document.getElementById(id);
        const duration = 1500;
        const start = 0;
        let startTimestamp = null;
        const step = (timestamp) => {
            if (!startTimestamp) startTimestamp = timestamp;
            const progress = Math.min((timestamp - startTimestamp) / duration, 1);
            obj.innerHTML = Math.floor(progress * (end - start) + start);
            if (progress < 1) {
                window.requestAnimationFrame(step);
            }
        };
        window.requestAnimationFrame(step);
    }

    copyReport() {
        // Find visible report parts
        const score = document.getElementById('scoreValue').textContent;
        const level = document.getElementById('threatBadge').textContent;
        const reasonsElements = document.querySelectorAll('#reasonsList span');
        let reasonsText = '';
        reasonsElements.forEach(el => reasonsText += `- ${el.textContent}\n`);

        const txt = `PhishGuard Report\nScore: ${score}/100\nLevel: ${level}\n\nFindings:\n${reasonsText}`;
        
        navigator.clipboard.writeText(txt).then(() => {
            this.showToast('Report copied to clipboard', 'success');
        });
    }

    // --- SUPABASE DB (HISTORY) ---
    async saveScan(input_text, type, resultObj) {
        if (!this.supabase || !this.currentUser) return;

        try {
            await this.supabase.from('scans').insert([
                {
                    user_id: this.currentUser.id,
                    input_text: input_text,
                    type: type,
                    risk_score: resultObj.risk_score,
                    threat_level: resultObj.threat_level,
                    reasons: resultObj.reasons // passing as array/json
                }
            ]);
        } catch (error) {
            console.error("Failed to save scan", error);
        }
    }

    async fetchHistory() {
        if (!this.supabase || !this.currentUser) return;
        
        document.getElementById('historyLoading').classList.remove('hidden');
        document.getElementById('historyContent').classList.add('hidden');
        document.getElementById('historyEmpty').classList.add('hidden');
        const tbody = document.getElementById('historyTableBody');
        tbody.innerHTML = '';

        try {
            const { data, error } = await this.supabase
                .from('scans')
                .select('*')
                .order('created_at', { ascending: false })
                .limit(50);

            if (error) throw error;

            document.getElementById('historyLoading').classList.add('hidden');

            if (data && data.length > 0) {
                document.getElementById('historyContent').classList.remove('hidden');
                
                data.forEach(scan => {
                    const tr = document.createElement('tr');
                    tr.className = 'hover:bg-white/5 transition-colors group cursor-default';
                    
                    const dateStr = new Date(scan.created_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute:'2-digit' });
                    
                    let badgeClass = 'text-green-400 bg-green-400/10 border-green-500/20';
                    if (scan.risk_score > 35) badgeClass = 'text-yellow-400 bg-yellow-400/10 border-yellow-500/20';
                    if (scan.risk_score > 75) badgeClass = 'text-red-400 bg-red-400/10 border-red-500/20';

                    const icon = scan.type === 'url' ? '<i class="fa-solid fa-link text-gray-500"></i>' : '<i class="fa-solid fa-file-lines text-gray-500"></i>';
                    
                    const contentPrev = scan.input_text.length > 50 ? scan.input_text.substring(0, 50) + '...' : scan.input_text;

                    tr.innerHTML = `
                        <td class="p-4 text-gray-400 text-xs">${dateStr}</td>
                        <td class="p-4">${icon} <span class="uppercase text-xs ml-1 text-gray-500">${scan.type}</span></td>
                        <td class="p-4 font-mono text-xs text-gray-300 break-all">${contentPrev}</td>
                        <td class="p-4"><span class="px-2 py-1 rounded text-[10px] font-bold uppercase border ${badgeClass}">${scan.threat_level}</span></td>
                        <td class="p-4 text-right font-mono font-bold">${scan.risk_score}</td>
                    `;
                    tbody.appendChild(tr);
                });
            } else {
                document.getElementById('historyContent').classList.remove('hidden');
                document.getElementById('historyEmpty').classList.remove('hidden');
                document.querySelector('#historyContent .overflow-x-auto').classList.add('hidden');
            }

        } catch (error) {
            console.error("Fetch history error:", error);
            this.showToast("Failed to load history", "error");
            document.getElementById('historyLoading').classList.add('hidden');
        }
    }


    // --- AUTHENTICATION ---
    updateAuthUI() {
        const loggedIn = !!this.currentUser;
        
        if (loggedIn) {
            document.getElementById('authButtonsOut').classList.add('hidden');
            document.getElementById('authButtonsIn').classList.remove('hidden');
            document.getElementById('mobileAuthOut').classList.add('hidden');
            document.getElementById('mobileAuthIn').classList.remove('hidden');
            
            // Show history buttons in nav
            document.getElementById('navHistoryBtn')?.classList.remove('hidden');
            document.getElementById('mobileNavHistoryBtn')?.classList.remove('hidden');

            // Hide auth promo in dashboard
            document.getElementById('authPromoDashboard')?.classList.add('hidden');
            
            // Update email display
            const email = this.currentUser.email || 'User';
            document.getElementById('navUserEmail').textContent = email;
            document.getElementById('mobileUserEmail').textContent = email;
            
        } else {
            document.getElementById('authButtonsOut').classList.remove('hidden');
            document.getElementById('authButtonsIn').classList.add('hidden');
            document.getElementById('mobileAuthOut').classList.remove('hidden');
            document.getElementById('mobileAuthIn').classList.add('hidden');
            
            // Hide history buttons in nav
            document.getElementById('navHistoryBtn')?.classList.add('hidden');
            document.getElementById('mobileNavHistoryBtn')?.classList.add('hidden');
        }
    }

    showAuthModal(mode) {
        if (!this.supabase) {
            this.showToast('Supabase not configured. Check config logic.', 'error');
            return;
        }

        const modal = document.getElementById('authModal');
        modal.classList.remove('hidden');
        // trigger reflow
        void modal.offsetWidth;
        modal.classList.remove('opacity-0');
        
        document.getElementById('mobileMenu')?.classList.add('hidden');
        
        // Hide messages
        document.getElementById('authErrorMsg').classList.add('hidden');
        document.getElementById('authSuccessMsg').classList.add('hidden');
        
        this.setAuthMode(mode);
    }
    
    closeAuthModal() {
        const modal = document.getElementById('authModal');
        modal.classList.add('opacity-0');
        setTimeout(() => {
            modal.classList.add('hidden');
            document.getElementById('authForm').reset();
        }, 300);
    }

    setAuthMode(mode) {
        this.authMode = mode; // 'login' or 'signup'
        
        const isLogin = mode === 'login';
        document.getElementById('authModalTitle').textContent = isLogin ? 'Welcome Back' : 'Create Account';
        document.getElementById('authModalSubtitle').textContent = isLogin ? 'Log in to sync your scan history' : 'Join to securely save tracking data';
        
        const btnText = document.getElementById('authBtnText');
        const btnIcon = document.getElementById('authBtnIcon');
        btnText.textContent = isLogin ? 'Log In' : 'Sign Up';
        btnIcon.className = isLogin ? 'fa-solid fa-arrow-right-to-bracket' : 'fa-solid fa-user-plus';
        
        document.getElementById('authToggleText').textContent = isLogin ? "Don't have an account?" : "Already have an account?";
        document.getElementById('authToggleBtn').textContent = isLogin ? "Sign Up" : "Log In";
        
        document.getElementById('authSubmitBtn').className = isLogin ? 
            'w-full neon-button-blue py-3 rounded-lg font-bold mt-4 flex items-center justify-center gap-2' : 
            'w-full neon-button-purple py-3 rounded-lg font-bold mt-4 flex items-center justify-center gap-2';
    }

    toggleAuthMode() {
        this.setAuthMode(this.authMode === 'login' ? 'signup' : 'login');
        document.getElementById('authErrorMsg').classList.add('hidden');
    }

    async handleAuthSubmit() {
        const email = document.getElementById('authEmail').value;
        const password = document.getElementById('authPassword').value;
        const submitBtn = document.getElementById('authSubmitBtn');
        const errorMsg = document.getElementById('authErrorMsg');
        const errorText = document.getElementById('authErrorText');
        const successMsg = document.getElementById('authSuccessMsg');
        
        errorMsg.classList.add('hidden');
        successMsg.classList.add('hidden');
        submitBtn.disabled = true;
        submitBtn.style.opacity = '0.5';

        try {
            if (this.authMode === 'signup') {
                const { data, error } = await this.supabase.auth.signUp({
                    email,
                    password,
                });
                if (error) throw error;
                
                successMsg.classList.remove('hidden');
                // Give user time to read message
                setTimeout(() => {
                    this.closeAuthModal();
                }, 2000);
                
            } else {
                const { data, error } = await this.supabase.auth.signInWithPassword({
                    email,
                    password,
                });
                if (error) throw error;
                
                this.showToast('Successfully logged in', 'success');
                this.closeAuthModal();
                
                if(this.currentView === 'history') {
                    this.navigateTo('history'); // reload view
                }
            }
        } catch (error) {
            errorMsg.classList.remove('hidden');
            errorText.textContent = error.message;
        } finally {
            submitBtn.disabled = false;
            submitBtn.style.opacity = '1';
        }
    }

    async logout() {
        if (!this.supabase) return;
        await this.supabase.auth.signOut();
        this.showToast('Logged out successfully', 'success');
        
        if(this.currentView === 'history') {
            this.navigateTo('home');
        }
    }

    // --- UTILS ---
    showToast(message, type = 'info') {
        const container = document.getElementById('toastContainer');
        const toast = document.createElement('div');
        
        let colors = 'bg-gray-800 border-gray-700 text-white';
        let icon = '<i class="fa-solid fa-circle-info text-blue-400"></i>';
        
        if (type === 'success') {
            colors = 'bg-green-900/80 border-green-500/50 text-white';
            icon = '<i class="fa-solid fa-circle-check text-green-400"></i>';
        } else if (type === 'error') {
            colors = 'bg-red-900/80 border-red-500/50 text-white';
            icon = '<i class="fa-solid fa-triangle-exclamation text-red-400"></i>';
        }

        toast.className = `flex items-center gap-3 px-4 py-3 rounded-lg border backdrop-blur-md shadow-lg transform transition-all duration-300 translate-x-full opacity-0 ${colors}`;
        toast.innerHTML = `${icon} <span class="text-sm font-medium">${message}</span>`;
        
        container.appendChild(toast);
        
        // Animate in
        setTimeout(() => {
            toast.classList.remove('translate-x-full', 'opacity-0');
        }, 10);
        
        // Remove after 3s
        setTimeout(() => {
            toast.classList.add('translate-x-full', 'opacity-0');
            setTimeout(() => toast.remove(), 300);
        }, 3000);
    }
}

// Initialize Application
let app;
document.addEventListener('DOMContentLoaded', () => {
    app = new PhishGuardApp();
});
