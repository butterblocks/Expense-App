const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function parseMoney(value) {
  const raw = String(value ?? '').trim().replace(/^\$/, '');
  if (/^-/.test(raw)) throw new Error('Amount must be positive.');
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(raw)) {
    throw new Error('Enter a valid amount with up to two decimal places.');
  }
  const [whole, fraction = ''] = raw.replaceAll(',', '').split('.');
  const cents = Number(whole) * 100 + Number((fraction + '00').slice(0, 2));
  if (!Number.isSafeInteger(cents) || cents <= 0) throw new Error('Amount must be positive.');
  return cents;
}

function validDate(value) {
  if (!DATE_RE.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function escapeCsv(value) {
  const text = String(value ?? '');
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function entriesToCsv(entries) {
  const rows = [['date', 'description', 'category', 'amount', 'note']];
  for (const entry of entries) {
    const dollars = Math.floor(entry.amountCents / 100);
    const cents = String(entry.amountCents % 100).padStart(2, '0');
    rows.push([entry.date, entry.description, entry.category, `${dollars}.${cents}`, entry.note ?? '']);
  }
  return rows.map(row => row.map(escapeCsv).join(',')).join('\r\n');
}

function parseRows(text) {
  const input = String(text ?? '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [], field = '', quoted = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quoted) {
      if (ch === '"' && input[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"' && field === '') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && input[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += ch;
  }
  if (quoted) throw new Error('CSV has an unclosed quoted field.');
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows.filter(r => r.some(cell => cell.trim() !== ''));
}

export function parseCsv(text) {
  const rows = parseRows(text);
  if (!rows.length) return [];
  const headers = rows.shift().map(value => value.trim().toLowerCase());
  const required = ['date', 'description', 'category', 'amount', 'note'];
  if (required.some(key => !headers.includes(key))) throw new Error('CSV must include the required columns: date, description, category, amount, note.');
  const index = Object.fromEntries(required.map(key => [key, headers.indexOf(key)]));
  return rows.map((row, i) => {
    const value = key => row[index[key]] ?? '';
    const date = value('date').trim();
    const description = value('description').trim();
    const category = value('category').trim();
    if (!validDate(date)) throw new Error(`Row ${i + 2}: invalid date.`);
    if (!description || !category) throw new Error(`Row ${i + 2}: description and category are required.`);
    return { date, description, category, amountCents: parseMoney(value('amount')), note: value('note') };
  });
}

export function totalForMonth(entries, month) {
  return entries.reduce((sum, entry) => entry.date.startsWith(month) ? sum + entry.amountCents : sum, 0);
}

export function filterEntries(entries, query) {
  const needle = String(query ?? '').trim().toLocaleLowerCase();
  if (!needle) return [...entries];
  return entries.filter(entry => [entry.description, entry.category, entry.note].some(value => String(value ?? '').toLocaleLowerCase().includes(needle)));
}
