// Paste your Supabase project URL and publishable (anon) key. Never the service_role key.
const URL_ = 'https://tacuyruhuqqinidjxpam.supabase.co', KEY = 'sb_publishable_fY2r24cv6WGJBuyEF4SUIA_A79tUxDM';
(async () => {
  if (!URL_ || !KEY || !window.supabase) return;
  const body = document.querySelector('main tbody');
  const { data, error } = await supabase.createClient(URL_, KEY)
    .from('safety_queue').select('*').order('case_id', { ascending: false });
  const note = msg => body.innerHTML = `<tr><td colspan="6" class="p-gutter-lg">${msg}</td></tr>`;
  if (error) return note('Could not load cases. Refresh to try again.');
  if (!data.length) return note('No SAE cases yet.');
  const day = d => new Date(d).toLocaleDateString('en-GB', { day:'2-digit', month:'short', year:'numeric', timeZone:'Asia/Kolkata' });
  const today = new Date().toLocaleDateString('en-CA', { timeZone:'Asia/Kolkata' });
  body.replaceChildren(...data.map(c => {
    const next = c.closed_at ? null : !c.report_14d_at ? ['14-day', c.due_14d] : !c.ec_opinion_at ? ['EC', c.due_ec] : null;
    const status = c.closed_at ? 'Closed'
      : next && next[1] < today ? 'Report overdue'
      : c.followup_due && c.followup_due < today ? 'Follow-up overdue'
      : next && next[1] === today ? 'Due today' : 'On track';
    const tr = document.createElement('tr');
    if (c.case_id === 'SAE-2026-0142') {
      tr.className = 'hover:bg-surface-subtle cursor-pointer';
      tr.onclick = () => location.href = 'sae_case.html';
    }
    [c.case_id, c.site, c.drug, day(c.awareness_at), next ? `${next[0]} ${day(next[1])}` : 'none', status].forEach(v => {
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
