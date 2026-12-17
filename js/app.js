import * as db from './db.js';
import { interpret, testKey } from './ai.js';
import { buildQuotePdf, pdfFileName } from './pdf.js';
import { inr, totals, phoneKey, fmtDate, quoteLabel, norm, round2 } from './util.js';

const IS_IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

// ---------- tiny DOM helpers ----------
const view = document.getElementById('view');
const $ = (s, r = document) => r.querySelector(s);

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  let value;
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'class') el.className = v;
    else if (k === 'value') value = v;
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  for (const c of kids.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  if (value !== undefined) el.value = value;
  return el;
}

const fill = (el, ...kids) => el.replaceChildren(...kids.flat(Infinity).filter((k) => k != null && k !== false));

function toast(msg, ms = 3000) {
  const t = h('div', { class: 'toast' }, msg);
  document.body.append(t);
  setTimeout(() => t.remove(), ms);
}

function screen(title, { back } = {}, ...body) {
  fill(view, 
    h('header', { class: 'bar' },
      back ? h('a', { class: 'back', href: back, 'aria-label': 'Back' }, '‹') : h('span', { class: 'back' }),
      h('h1', {}, title),
      h('a', { class: 'home', href: '#/', 'aria-label': 'Home' }, '⌂')),
    h('main', { class: 'content' }, ...body),
  );
  window.scrollTo(0, 0);
}

const field = (label, input, hint) => h('label', { class: 'field' }, h('span', {}, label), input, hint ? h('small', {}, hint) : null);

