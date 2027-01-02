// Paste your Supabase project URL and publishable (anon) key. Never the service_role key.
const URL_ = 'https://tacuyruhuqqinidjxpam.supabase.co', KEY = 'sb_publishable_fY2r24cv6WGJBuyEF4SUIA_A79tUxDM';
// The next reporting step for a case: [label, due date (IST), is it late?, due time]
function nextStep(c, today) {
  if (c.closed_at) return null;
  const tz = 'Asia/Kolkata';
  if (!c.report_24h_at) {
    const due = new Date(new Date(c.awareness_at).getTime() + 864e5);
    return ['24-hour report', due.toLocaleDateString('en-CA', { timeZone: tz }), Date.now() > due.getTime(),
      due.toLocaleTimeString('en-GB', { hour:'2-digit', minute:'2-digit', timeZone: tz })];
  }
  if (!c.report_14d_at) return ['14-day report', c.due_14d, c.due_14d < today, ''];
  if (!c.ec_opinion_at) return ['EC opinion', c.due_ec, c.due_ec < today, ''];
  return null;
}
// One SAE case as an HL7 FHIR R4 Bundle. Only the participant ID is shared, no name or contact.
function fhirBundle(c) {
  const d = c.details || {};
  const id = () => 'urn:uuid:' + crypto.randomUUID();
  const ids = { patient: id(), study: id(), subject: id(), event: id() };
  const onset = /^(\d\d)\/(\d\d)\/(\d{4}) (\d\d:\d\d)$/.exec(d.Onset || '');
  const entry = [], put = (fullUrl, resource) => entry.push({ fullUrl, resource });
  const pid = d['Participant ID'];
  if (pid) put(ids.patient, { resourceType:'Patient', identifier:[{ value: pid }] });
  if (d.Protocol) put(ids.study, { resourceType:'ResearchStudy', identifier:[{ value: d.Protocol }], status:'active' });
  if (pid && d.Protocol) put(ids.subject, { resourceType:'ResearchSubject', status:'on-study',
    study:{ reference: ids.study }, individual:{ reference: ids.patient } });
  const sev = (d.Severity || '').toLowerCase();
  put(ids.event, {
    resourceType:'AdverseEvent', identifier:{ value: c.case_id }, actuality:'actual',
    subject: pid ? { reference: ids.patient } : { display:'Not recorded' },
    event: d['Event term'] ? { text: d['Event term'] } : undefined,
    date: onset ? `${onset[3]}-${onset[2]}-${onset[1]}T${onset[4]}:00+05:30` : undefined,
    detected: c.awareness_at,
    seriousness: c.seriousness ? { text: c.seriousness } : undefined,
    severity: ['mild','moderate','severe'].includes(sev)
      ? { coding:[{ system:'http://terminology.hl7.org/CodeSystem/adverse-event-severity', code: sev }] } : undefined,
    outcome: d.Outcome ? { text: d.Outcome } : undefined,
    suspectEntity: [{ instance:{ display: c.drug },
      causality: d.Causality ? [{ assessment:{ text: d.Causality } }] : undefined }],
    study: d.Protocol ? [{ reference: ids.study }] : undefined
  });
  return { resourceType:'Bundle', type:'collection', timestamp: new Date().toISOString(), entry };
}
// Buttons that move a case forward. The database (step2.sql) enforces the same rules.
async function caseActions(main, c, when) {
  const sb = supabase.createClient(URL_, KEY);
  const box = document.createElement('section');
  box.className = 'bg-surface rounded p-gutter-lg shadow-sm';
  box.style.marginTop = '16px';
  const add = (tag, text, css = '') => {
    const el = document.createElement(tag);
    el.textContent = text; el.style.cssText = css; box.append(el); return el;
  };
  add('h2', 'Actions', 'font-weight:600;margin-bottom:12px');
  main.append(box);
  const log = add('a', 'View audit trail for this case', 'display:block;margin-bottom:12px;text-decoration:underline');
  log.href = 'audit_trail.html?id=' + encodeURIComponent(c.case_id);
  const exp = add('button', 'Download FHIR R4 (JSON)', 'display:block;margin-bottom:12px;padding:10px 16px;border:1px solid;border-radius:6px;font-weight:600;cursor:pointer');
  exp.type = 'button';
  exp.onclick = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(fhirBundle(c), null, 2)], { type:'application/fhir+json' }));
    a.download = c.case_id + '.fhir.json';
    a.click();
  };
  const { data: row, error } = await sb.from('sae_cases').select('pi_signed_at').eq('case_id', c.case_id).single();
  if (error) return add('p', 'Actions are unavailable: ' + error.message);
  add('p', 'PI sign-off: ' + (row.pi_signed_at ? when(row.pi_signed_at) : 'Not yet'), 'margin-bottom:12px');
  if (c.closed_at) return add('p', 'This case is closed.');
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return add('p', 'Sign in as PI or Pharmacovigilance to act on this case.');
  const { data: me } = await sb.from('profiles').select('role').eq('id', session.user.id).maybeSingle();
  const role = me && me.role;
  if (role !== 'pi' && role !== 'pv') return add('p', 'Your role can view this case but not change it.');
  const steps = [
    ['Mark 24-hour report sent', 'report_24h_at', !c.report_24h_at],
    ['Sign off as PI', 'pi_signed_at', role === 'pi' && c.report_24h_at && !row.pi_signed_at],
    ['Mark 14-day report sent', 'report_14d_at', row.pi_signed_at && !c.report_14d_at],
    ['Record EC opinion received', 'ec_opinion_at', c.report_14d_at && !c.ec_opinion_at],
    ['Close case', 'closed_at', c.report_24h_at && c.report_14d_at]
  ].filter(x => x[2]);
  if (!steps.length) return add('p', 'Waiting for PI sign-off.');
  const note = document.createElement('p');
  note.setAttribute('role', 'status');
  steps.forEach(([label, field]) => {
    const b = add('button', label, 'margin:0 8px 8px 0;padding:10px 16px;border:1px solid;border-radius:6px;font-weight:600;cursor:pointer');
    b.type = 'button';
    b.onclick = async () => {
      const reason = (window.prompt(label + '. This cannot be undone.\nWhy are you making this change? (Use fictional details only.)') || '').trim();
      if (!reason) { note.textContent = 'Nothing changed: a reason is required.'; return; }
      b.disabled = true; note.textContent = 'Saving…';
      const { data, error } = await sb.from('sae_cases')
        .update({ [field]: new Date().toISOString(), change_reason: reason.slice(0, 300) }).eq('case_id', c.case_id).select('case_id');
      if (error || !data.length) {
        b.disabled = false;
        note.textContent = 'Not saved: ' + (error ? error.message : 'your role cannot edit this case.');
        return;
      }
      location.reload();
    };
  });
  box.append(note);
}
// One audit entry can change several fields: give each field its own line.
function auditLines(entry) {
  const labels = { case_id:'Case', site:'Site', drug:'Suspect drug', seriousness:'Seriousness', awareness_at:'Awareness', details:'Report details',
    report_24h_at:'24-hour report', pi_signed_at:'PI sign-off', report_14d_at:'14-day report', ec_opinion_at:'EC opinion', closed_at:'Case closed',
    due_14d:'14-day due', due_ec:'EC opinion due', followup_due:'Follow-up due' };
  if (entry.new_row && entry.new_row.sample) return [entry.new_row.sample];
  if (entry.action === 'INSERT') return [{ action:'Created', field:'Case', before:null, after:'New case' }];
  const before = entry.old_row || {}, after = entry.new_row || {};
  return Object.keys(after)
    .filter(k => k !== 'pi_signed_by' && k !== 'change_reason' && JSON.stringify(before[k]) !== JSON.stringify(after[k]))
    .map(k => ({ action:'Edited', field: labels[k] || k, before: before[k], after: after[k] }));
}
async function auditPage() {
  const tz = 'Asia/Kolkata';
  const when = d => new Date(d).toLocaleString('en-GB', { day:'2-digit', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit', timeZone: tz });
  const show = v => v == null ? '—' : typeof v === 'object' ? Object.entries(v).map(([k, x]) => `${k}: ${x}`).join('\n')
    : /^\d{4}-\d\d-\d\dT/.test(v) ? when(v) : String(v);
  const roles = { pi:'Principal Investigator', coordinator:'Study Coordinator', pv:'Pharmacovigilance', monitor:'Monitor' };
  const main = document.querySelector('main'), tbody = main.querySelector('tbody');
  const subtitle = main.querySelector('header p');
  const stats = [...main.querySelectorAll('section[aria-label="Audit trail summary"] > div')].map(d => d.lastElementChild);
  const message = text => {
    tbody.innerHTML = '<tr><td colspan="9" style="padding:24px"></td></tr>';
    tbody.querySelector('td').textContent = text;
    stats.forEach(x => x.textContent = '—');
    subtitle.textContent = 'append-only record';
  };
  message('Loading…');
  const sb = supabase.createClient(URL_, KEY);
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return message('Sign in to see the audit trail.');
  const asked = new URLSearchParams(location.search).get('id');
  const id = asked === 'all' ? null : asked || 'SAE-2026-0142';
  let query = sb.from('audit_log').select('*').order('at', { ascending: false }).order('id', { ascending: false });
  if (id) query = query.eq('case_id', id);
  let { data, error } = await query;
  if (error) return message('Could not load the audit trail: ' + error.message);
  if (id && data.some(e => e.new_row && e.new_row.sample)) data = data.filter(e => e.user_name !== 'Baseline restore');
  if (!data.length) return message('No entries to show. Your account needs a role to read the log.');
  const rows = data.flatMap(e => auditLines(e).map(l => [
    when(e.at), e.case_id, e.user_name || (e.user_id ? 'User ' + e.user_id.slice(0, 8) : 'SQL Editor'),
    roles[e.user_role] || e.user_role || 'Not recorded', l.action, l.field, show(l.before), show(l.after), l.reason || (l.action === 'Edited' && e.new_row && e.new_row.change_reason) || '—'
  ]));
  tbody.replaceChildren(...rows.map(values => {
    const tr = document.createElement('tr');
    values.forEach(v => {
      const td = tr.insertCell();
      td.className = 'px-3 py-gutter-md font-body text-body-md align-top';
      td.style.whiteSpace = 'pre-line';
      td.textContent = v;
    });
    return tr;
  }));
  const times = data.map(e => new Date(e.at).getTime());
  stats[0].textContent = when(Math.min(...times));
  stats[1].textContent = when(Math.max(...times));
  stats[2].textContent = rows.length;
  subtitle.textContent = `${id === 'SAE-2026-0142' ? id + ' · AYU04-04-018' : id || 'All cases'} · append-only record · ${rows.length} entries · `;
  const other = document.createElement('a');
  other.href = id ? 'audit_trail.html?id=all' : 'audit_trail.html';
  other.textContent = id ? 'Show all cases' : 'Show SAE-2026-0142';
  other.style.textDecoration = 'underline';
  subtitle.append(other);
}
// The sidebar's account item. It reads the real state of the session:
//   'none'  no session at all                  -> "Sign in" (a link to the login page)
//   'demo'  an anonymous or demo-guest session -> "Sign in" (clicking ends the demo session)
//   'user'  a session with a real profile role -> "Sign out"
// Copied from an existing nav item so it looks the same.
function storedSession() {
  try { return Object.keys(localStorage).some(k => /^sb-.*-auth-token/.test(k) && !!localStorage.getItem(k)); } catch (e) { return false; }
}
function storedRole() {
  try { return localStorage.getItem('ayp-role') || ''; } catch (e) { return ''; }
}
function sidebarAuth(state) {
  const clearStoredSession = () => {
    try {
      Object.keys(localStorage).filter(k => /^sb-.*-auth-token/.test(k) || k === 'ayp-role' || k === 'ayp-demo').forEach(k => localStorage.removeItem(k));
    } catch (e) {}
  };
  document.querySelectorAll('a[href="audit_trail.html"]').forEach(link => {
    const item = link.closest('li') || link, copy = item.cloneNode(true);
    const a = copy.matches('a') ? copy : copy.querySelector('a');
    a.removeAttribute('aria-current');
    const plain = [...document.querySelectorAll('a[href="access_roles.html"], a[href="reports.html"]')]
      .find(x => !x.hasAttribute('aria-current') && !!x.closest('li') === !!link.closest('li') && x.className.includes('text-navy-muted') && x.parentElement.parentElement === item.parentElement);
    if (plain) a.className = plain.className;
    const spans = a.querySelectorAll('span');
    const setLabel = (icon, text) => {
      if (spans.length > 1) { spans[0].textContent = icon; spans[spans.length - 1].textContent = text; }
      else a.textContent = text;
    };
    if (state === 'none') {
      a.href = 'login.html';
      setLabel('login', 'Sign in');
    } else {
      const realUser = state === 'user';
      a.removeAttribute('href');
      a.setAttribute('role', 'button');
      a.setAttribute('tabindex', '0');
      a.style.cursor = 'pointer';
      setLabel(realUser ? 'logout' : 'login', realUser ? 'Sign out' : 'Sign in');
      const out = async () => {
        if (a.dataset.busy) return;
        a.dataset.busy = '1';
        setLabel(realUser ? 'logout' : 'login', 'Signing out…');
        try { if (window.supabase && URL_ && KEY) await supabase.createClient(URL_, KEY).auth.signOut(); } catch (e) {}
        clearStoredSession();
        location.replace('login.html');
      };
      a.addEventListener('click', e => { e.preventDefault(); out(); });
      a.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); out(); } });
    }
    item.after(copy);
  });
}
// The login page's account panel. Back to dashboard is the primary button and sign out is the
// plain link underneath it. The heading wording is left exactly as the page writes it.
function accountPanel() {
  // Which way this session was opened: a demo role button or the guest button, or the real
  // sign-in form. The heading says "Viewing as" for the demo paths and "Signed in as" otherwise.
  const markDemo = on => {
    try { on ? localStorage.setItem('ayp-demo', '1') : localStorage.removeItem('ayp-demo'); } catch (e) {}
  };
  const isDemo = () => { try { return localStorage.getItem('ayp-demo') === '1'; } catch (e) { return false; } };
  document.addEventListener('click', e => {
    const btn = e.target && e.target.closest ? e.target.closest('#guest, #tryc, #trypi') : null;
    if (btn) markDemo(true);
  }, true);
  const form = document.getElementById('f');
  if (form) form.addEventListener('submit', () => markDemo(false), true);
  const me = document.getElementById('me');
  const who = document.getElementById('who');
  const out = document.getElementById('out');
  if (!me || !who || !out) return;
  const backLink = [...document.querySelectorAll('a[href="dashboard.html"]')].pop();
  const backPara = backLink ? backLink.closest('p') : null;
  const primary = 'margin-top:18px;width:100%;padding:12px;border:0;border-radius:6px;background:#0f2a3d;color:#fff;font:600 15px inherit;cursor:pointer;box-sizing:border-box;display:block;text-align:center;text-decoration:none';
  const plain = 'display:inline-block;margin-top:14px;color:inherit;text-decoration:underline;cursor:pointer;font:inherit;background:none;border:0;padding:0';
  const wording = () => {
    const t = who.textContent;
    if (!/^(Signed in|Viewing) as /.test(t)) return;
    const next = t.replace(/^(Signed in|Viewing) as /, isDemo() ? 'Viewing as ' : 'Signed in as ');
    if (next !== t) who.textContent = next;
  };
  new MutationObserver(wording).observe(who, { childList: true, characterData: true, subtree: true });
  wording();
  const apply = () => {
    if (!me.hidden) {
      if (backLink) backLink.setAttribute('style', primary);
      out.setAttribute('style', plain);
      if (backPara && out.previousElementSibling !== backPara) backPara.after(out);
    } else {
      if (backLink) backLink.removeAttribute('style');
      out.removeAttribute('style');
      if (out.parentElement !== me) me.append(out);
    }
  };
  apply();
  new MutationObserver(apply).observe(me, { attributes: true, attributeFilter: ['hidden'] });
}
(async () => {
  let session = null;
  if (window.supabase && URL_ && KEY) {
    try { session = (await supabase.createClient(URL_, KEY).auth.getSession()).data.session; } catch (e) {}
  }
  let state = 'none';
  if (session) {
    state = 'user';
    if (session.user && session.user.is_anonymous) state = 'demo';
    else {
      try {
        const { data: me } = await supabase.createClient(URL_, KEY).from('profiles').select('role').eq('id', session.user.id).maybeSingle();
        if (me && me.role === 'guest') state = 'demo';
      } catch (e) {}
    }
  } else if (storedSession()) {
    state = storedRole() === 'guest' ? 'demo' : 'user';
  } else {
    try { localStorage.removeItem('ayp-role'); } catch (e) {}
  }
  sidebarAuth(state);
  accountPanel();
  if (!/dashboard|trials|trial_|participants|safety|sae_case|new_sae|ethics|reports|audit_trail|login/.test(location.pathname)) return;
  if (!URL_ || !KEY || !window.supabase) return;
  if (location.pathname.includes('login')) return;
  document.documentElement.style.visibility = 'hidden';
  const { data: auth } = await supabase.createClient(URL_, KEY).auth.getSession();
  if (!auth.session) return location.replace('login.html');
  const gate = supabase.createClient(URL_, KEY);
  const { data: who } = await gate.from('profiles').select('role').eq('id', auth.session.user.id).maybeSingle();
  try { localStorage.setItem('ayp-role', (who && who.role) || ''); } catch (e) {}
  if (who && who.role === 'ec' && /participants|trials|trial_|dashboard|audit|new_sae/.test(location.pathname)) return location.replace('ethics.html');
  document.documentElement.style.visibility = '';
  const id = new URLSearchParams(location.search).get('id');
  if (location.pathname.includes('audit')) return auditPage();
  if (location.pathname.includes('sae_case')) {
    const caseId = id || 'SAE-2026-0142';
    const main = document.querySelector('main').firstElementChild;
    const show = html => { while (main.children.length > 1) main.lastElementChild.remove(); main.insertAdjacentHTML('beforeend', html); };
    show('<p>Loading case…</p>');
    const { data: c, error } = await supabase.createClient(URL_, KEY).from('safety_queue').select('*').eq('case_id', caseId).maybeSingle();
    if (error) return show('<p>Could not load this case. Refresh to try again.</p>');
    if (!c) return show('<p>No case found with this ID. <a href="safety.html">Back to Safety</a></p>');
    const esc = v => String(v).replace(/[&<>"]/g, x => `&#${x.charCodeAt(0)};`);
    const when = d => d ? new Date(d).toLocaleString('en-GB', { dateStyle:'medium', timeStyle:'short', timeZone:'Asia/Kolkata' }) : 'Not yet';
    const day = d => new Date(d).toLocaleDateString('en-GB', { dateStyle:'medium', timeZone:'Asia/Kolkata' });
    const card = (title, items) => `<section class="bg-surface rounded p-gutter-lg shadow-sm" style="margin-top:16px"><h2 style="font-weight:600;margin-bottom:12px">${title}</h2><dl style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:16px">${items.map(([k, v]) => `<div><dt style="font-size:12px;opacity:.7">${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl></section>`;
    document.title = c.case_id;
    show(`<h1 style="font-size:32px;font-weight:700">${esc(c.case_id)}</h1>`
      + card('Case', [['Site', c.site], ['Suspect drug', c.drug], ['Seriousness', c.seriousness], ['Awareness', when(c.awareness_at)], ['Status', c.closed_at ? 'Closed' : 'Open']])
      + card('Reporting timeline', [['24-hour report', when(c.report_24h_at)], ['14-day report', when(c.report_14d_at)], ['14-day due', day(c.due_14d)], ['EC opinion', when(c.ec_opinion_at)], ['EC opinion due', day(c.due_ec)], ['Closed', when(c.closed_at)]])
      + (c.details ? card('Report details', Object.entries(c.details)) : '')
      + '<p style="margin-top:16px"><a href="safety.html">← Back to Safety</a></p>');
    return caseActions(main, c, when);
  }
  if (location.pathname.includes('dashboard')) {
    const live = supabase.createClient(URL_, KEY);
    // Read the KPI cards and the deadlines list before the "Your tasks" card is inserted above
    // them, so this code always fills the section that actually holds them.
    const cards = [...document.querySelectorAll('main section:first-of-type article')];
    const list = [...document.querySelectorAll('main h2')].find(h => h.textContent.includes('deadlines')).closest('section').querySelector('ul');
    let timer;
    live.channel('sae-live').on('postgres_changes', { event:'*', schema:'public', table:'sae_cases' }, () => {
      clearTimeout(timer); timer = setTimeout(() => location.reload(), 800);
    }).subscribe();
    (async () => {
      const { data: { session } } = await live.auth.getSession();
      if (!session) return;
      const { data: me } = await live.from('profiles').select('full_name, role').eq('id', session.user.id).maybeSingle();
      const { data: cases, error } = await live.from('sae_cases').select('report_24h_at, report_14d_at, pi_signed_at, ec_opinion_at, closed_at');
      if (!me || error) return;
      const open = cases.filter(c => !c.closed_at);
      const count = f => open.filter(f).length;
      const kpis = {
        coordinator: [['24-hour reports not sent', count(c => !c.report_24h_at)], ['Open cases to follow up', open.length]],
        pi: [['Awaiting your sign-off', count(c => c.report_24h_at && !c.pi_signed_at)], ['24-hour reports not sent', count(c => !c.report_24h_at)]],
        pv: [['14-day reports to send', count(c => c.pi_signed_at && !c.report_14d_at)], ['EC opinions awaited', count(c => c.report_14d_at && !c.ec_opinion_at)]],
        monitor: [['24-hour reports not sent', count(c => !c.report_24h_at)], ['Open cases to monitor', open.length]],
        regulator: [['Open cases', open.length], ['Closed cases', cases.length - open.length]],
        admin: [['Open cases', open.length], ['Total cases on record', cases.length]]
      }[me.role];
      if (!kpis) return;
      const box = document.createElement('section');
      box.className = 'bg-surface rounded p-gutter-lg shadow-sm';
      box.style.marginBottom = '16px';
      const h = document.createElement('h2');
      h.textContent = `Your tasks · ${me.full_name}`;
      h.style.fontWeight = '700';
      box.append(h, ...kpis.map(([label, n]) => { const p = document.createElement('p'); p.textContent = `${label}: ${n}`; return p; }));
      document.querySelector('main section').before(box);
    })();
    const { data, error } = await supabase.createClient(URL_, KEY).from('safety_queue').select('*');
    if (error) { cards.forEach(a => a.children[1].textContent = '–'); list.innerHTML = '<li>Could not load cases. Refresh to try again.</li>'; return; }
    const now = new Date(), tz = 'Asia/Kolkata';
    const today = now.toLocaleDateString('en-CA', { timeZone: tz });
    const fmt = d => new Date(d).toLocaleDateString('en-GB', { day:'numeric', month:'short', year:'numeric', timeZone: tz });
    const open = data.filter(c => !c.closed_at).map(c => ({ ...c, next: nextStep(c, today) }));
    const overdue = open.filter(c => (c.next && c.next[2]) || (c.followup_due && c.followup_due < today));
    const values = [open.length, overdue.length, open.filter(c => c.next && !c.next[2] && c.next[1] === today).length, open.filter(c => !c.ec_opinion_at).length];
    cards.forEach((a, i) => a.children[1].textContent = values[i]);
    cards[1].children[2].textContent = 'Report or follow-up past due';
    cards[2].children[2].textContent = 'Reports due today';
    const badge = cards[2].querySelector('[role=status]');
    if (badge) badge.textContent = fmt(now).replace(/ \d{4}$/, '');
    const head = [...document.querySelectorAll('main header p')].find(p => p.textContent.includes('Pharmacovigilance'));
    if (head) head.textContent = `Pharmacovigilance & Clinical Trial Operations · ${fmt(now)}`;
    const next = open.filter(c => c.next).sort((a, b) => (b.next[2] - a.next[2]) || a.next[1].localeCompare(b.next[1])).slice(0, 3);
    const template = list.querySelector('li');
    list.replaceChildren(...next.map(c => {
      const li = template.cloneNode(true), text = li.querySelector('div div');
      text.children[0].textContent = `${c.case_id} · ${c.next[0]}`;
      text.children[1].textContent = `Due ${fmt(c.next[1])}${c.next[3] ? ', ' + c.next[3] : ''} · ${c.site}`;
      li.querySelector('[role=status]').textContent = c.next[2] ? 'Overdue' : c.next[1] === today ? 'Due today' : 'Pending';
      li.style.cursor = 'pointer';
      li.onclick = () => location.href = 'sae_case.html?id=' + encodeURIComponent(c.case_id);
      return li;
    }));
    // "Participants by site": real counts from the participant registry, every protocol.
    {
      const { data: people, error: pErr } = await live.from('participants').select('site');
      const section = [...document.querySelectorAll('main section')]
        .find(s => s.querySelector('h2') && /^enrolment,/i.test(s.querySelector('h2').textContent.trim()));
      if (!pErr && people && people.length && section) {
        const counts = {};
        people.forEach(p => { const site = (p.site || '').trim(); if (site) counts[site] = (counts[site] || 0) + 1; });
        const rows = Object.entries(counts).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
        const total = people.length;
        const max = rows.reduce((m, r) => Math.max(m, r[1]), 0);
        const label = site => site.replace(/\s*,\s*/, ' ');
        const grids = section.querySelectorAll('.grid');
        const bars = grids[0], axis = grids[1];
        if (bars && axis && rows.length) {
          section.querySelector('h2').textContent = 'Participants by site';
          const sub = section.querySelector('header p');
          if (sub) sub.textContent = `All active protocols · ${total} participants`;
          const badge = section.querySelector('header > span span');
          if (badge) badge.textContent = 'All sites';
          const barTemplate = bars.children[0], axisTemplate = axis.children[0];
          const repeat = `repeat(${rows.length}, minmax(0, 1fr))`;
          if (rows.length !== 4) { bars.style.gridTemplateColumns = repeat; axis.style.gridTemplateColumns = repeat; }
          bars.replaceChildren(...rows.map(([site, n]) => {
            const col = barTemplate.cloneNode(true);
            const tip = col.children[0], num = col.children[1], bar = col.children[2];
            const name = label(site);
            tip.textContent = `${n} participant${n === 1 ? '' : 's'}`;
            num.textContent = n;
            bar.style.height = Math.max(4, Math.round(90 * n / max)) + '%';
            bar.setAttribute('aria-label', `${name}: ${n} participant${n === 1 ? '' : 's'}`);
            return col;
          }));
          axis.replaceChildren(...rows.map(([site]) => {
            const el = axisTemplate.cloneNode(true);
            el.textContent = label(site);
            return el;
          }));
        }
      }
    }
    return;
  }
  const page = location.pathname.includes('ethics') ? 'ethics' : location.pathname.includes('reports') ? 'reports' : '';
  if (page) {
    const tbody = document.querySelector('main tbody');
    const { data, error } = await supabase.createClient(URL_, KEY).from('safety_queue').select('*').order('case_id', { ascending: false });
    if (error) { tbody.innerHTML = '<tr><td colspan="5">Could not load cases. Refresh to try again.</td></tr>'; return; }
    const tz = 'Asia/Kolkata';
    const iso = d => new Date(d).toLocaleDateString('en-CA', { timeZone: tz });
    const fmt = d => new Date(d).toLocaleDateString('en-GB', { day:'2-digit', month:'short', year:'numeric', timeZone: tz });
    const today = iso(new Date());
    const leaf = el => { while (el.firstElementChild) el = el.firstElementChild; return el; };
    const template = tbody.rows[0].cloneNode(true);
    const badges = {};
    [...tbody.rows].forEach(r => { const c = r.cells[r.cells.length - 1]; badges[c.textContent.trim()] = c.innerHTML; });
    const row = (id, values, status) => {
      const tr = template.cloneNode(true);
      values.forEach((v, i) => leaf(tr.cells[i]).textContent = v);
      const last = tr.cells[tr.cells.length - 1];
      last.innerHTML = badges[status] || badges.Pending || Object.values(badges)[0];
      leaf(last).textContent = status;
      if (status === 'Opinion received') leaf(last).style.cssText = 'background:#dcf2e3;color:#146c37';
      tr.style.cursor = 'pointer';
      tr.onclick = () => location.href = 'sae_case.html?id=' + encodeURIComponent(id);
      return tr;
    };
    const retext = (re, str) => {
      const w = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT);
      while (w.nextNode()) w.currentNode.nodeValue = w.currentNode.nodeValue.replace(re, str);
    };
    if (page === 'ethics') {
      const list = data.filter(c => !c.closed_at);
      tbody.replaceChildren(...list.map(c => row(c.case_id, [c.case_id, c.site, fmt(c.awareness_at), fmt(c.due_ec)],
        c.ec_opinion_at ? 'Opinion received' : c.due_ec < today ? 'Overdue' : 'Pending')));
      retext(/\d+ pending/, `${list.filter(c => !c.ec_opinion_at).length} pending`);
      retext(/Showing \d+ of \d+ cases/, `Showing ${list.length} of ${list.length} cases`);
    } else {
      const soon = iso(Date.now() + 14 * 864e5);
      const reports = [
        ['24-hour', c => iso(new Date(c.awareness_at).getTime() + 864e5), 'report_24h_at', c => new Date(c.awareness_at).getTime() + 864e5],
        ['14-day', c => c.due_14d, 'report_14d_at'],
        ['30-day EC', c => c.due_ec, 'ec_opinion_at']
      ].flatMap(([type, dueOf, field, deadline]) => data.map(c => {
        const due = dueOf(c), sent = c[field];
        const late = sent && (deadline ? new Date(sent).getTime() > deadline(c) : iso(sent) > due);
        const status = sent ? (late ? 'Late' : 'On time') : (deadline ? Date.now() > deadline(c) : due < today) ? 'Overdue' : due <= soon ? 'Due' : 'Pending';
        return { id: c.case_id, values: [c.case_id, type, fmt(due), sent ? fmt(sent) : '—'], status };
      }));
      badges.Late = badges.Overdue;
      tbody.replaceChildren(...reports.map(r => row(r.id, r.values, r.status)));
      [['on time', ['On time']], ['due', ['Due']], ['overdue', ['Overdue', 'Late']], ['pending', ['Pending']]].forEach(([label, match]) => {
        const span = [...document.querySelectorAll('main span')].find(s => !s.closest('table') && s.textContent.trim().toLowerCase() === label && s.nextElementSibling);
        if (span) span.nextElementSibling.textContent = reports.filter(r => match.includes(r.status)).length;
      });
      retext(/Showing \d+ of \d+ reports/, `Showing ${reports.length} of ${reports.length} reports`);
    }
    return;
  }
  // A trial detail page (trial_<protocol>.html). It has its own summary, sites and safety
  // counts, so it must never fall through to the safety queue renderer below.
  if (/trial_[A-Za-z0-9-]+\.html$/.test(location.pathname)) {
    const proto = (location.pathname.match(/trial_([A-Za-z0-9-]+)\.html/) || [])[1];
    const main = document.querySelector('main');
    const sb = supabase.createClient(URL_, KEY);
    const [trialRes, partRes, caseRes] = await Promise.all([
      sb.from('trials').select('*').eq('protocol_id', proto).maybeSingle(),
      sb.from('participants').select('site').eq('protocol_id', proto),
      sb.from('sae_cases').select('case_id, closed_at, details')
    ]);
    const t = trialRes.data;
    if (!t || !main) return;
    const leaf = el => { while (el.firstElementChild) el = el.firstElementChild; return el; };
    const text = el => (el.textContent || '').trim().toLowerCase();
    const summary = main.querySelector('section[aria-label="Trial summary"]');
    const grid = summary && summary.querySelector('.grid');
    const card = name => {
      if (!grid) return null;
      const box = [...grid.children].find(b => b.children[0] && text(b.children[0]) === name);
      return box ? box.children[box.children.length - 1] : null;
    };
    const enrolled = Number(t.enrolled) || 0, target = Number(t.target) || 0;
    const enr = card('enrolment');
    if (enr) {
      const num = enr.querySelector('span');
      if (num) num.textContent = `${enrolled} of ${target}`;
      const bar = enr.querySelector('div > div');
      if (bar) {
        bar.style.width = (target ? Math.round(100 * enrolled / target) : 0) + '%';
        bar.style.minWidth = enrolled > 0 ? '10px' : '0';
      }
    }
    const dt = [...main.querySelectorAll('dt')].find(x => text(x) === 'enrolment target');
    if (dt && dt.nextElementSibling) {
      const dd = dt.nextElementSibling, num = dd.querySelector('span') || dd;
      num.textContent = `${target} participants`;
    }
    const cases = (caseRes.data || []).filter(c => ((c.details || {}).Protocol || '') === proto);
    const openCases = cases.filter(c => !c.closed_at).length;
    const openCell = card('open safety cases');
    if (openCell) (openCell.querySelector('span') || openCell).textContent = String(openCases);
    const pv = main.querySelector('section[aria-label="Pharmacovigilance"] p');
    if (pv) pv.textContent = `${openCases} open safety case${openCases === 1 ? '' : 's'} linked to this protocol.`;
    const sites = [...new Set((partRes.data || []).map(p => (p.site || '').trim()).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    const rows = sites.map(s => { const m = /^(\d+)\s*,\s*(.+)$/.exec(s); return m ? [m[1], m[2]] : ['', s]; });
    if (rows.length) {
      const tbody = main.querySelector('section[aria-label="Sites"] tbody');
      if (tbody && tbody.rows.length) {
        const template = tbody.rows[0].cloneNode(true);
        tbody.replaceChildren(...rows.map(([code, city]) => {
          const tr = template.cloneNode(true);
          leaf(tr.cells[0]).textContent = code;
          leaf(tr.cells[1]).textContent = city;
          return tr;
        }));
      }
      const sitesCell = card('sites');
      if (sitesCell) sitesCell.textContent = rows.map(([code, city]) => code ? `${code} ${city}` : city).join(' · ');
    }
    return;
  }
  const reg = location.pathname.includes('participants') ? 'participants' : /trials(\.html)?$/.test(location.pathname) ? 'trials' : '';
  if (reg) {
    const tbody = document.querySelector('main tbody');
    const { data, error } = await supabase.createClient(URL_, KEY).from(reg).select('*').order('sort');
    const what = reg === 'trials' ? 'trials' : 'participants';
    if (error || !data.length) {
      tbody.innerHTML = `<tr><td colspan="7" style="padding:24px">${error ? `Could not load ${what}. Refresh to try again.` : `No ${what} to show.`}</td></tr>`;
      return;
    }
    const leaf = el => { while (el.firstElementChild) el = el.firstElementChild; return el; };
    const col = reg === 'trials' ? 6 : 4;
    const template = tbody.rows[0].cloneNode(true);
    const badges = {};
    [...tbody.rows].forEach(r => badges[r.cells[col].textContent.trim()] = r.cells[col].innerHTML);
    const fmt = d => d ? new Date(d).toLocaleDateString('en-GB', { day:'numeric', month:'short', year:'numeric', timeZone:'UTC' }) : '—';
    tbody.replaceChildren(...data.map(x => {
      const values = reg === 'trials'
        ? [x.protocol_id, x.title, x.drug, x.ctri_no, x.phase, `${x.enrolled} / ${x.target}`, x.status]
        : [x.participant_id, x.protocol_id, x.site, x.age_sex, x.consent, fmt(x.last_visit), fmt(x.next_visit)];
      const tr = template.cloneNode(true);
      values.forEach((v, i) => {
        if (i === col) tr.cells[i].innerHTML = badges[v] || Object.values(badges)[0];
        leaf(tr.cells[i]).textContent = v ?? '—';
      });
      if (reg === 'trials') {
        const page = `trial_${x.protocol_id}.html`;
        tr.dataset.href = page;
        tr.cells[0].querySelector('a').href = page;
        tr.style.cursor = 'pointer';
        tr.onclick = () => location.href = page;
      } else {
        tr.style.cursor = 'pointer';
        tr.tabIndex = 0;
      }
      return tr;
    }));
    const walk = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) walk.currentNode.nodeValue = walk.currentNode.nodeValue.replace(/Showing\s+\S+\s+of\s+\S+\s+(studies|participants)/, (m, w) => `Showing ${data.length} of ${data.length} ${w}`);
    return;
  }
  if (location.pathname.includes('new_sae')) {
    const sb = supabase.createClient(URL_, KEY);
    const main = document.querySelector('main');
    const fields = [...main.querySelectorAll('input, select, textarea')];
    const note = document.createElement('p');
    note.setAttribute('role', 'status');
    note.style.cssText = 'margin-top:12px;font-weight:600';
    const buttons = [...main.querySelectorAll('button')];
    buttons[0].parentElement.after(note);
    const text = el => el.tagName === 'SELECT' ? el.options[el.selectedIndex].text.trim() : el.value.trim();
    const parse = v => {
      const d = v && new Date(`${v}:00+05:30`);
      return d && !isNaN(d) && d <= new Date() ? d : null;
    };
    const DRUGS = { 'AYU-CT-02': 'Ashwagandha root extract', 'AYU-CT-04': 'Moringa oleifera 500 mg tablet', 'AYU-CT-05': 'Guduchi', 'AYU-CT-06': 'Brahmi' };
    const codeOf = v => (v.match(/AYU-CT-\d\d/) || [''])[0];
    fields[0].addEventListener('change', () => {
      fields[8].value = DRUGS[codeOf(text(fields[0]))] || '';
      fields[2].value = '';
      note.textContent = 'Protocol changed: enter a participant ID from this trial.';
    });
    const mismatch = async (protocol, participant, drug) => {
      const code = codeOf(protocol);
      if (!DRUGS[code]) return 'Choose a protocol.';
      if (!drug.toLowerCase().includes(DRUGS[code].split(' ')[0].toLowerCase())) return `The suspect drug for ${code} is ${DRUGS[code]}.`;
      const prefix = code.replace('-CT-', '') + '-';
      if (!participant.startsWith(prefix)) return `Participant IDs for ${code} start with ${prefix}`;
      const { data, error } = await sb.from('participants').select('participant_id').eq('protocol_id', code);
      if (error) return 'Could not check the participant. Try again.';
      if (!data.some(p => p.participant_id === participant)) return `${participant} is not registered in ${code}.`;
      return '';
    };
    buttons.forEach(b => b.onclick = async e => {
      e.preventDefault();
      if (!b.textContent.includes('Submit')) return note.textContent = 'Drafts are not saved yet. Use Submit to save the case.';
      const { data: { session } } = await sb.auth.getSession();
      if (!session) return note.innerHTML = 'Please <a href="login.html" style="text-decoration:underline">sign in</a> to submit a case.';
      const [protocol, site, participant, term, onset, aware, serious, severity, drug, causality, action, outcome, narrative] = fields.map(text);
      const at = parse(aware);
      if (!at || !parse(onset)) return note.textContent = 'Pick a date and time for both fields, not in the future.';
      if (parse(onset) > at) return note.textContent = 'Onset cannot be later than the awareness time.';
      if (!drug || !term) return note.textContent = 'Enter the suspect drug and event term.';
      const problem = await mismatch(protocol, participant, drug);
      if (problem) return note.textContent = problem;
      b.disabled = true; note.textContent = 'Saving…';
      const { data, error } = await sb.from('sae_cases').insert({
        site: site.split(',').pop().trim(), drug, awareness_at: at.toISOString(),
        seriousness: fields[6].value,
        details: { Protocol: protocol, 'Participant ID': participant, 'Event term': term, Onset: onset.replace(/(\d+)-(\d+)-(\d+)T/, '$3/$2/$1 '), Severity: severity, Causality: causality, 'Action taken': action, Outcome: outcome, Narrative: narrative }
      }).select('case_id').single();
      if (error) { b.disabled = false; return note.textContent = 'Not saved: ' + error.message; }
      location.href = 'sae_case.html?id=' + data.case_id;
    });
    return;
  }
  // The safety list is the only page that should get the SAE queue, its filters and the
  // CDISC export. Any other page that reached this point stops here.
  if (!/safety(\.html)?$/.test(location.pathname)) return;
  const body = document.querySelector('main tbody');
  const { data, error } = await supabase.createClient(URL_, KEY)
    .from('safety_queue').select('*').order('case_id', { ascending: false });
  const note = msg => body.innerHTML = `<tr><td colspan="6" class="p-gutter-lg">${msg}</td></tr>`;
  if (error) return note('Could not load cases. Refresh to try again.');
  if (!data.length) return note('No SAE cases yet.');
  const exp = document.createElement('button');
  exp.type = 'button';
  exp.textContent = 'Export CDISC AE (CSV)';
  exp.style.cssText = 'margin:0 0 12px;padding:10px 16px;border:1px solid;border-radius:6px;font-weight:600;cursor:pointer';
  body.closest('table').before(exp);
  exp.onclick = () => {
    const up = v => (v || '').trim().toUpperCase();
    const pick = (v, list) => list.find(x => up(v).replace(/\s/g, '') === x.replace(/\s/g, '')) || up(v);
    const iso = v => (v || '').replace(/^(\d\d)\/(\d\d)\/(\d{4}) (\d\d:\d\d)$/, '$3-$2-$1T$4');
    const seq = {};
    const rows = data.filter(c => c.details).sort((a, b) => a.case_id.localeCompare(b.case_id)).map(c => {
      const d = c.details, id = d['Participant ID'];
      const study = ((d.Protocol || '').match(/[A-Z]+-CT-\d\d/) || [''])[0];
      seq[id] = (seq[id] || 0) + 1;
      return [study, 'AE', `${study}-${id}`, seq[id], d['Event term'], up(d.Severity), 'Y',
        c.seriousness === 'death' ? 'Y' : 'N', c.seriousness === 'disability' ? 'Y' : 'N', c.seriousness === 'hospitalisation' ? 'Y' : 'N', c.seriousness === 'life-threatening' ? 'Y' : 'N', c.seriousness === 'medically-important' ? 'Y' : 'N',
        up(d.Causality), up(d['Action taken']), pick(d.Outcome, ['RECOVERED/RESOLVED', 'RECOVERING/RESOLVING', 'NOT RECOVERED/NOT RESOLVED', 'FATAL', 'UNKNOWN']), iso(d.Onset)];
    });
    const head = ['STUDYID','DOMAIN','USUBJID','AESEQ','AETERM','AESEV','AESER','AESDTH','AESDISAB','AESHOSP','AESLIFE','AESMIE','AEREL','AEACN','AEOUT','AESTDTC'];
    const cell = v => { let s = String(v ?? ''); if (/^[=+\-@]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([[head, ...rows].map(r => r.map(cell).join(',')).join('\r\n')], { type:'text/csv' }));
    a.download = 'ae.csv';
    a.click();
  };
  const day = d => new Date(d).toLocaleDateString('en-GB', { day:'2-digit', month:'short', year:'numeric', timeZone:'Asia/Kolkata' });
  const today = new Date().toLocaleDateString('en-CA', { timeZone:'Asia/Kolkata' });
  const seriousSelect = document.querySelectorAll('main select')[1];
  [['death', 'Death'], ['disability', 'Disability']].forEach(([v, label]) => {
    if (seriousSelect && ![...seriousSelect.options].some(o => o.value === v)) seriousSelect.add(new Option(label, v));
  });
  body.replaceChildren(...data.map(c => {
    const next = nextStep(c, today);
    const status = c.closed_at ? 'Closed'
      : next && next[2] ? 'Report overdue'
      : c.followup_due && c.followup_due < today ? 'Follow-up overdue'
      : next && next[1] === today ? 'Due today' : 'On track';
    const tr = document.createElement('tr');
    tr.className = 'hover:bg-surface-subtle cursor-pointer';
    tr.onclick = () => location.href = 'sae_case.html?id=' + encodeURIComponent(c.case_id);
    [c.case_id, c.site, c.drug, day(c.awareness_at), next ? `${next[0]} ${day(next[1])}${next[3] ? ', ' + next[3] : ''}` : 'none', status].forEach(v => {
      const td = tr.insertCell();
      td.className = 'px-3 py-gutter-md whitespace-nowrap' + (v.includes('verdue') ? ' text-overdue' : '');
      td.textContent = v;
    });
    tr.dataset.serious = c.seriousness || '';
    return tr;
  }));   const late = data.length && [...body.rows].filter(r => r.textContent.includes('verdue')).length;
  const walk = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const n = walk.currentNode;
    n.nodeValue = n.nodeValue
      .replace(/\d+ cases · \d+ overdue/, `${data.length} cases · ${late} overdue`)
      .replace(/Showing \d+ of \d+ cases/, `Showing ${data.length} of ${data.length} cases`);
  }

  const [site, serious, stat] = document.querySelectorAll('main select');
  const all = [...body.rows];
  const filter = () => {
    const shown = all.filter(r => (!serious.value || r.dataset.serious === serious.value) && (!site.value || r.cells[1].textContent === site.value) && (!stat.value || r.cells[5].textContent === stat.value));
    body.replaceChildren(...shown);
    const w = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT);
    while (w.nextNode()) w.currentNode.nodeValue = w.currentNode.nodeValue.replace(/Showing \d+ of \d+ cases/, `Showing ${shown.length} of ${all.length} cases`);
  };
  serious.onchange = filter;
  [[site, 1, 'All sites'], [stat, 5, 'All statuses']].forEach(([s, i, label]) => {
    s.replaceChildren(new Option(label, ''), ...[...new Set(all.map(r => r.cells[i].textContent))].sort().map(v => new Option(v, v)));
    s.onchange = filter;
  });
})();
