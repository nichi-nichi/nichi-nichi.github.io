import {
    db, auth, googleProvider, signInWithPopup, signInWithCredential, signOut, onAuthStateChanged, GoogleAuthProvider,
    collection, doc, setDoc, addDoc, getDocs, updateDoc, deleteDoc, query, orderBy, where, getDoc, writeBatch, arrayUnion, arrayRemove, collectionGroup,
    reauthenticateWithPopup, reauthenticateWithCredential, serverTimestamp, getCountFromServer, deleteField
} from './firebase-config.js';

import { CONFIG } from './config.js';

export const DEFAULTS = {
    categories: [
        { id: 'cat_001', name: '外食', icon: 'restaurant', type: '支出', order: 1 },
        { id: 'cat_002', name: '交通', icon: 'directions_bus', type: '支出', order: 2 },
        { id: 'cat_003', name: '日常', icon: 'home', type: '支出', order: 3 },
        { id: 'cat_004', name: '繳費', icon: 'barcode_scanner', type: '支出', order: 4 },
        { id: 'cat_005', name: '學習', icon: 'school', type: '支出', order: 5 },
        { id: 'cat_006', name: '娛樂', icon: 'confirmation_number', type: '支出', order: 6 },
        { id: 'cat_007', name: '購物', icon: 'shopping_cart', type: '支出', order: 7 },
        { id: 'cat_008', name: '其他', icon: 'add_card', type: '支出', order: 8 },
        { id: 'cat_009', name: '獎學金', icon: 'payments', type: '收入', order: 9 },
        { id: 'cat_010', name: '其他', icon: 'add_card', type: '收入', order: 10 }
    ],
    paymentMethods: [
        { id: 'pm_001', name: '刷卡', icon: 'credit_card', order: 1 },
        { id: 'pm_002', name: '現金', icon: 'payments', order: 2 },
        { id: 'pm_003', name: '電支', icon: 'qr_code', order: 3 },
        { id: 'pm_004', name: '轉帳', icon: 'currency_exchange', order: 4 }
    ],
    friends: [],
    config: { user_name: '', fx_rate: 0.21 }
};

// ... (existing helper)



// Helper: Get Current User or throw
const getCurrentUser = () => {
    const user = auth.currentUser;
    if (!user) return null;
    return user;
};

// --- Ledgers (帳本) ---
// Each ledger owns its own transactions and projects under users/{uid}/ledgers/{ledgerId}.
// Account-level settings (config, categories, paymentMethods) stay on the user doc and are shared.
// Friends belong to the ledger document, so each ledger keeps its own list.
const MAIN_LEDGER_ID = 'main';
const ledgerRef = (uid, ledgerId) => doc(db, 'users', uid, 'ledgers', ledgerId);
const txCol = (uid, ledgerId) => collection(db, 'users', uid, 'ledgers', ledgerId, 'transactions');
const projectCol = (uid, ledgerId) => collection(db, 'users', uid, 'ledgers', ledgerId, 'projects');
const LEDGER_NAME_MAX = 20;

// Ledger used by every write; kept in sync with users/{uid}.activeLedgerId by fetchInitialData / setActiveLedger
let activeLedgerId = MAIN_LEDGER_ID;

// AggregateQuerySnapshot.data().count is a function in SDK 10.x and a number in newer versions
const readCount = (snap) => {
    const count = snap.data().count;
    return typeof count === "function" ? count() : count;
};

const cleanLedgerName = (name) => {
    const clean = String(name || '').trim();
    if (!clean) throw new Error('請輸入帳本名稱');
    if (clean.length > LEDGER_NAME_MAX) throw new Error(`帳本名稱請勿超過 ${LEDGER_NAME_MAX} 個字`);
    return clean;
};

