import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js';
import { initializeFirestore, persistentLocalCache, collection, doc, addDoc, deleteDoc, onSnapshot, writeBatch } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js';
import { firebaseConfig } from './config.js';

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = initializeFirestore(app, { localCache: persistentLocalCache() });
const shared = collection(db, 'expenses');
const failed = err => alert(err.code === 'permission-denied'
    ? 'This Google account is not on the allowed list.'
    : 'Database error: ' + err.message);

const $ = id => document.getElementById(id);

const CATEGORIES = {
    "Food": "🍽️", "Transport": "🚗", "Groceries": "🛒", "Shopping": "🛍️",
    "Entertainment": "🎬", "Health": "🏥", "Bills": "🧾", "Gifts": "🎁",
    "Loaner (Gave)": "📤", "Loanee (Paid)": "📥", "Home Appliance": "🔌",
    "Withdraw": "💵", "Car Service": "🔧", "Car Fuel": "⛽", "Other": "📦"
};
for (const [name, emoji] of Object.entries(CATEGORIES)) {
    $('category').add(new Option(`${emoji} ${name}`, name));
}

// Today in local time (toISOString gives UTC, which is yesterday before 5.30 am in Sri Lanka)
function today() {
    const d = new Date();
    return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}
const money = n => n.toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

let expenses = [];
let stop = null;

// textContent (not innerHTML) so typed text can never run as code
function el(tag, className, text) {
    const node = document.createElement(tag);
    node.className = className;
    node.textContent = text;
    return node;
}

function render() {
    const list = $('expense-list');
    list.replaceChildren();
    let total = 0;

    expenses.forEach(x => {
        total += Number(x.amount) || 0;
        const date = new Date(x.date + 'T00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
        const details = [date, x.category || 'Uncategorized', x.paymentMethod || 'Not Specified', x.userName || 'Anonymous'];
        const del = el('button', '', 'Delete');
        del.onclick = () => {
            if (!confirm(`Delete "${x.description}"?`)) return;
            deleteDoc(doc(shared, x.id)).catch(failed);
        };
        const li = document.createElement('li');
        li.append(
            el('span', 'icon', CATEGORIES[x.category] || '📦'),
            el('span', 'desc', x.description),
            el('span', 'amount', 'රු ' + money(Number(x.amount) || 0)),
            el('small', '', details.join(', ')),
            del
        );
        list.prepend(li); // newest entry on top
    });

    if (!expenses.length) list.append(el('li', 'empty', 'No expenses yet. Add your first one above.'));
    $('total').textContent = money(total);
}

$('expense-form').addEventListener('submit', e => {
    e.preventDefault();
    const amount = $('amount').value;
    const description = $('description').value.trim();
    if (!(Number(amount) > 0) || !description) return alert('Please enter an amount above 0 and a description.');

    const userName = $('userName').value.trim();
    addDoc(shared, {
        created: Date.now(),
        amount, description, date: $('date').value || today(),
        category: $('category').value || 'Uncategorized',
        userName: userName || 'Anonymous',
        paymentMethod: $('paymentMethod').value || 'Not Specified'
    }).catch(failed);
    localStorage.setItem('userName', userName);
    for (const id of ['amount', 'description', 'category', 'paymentMethod']) $(id).value = '';
});

$('export-btn').addEventListener('click', () => {
    if (!expenses.length) return alert('No expenses to export!');
    const cell = v => {
        let s = String(v ?? '');
        if (/^[=+\-@]/.test(s)) s = "'" + s; // stop Excel reading text as a formula
        return `"${s.replace(/"/g, '""')}"`;
    };
    const rows = [['Date', 'Description', 'Category', 'User', 'Payment Method', 'Amount (LKR)'],
        ...expenses.map(x => [x.date, x.description, x.category, x.userName, x.paymentMethod, x.amount])];
    // \uFEFF lets Excel show Sinhala and Tamil text correctly
    const blob = new Blob(['\uFEFF' + rows.map(r => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `expenses-${today()}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
});

function setTheme(dark) {
    document.body.classList.toggle('dark-mode', dark);
    $('theme-toggle').textContent = dark ? 'Light mode' : 'Dark mode';
}
setTheme(localStorage.getItem('theme') === 'dark');
$('theme-toggle').addEventListener('click', () => {
    const dark = !document.body.classList.contains('dark-mode');
    localStorage.setItem('theme', dark ? 'dark' : 'light');
    setTheme(dark);
});

$('date').value = today();
$('userName').value = localStorage.getItem('userName') || '';
$('sign-in').onclick = () => signInWithPopup(auth, new GoogleAuthProvider()).catch(failed);
$('sign-out').onclick = () => signOut(auth);

// Offer to copy entries saved on this device before the shared database
async function uploadOld() {
    let old = [];
    try { old = JSON.parse(localStorage.getItem('expenses')) || []; } catch { return; }
    if (!old.length || !confirm(`Upload ${old.length} expenses saved on this device to the shared database?`)) return;
    const batch = writeBatch(db);
    old.slice(0, 500).forEach((x, i) => batch.set(doc(shared), { ...x, created: i }));
    await batch.commit();
    const rest = old.slice(500);
    localStorage.setItem('expenses', JSON.stringify(rest)); // only after the upload succeeded
    if (rest.length) await uploadOld();
}

onAuthStateChanged(auth, user => {
    if (stop) stop();
    stop = null;
    expenses = [];
    render();
    $('sign-in').hidden = !!user;
    $('app').hidden = !user;
    if (!user) return;
    if (!$('userName').value) $('userName').value = user.displayName || '';
    // Live updates: every change by anyone appears here
    stop = onSnapshot(shared, snap => {
        expenses = snap.docs.map(d => ({ ...d.data(), id: d.id }))
            .sort((p, q) => p.date.localeCompare(q.date) || p.created - q.created);
        render();
    }, failed);
    uploadOld().catch(failed);
});

if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(err => console.log('Offline mode unavailable:', err));
}
