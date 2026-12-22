import { getApps, initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getFirestore,
  onSnapshot,
  serverTimestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';

const CONFIG_STORAGE_KEY = 'lendflow_firebase_config_v1';
const DEFAULT_DB_ID = 'ai-studio-android-lendflow-52955fba-07b9-45d7-8fdf-7ed131613efc';

function normalizeConfig(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const apiKey = String(raw.apiKey || '').trim();
  const projectId = String(raw.projectId || '').trim();
  const authDomain = String(raw.authDomain || (projectId ? `${projectId}.firebaseapp.com` : '')).trim();
  const appId = String(raw.appId || '').trim();
  if (!apiKey || !projectId || !appId) return null;
  return {
    apiKey,
    authDomain,
    projectId,
    storageBucket: String(raw.storageBucket || (projectId ? `${projectId}.firebasestorage.app` : '')).trim(),
    messagingSenderId: String(raw.messagingSenderId || '').trim(),
    appId,
    databaseId: String(raw.databaseId || '').trim(),
  };
}

export function getFirebaseConfig() {
  const envConfig = normalizeConfig({
    apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
    authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
    projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
    storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
    messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
    appId: import.meta.env.VITE_FIREBASE_APP_ID,
    databaseId: import.meta.env.VITE_FIREBASE_DATABASE_ID || DEFAULT_DB_ID,
  });
  if (envConfig) return { ...envConfig, source: 'env' };

  try {
    const saved = localStorage.getItem(CONFIG_STORAGE_KEY);
    if (saved) {
      const parsed = normalizeConfig(JSON.parse(saved));
      if (parsed) return { ...parsed, source: 'localStorage' };
    }
  } catch {
    // Ignore malformed config
  }
  return null;
}

export function saveFirebaseConfig(configInput) {
  const normalized = normalizeConfig(configInput);
  if (!normalized) {
    throw new Error('apiKey, projectId, and appId are required.');
  }
  localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(normalized));
  return normalized;
}

export function clearFirebaseConfig() {
  localStorage.removeItem(CONFIG_STORAGE_KEY);
}

let cached = null;

function ensureServices() {
  const config = getFirebaseConfig();
  if (!config) return null;

  const signature = `${config.projectId}|${config.apiKey}|${config.appId}|${config.databaseId || '(default)'}`;
  if (cached && cached.signature === signature) {
    return cached;
  }

  const { databaseId, source: _source, ...appConfig } = config;
  const appName = `lendflow-${config.projectId}`;
  const existing = getApps().find((a) => a.name === appName);
  const app = existing || initializeApp(appConfig, appName);
  const auth = getAuth(app);
  const db =
    databaseId && databaseId !== '(default)'
      ? getFirestore(app, databaseId)
      : getFirestore(app);

  cached = { app, auth, db, config, signature };
  return cached;
}

export function isFirebaseConfigured() {
  return Boolean(getFirebaseConfig());
}

export function subscribeAuth(callback) {
  const services = ensureServices();
  if (!services) {
    callback(null);
    return () => {};
  }
  return onAuthStateChanged(services.auth, callback);
}

export async function signInWithGoogle() {
  const services = ensureServices();
  if (!services) throw new Error('Firebase is not configured yet.');
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const cred = await signInWithPopup(services.auth, provider);
  return cred.user;
}

export async function signInWithEmail(email, password) {
  const services = ensureServices();
  if (!services) throw new Error('Firebase is not configured yet.');
  const cred = await signInWithEmailAndPassword(services.auth, email.trim(), password);
  return cred.user;
}

export async function signUpWithEmail(email, password) {
  const services = ensureServices();
  if (!services) throw new Error('Firebase is not configured yet.');
  const cred = await createUserWithEmailAndPassword(services.auth, email.trim(), password);
  return cred.user;
}

export async function signOutUser() {
  const services = ensureServices();
  if (!services) return;
  await signOut(services.auth);
}