// ---------- routing ----------
const routes = [
  [/^#?\/?$/, home],
  [/^#\/products$/, productsList],
  [/^#\/products\/(new|[\w-]+)$/, productEdit],
  [/^#\/customers$/, customersList],
  [/^#\/customers\/(new|[\w-]+)$/, customerEdit],
  [/^#\/settings$/, settingsScreen],
  [/^#\/new$/, newQuoteCustomer],
  [/^#\/new\/items$/, newQuoteItems],
  [/^#\/quotes$/, quotesList],
  [/^#\/quote\/([^/]+)(?:\/(\d+))?$/, quoteView],
];

async function router() {
  const hash = location.hash || '#/';
  for (const [re, fn] of routes) {
    const m = hash.match(re);
    if (m) {
      try { await fn(...m.slice(1).map((x) => x && decodeURIComponent(x))); }
      catch (e) { console.error(e); toast(e.message || String(e), 5000); }
      return;
    }
  }
  location.hash = '#/';
}
window.addEventListener('hashchange', () => { if (recog) { try { recog.abort(); } catch { /* ignore */ } recog = null; } router(); });

// ---------- draft (quote being made) ----------
const DRAFT_KEY = 'draft';
async function loadDraft() { return (await db.get('settings', DRAFT_KEY))?.value || null; }
async function saveDraft(d) { await db.put('settings', { key: DRAFT_KEY, value: d }); }
async function clearDraft() { await db.del('settings', DRAFT_KEY); }
function emptyDraft() {
  return { editingQuoteNo: null, customer: { id: '', name: '', phone: '', email: '', address: '' }, items: [], questions: [], notes: '', discount: 0, reply: '' };
}

// ---------- Home ----------
async function home() {
  const s = await db.getSettings();
  const draft = await loadDraft();
  screen(s.businessName || 'Quotes', {},
    !s.apiKey ? h('div', { class: 'notice' }, 'Add your Anthropic API key in ', h('a', { href: '#/settings' }, 'Settings'), ' so items can be understood from text and voice.') : null,
    draft && (draft.items.length || draft.customer.name)
      ? h('a', { class: 'card resume', href: draft.items.length || draft.customer.phone ? '#/new/items' : '#/new' },
        h('b', {}, 'Continue unsaved quote'), h('span', {}, `${draft.customer.name || 'No customer yet'} · ${draft.items.length} items`))
      : null,
    h('div', { class: 'big-actions' },
      h('a', { class: 'big primary', href: '#/new', onclick: async (e) => { e.preventDefault(); await startNewQuote(); } }, h('span', { class: 'ico' }, '+'), 'New quote'),
      h('a', { class: 'big', href: '#/quotes' }, h('span', { class: 'ico' }, '☰'), 'Old quotes')),
    h('div', { class: 'small-actions' },
      h('a', { href: '#/products' }, 'Products'),
      h('a', { href: '#/customers' }, 'Customers'),
      h('a', { href: '#/settings' }, 'Settings & backup')),
  );
}

async function startNewQuote() {
  const d = await loadDraft();
  if (d && (d.items.length || d.customer.name) && !confirm('Discard the unsaved quote and start a new one?')) {
    location.hash = '#/new/items';
    return;
  }
  await saveDraft(emptyDraft());
  if (location.hash === '#/new') router(); else location.hash = '#/new';
}

// ---------- Products ----------
async function productsList() {
  const products = (await db.getAll('products')).sort((a, b) => a.name.localeCompare(b.name));
  const list = h('div', { class: 'list' });
  const render = (q) => {
    const nq = norm(q);
    fill(list, ...products
      .filter((p) => !nq || norm(p.name).includes(nq) || (p.aliases || []).some((a) => norm(a).includes(nq)))
      .map((p) => h('a', { class: 'row', href: `#/products/${p.id}` },
        h('div', {}, h('b', {}, p.name), p.aliases?.length ? h('small', {}, p.aliases.join(', ')) : null),
        h('span', { class: 'price' }, inr(p.price)))));
    if (!list.children.length) list.append(h('p', { class: 'empty' }, products.length ? 'No match.' : 'No products yet. Add your common items so Claude can match them.'));
  };
  const search = h('input', { type: 'search', placeholder: 'Search products', oninput: (e) => render(e.target.value) });
  screen(`Products (${products.length})`, { back: '#/' },
    h('div', { class: 'toolbar' }, search, h('a', { class: 'btn primary', href: '#/products/new' }, '+ Add')),
    list);
  render('');
}

async function productEdit(id) {
  const isNew = id === 'new';
  const p = isNew ? { id: db.uid(), name: '', price: 0, aliases: [] } : await db.get('products', id);
  if (!p) { location.hash = '#/products'; return; }
  const name = h('input', { value: p.name, required: true, autocomplete: 'off' });
  const price = h('input', { type: 'number', inputmode: 'decimal', step: 'any', min: 0, value: p.price });
  const aliases = h('input', { value: (p.aliases || []).join(', '), autocomplete: 'off' });
  const save = async (e) => {
    e.preventDefault();
    if (!name.value.trim()) return toast('Name is required');
    const all = await db.getAll('products');
    if (all.some((o) => o.id !== p.id && norm(o.name) === norm(name.value))) return toast('A product with this name already exists');
    await db.put('products', {
      ...p, name: name.value.trim(), price: round2(price.value),
      aliases: aliases.value.split(',').map((a) => a.trim()).filter(Boolean),
      updatedAt: Date.now(), createdAt: p.createdAt || Date.now(),
    });
    toast('Saved');
    location.hash = '#/products';
  };
  screen(isNew ? 'Add product' : 'Edit product', { back: '#/products' },
    h('form', { class: 'form', onsubmit: save },
      field('Name', name),
      field('Standard price (₹)', price),
      field('Other names (optional)', aliases, 'Comma separated. Gujarati or short names you use, e.g. "nal, પાઇપ".'),
      h('button', { class: 'btn primary wide', type: 'submit' }, 'Save'),
      !isNew ? h('button', {
        class: 'btn danger wide', type: 'button',
        onclick: async () => { if (confirm(`Delete ${p.name}? Old quotes keep their copy.`)) { await db.del('products', p.id); location.hash = '#/products'; } },
      }, 'Delete') : null));
  if (isNew) name.focus();
}

// ---------- Customers ----------
async function customersList() {
  const customers = (await db.getAll('customers')).sort((a, b) => a.name.localeCompare(b.name));
  const list = h('div', { class: 'list' });
  const render = (q) => {
    const nq = norm(q), dq = phoneKey(q);
    fill(list, ...customers
      .filter((c) => !nq || norm(c.name).includes(nq) || (dq && phoneKey(c.phone).includes(dq)))
      .map((c) => h('a', { class: 'row', href: `#/customers/${c.id}` },
        h('div', {}, h('b', {}, c.name), h('small', {}, c.phone)))));
    if (!list.children.length) list.append(h('p', { class: 'empty' }, customers.length ? 'No match.' : 'No customers yet. They are saved automatically when you make a quote.'));
  };
  screen(`Customers (${customers.length})`, { back: '#/' },
    h('div', { class: 'toolbar' }, h('input', { type: 'search', placeholder: 'Search name or phone', oninput: (e) => render(e.target.value) }),
      h('a', { class: 'btn primary', href: '#/customers/new' }, '+ Add')),
    list);
  render('');
}

async function customerEdit(id) {
  const isNew = id === 'new';
  const c = isNew ? { id: db.uid(), name: '', phone: '', email: '', address: '' } : await db.get('customers', id);
  if (!c) { location.hash = '#/customers'; return; }
  const f = {
    name: h('input', { value: c.name, autocomplete: 'off' }),
    phone: h('input', { type: 'tel', value: c.phone, autocomplete: 'off' }),
    email: h('input', { type: 'email', value: c.email || '', autocomplete: 'off' }),
    address: h('textarea', { rows: 3, value: c.address || '' }),
  };
  const save = async (e) => {
    e.preventDefault();
    if (!f.name.value.trim() || !f.phone.value.trim()) return toast('Name and phone are required');
    const all = await db.getAll('customers');
    if (all.some((o) => o.id !== c.id && phoneKey(o.phone) === phoneKey(f.phone.value))) return toast('Another customer has this phone number');
    await db.put('customers', { ...c, name: f.name.value.trim(), phone: f.phone.value.trim(), email: f.email.value.trim(), address: f.address.value.trim(), updatedAt: Date.now() });
    toast('Saved');
    location.hash = '#/customers';
  };
  const quotes = isNew ? [] : (await db.getAll('quotes')).filter((q) => q.isLatest && q.customerId === c.id).sort((a, b) => b.createdAt - a.createdAt);
  screen(isNew ? 'Add customer' : 'Edit customer', { back: '#/customers' },
    h('form', { class: 'form', onsubmit: save },
      field('Name', f.name), field('Phone', f.phone), field('Email (optional)', f.email), field('Address (optional)', f.address),
      h('button', { class: 'btn primary wide', type: 'submit' }, 'Save'),
      !isNew ? h('button', {
        class: 'btn danger wide', type: 'button',
        onclick: async () => { if (confirm(`Delete ${c.name}? Old quotes keep their copy.`)) { await db.del('customers', c.id); location.hash = '#/customers'; } },
      }, 'Delete') : null),
    quotes.length ? h('section', {}, h('h2', {}, 'Quotes'), h('div', { class: 'list' }, quotes.map(quoteRow))) : null);
}

// ---------- Settings & backup ----------
async function settingsScreen() {
  const s = await db.getSettings();
  const inp = (k, attrs = {}) => h('input', { value: s[k] ?? '', autocomplete: 'off', ...attrs });
  const f = {
    apiKey: inp('apiKey', { type: 'text', class: 'secret', placeholder: 'sk-ant-...', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', 'data-1p-ignore': true, 'data-lpignore': 'true' }),
    model: inp('model'),
    businessName: inp('businessName'),
    businessPhone: inp('businessPhone', { type: 'tel' }),
    businessEmail: inp('businessEmail', { type: 'email' }),
    businessAddress: h('textarea', { rows: 2, value: s.businessAddress }),
    gstin: inp('gstin'),
    quotePrefix: inp('quotePrefix'),
    nextNumber: inp('nextNumber', { type: 'number', min: 1, inputmode: 'numeric' }),
    taxPercent: inp('taxPercent', { type: 'number', step: 'any', min: 0, inputmode: 'decimal' }),
    validityDays: inp('validityDays', { type: 'number', min: 1, inputmode: 'numeric' }),
    terms: h('textarea', { rows: 3, value: s.terms }),
    speechLang: h('select', { value: s.speechLang },
      h('option', { value: 'en-IN' }, 'English (India)'), h('option', { value: 'gu-IN' }, 'ગુજરાતી (Gujarati)'), h('option', { value: 'hi-IN' }, 'हिन्दी (Hindi)')),
  };
  f.speechLang.value = s.speechLang;
  const collect = () => {
    const out = { ...s };
    for (const [k, el] of Object.entries(f)) out[k] = el.value.trim();
    out.nextNumber = Math.max(1, parseInt(out.nextNumber, 10) || 1);
    out.taxPercent = Number(out.taxPercent) || 0;
    out.validityDays = Number(out.validityDays) || 15;
    out.model = out.model || db.DEFAULT_SETTINGS.model;
    return out;
  };
  const save = async (e) => { e.preventDefault(); await db.saveSettings(collect()); toast('Settings saved'); };
  // Save automatically whenever a field changes, so nothing is lost if Save isn't tapped.
  const autosave = async () => { await db.saveSettings(collect()); };
  const test = async () => {
    const k = f.apiKey.value.trim();
    if (!k) return toast('Paste a key first');
    toast('Checking key…', 1500);
    try { await testKey(k, f.model.value.trim()); await autosave(); toast('Key works and is saved ✓'); }
    catch (e) { toast('Key check failed: ' + (e.status === 401 ? 'key rejected' : e.message), 6000); }
  };

  // Build the backup file up front so the share sheet opens straight from the tap (iPhone requirement).
  let backup = null;
  const backupShare = h('button', { class: 'btn wide', disabled: true, onclick: () => shareFile(backup) }, 'Share backup (WhatsApp, Drive, email)…');
  const backupDl = h('button', { class: 'btn wide', disabled: true, onclick: () => saveFile(backup) }, 'Download backup (.json)');
  backupFile().then((f) => { backup = f; backupShare.disabled = false; backupDl.disabled = false; });
  const importInput = h('input', { type: 'file', accept: 'application/json,.json', hidden: true, onchange: (e) => importBackup(e.target.files[0]) });

  screen('Settings', { back: '#/' },
    h('form', { class: 'form', onsubmit: save, onchange: autosave, oninput: autosave, autocomplete: 'off' },
      h('h2', {}, 'Claude'),
      field('Anthropic API key', f.apiKey, 'Stored only on this phone. Used to understand typed and spoken items.'),
      h('button', { class: 'btn', type: 'button', onclick: test }, 'Test key'),
      field('Model', f.model, 'Default claude-haiku-5-5 (small and cheap).'),
      field('Voice input language', f.speechLang),
      h('h2', {}, 'Business (shown on the PDF)'),
      field('Business name', f.businessName), field('Phone', f.businessPhone), field('Email', f.businessEmail),
      field('Address', f.businessAddress), field('GSTIN (optional)', f.gstin),
      h('h2', {}, 'Quotes'),
      h('div', { class: 'two' }, field('Number prefix', f.quotePrefix), field('Next number', f.nextNumber)),
      h('div', { class: 'two' }, field('Tax % (0 = none)', f.taxPercent), field('Valid for (days)', f.validityDays)),
      field('Terms (printed at the bottom)', f.terms),
      h('button', { class: 'btn primary wide', type: 'submit' }, 'Save settings')),
    h('section', { class: 'form' },
      h('h2', {}, 'Backup'),
      h('p', { class: 'muted' }, 'Data lives only on this phone. Export a backup regularly and keep it on WhatsApp, Drive or email.'),
      backupShare, backupDl,
      h('button', { class: 'btn wide', onclick: () => importInput.click() }, 'Import backup…'),
      importInput),
    h('p', { class: 'muted center' }, 'Quote Maker POC'));
}

async function backupFile() {
  const data = { app: 'quotemaker', format: 1, exportedAt: new Date().toISOString() };
  for (const st of db.STORES) data[st] = await db.getAll(st);
  data.settings = data.settings.filter((x) => x.key === 'main').map(({ apiKey, ...rest }) => rest); // never export the key
  const name = `quotemaker-backup-${new Date().toISOString().slice(0, 10)}.json`;
  return new File([JSON.stringify(data, null, 1)], name, { type: 'application/json' });
}

async function importBackup(file) {
  if (!file) return;
  let data;
  try { data = JSON.parse(await file.text()); } catch { return toast('That file is not a valid backup'); }
  if (data.app !== 'quotemaker' || !Array.isArray(data.quotes) || !Array.isArray(data.products) || !Array.isArray(data.customers)) {
    return toast('That file is not a Quote Maker backup');
  }
  if (!confirm(`Replace ALL data on this phone with the backup from ${data.exportedAt?.slice(0, 10) || 'unknown date'}?\n` +
    `${data.products.length} products, ${data.customers.length} customers, ${data.quotes.length} quote versions.`)) return;
  const current = await db.getSettings();
  for (const st of ['products', 'customers', 'quotes']) { await db.clear(st); await db.putMany(st, data[st]); }
  const s = (data.settings || [])[0];
  if (s) await db.saveSettings({ ...current, ...s, apiKey: current.apiKey });
  toast('Backup imported');
  router();
}

// Share a file. Must be called directly from a tap with the file already built.
async function shareFile(file) {
  if (!file) return;
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file] }); } // files only: WhatsApp drops the file if text is added
    catch (e) { if (e.name !== 'AbortError') toast('Could not share: ' + e.message, 5000); }
  } else {
    toast('Sharing files is not supported here. Downloading instead.');
    download(file, file.name);
  }
}

// Save a file to the phone. On iPhone the share sheet's "Save to Files" is the reliable way.
function saveFile(file) {
  if (!file) return;
  if (IS_IOS && navigator.canShare && navigator.canShare({ files: [file] })) return shareFile(file);
  download(file, file.name);
}

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

// ---------- New quote: step 1, customer ----------
async function newQuoteCustomer() {
  const d = (await loadDraft()) || emptyDraft();
  const customers = await db.getAll('customers');
  const c = d.customer;
  const f = {
    name: h('input', { value: c.name, autocomplete: 'off', placeholder: 'Customer name' }),
    phone: h('input', { type: 'tel', value: c.phone, autocomplete: 'off', placeholder: 'Mobile number' }),
    email: h('input', { type: 'email', value: c.email, autocomplete: 'off' }),
    address: h('textarea', { rows: 2, value: c.address }),
  };
  let selectedId = c.id || '';
  const sugg = h('div', { class: 'suggest' });
  const pick = (cu) => {
    selectedId = cu.id;
    f.name.value = cu.name; f.phone.value = cu.phone; f.email.value = cu.email || ''; f.address.value = cu.address || '';
    fill(sugg);
  };
  const suggest = (q, byPhone) => {
    const nq = norm(q), dq = phoneKey(q);
    if ((byPhone ? dq.length < 3 : nq.length < 1)) return fill(sugg);
    const m = customers.filter((cu) => byPhone ? phoneKey(cu.phone).includes(dq) : norm(cu.name).includes(nq)).slice(0, 6);
    fill(sugg, ...m.map((cu) => h('button', { type: 'button', class: 'sugg', onclick: () => pick(cu) }, h('b', {}, cu.name), ' ', h('small', {}, cu.phone))));
  };
  f.name.addEventListener('input', () => { selectedId = ''; suggest(f.name.value, false); });
  f.phone.addEventListener('input', () => { selectedId = ''; suggest(f.phone.value, true); });

  const next = async (e) => {
    e.preventDefault();
    const name = f.name.value.trim(), phone = f.phone.value.trim();
    if (!name || !phone) return toast('Customer name and phone are required');
    if (phoneKey(phone).length < 10) return toast('Enter a 10-digit mobile number');
    const match = customers.find((cu) => phoneKey(cu.phone) === phoneKey(phone));
    d.customer = { id: selectedId || match?.id || '', name, phone, email: f.email.value.trim(), address: f.address.value.trim() };
    await saveDraft(d);
    location.hash = '#/new/items';
  };
  screen(d.editingQuoteNo ? `Edit ${d.editingQuoteNo}: customer` : 'New quote: customer', { back: '#/' },
    h('form', { class: 'form', onsubmit: next },
      field('Name', f.name), sugg, field('Phone', f.phone),
      h('details', { open: !!(c.email || c.address) }, h('summary', {}, 'Email and address (optional)'),
        field('Email', f.email), field('Address', f.address)),
      h('button', { class: 'btn primary wide', type: 'submit' }, 'Next: items →')));
  if (!c.name) f.name.focus();
}

// ---------- New quote: step 2, items + editable preview ----------
let recog = null;

async function newQuoteItems() {
  const d = await loadDraft();
  if (!d || !d.customer.name) { location.hash = '#/new'; return; }
  const s = await db.getSettings();
  let products = await db.getAll('products');
  const byId = () => Object.fromEntries(products.map((p) => [p.id, p]));
  const persist = () => saveDraft(d);

  // --- input area ---
  const input = h('textarea', { rows: 3, value: d.pending || '', oninput: () => { d.pending = input.value; persist(); }, placeholder: 'Type or speak items, e.g. "10 PVC pipe 4 inch, 5 elbow at 45" or "be kilo khili 120 ma"', enterkeyhint: 'send' });
  const status = h('div', { class: 'status' }, d.reply || '');
  const questionsBox = h('div', { class: 'questions' });
  const sendBtn = h('button', { class: 'btn primary', type: 'button', onclick: () => send() }, 'Add');
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let lang = s.speechLang === 'gu-IN' ? 'gu-IN' : 'en-IN';
  const langBtn = h('button', { class: 'btn lang', type: 'button', title: 'Voice language', onclick: () => {
    lang = lang === 'en-IN' ? 'gu-IN' : 'en-IN';
    langBtn.textContent = lang === 'gu-IN' ? 'ગુ' : 'EN';
    db.getSettings().then((cur) => db.saveSettings({ ...cur, speechLang: lang }));
  } }, lang === 'gu-IN' ? 'ગુ' : 'EN');
  const micBtn = h('button', { class: 'btn mic', type: 'button', 'aria-label': 'Speak', onclick: () => toggleMic() }, '🎤');

  // Stop listening. iPhone Safari often ignores stop() or never fires onend,
  // so reset the button straight away and force-abort if it keeps going.
  function stopMic() {
    const r = recog;
    recog = null;
    micBtn.classList.remove('on');
    micBtn.textContent = '🎤';
    if (!r) return;
    try { r.stop(); } catch { /* ignore */ }
    setTimeout(() => { try { r.abort(); } catch { /* ignore */ } }, 600);
  }

  function toggleMic() {
    if (!SR) { toast('Voice typing is not available here. Tap the mic on your keyboard instead.', 5000); input.focus(); return; }
    if (recog) { stopMic(); return; }
    const base = input.value ? input.value.replace(/\s*$/, ' ') : '';
    const r = new SR();
    recog = r;
    r.lang = lang;
    r.interimResults = true;
    r.continuous = !IS_IOS;
    r.onresult = (ev) => {
      if (recog !== r) return; // ignore late results after stopping
      let txt = '';
      for (let i = 0; i < ev.results.length; i++) txt += ev.results[i][0].transcript;
      input.value = base + txt;
      d.pending = input.value; persist();
    };
    r.onerror = (ev) => {
      if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') toast('Microphone blocked. Allow it in settings, or use the mic on your keyboard.', 6000);
      else if (ev.error !== 'no-speech' && ev.error !== 'aborted') toast('Voice error: ' + ev.error);
      if (recog === r) stopMic();
    };
    r.onend = () => { if (recog === r) stopMic(); };
    try { r.start(); micBtn.classList.add('on'); micBtn.textContent = '■'; }
    catch { recog = null; toast('Could not start voice. Use the mic on your keyboard.'); }
  }

  async function send(textOverride) {
    const message = (textOverride ?? input.value).trim();
    if (!message) return;
    if (recog) stopMic();
    sendBtn.disabled = true; sendBtn.textContent = '…';
    status.textContent = 'Understanding…';
    status.className = 'status busy';
    try {
      const res = await interpret({ apiKey: s.apiKey, model: s.model, products, items: d.items, message });
      applyOps(res.ops);
      d.questions = [...(d.questions || []), ...res.questions.map((q) => ({ ...q, options: [...new Set(q.options.map((o) => findProduct(o)?.id).filter(Boolean))] }))];
      d.reply = res.reply;
      status.textContent = res.reply;
      status.className = 'status';
      if (!textOverride) { input.value = ''; d.pending = ''; }
      await persist();
      renderQuestions(); renderItems();
    } catch (e) {
      status.textContent = e.message;
      status.className = 'status error';
    } finally {
      sendBtn.disabled = false; sendBtn.textContent = 'Add';
    }
  }

  // Apply Claude's edits. Standard prices come from the catalog here, not from Claude.
  function findProduct(ref) {
    if (!ref) return null;
    return byId()[ref] || products.find((p) => norm(p.name) === norm(ref)) || null;
  }

  function applyOps(ops) {
    const removed = new Set();
    for (const op of ops) {
      const idx = op.line - 1;
      if (op.op === 'add') {
        const p = findProduct(op.product_id) || findProduct(op.name);
        const qty = op.qty > 0 ? op.qty : 1;
        if (p) {
          const price = op.unit_price >= 0 ? op.unit_price : p.price;
          d.items.push({ uid: db.uid(), productId: p.id, name: p.name, qty, unitPrice: round2(price), stdPrice: p.price, isNew: false, heardAs: op.heard_as });
        } else {
          d.items.push({ uid: db.uid(), productId: '', name: op.name || op.heard_as, qty, unitPrice: op.unit_price >= 0 ? round2(op.unit_price) : 0, stdPrice: null, isNew: true, heardAs: op.heard_as });
        }
      } else if (op.op === 'update' && d.items[idx]) {
        const it = d.items[idx];
        if (op.qty >= 0) it.qty = op.qty;
        if (op.unit_price >= 0) it.unitPrice = round2(op.unit_price);
      } else if (op.op === 'remove' && d.items[idx]) {
        removed.add(d.items[idx].uid);
      }
    }
    d.items = d.items.filter((it) => !removed.has(it.uid));
  }

  // --- ambiguity questions ---
  function renderQuestions() {
    const map = byId();
    fill(questionsBox, ...(d.questions || []).map((q, qi) => {
      const done = async () => { d.questions.splice(qi, 1); await persist(); renderQuestions(); renderItems(); };
      return h('div', { class: 'question' },
        h('p', {}, h('b', {}, `"${q.heard_as}"`), ' — ', q.question),
        h('div', { class: 'opts' },
          q.options.map((id) => map[id] && h('button', { class: 'btn small', type: 'button', onclick: () => {
            const p = map[id];
            const price = q.unit_price >= 0 ? q.unit_price : p.price;
            d.items.push({ uid: db.uid(), productId: p.id, name: p.name, qty: q.qty > 0 ? q.qty : 1, unitPrice: round2(price), stdPrice: p.price, isNew: false, heardAs: q.heard_as });
            done();
          } }, `${map[id].name} (${inr(map[id].price)})`)),
          h('button', { class: 'btn small ghost', type: 'button', onclick: () => {
            d.items.push({ uid: db.uid(), productId: '', name: q.heard_as, qty: q.qty > 0 ? q.qty : 1, unitPrice: q.unit_price >= 0 ? round2(q.unit_price) : 0, stdPrice: null, isNew: true, heardAs: q.heard_as });
            done();
          } }, '+ New item'),
          h('button', { class: 'btn small ghost', type: 'button', onclick: done }, 'Skip')));
    }));
  }

  // --- editable items table (typed edits never call Claude) ---
  const itemsBox = h('div', { class: 'items' });
  const totalsBox = h('div', { class: 'totals' });
  const discount = h('input', { type: 'number', inputmode: 'decimal', min: 0, step: 'any', value: d.discount || '', placeholder: '0',
    oninput: () => { d.discount = Math.max(0, Number(discount.value) || 0); renderTotals(); persist(); } });
  const notes = h('textarea', { rows: 2, value: d.notes || '', placeholder: 'Notes for the customer (optional)', oninput: () => { d.notes = notes.value; persist(); } });
  const productNames = h('datalist', { id: 'product-names' }, products.map((p) => h('option', { value: p.name })));

  const tSub = h('span'), tTax = h('span'), tTotal = h('span'), taxLabel = h('span');
  const taxRow = h('div', {}, taxLabel, tTax);
  fill(totalsBox,
    h('div', {}, h('span', {}, 'Subtotal'), tSub),
    h('div', {}, h('span', {}, 'Discount ₹'), discount),
    taxRow,
    h('div', { class: 'grand' }, h('span', {}, 'Total'), tTotal));
  function renderTotals() {
    const t = totals(d.items, d.discount, s.taxPercent);
    tSub.textContent = inr(t.subtotal);
    taxRow.hidden = !t.taxPercent;
    taxLabel.textContent = `Tax ${t.taxPercent}%`;
    tTax.textContent = inr(t.tax);
    tTotal.textContent = inr(t.total);
  }

  function renderItems() {
    if (!d.items.length) {
      fill(itemsBox, h('p', { class: 'empty' }, 'No items yet. Type or speak them above, or add a line by hand.'));
    } else {
      fill(itemsBox, ...d.items.map((it, i) => {
        const amount = h('span', { class: 'amt' }, inr(it.qty * it.unitPrice));
        const hint = h('small', { class: 'hint' });
        const setHint = () => {
          fill(hint, 
            it.isNew ? h('span', { class: 'badge new' }, 'NEW product') : null,
            !it.isNew && it.stdPrice != null && round2(it.unitPrice) !== round2(it.stdPrice)
              ? h('span', { class: 'badge' }, `std ${inr(it.stdPrice)}, this quote only`) : null,
            it.isNew && !it.unitPrice ? h('span', { class: 'badge warn' }, 'enter price') : null);
        };
        setHint();
        const upd = () => { amount.textContent = inr(it.qty * it.unitPrice); setHint(); renderTotals(); persist(); };
        const name = h('input', { class: 'name', value: it.name, list: 'product-names', onchange: () => {
          const p = products.find((pp) => norm(pp.name) === norm(name.value));
          it.name = name.value.trim();
          if (p) {
            const wasStd = it.isNew || it.stdPrice == null || it.unitPrice === it.stdPrice;
            it.productId = p.id; it.name = p.name; it.stdPrice = p.price; it.isNew = false;
            if (wasStd || !it.unitPrice) { it.unitPrice = p.price; price.value = p.price; }
          } else if (it.productId) {
            const p0 = byId()[it.productId];
            if (!p0 || norm(p0.name) !== norm(it.name)) { it.productId = ''; it.isNew = true; it.stdPrice = null; }
          } else it.isNew = true;
          upd();
        } });
        const qty = h('input', { type: 'number', inputmode: 'decimal', step: 'any', min: 0, value: it.qty, oninput: () => { it.qty = Math.max(0, Number(qty.value) || 0); upd(); } });
        const price = h('input', { type: 'number', inputmode: 'decimal', step: 'any', min: 0, value: it.unitPrice, oninput: () => { it.unitPrice = Math.max(0, Number(price.value) || 0); upd(); } });
        return h('div', { class: 'item' },
          h('div', { class: 'item-top' }, h('span', { class: 'n' }, i + 1), name,
            h('button', { class: 'x', type: 'button', 'aria-label': 'Remove', onclick: () => { d.items.splice(i, 1); persist(); renderItems(); } }, '×')),
          hint,
          h('div', { class: 'item-nums' },
            h('label', {}, 'Qty', qty), h('label', {}, 'Price ₹', price), amount));
      }));
    }
    renderTotals();
  }

  const addLine = () => { d.items.push({ uid: db.uid(), productId: '', name: '', qty: 1, unitPrice: 0, stdPrice: null, isNew: true, heardAs: '' }); persist(); renderItems(); itemsBox.lastElementChild?.querySelector('.name')?.focus(); };

  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });

  async function saveQuote() {
    const items = d.items.filter((it) => it.name.trim());
    if (!items.length) return toast('Add at least one item');
    if (items.some((it) => !(it.qty > 0))) return toast('Every item needs a quantity');
    const zero = items.filter((it) => !it.unitPrice);
    if (zero.length && !confirm(`${zero.map((z) => z.name).join(', ')} ha${zero.length > 1 ? 've' : 's'} no price. Save anyway?`)) return;
    if (d.questions?.length && !confirm('Some items still need an answer above and will be left out. Save anyway?')) return;
    const quote = await commitQuote(d, items);
    await clearDraft();
    toast(`Saved ${quoteLabel(quote)}`);
    location.hash = `#/quote/${encodeURIComponent(quote.quoteNo)}`;
  }

  const c = d.customer;
  screen(d.editingQuoteNo ? `Edit ${d.editingQuoteNo}` : 'New quote', { back: '#/new' },
    h('a', { class: 'cust', href: '#/new' }, h('b', {}, c.name), ` · ${c.phone}`, h('span', { class: 'chg' }, 'change')),
    h('div', { class: 'composer' }, input,
      h('div', { class: 'composer-actions' }, micBtn, langBtn, h('span', { class: 'grow' }), sendBtn)),
    status,
    !s.apiKey ? h('div', { class: 'notice' }, 'No API key yet: add one in ', h('a', { href: '#/settings' }, 'Settings'), '. You can still add lines by hand below.') : null,
    questionsBox,
    h('h2', {}, 'Items'),
    itemsBox, productNames,
    h('button', { class: 'btn wide ghost', type: 'button', onclick: addLine }, '+ Add line by hand'),
    totalsBox,
    notes,
    h('div', { class: 'sticky-actions' },
      h('button', { class: 'btn ghost', type: 'button', onclick: async () => { if (confirm('Discard this quote?')) { await clearDraft(); location.hash = '#/'; } } }, 'Discard'),
      h('button', { class: 'btn primary', type: 'button', onclick: saveQuote }, d.editingQuoteNo ? 'Save new version' : 'Save quote')));
  renderQuestions(); renderItems();
}

// Save customer, new products and the quote (as a new version when editing).
async function commitQuote(d, items) {
  const now = Date.now();
  const s = await db.getSettings();

  // Customer: match by phone, else create.
  const customers = await db.getAll('customers');
  let cust = (d.customer.id && customers.find((x) => x.id === d.customer.id)) || customers.find((x) => phoneKey(x.phone) === phoneKey(d.customer.phone));
  cust = { ...(cust || { id: db.uid(), createdAt: now }), name: d.customer.name, phone: d.customer.phone,
    email: d.customer.email || cust?.email || '', address: d.customer.address || cust?.address || '', updatedAt: now };
  await db.put('customers', cust);

  // New products join the list at the price used. Existing standard prices never change here.
  const products = await db.getAll('products');
  for (const it of items) {
    if (it.productId && products.some((p) => p.id === it.productId)) continue;
    const existing = products.find((p) => norm(p.name) === norm(it.name));
    if (existing) { it.productId = existing.id; it.stdPrice = existing.price; it.isNew = false; continue; }
    const p = { id: db.uid(), name: it.name.trim(), price: round2(it.unitPrice), aliases: it.heardAs && norm(it.heardAs) !== norm(it.name) ? [it.heardAs] : [], createdAt: now, updatedAt: now };
    await db.put('products', p);
    products.push(p);
    it.productId = p.id; it.stdPrice = p.price; it.wasNew = true; it.isNew = false;
  }

  let quoteNo, version = 1, firstCreatedAt = now;
  const all = await db.getAll('quotes');
  if (d.editingQuoteNo) {
    const versions = all.filter((q) => q.quoteNo === d.editingQuoteNo);
    quoteNo = d.editingQuoteNo;
    version = Math.max(0, ...versions.map((q) => q.version)) + 1;
    firstCreatedAt = Math.min(...versions.map((q) => q.firstCreatedAt || q.createdAt), now);
    for (const v of versions) if (v.isLatest) await db.put('quotes', { ...v, isLatest: false });
  } else {
    const year = new Date().getFullYear();
    let n = s.nextNumber || 1;
    const taken = new Set(all.map((q) => q.quoteNo));
    do { quoteNo = `${s.quotePrefix || 'Q'}-${year}-${String(n).padStart(4, '0')}`; n++; } while (taken.has(quoteNo));
    await db.saveSettings({ ...s, nextNumber: n });
  }
  const clean = items.map((it) => ({ productId: it.productId, name: it.name.trim(), qty: Number(it.qty), unitPrice: round2(it.unitPrice), stdPrice: it.stdPrice ?? null, wasNew: !!it.wasNew }));
  const quote = {
    id: db.uid(), quoteNo, version, isLatest: true, createdAt: now, firstCreatedAt,
    customerId: cust.id, customer: { name: cust.name, phone: cust.phone, email: cust.email, address: cust.address },
    items: clean, discount: Number(d.discount) || 0, notes: d.notes || '',
    totals: totals(clean, d.discount, s.taxPercent),
  };
  await db.put('quotes', quote);
  return quote;
}

// ---------- Old quotes ----------
function quoteRow(q) {
  return h('a', { class: 'row', href: `#/quote/${encodeURIComponent(q.quoteNo)}` },
    h('div', {}, h('b', {}, q.customer.name), h('small', {}, `${quoteLabel(q)} · ${fmtDate(q.createdAt)} · ${q.items.length} items`)),
    h('span', { class: 'price' }, inr(q.totals.total)));
}

async function quotesList() {
  const all = await db.getAll('quotes');
  const latest = all.filter((q) => q.isLatest).sort((a, b) => b.createdAt - a.createdAt);
  const list = h('div', { class: 'list' });
  const search = h('input', { type: 'search', placeholder: 'Name, phone, quote no. or product' });
  const from = h('input', { type: 'date' });
  const to = h('input', { type: 'date' });
  const render = () => {
    const nq = norm(search.value), dq = phoneKey(search.value);
    const f = from.value ? new Date(from.value + 'T00:00').getTime() : -Infinity;
    const t = to.value ? new Date(to.value + 'T23:59:59').getTime() : Infinity;
    const res = latest.filter((q) => {
      if (q.createdAt < f || q.createdAt > t) return false;
      if (!nq) return true;
      return norm(q.customer.name).includes(nq) || norm(q.quoteNo).includes(nq) ||
        (dq.length >= 3 && phoneKey(q.customer.phone).includes(dq)) ||
        q.items.some((it) => norm(it.name).includes(nq));
    });
    fill(list, ...res.map(quoteRow));
    if (!res.length) list.append(h('p', { class: 'empty' }, latest.length ? 'No quotes match.' : 'No quotes yet.'));
  };
  for (const el of [search, from, to]) el.addEventListener('input', render);
  screen(`Old quotes (${latest.length})`, { back: '#/' },
    h('div', { class: 'toolbar' }, search),
    h('div', { class: 'two dates' }, field('From', from), field('To', to)),
    list);
  render();
}

async function quoteView(quoteNo, versionStr) {
  const versions = (await db.getAll('quotes')).filter((q) => q.quoteNo === quoteNo).sort((a, b) => a.version - b.version);
  if (!versions.length) { location.hash = '#/quotes'; return; }
  const q = versionStr ? versions.find((v) => v.version === Number(versionStr)) || versions.at(-1) : versions.find((v) => v.isLatest) || versions.at(-1);
  const s = await db.getSettings();
  const t = q.totals;

  let pdf = null;
  const shareBtn = h('button', { class: 'btn primary', disabled: true, onclick: () => shareFile(pdf) }, 'Preparing PDF…');
  const dlBtn = h('button', { class: 'btn', disabled: true, onclick: () => saveFile(pdf) }, IS_IOS ? 'Save PDF' : 'Download PDF');
  buildQuotePdf(q, s)
    .then((blob) => {
      pdf = new File([blob], pdfFileName(q), { type: 'application/pdf' });
      shareBtn.disabled = false; dlBtn.disabled = false; shareBtn.textContent = 'Share PDF';
    })
    .catch((e) => { shareBtn.textContent = 'PDF failed'; toast('Could not make PDF: ' + e.message, 6000); });
  const edit = async (asNew) => {
    const draft = await loadDraft();
    if (draft && (draft.items.length || draft.customer.name) && !confirm('Discard the other unsaved quote?')) return;
    const products = Object.fromEntries((await db.getAll('products')).map((p) => [p.id, p]));
    await saveDraft({
      ...emptyDraft(),
      editingQuoteNo: asNew ? null : q.quoteNo,
      customer: { id: q.customerId, ...q.customer },
      items: q.items.map((it) => ({ uid: db.uid(), productId: it.productId, name: it.name, qty: it.qty, unitPrice: it.unitPrice,
        stdPrice: products[it.productId]?.price ?? it.stdPrice, isNew: !products[it.productId], heardAs: '' })),
      notes: q.notes, discount: q.discount,
    });
    location.hash = asNew ? '#/new' : '#/new/items';
  };

  screen(quoteLabel(q), { back: '#/quotes' },
    versions.length > 1 ? h('div', { class: 'versions' }, 'Versions: ', versions.map((v) =>
      h('a', { class: 'chip' + (v.id === q.id ? ' on' : ''), href: `#/quote/${encodeURIComponent(quoteNo)}/${v.version}` }, `v${v.version}`))) : null,
    !q.isLatest ? h('div', { class: 'notice' }, 'This is an older version. ', h('a', { href: `#/quote/${encodeURIComponent(quoteNo)}` }, 'See latest')) : null,
    h('div', { class: 'card' },
      h('b', {}, q.customer.name), h('div', {}, q.customer.phone),
      q.customer.email ? h('div', {}, q.customer.email) : null,
      q.customer.address ? h('div', { class: 'muted' }, q.customer.address) : null,
      h('div', { class: 'muted' }, `${fmtDate(q.createdAt)}${q.version > 1 ? ` (first made ${fmtDate(q.firstCreatedAt)})` : ''}`)),
    h('table', { class: 'qt' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Item'), h('th', {}, 'Qty'), h('th', {}, 'Rate'), h('th', {}, 'Amount'))),
      h('tbody', {}, q.items.map((it) => h('tr', {},
        h('td', {}, it.name, it.stdPrice != null && it.unitPrice !== it.stdPrice ? h('small', { class: 'hint' }, ` std ${inr(it.stdPrice)}`) : null),
        h('td', {}, it.qty), h('td', {}, inr(it.unitPrice)), h('td', {}, inr(it.qty * it.unitPrice)))))),
    h('div', { class: 'totals' },
      h('div', {}, h('span', {}, 'Subtotal'), h('span', {}, inr(t.subtotal))),
      t.discount ? h('div', {}, h('span', {}, 'Discount'), h('span', {}, '− ' + inr(t.discount))) : null,
      t.taxPercent ? h('div', {}, h('span', {}, `Tax ${t.taxPercent}%`), h('span', {}, inr(t.tax))) : null,
      h('div', { class: 'grand' }, h('span', {}, 'Total'), h('span', {}, inr(t.total)))),
    q.notes ? h('p', { class: 'muted' }, 'Notes: ' + q.notes) : null,
    h('div', { class: 'actions-grid' },
      shareBtn, dlBtn,
      h('button', { class: 'btn', onclick: () => edit(false) }, 'Edit (new version)'),
      h('button', { class: 'btn ghost', onclick: () => edit(true) }, 'Copy to new quote')));
}

// ---------- boot ----------
db.persist();
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('./sw.js').then((reg) => reg.update()).catch(() => {});
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController && !reloaded) { reloaded = true; location.reload(); }
  });
}
router();