export const API = {
    // --- Ledgers ---
    async _ensureLedgers(uid) {
        const snap = await getDocs(query(collection(db, 'users', uid, 'ledgers'), orderBy('createdAt')));
        if (snap.empty) {
            await setDoc(ledgerRef(uid, MAIN_LEDGER_ID), { name: '主帳本', createdAt: serverTimestamp() });
            return [{ id: MAIN_LEDGER_ID, name: '主帳本' }];
        }
        return snap.docs.map(d => ({ id: d.id, name: d.data().name }));
    },

    // Copy records from the pre-ledger backup paths (users/{uid}/transactions, /projects) into the
    // main ledger. Copy only, never delete, and only docs missing from the main ledger are copied.
    // Runs on demand (importLegacyData), never during a normal load.
    async _backfillLegacy(uid, userData, userDocRef, countPromise, loadMainIds, force = false) {
        const copied = { txDocs: [], projDocs: [] };
        const legacyTx = collection(db, 'users', uid, 'transactions');
        const legacyProj = collection(db, 'users', uid, 'projects');

        const [txCountSnap, projCountSnap] = await countPromise;
        const txCount = readCount(txCountSnap);
        const projCount = readCount(projCountSnap);

        // legacyTxSeen / legacyProjSeen: counts at the last successful copy.
        const needTx = txCount > 0 && (force || txCount !== userData.legacyTxSeen);
        const needProj = projCount > 0 && (force || projCount !== userData.legacyProjSeen);
        const legacyArray = userData.projects || [];
        if (!needTx && !needProj && legacyArray.length === 0) return copied;

        const { mainTxIds, mainProjectIds } = await loadMainIds();

        if (needTx) {
            const snap = await getDocs(legacyTx);
            const missing = snap.docs.filter(d => !mainTxIds.has(d.id));
            for (let i = 0; i < missing.length; i += 450) {
                const batch = writeBatch(db);
                missing.slice(i, i + 450).forEach(d => batch.set(doc(txCol(uid, MAIN_LEDGER_ID), d.id), d.data()));
                await batch.commit();
            }
            copied.txDocs = missing.map(d => ({ id: d.id, ...d.data() }));
            await updateDoc(userDocRef, { legacyTxSeen: txCount });
            console.log(`[API] Copied ${missing.length} legacy transactions into main ledger`);
        }

        if (needProj) {
            const snap = await getDocs(legacyProj);
            const missing = snap.docs.filter(d => !mainProjectIds.has(d.id));
            if (missing.length) {
                const batch = writeBatch(db);
                missing.forEach(d => batch.set(doc(projectCol(uid, MAIN_LEDGER_ID), d.id), d.data()));
                await batch.commit();
            }
            copied.projDocs = missing.map(d => ({ id: d.id, ...d.data() }));
            await updateDoc(userDocRef, { legacyProjSeen: projCount });
        }

        // Oldest layout: projects stored as an array on the user doc
        if (legacyArray.length > 0) {
            const batch = writeBatch(db);
            const newlyCopied = [];
            legacyArray.forEach(p => {
                if (p && p.id && !mainProjectIds.has(p.id) && !copied.projDocs.some(x => x.id === p.id)) {
                    batch.set(doc(projectCol(uid, MAIN_LEDGER_ID), p.id), { ...p, collaborators: p.collaborators || [] });
                    newlyCopied.push({ ...p, id: p.id });
                }
            });
            batch.update(userDocRef, { projects: deleteField() });
            await batch.commit();
            copied.projDocs.push(...newlyCopied);
        }

        return copied;
    },

    // Manual trigger (設定 → 帳本 → 匯入舊資料): re-copies whatever the main ledger is missing
    // from the pre-ledger paths and reports the outcome instead of failing quietly.
    async importLegacyData() {
        const user = auth.currentUser;
        if (!user) throw new Error("Not logged in");
        const uid = user.uid;
        const userDocRef = doc(db, 'users', uid);
        await this._ensureLedgers(uid);

        const [userSnap, mainTx, mainProj, txCountSnap, projCountSnap] = await Promise.all([
            getDoc(userDocRef),
            getDocs(txCol(uid, MAIN_LEDGER_ID)),
            getDocs(projectCol(uid, MAIN_LEDGER_ID)),
            getCountFromServer(collection(db, 'users', uid, 'transactions')),
            getCountFromServer(collection(db, 'users', uid, 'projects'))
        ]);
        const mainIds = {
            mainTxIds: new Set(mainTx.docs.map(d => d.id)),
            mainProjectIds: new Set(mainProj.docs.map(d => d.id))
        };
        const copied = await this._backfillLegacy(uid, userSnap.data() || {}, userDocRef,
            Promise.resolve([txCountSnap, projCountSnap]), async () => mainIds, true);
        return { tx: copied.txDocs.length, projects: copied.projDocs.length, txTotal: mainTx.docs.length + copied.txDocs.length };
    },

    async createLedger(name) {
        const user = auth.currentUser;
        if (!user) throw new Error("Not logged in");
        const uid = user.uid;
        const clean = cleanLedgerName(name);

        const existing = await getDocs(collection(db, 'users', uid, 'ledgers'));
        if (existing.docs.some(d => d.data().name === clean)) throw new Error('已有同名帳本');

        const ledgerId = 'l_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
        await setDoc(ledgerRef(uid, ledgerId), { name: clean, createdAt: serverTimestamp() });
        await this.setActiveLedger(ledgerId);
        return ledgerId;
    },

    async renameLedger(ledgerId, name) {
        const user = auth.currentUser;
        if (!user) throw new Error("Not logged in");
        const uid = user.uid;
        const clean = cleanLedgerName(name);

        const existing = await getDocs(collection(db, 'users', uid, 'ledgers'));
        if (existing.docs.some(d => d.id !== ledgerId && d.data().name === clean)) throw new Error('已有同名帳本');
        await updateDoc(ledgerRef(uid, ledgerId), { name: clean });
        return true;
    },

    async setActiveLedger(ledgerId) {
        const user = auth.currentUser;
        if (!user) throw new Error("Not logged in");
        await updateDoc(doc(db, 'users', user.uid), { activeLedgerId: ledgerId });
        activeLedgerId = ledgerId;
        return true;
    },

    // Only an empty, non-active ledger can be deleted; the main ledger is permanent.
    async deleteLedger(ledgerId) {
        const user = auth.currentUser;
        if (!user) throw new Error("Not logged in");
        const uid = user.uid;
        if (ledgerId === MAIN_LEDGER_ID) throw new Error('最初的帳本不能刪除');
        if (ledgerId === activeLedgerId) throw new Error('使用中的帳本不能刪除，請先切換到其他帳本');

        const [txCount, projCount] = await Promise.all([
            getCountFromServer(txCol(uid, ledgerId)),
            getCountFromServer(projectCol(uid, ledgerId))
        ]);
        if (readCount(txCount) > 0 || readCount(projCount) > 0) {
            throw new Error('此帳本尚有紀錄或旅行計畫，無法刪除');
        }
        await deleteDoc(ledgerRef(uid, ledgerId));
        return true;
    },

    async _getLedgerIds(uid) {
        const snap = await getDocs(collection(db, 'users', uid, 'ledgers'));
        return snap.docs.map(d => d.id);
    },

    // 建立帳本文件但不切換過去（createLedger 會切換）
    async _createLedgerDoc(uid, name) {
        const clean = cleanLedgerName(name);
        const existing = await getDocs(collection(db, 'users', uid, 'ledgers'));
        if (existing.docs.some(d => d.data().name === clean)) throw new Error('已有同名帳本');

        const ledgerId = 'l_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
        await setDoc(ledgerRef(uid, ledgerId), { name: clean, createdAt: serverTimestamp(), friends: [] });
        return { id: ledgerId, name: clean };
    },

    // 設定 → 帳本 → 搬移日期區間，第一步：把使用中帳本某段日期的紀錄「複製」到另一本（或新）帳本。
    // 只複製不刪除；來源要等複製成功、使用者確認後，才由 deleteTransactionsRange 另外刪除。
    // 紀錄與旅行計畫都沿用原編號；目標已有同編號的紀錄就跳過，所以重複執行不會覆蓋也不會多出一份。
    async copyTransactionsRange({ start, end, targetLedgerId = '', newLedgerName = '' } = {}) {
        const user = auth.currentUser;
        if (!user) throw new Error("Not logged in");
        const uid = user.uid;
        const sourceId = activeLedgerId;
        if (!start || !end) throw new Error('請設定完整的日期區間');
        if (start > end) throw new Error('起始日期不能晚於結束日期');
        if (targetLedgerId === sourceId) throw new Error('不能選擇使用中的帳本，請先切換到要搬出的帳本');

        const day = (v) => String(v || '').slice(0, 10).replace(/\//g, '-');
        const sourceSnap = await getDocs(txCol(uid, sourceId));
        const inRange = sourceSnap.docs.filter(d => {
            const d0 = day(d.data().spendDate);
            return d0 && d0 >= start && d0 <= end;
        });
        if (!inRange.length) throw new Error('這個日期區間沒有紀錄');

        // 到這裡都還沒寫入任何東西
        const target = newLedgerName ? await this._createLedgerDoc(uid, newLedgerName) : { id: targetLedgerId };
        if (!target.id) throw new Error('請選擇目標帳本');
        const targetId = target.id;

        const targetTx = new Map((await getDocs(txCol(uid, targetId))).docs.map(d => [d.id, JSON.stringify(d.data())]));
        const toCopy = inRange.filter(d => !targetTx.has(d.id));
        // 目標已有同編號的紀錄就跳過；內容完全相同代表先前複製過，來源一樣可以刪
        const skippedSame = inRange.filter(d => targetTx.has(d.id) && targetTx.get(d.id) === JSON.stringify(d.data()));
        const skippedOther = inRange.length - toCopy.length - skippedSame.length;

        // 旅行計畫：紀錄掛到的計畫一併帶過去；目標有同編號但內容不同的計畫就停下，不覆蓋
        const projectIds = [...new Set(inRange.map(d => d.data().projectId).filter(Boolean))];
        const targetProjects = new Map((await getDocs(projectCol(uid, targetId))).docs.map(d => [d.id, d.data()]));
        const projectKey = (p) => {
            const n = p && typeof p.name === 'object' ? p.name.name : p.name;
            return JSON.stringify([n || '', p.startDate || '', p.endDate || '']);
        };
        const projectsToCopy = [];
        if (projectIds.length) {
            const sourceProjects = new Map((await getDocs(projectCol(uid, sourceId))).docs.map(d => [d.id, d.data()]));
            for (const pid of projectIds) {
                const src = sourceProjects.get(pid);
                if (!src) continue; // 來源本身就找不到計畫，紀錄照原樣複製
                const dst = targetProjects.get(pid);
                if (dst) {
                    if (projectKey(dst) !== projectKey(src)) {
                        const n = src.name && typeof src.name === 'object' ? src.name.name : src.name;
                        throw new Error(`目標帳本已有一個同編號但內容不同的旅行計畫「${n}」，已停止，沒有寫入任何資料`);
                    }
                    continue;
                }
                projectsToCopy.push({ id: pid, data: src });
            }
        }

        // 朋友：紀錄裡出現到的朋友，加入目標帳本的朋友清單
        const self = uid;
        const tokens = new Set();
        inRange.forEach(d => {
            const t = d.data();
            if (t.payer && t.payer !== self) tokens.add(t.payer);
            String(t.friendName || '').split(', ').map(s => s.trim()).filter(s => s && s !== self && s !== '我').forEach(s => tokens.add(s));
        });
        const sourceFriends = ((await getDoc(ledgerRef(uid, sourceId))).data() || {}).friends || [];
        const targetFriendsSnap = await getDoc(ledgerRef(uid, targetId));
        const targetFriends = Array.isArray(targetFriendsSnap.data()?.friends) ? [...targetFriendsSnap.data().friends] : [];
        const friendKeys = (f) => (typeof f === 'string' ? [f] : [f.id, f.name]).filter(Boolean);
        let friendsAdded = 0;
        sourceFriends.forEach(f => {
            const keys = friendKeys(f);
            const used = keys.some(k => tokens.has(k));
            const present = targetFriends.some(t => friendKeys(t).some(k => keys.includes(k)));
            if (used && !present) {
                targetFriends.push(typeof f === 'string' ? f : { ...f });
                friendsAdded++;
            }
        });

        if (projectsToCopy.length) {
            const batch = writeBatch(db);
            projectsToCopy.forEach(p => batch.set(doc(projectCol(uid, targetId), p.id), p.data));
            await batch.commit();
        }
        for (let i = 0; i < toCopy.length; i += 450) {
            const batch = writeBatch(db);
            toCopy.slice(i, i + 450).forEach(d => batch.set(doc(txCol(uid, targetId), d.id), d.data()));
            await batch.commit();
        }
        if (friendsAdded) await updateDoc(ledgerRef(uid, targetId), { friends: targetFriends });

        console.log(`[API] Copied ${toCopy.length} records from ${sourceId} to ${targetId}`);
        return {
            tx: toCopy.length,
            skipped: skippedSame.length + skippedOther,
            projects: projectsToCopy.length,
            friends: friendsAdded,
            // 來源可刪除的紀錄：這次複製的，加上先前已複製過且內容相同的
            ids: [...toCopy, ...skippedSame].map(d => d.id),
            sourceLedgerId: sourceId,
            targetLedgerId: targetId
        };
    },

    // 搬移日期區間，第二步：刪除來源帳本的這批紀錄（複製成功並確認後才呼叫）
    async deleteTransactionsRange(ids, ledgerId) {
        const user = auth.currentUser;
        if (!user) throw new Error("Not logged in");
        if (!ledgerId) throw new Error("Missing ledger");
        const uid = user.uid;
        const list = [...new Set(ids || [])];

        const chunkSize = 450;
        for (let i = 0; i < list.length; i += chunkSize) {
            const batch = writeBatch(db);
            list.slice(i, i + chunkSize).forEach(id => batch.delete(doc(txCol(uid, ledgerId), id)));
            await batch.commit();
        }
        return list.length;
    },

    // Auth wrappers
    async login() {
        try {
            // Check if running on Capacitor (Native Platform)
            if (window.Capacitor && window.Capacitor.isNativePlatform()) {
                const GoogleAuth = window.Capacitor.Plugins.GoogleAuth;
                if (!GoogleAuth) throw new Error("GoogleAuth plugin not found");

                const user = await GoogleAuth.signIn();
                const credential = GoogleAuthProvider.credential(user.authentication.idToken);
                const result = await signInWithCredential(auth, credential);
                return result.user;
            } else {
                const result = await signInWithPopup(auth, googleProvider);
                return result.user;
            }
        } catch (error) {
            console.error("Login Failed", error);
            throw error;
        }
    },

    async reauthenticate() {
        try {
            const user = auth.currentUser;
            if (!user) throw new Error("No user logged in");

            if (window.Capacitor && window.Capacitor.isNativePlatform()) {
                const GoogleAuth = window.Capacitor.Plugins.GoogleAuth;
                if (!GoogleAuth) throw new Error("GoogleAuth plugin not found");

                const googleUser = await GoogleAuth.signIn();
                const credential = GoogleAuthProvider.credential(googleUser.authentication.idToken);
                const result = await reauthenticateWithCredential(auth.currentUser, credential); // Fixed reauthenticateWithCredential call
                return result.user;
            } else {
                const result = await reauthenticateWithPopup(user, googleProvider);
                return result.user;
            }
        } catch (error) {
            console.error("Re-auth Failed", error);
            throw error;
        }
    },

    async logout() {
        if (window.Capacitor && window.Capacitor.isNativePlatform()) {
            try {
                const GoogleAuth = window.Capacitor.Plugins.GoogleAuth;
                if (GoogleAuth) await GoogleAuth.signOut();
            } catch (e) { console.error("Native Logout Error", e); }
        }
        await signOut(auth);
    },

    onAuthStateChanged(callback) {
        return onAuthStateChanged(auth, callback);
    },

    async requestIncrementalScope() {
        const expectedUser = auth.currentUser;
        if (!expectedUser) throw new Error("請先登入帳號");
        const expectedEmail = expectedUser.email;

        try {
            const provider = new GoogleAuthProvider();
            provider.addScope('https://www.googleapis.com/auth/spreadsheets');
            provider.addScope('https://www.googleapis.com/auth/drive.file');

            // Hint Google to use the account that is already logged in
            provider.setCustomParameters({
                login_hint: expectedEmail
            });

            // Re-authenticate with extra scope
            const result = await signInWithPopup(auth, provider);

            // CRITICAL: Verification
            if (result.user.email !== expectedEmail) {
                throw new Error(`授權帳號錯誤！\n目前的登入帳號為：${expectedEmail}\n您剛才選擇了：${result.user.email}\n請重新授權並選擇正確的帳號。`);
            }

            const credential = GoogleAuthProvider.credentialFromResult(result);
            const token = credential.accessToken;

            if (token) {
                localStorage.setItem('google_access_token_v4', token);
                localStorage.setItem('google_token_expiry', (Date.now() + 3500 * 1000).toString()); // Usually 1 hour
                return token;
            }
            return null;
        } catch (error) {
            console.error("Scope Request Failed", error);
            throw error;
        }
    },

    getGoogleToken() {
        const token = localStorage.getItem('google_access_token_v4');
        const expiry = localStorage.getItem('google_token_expiry');
        if (token && expiry && Date.now() < parseInt(expiry)) {
            return token;
        }
        return null;
    },

    invalidateGoogleToken() {
        localStorage.removeItem('google_access_token_v4');
        localStorage.removeItem('google_token_expiry');
    },

    // Data Access
    async fetchInitialData(options = {}) {
        const user = getCurrentUser();
        // If no user, or in Guest Mode (check app logic), return defaults or handle locally
        // But here we rely on Auth. If not logged in, return empty or defaults.
        if (!user) {
            // Check if Guest? Typically caller should know.
            // Return defaults for guest to start with
            return {
                categories: [],
                friends: [],
                transactions: [],
                projects: [],
                stats: {},
                config: { user_name: 'Guest', fx_rate: DEFAULTS.config.fx_rate }
            };
        }

        const uid = user.uid;

        try {
            // 1. User doc (config, categories, ... shared by all ledgers). Lazy init on first login.
            const userDocRef = doc(db, 'users', uid);
            const [userSnapshot, ledgers] = await Promise.all([getDoc(userDocRef), this._ensureLedgers(uid)]);

            let userData = userSnapshot.exists() ? userSnapshot.data() : null;

            // If new user, init defaults
            if (!userData) {
                // Use Google Display Name as default, fallback to DEFAULTS, fallback to 'User'
                const initialUserName = user.displayName || DEFAULTS.config.user_name || 'User';

                userData = {
                    config: { user_name: initialUserName, fx_rate: DEFAULTS.config.fx_rate },
                    categories: DEFAULTS.categories,
                    paymentMethods: DEFAULTS.paymentMethods,
                    friends: DEFAULTS.friends,
                    projects: []
                };
                await setDoc(userDocRef, userData);
            }

            // 2. Resolve the active ledger
            activeLedgerId = ledgers.some(l => l.id === userData.activeLedgerId) ? userData.activeLedgerId : MAIN_LEDGER_ID;

            // 3. Transactions & projects of the active ledger
            const [txSnapshot, projSnapshot, ledgerSnapshot] = await Promise.all([
                getDocs(query(txCol(uid, activeLedgerId), orderBy('spendDate', 'desc'))),
                getDocs(projectCol(uid, activeLedgerId)),
                getDoc(ledgerRef(uid, activeLedgerId))
            ]);

            // Friends live on the ledger. A ledger without the field yet gets an empty list,
            // except the main ledger, which inherits the list that used to sit on the user doc.
            let friends = ledgerSnapshot.exists() && Array.isArray(ledgerSnapshot.data().friends) ? ledgerSnapshot.data().friends : null;
            if (friends === null) {
                friends = activeLedgerId === MAIN_LEDGER_ID ? (userData.friends || []) : [];
                await setDoc(ledgerRef(uid, activeLedgerId), { friends }, { merge: true });
            }

            let transactions = txSnapshot.docs.map(doc => ({
                id: doc.id,
                ...doc.data()
            }));
            let userProjects = projSnapshot.docs.map(d => ({ ...d.data(), id: d.id }));

            // The legacy paths (users/{uid}/transactions, /projects) are a backup the app no longer
            // reads. They are only copied by the manual 匯入舊資料 action (importLegacyData).

            return {
                categories: userData.categories || DEFAULTS.categories,
                paymentMethods: userData.paymentMethods || DEFAULTS.paymentMethods,
                friends: friends,
                projects: userProjects,
                config: userData.config || {},
                transactions: transactions,
                ledgers: ledgers,
                activeLedgerId: activeLedgerId,
                stats: {} // Calc on frontend now
            };

        } catch (error) {
            console.error("Firestore Error:", error);
            throw error;
        }
    },

    async saveTransaction(payload, tokenOrUid = '') {
        // payload might be a transaction OR a config update
        const user = auth.currentUser;
        if (!user) throw new Error("Not logged in");

        const uid = user.uid;
        const userRef = doc(db, 'users', uid);
        const activeLedgerRef = ledgerRef(uid, activeLedgerId);

        // Action routing based on 'action' field (Legacy compat) or just check payload structure
        // The app currently sends { action: 'updateConfig', ... } or { ...transaction }

        if (payload.action === 'updateConfig') {
            await updateDoc(userRef, {
                'config.user_name': payload.user_name,
                'config.fx_rate': payload.fx_rate,
                'config.auto_backup': payload.auto_backup ?? false
            });
            return true;
        }

        if (payload.action === 'renameFriend') {
            const { oldName, newName, id } = payload;
            if (!newName) return false;

            // 1. Update the friends list of the active ledger
            const ledgerSnap = await getDoc(activeLedgerRef);
            let friends = (ledgerSnap.exists() && ledgerSnap.data().friends) || [];
            const idx = friends.findIndex(f => (id && f.id === id) || (typeof f === 'string' ? f : f.name) === oldName);

            if (idx !== -1) {
                if (typeof friends[idx] === 'string') {
                    friends[idx] = { id: id || ("f_" + Date.now()), name: newName, visible: true };
                } else {
                    friends[idx].name = newName;
                    if (id) friends[idx].id = id;
                }
                await updateDoc(activeLedgerRef, { friends });
            }

            // 2. Robust update transactions
            // We need to find all transactions where oldName appears in 'friendName' or 'payer'
            // Since Firestore doesn't support "contains" for strings well, we fetch 
            // the user's transactions and filter. In a real large-scale app, we'd use a different schema.
            // But for this app's scale, fetching the user's transactions is acceptable.

            // Friends are per ledger, so only the active ledger's records are rewritten
            let count = 0;

            for (const ledgerId of [activeLedgerId]) {
                const transactionsSnap = await getDocs(txCol(uid, ledgerId));
                const batch = writeBatch(db);
                let renamed = 0;

                transactionsSnap.docs.forEach(doc => {
                    const t = doc.data();
                    let needsUpdate = false;
                    const updateData = {};

                    // Check Payer
                    if (t.payer === oldName) {
                        updateData.payer = newName;
                        needsUpdate = true;
                    }

                    // Check FriendName (could be "Bob, 我")
                    if (t.friendName) {
                        if (t.friendName === oldName) {
                            updateData.friendName = newName;
                            needsUpdate = true;
                        } else if (t.friendName.includes(oldName)) {
                            // Word-boundary check to avoid partial replacements
                            const regex = new RegExp('\\b' + oldName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'g');
                            if (regex.test(t.friendName)) {
                                updateData.friendName = t.friendName.replace(regex, newName);
                                needsUpdate = true;
                            }
                        }
                    }

                    if (needsUpdate) {
                        batch.update(doc.ref, updateData);
                        renamed++;
                    }
                });

                if (renamed > 0) await batch.commit();
                count += renamed;
            }
            if (count > 0) console.log(`[API] Renamed ${count} transaction references`);
            return true;
        }

        if (payload.action === 'updateProject') {
            const { action, ...cleanPayload } = payload;
            const projectId = payload.id || ("proj_" + Date.now());
            const projectRef = doc(db, 'users', uid, 'ledgers', activeLedgerId, 'projects', projectId);

            // Fetch current project to merge
            const snap = await getDoc(projectRef);
            let merged = { ...cleanPayload };
            if (snap.exists()) {
                merged = { ...snap.data(), ...cleanPayload };
            } else {
                merged.createdAt = serverTimestamp();
            }

            // Clean undefined
            Object.keys(merged).forEach(key => merged[key] === undefined && delete merged[key]);

            await setDoc(projectRef, merged, { merge: true });
            return true;
        }

        if (payload.action === 'delete') {
            if (!payload.id) throw new Error("Missing ID for deletion");
            await deleteDoc(doc(txCol(uid, activeLedgerId), payload.id));
            return true;
        }

        // Standard Transaction Save (Add or Edit)
        // If edit, payload should have ID.
        // We clean the payload of UI-only fields
        const { action, row, token, ...dataToSave } = payload;

        if (action === 'edit' && payload.id) {
            await setDoc(doc(txCol(uid, activeLedgerId), payload.id), dataToSave, { merge: true });
        } else {
            // New
            // For 'add', generate new doc.
            // If payload has an ID (client generated), use it? Or let Firestore gen?
            // App generates 'tx_{timestamp}'. We can use that as Doc ID.
            const newRef = payload.id ? doc(txCol(uid, activeLedgerId), payload.id) : txCol(uid, activeLedgerId);
            if (payload.id) {
                await setDoc(newRef, dataToSave);
            } else {
                await addDoc(newRef, dataToSave);
            }
        }
        return true;
    },

    // Save full user data (for Settings page: categories, payments, etc.)
    async updateUserData(data) {
        console.log('[DEBUG API] updateUserData called with:', JSON.stringify(data));

        const user = auth.currentUser;
        if (!user) throw new Error("Not logged in");

        const userRef = doc(db, 'users', user.uid);
        // We only update top-level fields: categories, paymentMethods
        const updates = {};
        if (data.categories) updates.categories = data.categories;
        if (data.paymentMethods) updates.paymentMethods = data.paymentMethods;
        // Friends are stored on the active ledger

        console.log('[DEBUG API] Updates to write to Firestore:', JSON.stringify(updates));
        console.log('[DEBUG API] User UID:', user.uid);

        await updateDoc(userRef, updates);
        if (data.friends) await updateDoc(ledgerRef(user.uid, activeLedgerId), { friends: data.friends });

        console.log('[DEBUG API] Firestore updateDoc completed successfully');
        return true;
    },

    async deleteMultipleTransactions(ids) {
        const user = auth.currentUser;
        if (!user) throw new Error("Not logged in");
        const uid = user.uid;

        const chunkSize = 450;
        for (let i = 0; i < ids.length; i += chunkSize) {
            const batch = writeBatch(db);
            const chunk = ids.slice(i, i + chunkSize);
            chunk.forEach(id => {
                const ref = doc(txCol(uid, activeLedgerId), id);
                batch.delete(ref);
            });
            await batch.commit();
        }
        return true;
    },

    async deleteFriend(friendId) {
        const user = auth.currentUser;
        if (!user) throw new Error("Not logged in");
        const ledgerDocRef = ledgerRef(user.uid, activeLedgerId);
        const ledgerSnap = await getDoc(ledgerDocRef);
        if (!ledgerSnap.exists()) return false;

        let friends = ledgerSnap.data().friends || [];
        const initialLen = friends.length;
        friends = friends.filter(f => {
            const id = typeof f === 'object' ? f.id : f;
            return id !== friendId;
        });

        if (friends.length < initialLen) {
            await updateDoc(ledgerDocRef, { friends });
            return true;
        }
        return false;
    },

    // Sharing Features
    // --- Shared Links System ---

    async getSharedLinks() {
        const user = auth.currentUser;
        if (!user) throw new Error("Not logged in");
        const snapshot = await getDocs(collection(db, 'users', user.uid, 'shared_links'));
        return snapshot.docs.map(doc => doc.data());
    },

    async createSharedLink(config) {
        const user = auth.currentUser;
        if (!user) throw new Error("Not logged in");

        // Generate Link ID
        const linkId = Math.random().toString(36).substring(2, 15) + Math.random().toString(36).substring(2, 15);
        const linkData = {
            id: linkId,
            createdAt: new Date().toISOString(),
            ledgerId: activeLedgerId, // A link always exposes the ledger that was active when it was created
            ...config
        };

        const batch = writeBatch(db);

        // 1. Create Link Doc
        const linkRef = doc(db, 'users', user.uid, 'shared_links', linkId);
        batch.set(linkRef, linkData);

        // 2. Update User's activeSharedIds
        const userRef = doc(db, 'users', user.uid);
        batch.update(userRef, {
            activeSharedIds: arrayUnion(linkId)
        });

        await batch.commit();
        return linkId;
    },

    async deleteSharedLink(linkId) {
        const user = auth.currentUser;
        if (!user) throw new Error("Not logged in");

        const batch = writeBatch(db);

        // 1. Delete Link Doc
        const linkRef = doc(db, 'users', user.uid, 'shared_links', linkId);
        batch.delete(linkRef);

        // 2. Remove from activeSharedIds
        const userRef = doc(db, 'users', user.uid);
        batch.update(userRef, {
            activeSharedIds: arrayRemove(linkId)
        });

        await batch.commit();
    },

    async updateSharedLink(linkId, config) {
        const user = auth.currentUser;
        if (!user) throw new Error("Not logged in");
        const linkRef = doc(db, 'users', user.uid, 'shared_links', linkId);
        await updateDoc(linkRef, config);
    },

    // Updated Fetch for Viewer Mode
    async fetchSharedData(linkId, targetUid = null) {
        try {
            let uid = targetUid;
            let linkConfig = null;

            if (uid) {
                // FAST PATH: Direct Access via UID (No Collection Group Index needed)
                const linkSnap = await getDoc(doc(db, 'users', uid, 'shared_links', linkId));
                if (!linkSnap.exists()) throw new Error("Link configuration not found.");
                linkConfig = linkSnap.data();
            } else {
                // SLOW PATH: Legacy links without UID (Requires Index)
                const linkQuery = query(collectionGroup(db, 'shared_links'), where('id', '==', linkId));
                const linkQuerySnapshot = await getDocs(linkQuery);

                if (linkQuerySnapshot.empty) {
                    throw new Error("Shared link is invalid or expired.");
                }

                const linkSnap = linkQuerySnapshot.docs[0];
                linkConfig = linkSnap.data();
                uid = linkSnap.ref.parent.parent.id;
            }

            const userDocRef = doc(db, 'users', uid);
            const userDoc = await getDoc(userDocRef);

            if (!userDoc.exists()) throw new Error("Owner user not found.");

            // Friends come from the ledger the link points to
            const ledgerSnap = await getDoc(ledgerRef(uid, linkConfig.ledgerId || MAIN_LEDGER_ID));
            const ownerView = { id: userDoc.id, data: () => ({ ...userDoc.data(), friends: ledgerSnap.exists() ? (ledgerSnap.data().friends || []) : [] }) };

            return this._fetchDataForUser(ownerView, linkConfig);

        } catch (error) {
            console.error("Fetch Shared Data Error", error);
            throw error;
        }
    },

    async _fetchDataForUser(userDoc, linkConfig) {
        const uid = userDoc.id;
        const userData = userDoc.data();

        // 3. Fetch Transactions (links created before ledgers point to the main ledger)
        let qTx = query(txCol(uid, linkConfig.ledgerId || MAIN_LEDGER_ID), orderBy('spendDate', 'desc'));
        const txSnapshot = await getDocs(qTx);
        let transactions = txSnapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));

        // 4. Apply Link Filters
        // Date Range
        if (linkConfig.scope === 'range' && linkConfig.scopeValue) {
            const { start, end } = linkConfig.scopeValue;
            if (start) transactions = transactions.filter(t => t.spendDate >= start);
            if (end) transactions = transactions.filter(t => t.spendDate <= end);
        }
        // Project Scope
        if (linkConfig.scope === 'project' && linkConfig.scopeValue) {
            transactions = transactions.filter(t => t.projectId === linkConfig.scopeValue);
        }
        // Exclude Project Expenses (if not project scope)
        if (linkConfig.scope !== 'project' && linkConfig.excludeProjectExpenses) {
            transactions = transactions.filter(t => !t.projectId);
            userData.projects = []; // Don't load projects if expenses are excluded
        }

        // Privacy: Mask Friends
        if (linkConfig.hideFriendNames) {
            // Mask in transactions
            transactions.forEach(t => {
                if (t.payer && t.payer !== 'Me' && t.payer !== '我') t.payer = "友";
                if (t.friendName) t.friendName = "友";
                if (t.beneficiaries) {
                    t.beneficiaries = t.beneficiaries.map(b => (b === 'Me' || b === '我') ? b : "友");
                }
            });
            // Don't return real friend list
            userData.friends = [];
        }

        // Privacy: Mask Projects
        if (linkConfig.hideProjectNames) {
            // transactions.forEach(t => { if(t.projectId) t.projectName = "專案"; }); // We don't have projectName in tx usually, just ID.
            // But we filter the projects list passed to config.
            // Actually, we fetch projects?
            // "Viewer Mode" expects 'projects' list.
            if (linkConfig.scope === 'project') {
                // Return only that project, maybe masked? No, if dedicated link, name should probably show?
                // User requirement: "隱藏專案名稱，僅顯示代號"
                userData.projects = userData.projects?.filter(p => p.id === linkConfig.scopeValue).map((p, i) => ({ ...p, name: "專案 " + (i + 1) }));
            } else {
                userData.projects = userData.projects?.map((p, i) => ({ ...p, name: "專案 " + (i + 1) }));
            }
        } else {
            // Normal Project Filtering
            if (linkConfig.scope === 'project') {
                userData.projects = userData.projects?.filter(p => p.id === linkConfig.scopeValue);
            }
        }

        // Merge Owner Config
        const config = { ...(userData.config || {}) };

        // Override User Name with Link Name if provided
        if (linkConfig.name) {
            config.user_name = linkConfig.name;
        }

        return {
            config, // Correctly returns the config sub-object
            transactions,
            friends: userData.friends || [], // Might be empty if masked
            projects: userData.projects || [],
            paymentMethods: userData.paymentMethods || [],
            categories: userData.categories || [],
            linkConfig: linkConfig // Pass full config for UI usage
        };
    },

    async clearAccountData() {
        const user = getCurrentUser();
        if (!user) throw new Error("No user logged in");

        const uid = user.uid;

        // Delete records in every ledger, plus the pre-ledger paths
        for (const colRef of await this._allRecordCollections(uid)) {
            await this._deleteCollectionChunked(colRef);
        }
    },

    // Transaction & project collections that hold a user's records
    async _allRecordCollections(uid) {
        const cols = [
            collection(db, 'users', uid, 'transactions'),
            collection(db, 'users', uid, 'projects')
        ];
        for (const ledgerId of await this._getLedgerIds(uid)) {
            cols.push(txCol(uid, ledgerId), projectCol(uid, ledgerId));
        }
        return cols;
    },

    // Helper: Chunked Deletion to handle batch limits (500)
    async _deleteCollectionChunked(colRef) {
        const snapshot = await getDocs(colRef);
        if (snapshot.empty) return;

        const docs = snapshot.docs;
        const chunkSize = 450; // Safer limit

        for (let i = 0; i < docs.length; i += chunkSize) {
            const batch = writeBatch(db);
            const chunk = docs.slice(i, i + chunkSize);
            chunk.forEach(doc => batch.delete(doc.ref));
            await batch.commit();
        }
    },

    async importData(data, onProgress) {
        const user = auth.currentUser;
        if (!user) throw new Error("Not logged in");

        const uid = user.uid;
        const userRef = doc(db, 'users', uid);

        let count = 0;

        try {
            // 1. Update User Metadata (Config, Categories, etc.)
            const updates = {};
            if (data.categories) updates.categories = data.categories;
            if (data.paymentMethods) updates.paymentMethods = data.paymentMethods;
            if (data.config) updates.config = data.config;

            if (Object.keys(updates).length > 0) {
                if (onProgress) onProgress("正在更新設定與類別...");
                await setDoc(userRef, updates, { merge: true });
            }

            // Friends belong to the active ledger too
            if (data.friends) {
                await updateDoc(ledgerRef(uid, activeLedgerId), { friends: data.friends });
            }

            // 1b. Projects belong to the active ledger
            if (data.projects && data.projects.length > 0) {
                const projects = data.projects;
                for (let i = 0; i < projects.length; i += 450) {
                    const batch = writeBatch(db);
                    projects.slice(i, i + 450).forEach(p => {
                        const projectId = p.id || `proj_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
                        const { id, ...projectData } = p;
                        batch.set(doc(projectCol(uid, activeLedgerId), projectId), projectData);
                    });
                    await batch.commit();
                }
            }

            // 2. Import Transactions (Batch Write)
            if (data.transactions && data.transactions.length > 0) {
                if (onProgress) onProgress(`準備匯入 ${data.transactions.length} 筆交易...`);

                // Chunk into batches of 500
                const chunkSize = 450; // Safer limit
                const chunks = [];
                for (let i = 0; i < data.transactions.length; i += chunkSize) {
                    chunks.push(data.transactions.slice(i, i + chunkSize));
                }

                for (let i = 0; i < chunks.length; i++) {
                    const chunk = chunks[i];
                    const batch = writeBatch(db);

                    if (onProgress) onProgress(`正在寫入批次 ${i + 1}/${chunks.length}...`);

                    chunk.forEach(tx => {
                        // Ensure we use the ID from JSON or generate one?
                        // If JSON has ID, use it (Restore).
                        // If checking for duplicates? "Restore" usually implies we trust the backup ID.
                        // If ID exists, setDoc matches overwrite.
                        const txId = tx.id || `tx_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`;
                        const txRef = doc(txCol(uid, activeLedgerId), txId);

                        // Clean data
                        const { id, ...txData } = tx;
                        batch.set(txRef, txData);
                    });

                    await batch.commit();
                    count += chunk.length;
                }
            }

            return { success: true, count };
        } catch (error) {
            console.error("Import Data Error", error);
            throw error;
        }
    },

    async deleteFullAccount() {
        const user = getCurrentUser();
        if (!user) throw new Error("No user logged in");

        const uid = user.uid;

        // 1. Delete records in every ledger and the pre-ledger paths, then shared links and the ledgers themselves
        const collections = [...(await this._allRecordCollections(uid)), collection(db, 'users', uid, 'shared_links')];

        for (const colRef of collections) {
            await this._deleteCollectionChunked(colRef);
        }
        await this._deleteCollectionChunked(collection(db, 'users', uid, 'ledgers'));

        // 2. Delete User Doc
        const userRef = doc(db, 'users', uid);
        await deleteDoc(userRef); // Use deleteDoc instead of batch for single doc if simple

        // 3. Delete Auth User
        // This requires recent login. If it fails, we catch it in UI and ask for re-login.
        await user.delete();
    },

    async syncWidget(transactions) {
        if (!window.Capacitor || !window.Capacitor.isNativePlatform()) return;

        try {
            // Use Local Date for "Today"
            const now = new Date();
            const offset = now.getTimezoneOffset() * 60000;
            const localISODate = new Date(now - offset).toISOString().split('T')[0];

            const currentUid = auth.currentUser ? auth.currentUser.uid : null;

            const calcTotal = (currency) => transactions.reduce((acc, t) => {
                // Check if it's today's expense in the target currency
                const isToday = t.spendDate && t.spendDate.startsWith(localISODate);
                const isTargetCurrency = (t.originalCurrency === currency || t.currency === currency);

                if (t.type === '支出' && isToday && isTargetCurrency) {
                    let amt = 0;
                    // Support '我', 'Me', null, or current UID
                    const isMe = t.payer === '我' || t.payer === 'Me' || !t.payer || (currentUid && t.payer === currentUid);

                    if (isMe) {
                        amt = Number(t.amount);
                    } else {
                        amt = Number(t.personalShare) || 0;
                    }
                    return acc + amt;
                }
                return acc;
            }, 0);

            const jpyTotal = calcTotal('JPY');
            const twdTotal = calcTotal('TWD');

            const jpyDisplay = `¥ ${Math.round(jpyTotal).toLocaleString()}`;
            const twdDisplay = `$ ${Math.round(twdTotal).toLocaleString()}`;

            const { Preferences } = window.Capacitor.Plugins;
            if (Preferences) {
                await Preferences.set({ key: 'today_total_jpy', value: jpyDisplay });
                await Preferences.set({ key: 'today_total_twd', value: twdDisplay });
            }

            const { WidgetUpdate } = window.Capacitor.Plugins;
            if (WidgetUpdate) {
                await WidgetUpdate.notifyUpdate();
            }
        } catch (e) {
            console.error("Widget sync error", e);
        }
    }
};
