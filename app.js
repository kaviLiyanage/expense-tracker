import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js';
import { getAuth, GoogleAuthProvider, signInWithPopup, signInWithEmailAndPassword, sendEmailVerification, sendPasswordResetEmail, signOut, onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js';
import { initializeFirestore, persistentLocalCache, collection, doc, addDoc, setDoc, deleteDoc, onSnapshot, writeBatch } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js';
import { firebaseConfig } from './config.js';

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = initializeFirestore(app, { localCache: persistentLocalCache() });
const shared = collection(db, 'expenses');
const failed = err => alert(err.code === 'permission-denied'
    ? 'This Google account is not on the allowed list.'
    : 'Database error: ' + err.message);

const $ = id => document.getElementById(id);

// Today in local time (toISOString gives UTC, which is yesterday before 5.30 am in Sri Lanka)
function today() {
    const d = new Date();
    return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}
const money = n => n.toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const EXPENSE = { 'Food': '🍽️', 'Transport': '🚗', 'Groceries': '🛒', 'Shopping': '🛍️', 'Entertainment': '🎬', 'Health': '🏥', 'Bills': '🧾', 'Gifts': '🎁', 'Loaner (Gave)': '📤', 'Loanee (Paid)': '📥', 'Home Appliance': '🔌', 'Withdraw': '💵', 'Car Service': '🔧', 'Car Fuel': '⛽', 'Other': '📦' };
const INCOME = { 'Salary': '💼', 'Business': '🏪', 'Interest': '📈', 'Loan repaid to me': '🤝', 'Borrowed': '🙏', 'Other income': '🎀' };
const ACCOUNTS = { 'Cash': '💵', 'Combank Card': '💳', 'BOC Card': '💳', 'Sampath Bank Credit Card': '💎', 'ComBank Credit': '💎', 'MoneyMarket': '🌱', 'NDB Credit Card': '💎', 'DFCC Credit Card': '💎' };

function options(select, map) {
    select.replaceChildren(new Option('Select…', ''), ...Object.entries(map).map(([n, e]) => new Option(`${e} ${n}`, n)));
}
const forms = id => $(id + '-form').elements;
for (const id of ['income', 'expense', 'transfer', 'balance']) options(forms(id).account, ACCOUNTS);
options(forms('transfer').to, ACCOUNTS);
options(forms('income').category, INCOME);
options(forms('expense').category, EXPENSE);
const setDates = () => ['income', 'expense', 'transfer'].forEach(id => forms(id).date.value = today());

let expenses = []; // all shared records
let stop = null;
const typeOf = x => x.type || 'expense';
const cents = x => Math.round((Number(x.amount) || 0) * 100);

// textContent (not innerHTML) so typed text can never run as code
function el(tag, ...children) {
    const node = document.createElement(tag);
    node.append(...children);
    return node;
}

function balances(includeOpening = true) {
    const b = Object.fromEntries(Object.keys(ACCOUNTS).map(n => [n, 0]));
    const add = (name, v) => { if (name in b) b[name] += v; };
    for (const x of expenses) {
        const type = typeOf(x);
        if (type === 'opening' && !includeOpening) continue;
        add(x.paymentMethod, type === 'income' || type === 'opening' ? cents(x) : -cents(x));
        if (type === 'transfer') add(x.toAccount, cents(x));
    }
    return b;
}

function chart(type, list) {
    const groups = {};
    for (const x of list) if (typeOf(x) === type) groups[x.category] = (groups[x.category] || 0) + cents(x);
    const rows = Object.entries(groups).sort((p, q) => q[1] - p[1]);
    const total = rows.reduce((t, r) => t + r[1], 0);
    const icons = type === 'income' ? INCOME : EXPENSE;
    let angle = 0;
    const slices = [];
    $(type + '-legend').replaceChildren(...rows.map(([name, v], i) => {
        const color = `hsl(${(330 + i * 67) % 360} 75% 68%)`;
        const end = angle + v / total * 360;
        slices.push(`${color} ${angle}deg ${end}deg`);
        angle = end;
        const item = el('li', `${icons[name] || '📦'} ${name}: රු ${money(v / 100)}`);
        item.style.borderColor = color;
        return item;
    }));
    $(type + '-pie').style.background = slices.length ? `conic-gradient(${slices.join(',')})` : 'var(--line)';
    return { rows, total };
}

function table(type) {
    const list = expenses.filter(x => typeOf(x) === type).reverse();
    $(type + '-rows').replaceChildren(...list.map(x => {
        const icon = type === 'income' ? INCOME[x.category] : type === 'expense' ? EXPENSE[x.category] : '🔁';
        const account = type === 'transfer' ? `${x.paymentMethod} → ${x.toAccount}` : x.paymentMethod;
        const del = el('button', '🗑️');
        del.ariaLabel = 'Delete';
        del.onclick = () => {
            if (confirm(`Delete this රු ${money(cents(x) / 100)} entry?`)) deleteDoc(doc(shared, x.id)).catch(failed);
        };
        const info = el('td', el('b', `${icon || '📦'} ${x.description || x.category}`), el('br'),
            el('small', [x.date, x.category, account, x.userName].filter(Boolean).join(', ')));
        return el('tr', info, el('td', 'රු ' + money(cents(x) / 100)), el('td', del));
    }));
    if (!list.length) $(type + '-rows').append(el('tr', el('td', 'Nothing here yet 🌸')));
}

function render() {
    const shown = expenses.filter(x => String(x.date).startsWith($('month').value));
    chart('income', shown);
    const spent = chart('expense', shown);
    $('top').replaceChildren(...spent.rows.map(([name, v]) => el('tr',
        el('td', `${EXPENSE[name] || '📦'} ${name}`), el('td', money(v / 100)), el('td', (v / spent.total * 100).toFixed(1) + '%'))));
    ['income', 'expense', 'transfer'].forEach(table);

    let net = 0;
    $('accounts').replaceChildren(...Object.entries(balances()).map(([name, v]) => {
        net += v;
        const owed = name.includes('Credit') && v <= 0;
        const box = el('div', el('small', `${ACCOUNTS[name]} ${name}`), el('b', (owed ? 'Owed රු ' : 'රු ') + money((owed ? -v : v) / 100)));
        box.className = v < 0 ? 'card low' : 'card';
        return box;
    }));
    $('total').textContent = 'රු ' + money(net / 100);
}
$('month').onchange = render;

for (const type of ['income', 'expense', 'transfer']) {
    const form = $(type + '-form');
    form.addEventListener('submit', e => {
        e.preventDefault();
        const f = form.elements;
        const to = type === 'transfer' ? f.to.value : '';
        if (to === f.account.value) return alert('Choose two different accounts.');
        const category = type === 'transfer' ? 'Transfer' : f.category.value;
        addDoc(shared, {
            type, category, toAccount: to, amount: f.amount.value, paymentMethod: f.account.value,
            description: type === 'expense' ? f.description.value.trim() || category : category,
            date: f.date.value, created: Date.now(),
            userName: auth.currentUser.displayName || auth.currentUser.email
        }).catch(failed);
        form.reset();
        setDates();
    });
    // Reset button clears the form but keeps today's date
    form.addEventListener('reset', () => setTimeout(setDates));
}

$('balance-form').addEventListener('submit', e => {
    e.preventDefault();
    const f = e.target.elements;
    const name = f.account.value;
    let now = Math.round(Number(f.amount.value) * 100);
    if (name.includes('Credit')) now = -now;
    setDoc(doc(shared, 'opening-' + name), {
        type: 'opening', paymentMethod: name, amount: (now - balances(false)[name]) / 100,
        date: today(), created: 0, description: 'Starting balance'
    }).catch(failed);
    e.target.reset();
});

$('export-btn').onclick = () => {
    const cell = v => {
        let s = String(v ?? '');
        if (typeof v === 'string' && /^[=+\-@]/.test(s)) s = "'" + s;
        return `"${s.replace(/"/g, '""')}"`;
    };
    const rows = [['Date', 'Type', 'Reason', 'Category', 'Account', 'To account', 'User', 'Amount (LKR)'],
        ...expenses.map(x => [x.date, typeOf(x), x.description, x.category, x.paymentMethod, x.toAccount, x.userName, x.amount])];
    const link = el('a');
    link.href = URL.createObjectURL(new Blob(['\uFEFF' + rows.map(r => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv' }));
    link.download = `money-${today()}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
};

function showTab(name) {
    for (const b of document.querySelectorAll('nav button')) {
        b.classList.toggle('on', b.dataset.tab === name);
        $(b.dataset.tab).hidden = b.dataset.tab !== name;
    }
    $('accounts').classList.toggle('all', name === 'balance');
    $('profile').hidden = true;
    setDates();
}
document.querySelectorAll('nav button').forEach(b => b.onclick = () => showTab(b.dataset.tab));
$('avatar').onclick = () => $('profile').hidden = !$('profile').hidden;
document.body.classList.toggle('dark-mode', localStorage.getItem('theme') === 'dark');
$('theme-toggle').onclick = () => localStorage.setItem('theme', document.body.classList.toggle('dark-mode') ? 'dark' : 'light');

const badLogin = () => alert('Login failed. Check your email and password.');
$('login-form').addEventListener('submit', async e => {
    e.preventDefault();
    try {
        const { user } = await signInWithEmailAndPassword(auth, $('email').value, $('password').value);
        if (!user.emailVerified) {
            await sendEmailVerification(user);
            await signOut(auth);
            alert('Check your email, click the verification link, then log in again.');
        }
    } catch { badLogin(); }
});
$('forgot').onclick = () => {
    if (!$('email').reportValidity() || !$('email').value) return alert('Type your email first.');
    sendPasswordResetEmail(auth, $('email').value)
        .then(() => alert('If that account exists, a password email is on its way.')).catch(failed);
};
$('google').onclick = () => signInWithPopup(auth, new GoogleAuthProvider()).catch(failed);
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
    const ok = !!user && user.emailVerified;
    $('login').hidden = ok;
    $('app').hidden = !ok;
    if (!ok) return;
    $('login-form').reset();
    $('who').textContent = `${user.displayName || ''} ${user.email}`;
    const letter = (user.displayName || user.email)[0].toUpperCase();
    if (user.photoURL) {
        const img = el('img');
        img.referrerPolicy = 'no-referrer';
        img.src = user.photoURL;
        img.alt = letter;
        $('avatar').replaceChildren(img);
    } else $('avatar').textContent = letter;
    showTab('home');
    setDates();
    render();
    stop = onSnapshot(shared, snap => {
        expenses = snap.docs.map(d => ({ ...d.data(), id: d.id }))
            .sort((p, q) => String(p.date).localeCompare(String(q.date)) || p.created - q.created);
        render();
    }, failed);
    uploadOld().catch(failed);
});

if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(err => console.log('Offline mode unavailable:', err));
}