function safeId(value, fallbackPrefix) {
  const cleaned = String(value || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  return cleaned || `${fallbackPrefix}_${Date.now()}`;
}

function timestampToMillis(ts) {
  if (!ts) return Date.now();
  if (typeof ts === 'number') return ts;
  if (typeof ts.toMillis === 'function') return ts.toMillis();
  if (typeof ts.seconds === 'number') return ts.seconds * 1000;
  return Date.now();
}

/**
 * Subscribe to real-time updates from /users/{uid}/customers and /users/{uid}/transactions
 */
export function subscribeUserLedger(userId, onData, onError) {
  const services = ensureServices();
  if (!services || !userId) return () => {};

  let latestBorrowers = null;
  let latestTxns = null;

  const emitIfReady = () => {
    if (latestBorrowers !== null && latestTxns !== null) {
      onData({ borrowers: latestBorrowers, transactions: latestTxns });
    }
  };

  const customersRef = collection(services.db, 'users', userId, 'customers');
  const txnsRef = collection(services.db, 'users', userId, 'transactions');

  const unsubCustomers = onSnapshot(
    customersRef,
    (snap) => {
      latestBorrowers = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          customerCode: data.customerCode || '',
          name: data.name || '',
          phoneNumber: data.phoneNumber || '—',
          disbursementDate: data.disbursementDate || '',
          dueDayOfMonth: Number(data.dueDayOfMonth) || 1,
          initialPrincipal: Number(data.initialPrincipal) || 0,
          extraPrincipalAdded: Number(data.extraPrincipalAdded) || 0,
          principalRepaid: Number(data.principalRepaid) || 0,
          currentActivePrincipal: Number(data.currentActivePrincipal) || 0,
          monthlyInterestRate: Number(data.monthlyInterestRate) || 0,
          monthlyInterestDue: Number(data.monthlyInterestDue) || 0,
          outstandingInterest: Number(data.outstandingInterest) || 0,
          status: data.status || 'Active',
          lastPaymentDate: data.lastPaymentDate || '',
          lastInterestPaidMonth: data.lastInterestPaidMonth || '',
          followUpNotes: data.followUpNotes || '',
          createdAtMillis: timestampToMillis(data.createdAt),
          updatedAtMillis: timestampToMillis(data.updatedAt),
        };
      });
      emitIfReady();
    },
    (err) => onError?.(err)
  );

  const unsubTxns = onSnapshot(
    txnsRef,
    (snap) => {
      latestTxns = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          transactionCode: data.transactionCode || '',
          customerId: data.customerId || '',
          customerCode: data.customerCode || '',
          customerName: data.customerName || '',
          transactionType: data.transactionType || '',
          amount: Number(data.amount) || 0,
          paymentMode: data.paymentMode || 'UPI',
          transactionDate: data.transactionDate || '',
          notes: data.notes || '',
          createdAtMillis: timestampToMillis(data.createdAt),
        };
      });
      emitIfReady();
    },
    (err) => onError?.(err)
  );

  return () => {
    unsubCustomers();
    unsubTxns();
  };
}

