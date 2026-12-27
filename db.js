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
      if (!window.confirm(label + '? This cannot be undone.')) return;
      b.disabled = true; note.textContent = 'Saving…';
      const { data, error } = await sb.from('sae_cases')
        .update({ [field]: new Date().toISOString() }).eq('case_id', c.case_id).select('case_id');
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
(async () => {
  if (!URL_ || !KEY || !window.supabase) return;
  if (location.pathname.includes('login')) return;
  const side = document.querySelector('aside nav') || document.querySelector('aside') || document.querySelector('nav');
  if (side) {
    const a = document.createElement('a');
    a.href = 'login.html';
    a.textContent = 'Sign in';
    a.style.cssText = 'display:block;padding:10px 16px;font-weight:600;text-decoration:underline';
    side.append(a);
    supabase.createClient(URL_, KEY).auth.getSession().then(({ data }) => {
      if (data.session) a.textContent = 'My account';
    });
  }
  const id = new URLSearchParams(location.search).get('id');
  if (location.pathname.includes('sae_case')) {
    if (!id || id === 'SAE-2026-0142') return;
    const main = document.querySelector('main').firstElementChild;
    const show = html => { while (main.children.length > 1) main.lastElementChild.remove(); main.insertAdjacentHTML('beforeend', html); };
    show('<p>Loading case…</p>');
    const { data: c, error } = await supabase.createClient(URL_, KEY).from('safety_queue').select('*').eq('case_id', id).maybeSingle();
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
    const { data, error } = await supabase.createClient(URL_, KEY).from('safety_queue').select('*');
    const cards = [...document.querySelectorAll('main section:first-of-type article')];
    const list = [...document.querySelectorAll('main h2')].find(h => h.textContent.includes('deadlines')).closest('section').querySelector('ul');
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
        const status = sent ? (late ? 'Late' : 'On time') : due < today ? 'Overdue' : due <= soon ? 'Due' : 'Pending';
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
  const reg = location.pathname.includes('participants') ? 'participants' : /trials(\.html)?$/.test(location.pathname) ? 'trials' : '';
  if (reg) {
    const tbody = document.querySelector('main tbody');
    const { data, error } = await supabase.createClient(URL_, KEY).from(reg).select('*').order('sort');
    if (error || !data.length) return;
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
      const m = v.match(/^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2})$/);
      const d = m && new Date(`${m[3]}-${m[2]}-${m[1]}T${m[4]}:${m[5]}:00+05:30`);
      return d && !isNaN(d) && d <= new Date() ? d : null;
    };
    buttons.forEach(b => b.onclick = async e => {
      e.preventDefault();
      if (!b.textContent.includes('Submit')) return note.textContent = 'Drafts are not saved yet. Use Submit to save the case.';
      const { data: { session } } = await sb.auth.getSession();
      if (!session) return note.innerHTML = 'Please <a href="login.html" style="text-decoration:underline">sign in</a> to submit a case.';
      const [protocol, site, participant, term, onset, aware, serious, severity, drug, causality, action, outcome, narrative] = fields.map(text);
      const at = parse(aware);
      if (!at || !parse(onset)) return note.textContent = 'Enter both dates as DD/MM/YYYY HH:MM, not in the future.';
      if (parse(onset) > at) return note.textContent = 'Onset cannot be later than the awareness time.';
      if (!drug || !term) return note.textContent = 'Enter the suspect drug and event term.';
      b.disabled = true; note.textContent = 'Saving…';
      const { data, error } = await sb.from('sae_cases').insert({
        site: site.split(',').pop().trim(), drug, awareness_at: at.toISOString(),
        seriousness: /life/i.test(serious) ? 'life-threatening' : /hospital/i.test(serious) ? 'hospitalisation' : 'medically-important',
        details: { Protocol: protocol, 'Participant ID': participant, 'Event term': term, Onset: onset, Severity: severity, Causality: causality, 'Action taken': action, Outcome: outcome, Narrative: narrative }
      }).select('case_id').single();
      if (error) { b.disabled = false; return note.textContent = 'Not saved: ' + error.message; }
      location.href = 'sae_case.html?id=' + data.case_id;
    });
    return;
  }
  const body = document.querySelector('main tbody');
  const { data, error } = await supabase.createClient(URL_, KEY)
    .from('safety_queue').select('*').order('case_id', { ascending: false });
  const note = msg => body.innerHTML = `<tr><td colspan="6" class="p-gutter-lg">${msg}</td></tr>`;
  if (error) return note('Could not load cases. Refresh to try again.');
  if (!data.length) return note('No SAE cases yet.');
  const day = d => new Date(d).toLocaleDateString('en-GB', { day:'2-digit', month:'short', year:'numeric', timeZone:'Asia/Kolkata' });
  const today = new Date().toLocaleDateString('en-CA', { timeZone:'Asia/Kolkata' });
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
