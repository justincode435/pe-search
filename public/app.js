let DATA = null;
let filter = 'all';
let query = '';

const $ = s => document.querySelector(s);
function esc(s){ return String(s==null?'':s).replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }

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
  return `<article class="card">
    <h3>${esc(j.title)}</h3>
    <p><strong>${esc(j.employer)}</strong> — ${esc(j.location||'')}</p>
    <p class="tags">${tagsFor(j).map(t=>`<span class="pill">${esc(t)}</span>`).join(' ')}${live}</p>
    ${j.closes?`<p><strong>Closes:</strong> ${esc(j.closes)}</p>`:''}
    ${j.summary?`<p>${esc(j.summary)}</p>`:''}
    ${sources?`<p><strong>Sources:</strong></p><ul>${sources}</ul>`:''}
  </article>`;
}
function matches(j){
  if (query) {
    const hay = [j.title,j.employer,j.location,j.summary].join(' ').toLowerCase();
    if (!hay.includes(query)) return false;
  }
  if (filter==='all') return true;
  if (filter==='local') return !!j.local;
  if (filter==='student') return j.route==='Student Opportunities' || !!j.student;
  if (filter==='steam') return j.route==='Steam time';
  if (filter==='pressure') return j.route==='Pressure time';
  if (filter==='asset') return j.route==='Certificate an asset only';
  if (filter==='paid') return j.route==='Paid lab';
  if (filter==='fifo') return !!j.fifo;
  return true;
}
function render(){
  if(!DATA) return;
  const jobs = DATA.jobs.filter(matches);
  $('#jobs').innerHTML = jobs.length ? jobs.map(card).join('') : '<p>No listings match this filter / search.</p>';
  $('#activeCount').textContent = `(${DATA.jobs.length} active, ${jobs.length} shown)`;
  $('#closed').innerHTML = (DATA.closed||[]).map(card).join('') || '<p>None.</p>';
  $('#closedCount').textContent = `(${(DATA.closed||[]).length})`;
  $('#verifyFirst').innerHTML = (DATA.verifyFirst||[]).map(v=>`<article class="card verify"><h3>${esc(v.title)}</h3><p><strong>${esc(v.employer)}</strong> — ${esc(v.location||'')}</p><p>${esc(v.summary)}</p>${(v.sources||[]).map(s=>`<p><a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.name)}</a></p>`).join('')}</article>`).join('');
  const src = DATA.sources||[];
  const live = src.filter(s=>s.status==='LIVE').length;
  $('#sourceCount').textContent = `(${src.length} sources — ${live} live, ${src.length-live} link-only / not scanned yet)`;
  $('#sources').innerHTML = src.map(s=>`<p><strong>${esc(s.name)}</strong> — <span class="pill ${s.status==='LIVE'?'live':'linkonly'}">${esc(s.status)}</span> ${esc(s.reason||'')} <a href="${esc(s.url)}" target="_blank" rel="noopener">Open ↗</a></p>`).join('');
  $('#rejected').innerHTML = (DATA.rejected||[]).map(r=>`<p><strong>${esc(r.name)}</strong> — ${esc(r.reason)}</p>`).join('');
  $('#scanMeta').textContent = DATA.scannedAt
    ? `Last scan: ${DATA.scannedAtLocal || DATA.scannedAt} (America/Edmonton). Sources attempted: ${DATA.sourcesAttempted}; live: ${DATA.sourcesLive}; link-only: ${DATA.sourcesLinkOnly}. Active: ${DATA.activeCount}; closed: ${DATA.closedCount}; certificate-required postings filtered out of active: ${DATA.filteredCertRequired}. ${DATA.note||''}`
    : `No scan has run yet in this deployment. ${DATA.note||''} Press Scan Now.`;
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
  document.querySelectorAll('#filters button').forEach(x=>x.classList.remove('active'));
  b.classList.add('active'); filter = b.dataset.filter; render();
}));
$('#search').addEventListener('input', e=>{ query = e.target.value.trim().toLowerCase(); render(); });
$('#scanBtn').addEventListener('click', scan);
load();
