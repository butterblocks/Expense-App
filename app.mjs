import { parseMoney, entriesToCsv, parseCsv, totalForMonth, filterEntries } from './core.mjs';

const DB_NAME = 'pocket-ledger-local-v1';
const STORE = 'expenses';
const CATEGORIES = ['Food', 'Transport', 'Home', 'Health', 'Shopping', 'Bills', 'Fun', 'Other'];
const currencySelect = document.querySelector('#currency');
const monthInput = document.querySelector('#month');
const form = document.querySelector('#expense-form');
const addPanel = document.querySelector('#add-panel');
const list = document.querySelector('#expense-list');
const searchInput = document.querySelector('#search');
const message = document.querySelector('#message');
let db;
let allEntries = [];

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
function transaction(mode, operation) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const store = tx.objectStore(STORE);
    let result;
    try { result = operation(store); } catch (error) { reject(error); return; }
    tx.oncomplete = () => resolve(result?.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Local save was cancelled.'));
  });
}
function readEntries() {
  return transaction('readonly', store => store.getAll());
}
function saveEntry(entry) {
  return transaction('readwrite', store => store.put(entry));
}
function removeEntry(id) {
  return transaction('readwrite', store => store.delete(id));
}
function addEntries(entries) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    entries.forEach(entry => store.add({ ...entry, id: crypto.randomUUID(), createdAt: new Date().toISOString() }));
    tx.oncomplete = () => resolve(entries.length);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Import was cancelled.'));
  });
}
function localDate() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}
function monthNow() { return localDate().slice(0, 7); }
function money(cents) {
  const currency = currencySelect.value;
  return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(cents / 100);
}
function safeText(value) {
  const span = document.createElement('span');
  span.textContent = value ?? '';
  return span.innerHTML;
}
function dateLabel(value) {
  const [year, month, day] = value.split('-').map(Number);
  return new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(year, month - 1, day));
}
function announce(text, error = false) {
  message.textContent = text;
  message.classList.toggle('error', error);
  message.classList.add('show');
  clearTimeout(announce.timer);
  announce.timer = setTimeout(() => message.classList.remove('show'), 3600);
}
function render() {
  const month = monthInput.value || monthNow();
  const monthEntries = allEntries.filter(entry => entry.date.startsWith(month));
  const visible = filterEntries(monthEntries, searchInput.value).sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || '').localeCompare(a.createdAt || ''));
  const total = totalForMonth(allEntries, month);
  document.querySelector('#month-total').textContent = money(total);
  document.querySelector('#entry-count').textContent = `${monthEntries.length} ${monthEntries.length === 1 ? 'entry' : 'entries'}`;
  document.querySelector('#month-caption').textContent = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' }).format(new Date(`${month}-15T12:00:00`));
  document.querySelector('#period-subtitle').textContent = `Spent in ${document.querySelector('#month-caption').textContent}`;
  if (!visible.length) {
    list.innerHTML = `<div class="empty"><div class="empty-orbit" aria-hidden="true"><span>＋</span></div><strong>${monthEntries.length ? 'Nothing matches that search' : 'No expenses yet'}</strong><p>${monthEntries.length ? 'Try a different word.' : 'Add one expense to start your ledger.'}</p>${monthEntries.length ? '' : '<button class="text-button" id="empty-add">Add an expense</button>'}</div>`;
    document.querySelector('#empty-add')?.addEventListener('click', openForm);
    return;
  }
  list.innerHTML = visible.map(entry => `<article class="expense-row"><div class="category-mark cat-${safeText(entry.category.toLowerCase())}" aria-hidden="true">${categoryGlyph(entry.category)}</div><div class="expense-copy"><strong>${safeText(entry.description)}</strong><span>${safeText(entry.category)} <i>·</i> ${dateLabel(entry.date)}${entry.note ? ` <i>·</i> ${safeText(entry.note)}` : ''}</span></div><div class="expense-amount">−${money(entry.amountCents)}</div><button class="delete-button" data-id="${safeText(entry.id)}" aria-label="Delete ${safeText(entry.description)}" title="Delete entry">×</button></article>`).join('');
  list.querySelectorAll('.delete-button').forEach(button => button.addEventListener('click', async () => {
    const entry = allEntries.find(item => item.id === button.dataset.id);
    if (!entry || !confirm(`Delete “${entry.description}” (${money(entry.amountCents)})?`)) return;
    await removeEntry(entry.id);
    await refresh();
    announce('Expense deleted.');
  }));
}
function categoryGlyph(category) {
  return ({ Food: 'F', Transport: 'T', Home: 'H', Health: '+', Shopping: 'S', Bills: 'B', Fun: '✳', Other: '•' })[category] || '•';
}
async function refresh() {
  allEntries = await readEntries();
  render();
}
function openForm() {
  addPanel.hidden = false;
  document.querySelector('#description').focus();
  addPanel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}