function buildCustomerCreateDoc(userId, borrower) {
  return {
    userId,
    customerCode: String(borrower.customerCode || '').slice(0, 32),
    name: String(borrower.name || '').slice(0, 120),
    phoneNumber: String(borrower.phoneNumber || '—').slice(0, 30),
    disbursementDate: String(borrower.disbursementDate || '').slice(0, 10),
    dueDayOfMonth: Math.min(31, Math.max(1, Math.round(Number(borrower.dueDayOfMonth) || 1))),
    initialPrincipal: Number(borrower.initialPrincipal) || 0,
    extraPrincipalAdded: Number(borrower.extraPrincipalAdded) || 0,
    principalRepaid: Number(borrower.principalRepaid) || 0,
    currentActivePrincipal: Number(borrower.currentActivePrincipal) || 0,
    monthlyInterestRate: Number(borrower.monthlyInterestRate) || 0,
    monthlyInterestDue: Number(borrower.monthlyInterestDue) || 0,
    status: borrower.status || 'Active',
    lastPaymentDate: String(borrower.lastPaymentDate || '').slice(0, 20),
    lastInterestPaidMonth: String(borrower.lastInterestPaidMonth || '').slice(0, 10),
    followUpNotes: String(borrower.followUpNotes || '').slice(0, 1000),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function buildTransactionCreateDoc(userId, txn) {
  const payload = {
    userId,
    transactionCode: String(txn.transactionCode || '').slice(0, 32),
    customerId: safeId(txn.customerId, 'cust'),
    customerCode: String(txn.customerCode || '').slice(0, 32),
    customerName: String(txn.customerName || '').slice(0, 120),
    transactionType: txn.transactionType,
    amount: Number(txn.amount) || 0,
    paymentMode: txn.paymentMode,
    transactionDate: String(txn.transactionDate || '').slice(0, 10),
    createdAt: serverTimestamp(),
  };
  if (txn.notes) {
    payload.notes = String(txn.notes).slice(0, 1000);
  }
  return payload;
}

/**
 * Atomic batch write matching firestore.rules existsAfter check.
 */
export async function createBorrowerInCloud(userId, borrower, initialTxn) {
  const services = ensureServices();
  if (!services || !userId) return;

  const custId = safeId(borrower.id, 'cust');
  const txnId = safeId(initialTxn.id, 'txn');
  const batch = writeBatch(services.db);

  batch.set(
    doc(services.db, 'users', userId, 'customers', custId),
    buildCustomerCreateDoc(userId, borrower)
  );
  batch.set(
    doc(services.db, 'users', userId, 'transactions', txnId),
    buildTransactionCreateDoc(userId, { ...initialTxn, customerId: custId })
  );

  await batch.commit();
}

/**
 * Atomic batch write matching firestore.rules transaction update allowlist.
 */
export async function applyTransactionInCloud(userId, updatedBorrower, txn) {
  const services = ensureServices();
  if (!services || !userId) return;

  const custId = safeId(updatedBorrower.id, 'cust');
  const txnId = safeId(txn.id, 'txn');
  const batch = writeBatch(services.db);

  batch.update(doc(services.db, 'users', userId, 'customers', custId), {
    extraPrincipalAdded: Number(updatedBorrower.extraPrincipalAdded) || 0,
    principalRepaid: Number(updatedBorrower.principalRepaid) || 0,
    currentActivePrincipal: Number(updatedBorrower.currentActivePrincipal) || 0,
    monthlyInterestDue: Number(updatedBorrower.monthlyInterestDue) || 0,
    status: updatedBorrower.status,
    lastPaymentDate: String(updatedBorrower.lastPaymentDate || '').slice(0, 20),
    lastInterestPaidMonth: String(updatedBorrower.lastInterestPaidMonth || '').slice(0, 10),
    updatedAt: serverTimestamp(),
  });

  batch.set(
    doc(services.db, 'users', userId, 'transactions', txnId),
    buildTransactionCreateDoc(userId, { ...txn, customerId: custId })
  );

  await batch.commit();
}

/**
 * Terms update matching firestore.rules terms update allowlist.
 */
export async function updateBorrowerTermsInCloud(userId, updatedBorrower) {
  const services = ensureServices();
  if (!services || !userId) return;

  const custId = safeId(updatedBorrower.id, 'cust');
  await updateDoc(doc(services.db, 'users', userId, 'customers', custId), {
    name: String(updatedBorrower.name || '').slice(0, 120),
    phoneNumber: String(updatedBorrower.phoneNumber || '—').slice(0, 30),
    dueDayOfMonth: Math.min(31, Math.max(1, Math.round(Number(updatedBorrower.dueDayOfMonth) || 1))),
    monthlyInterestRate: Number(updatedBorrower.monthlyInterestRate) || 0,
    monthlyInterestDue: Number(updatedBorrower.monthlyInterestDue) || 0,
    status: updatedBorrower.status,
    followUpNotes: String(updatedBorrower.followUpNotes || '').slice(0, 1000),
    updatedAt: serverTimestamp(),
  });
}

export async function deleteBorrowerInCloud(userId, borrowerId) {
  const services = ensureServices();
  if (!services || !userId) return;
  const custId = safeId(borrowerId, 'cust');
  await deleteDoc(doc(services.db, 'users', userId, 'customers', custId));
}

/**
 * Push all local borrowers and transactions to Firestore in one batch (for first-time sync).
 */
export async function pushLocalLedgerToCloud(userId, state) {
  const services = ensureServices();
  if (!services || !userId) return;

  const batch = writeBatch(services.db);
  for (const b of state.borrowers) {
    const custId = safeId(b.id, 'cust');
    batch.set(
      doc(services.db, 'users', userId, 'customers', custId),
      buildCustomerCreateDoc(userId, b)
    );
  }
  for (const t of state.transactions) {
    const txnId = safeId(t.id, 'txn');
    batch.set(
      doc(services.db, 'users', userId, 'transactions', txnId),
      buildTransactionCreateDoc(userId, t)
    );
  }
  await batch.commit();
}
