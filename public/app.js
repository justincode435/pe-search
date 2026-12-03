let DATA = null;
let filters = new Set(); // empty = show all; each selected filter must match (AND)
let query = '';

const $ = s => document.querySelector(s);
function esc(s){ return String(s==null?'':s).replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }

const ROUTE_CLASS = {'Steam time':'route-steam','Pressure time':'route-pressure','Certificate an asset only':'route-asset','Student Opportunities':'route-student','Paid lab':'route-paid'};
function pillFor(t){
  if (ROUTE_CLASS[t]) return 'pill ' + ROUTE_CLASS[t];
  if (t === 'Local') return 'pill tag-local';
  if (t === 'FIFO / camp') return 'pill tag-fifo';
  if (t === 'Student') return 'pill tag-student';
  return 'pill tag-neutral';
}
function tagsFor(j){
  const t = [];
  t.push(j.route);
  if (j.local) t.push('Local');
  if (j.fifo) t.push('FIFO / camp'); else t.push('Drive-in / local');
  if (j.student) t.push('Student');
  (j.tags||[]).forEach(x=>{ if(!t.includes(x)) t.push(x); });
  return [...new Set(t)];
}
function card(j){
  const sources = (j.sources||[]).map(s=>`<li><a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.name)}</a></li>`).join('');
  const live = j.foundLive ? ' <span class="pill live">Found live in this scan</span>' : (j.seed ? ' <span class="pill seed">Verified Dec 3, 2026 — re-check before applying</span>' : '');
  const nw = j.isNew ? '<span class="pill tag-new">NEW</span> ' : '';
  const bd = (j.breakdown||[]).map(r=>`<div><dt>${esc(r.label)}</dt><dd>${esc(r.value)}</dd></div>`).join('');
  const more = j.summary ? `<details class="more"><summary>Why this counts</summary><p>${esc(j.summary)}</p></details>` : '';
  return `<article class="card">
    <h3>${esc(j.title)}</h3>
    <p><strong>${esc(j.employer)}</strong> — ${esc(j.location||'')}</p>
    <p class="tags">${nw}${tagsFor(j).map(t=>`<span class="${pillFor(t)}">${esc(t)}</span>`).join(' ')}${live}</p>
    ${bd?`<dl class="breakdown">${bd}</dl>`:''}
    ${more}
    ${sources?`<p><strong>Sources:</strong></p><ul>${sources}</ul>`:''}
  </article>`;
}
function matchesFilter(j, f){
  if (f==='new') return !!j.isNew;
  if (f==='local') return !!j.local;
  if (f==='student') return j.route==='Student Opportunities' || !!j.student;
  if (f==='steam') return j.route==='Steam time';
  if (f==='pressure') return j.route==='Pressure time';
  if (f==='asset') return j.route==='Certificate an asset only';
  if (f==='paid') return j.route==='Paid lab';
  if (f==='fifo') return !!j.fifo;
  return true;
}
function matches(j){
  if (query) {
    const hay = [j.title,j.employer,j.location,j.summary,(j.breakdown||[]).map(r=>r.label+' '+r.value).join(' ')].join(' ').toLowerCase();
    if (!hay.includes(query)) return false;
  }
  // Multi-select: a card must match ALL selected filters (AND).
  for (const f of filters) if (!matchesFilter(j, f)) return false;
  return true;
}
function byPostedDesc(a, b) { return (b.postedDate || 0) - (a.postedDate || 0); }
function render(){
  if(!DATA) return;
  // Keep filter buttons in sync: every selected filter stays visibly active;
  // "All" is active only when nothing is selected.
  document.querySelectorAll('#filters button').forEach(b=>{
    const f = b.dataset.filter;
    const on = f==='all' ? filters.size===0 : filters.has(f);
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  const jobs = DATA.jobs.filter(matches).sort(byPostedDesc);
  $('#jobs').innerHTML = jobs.length ? jobs.map(card).join('') : '<p>No listings match this filter / search.</p>';
  $('#activeCount').textContent = `(${DATA.jobs.length} active, ${jobs.length} shown)`;
  $('#closed').innerHTML = [...(DATA.closed||[])].sort(byPostedDesc).map(card).join('') || '<p>None.</p>';
  $('#closedCount').textContent = `(${(DATA.closed||[]).length})`;
  $('#verifyFirst').innerHTML = (DATA.verifyFirst||[]).map(v=>`<article class="card verify"><h3>${esc(v.title)}</h3><p><strong>${esc(v.employer)}</strong> — ${esc(v.location||'')}</p><p>${esc(v.summary)}</p>${(v.sources||[]).map(s=>`<p><a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.name)}</a></p>`).join('')}</article>`).join('');
  const src = DATA.sources||[];
  const live = src.filter(s=>s.status==='LIVE').length;
  $('#sourceCount').textContent = `(${src.length} sources — ${live} live, ${src.length-live} link-only / not scanned yet)`;
  $('#sources').innerHTML = src.map(s=>`<p><strong>${esc(s.name)}</strong> — <span class="pill ${s.status==='LIVE'?'live':'linkonly'}">${esc(s.status)}</span> ${esc(s.reason||'')} <a href="${esc(s.url)}" target="_blank" rel="noopener">Open ↗</a></p>`).join('');
  $('#rejected').innerHTML = (DATA.rejected||[]).map(r=>`<p><strong>${esc(r.name)}</strong> — ${esc(r.reason)}</p>`).join('');
  $('#scanMeta').textContent = DATA.scannedAt
    ? `Last scan: ${DATA.scannedAtLocal || DATA.scannedAt} (America/Edmonton).` + (DATA.newCount != null ? ` ${DATA.newCount} new since last scan.` : '')
    : `No scan has run yet in this deployment. Press Scan Now.`;
  $('#scanMetaDetail').textContent = DATA.scannedAt
    ? `Sources attempted: ${DATA.sourcesAttempted}; live: ${DATA.sourcesLive}; link-only: ${DATA.sourcesLinkOnly}. Active: ${DATA.activeCount}; closed: ${DATA.closedCount}; certificate-required postings filtered out of active: ${DATA.filteredCertRequired}. ${DATA.note||''}`
    : (DATA.note || '');
  $('#scanStatus').textContent = DATA.scannedAt ? 'Last scan loaded.' : 'Showing verified Dec 3, 2026 seed listings — press Scan Now for a live check.';
}
async function load(){
  const r = await fetch('/api/results');
  DATA = await r.json();
  render();
}
async function scan(){
  const btn = $('#scanBtn');
  btn.disabled = true;
  $('#scanStatus').textContent = 'Scanning all 142 sources… this can take a minute or two. Do not close the page.';
  try {
    const r = await fetch('/api/scan', {method:'POST'});
    DATA = await r.json();
    if (DATA.error) { $('#scanStatus').textContent = 'Scan failed: ' + DATA.error; }
    else { $('#scanStatus').textContent = 'Scan complete.'; }
  } catch(e){ $('#scanStatus').textContent = 'Scan failed: ' + e.message; }
  btn.disabled = false;
  render();
}
document.querySelectorAll('#filters button').forEach(b=>b.addEventListener('click',()=>{
  const f = b.dataset.filter;
  if (f==='all') { filters.clear(); } // Clear all — reset to show everything
  else if (filters.has(f)) { filters.delete(f); } // toggle off
  else { filters.add(f); } // toggle on — other selections stay on
  render();
}));
$('#search').addEventListener('input', e=>{ query = e.target.value.trim().toLowerCase(); render(); });
$('#scanBtn').addEventListener('click', scan);
load();