function closeForm() {
  addPanel.hidden = true;
  form.reset();
  document.querySelector('#date').value = localDate();
}
function download(name, contents, type) {
  const url = URL.createObjectURL(new Blob([contents], { type }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  const data = new FormData(form);
  try {
    const amountCents = parseMoney(data.get('amount'));
    const entry = {
      id: crypto.randomUUID(),
      date: data.get('date'),
      description: String(data.get('description')).trim(),
      category: data.get('category'),
      amountCents,
      note: String(data.get('note') || '').trim(),
      createdAt: new Date().toISOString()
    };
    if (!entry.description) throw new Error('Add a short description.');
    await saveEntry(entry);
    await refresh();
    closeForm();
    announce('Expense saved on this phone.');
  } catch (error) { announce(error.message || 'Could not save this expense.', true); }
});

document.querySelector('#add-expense').addEventListener('click', openForm);
document.querySelector('#cancel-add').addEventListener('click', closeForm);
document.querySelector('#cancel-add-bottom').addEventListener('click', closeForm);
document.querySelector('#export-csv').addEventListener('click', () => {
  if (!allEntries.length) { announce('There are no expenses to export yet.'); return; }
  const csv = '\uFEFF' + entriesToCsv([...allEntries].sort((a, b) => a.date.localeCompare(b.date)));
  download(`expenses-${localDate()}.csv`, csv, 'text/csv;charset=utf-8');
  announce('CSV exported. Open it in Excel to review or save as .xlsx.');
});
document.querySelector('#import-csv').addEventListener('change', async event => {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    const entries = parseCsv(await file.text());
    if (!entries.length) throw new Error('That CSV contains no expense rows.');
    if (!confirm(`Import ${entries.length} expense${entries.length === 1 ? '' : 's'}? They will be added to this phone. Importing the same file twice can create duplicates.`)) return;
    await addEntries(entries);
    await refresh();
    announce(`${entries.length} expenses imported.`);
  } catch (error) { announce(error.message || 'Could not import that CSV.', true); }
  finally { event.target.value = ''; }
});
monthInput.addEventListener('change', render);
searchInput.addEventListener('input', render);
currencySelect.addEventListener('change', () => {
  localStorage.setItem('expense-currency', currencySelect.value);
  render();
});

document.querySelector('#clear-data').addEventListener('click', async () => {
  if (!allEntries.length) { announce('There is no data to clear.'); return; }
  if (!confirm(`Permanently delete all ${allEntries.length} expenses from this phone? Export a CSV first if you want a backup.`)) return;
  if (prompt('Type DELETE to confirm') !== 'DELETE') { announce('Nothing was deleted.'); return; }
  await transaction('readwrite', store => store.clear());
  await refresh();
  announce('All local expenses deleted.');
});

currencySelect.value = localStorage.getItem('expense-currency') || 'USD';
monthInput.value = monthNow();
document.querySelector('#date').value = localDate();
try {
  db = await openDatabase();
  await refresh();
  document.querySelector('#loading').hidden = true;
  document.querySelector('#app').hidden = false;
} catch (error) {
  document.querySelector('#loading').textContent = 'Local storage is unavailable in this browser. Try Safari or another supported browser.';
  console.error('Local database startup failed', error);
}
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('./sw.js').catch(() => announce('Offline caching could not start.'));
}
