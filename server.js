'use strict';
/*
 * Steam Time Search Dashboard — Render / GitHub-ready version.
 * Plain Node.js, no dependencies. Run:  node server.js   (PORT env or 3000)
 * Manual scan only: nothing runs in the background. One Scan Now click
 * attempts all 142 sources in sources.json server-side, dedupes, labels,
 * and saves the result to data/last-scan.json.
 *
 * Labelling rules (exactly as in the Muse-hosted version, Dec 3, 2026):
 *  - Route: "Steam time" | "Pressure time" | "Certificate an asset only"
 *           | "Student Opportunities" | "Paid lab"
 *  - Local: Rocky Mountain House, Sundre, Red Deer, Didsbury, Caroline,
 *    Eckville, Innisfail, Sylvan Lake, Clearwater County / Central Alberta
 *    (plus Ferrier, Ram River, Strachan, Alhambra, Leslieville).
 *  - FIFO/camp vs drive-in/local.
 *  - Asset-only: include a normal Power Engineer listing ONLY if the
 *    certificate is an asset / preferred / "willing to obtain". Exclude
 *    anything requiring a valid certificate or completed steam/firing time.
 *    Live parsing is FULL-TEXT (v2): each live posting's own page is
 *    fetched and its Qualifications text is read, not just the link
 *    title. A title naming a class (e.g. "4th Class Power Engineer")
 *    is included when the body says the cert is an asset / preferred /
 *    willing-to-obtain, and excluded when the body requires it.
 *    Sites that block fetching / are JS-only stay LINK-ONLY; their
 *    verified seed cards are kept instead. Nothing is faked.
 *  - Closed/Expired: never deleted, moved to the Closed section with a date.
 *  - Dedupe: same employer + title + location / job ID = ONE card, with a
 *    Sources list naming every place it was found.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.PORT || 3000);
const ROOT = __dirname;
const DATA_FILE = path.join(ROOT, 'data', 'last-scan.json');

const SOURCES = JSON.parse(fs.readFileSync(path.join(ROOT, 'sources.json'), 'utf8'));
const REJECTED = JSON.parse(fs.readFileSync(path.join(ROOT, 'rejected.json'), 'utf8'));

const LOCAL_PLACES = [
  'rocky mountain house','sundre','red deer','didsbury','caroline','eckville',
  'innisfail','sylvan lake','clearwater county','central alberta','ferrier',
  'ram river','strachan','alhambra','leslieville','rocky mtn house','rmh'
];
const ROUTES = ['Steam time','Pressure time','Certificate an asset only','Student Opportunities','Paid lab'];

const ASSET_RE = /(no certificate required|certificate not required|considered an asset|is an asset|asset but not required|asset, however not mandatory|would be considered an asset|willing to (obtain|attain|get)[^.]{0,60}(certificate|certification|class)|preferred|willing to obtain)/i;
const REQUIRED_RE = /(valid (1st|first|2nd|second|3rd|third|4th|fourth|5th|fifth) class[^.]{0,40}(required|certificate)|minimum (1st|first|2nd|second|3rd|third|4th|fourth) class|including firing time|must (have|possess)[^.]{0,50}(1st|2nd|3rd|4th|5th|first|second|third|fourth|fifth) class|(1st|first|2nd|second|3rd|third|4th|fourth) class[^.]{0,30}is required|certificate of competency[^.]{0,20}required|required where boiler support is necessary)/i;
const STEAM_RE = /steam time|qualifying steam/i; // NOTE: no "gain.*steam" — the .* matched "gain" and "steam" pages apart (false Steam-time route)
const STUDENT_RE = /student|summer student|co-op|coop|intern/i;
const PRESSURE_RE = /(boiler|millwright|pipefitter|steamfitter|hvac|building operator|maintenance|kiln|pressure equipment|powerhouse|plant operator|production worker)/i;
const FIFO_RE = /(camp|fifo|fly-in|fly in|7\/7|7 on|rotation|rotating shift|camp provided|bus in\/bus out)/i;
const KEYWORDS_RE = /(power engineer|power engineering|plant operator|boiler|steam|stationary engineer|millwright|pipefitter|hvac|building operator|kiln operator|field operator)/i;

function isLocal(text) {
  const t = (' ' + (text || '')).toLowerCase();
  return LOCAL_PLACES.some(p => t.includes(p));
}
function isFifo(text) { return FIFO_RE.test(text || ''); }

// Asset-only test on full posting text. Returns 'asset' | 'required' | 'unknown'.
// "asset but not required" must never be read as required.
function certStatus(text) {
  const t = (text || '').replace(/asset but not required/gi, 'asset')
    .replace(/not required at the time of hire/gi, 'asset');
  const asset = ASSET_RE.test(t);
  const required = REQUIRED_RE.test(t);
  if (required && !asset) return 'required';
  if (required && asset) return 'required'; // contradictory line: treat as required (FLINT Jobs.ca trap)
  if (asset) return 'asset';
  return 'unknown';
}

function classify(job) {
  const text = [job.title, job.employer, job.location, job.summary || ''].join(' ');
  const t = text.toLowerCase();
  const local = isLocal(text);
  const fifo = isFifo(text);
  const student = STUDENT_RE.test(text);
  let route = null;
  // Paid lab is a programme, not a job title: only the title itself may
  // trigger it (live links from a lab page must not inherit the lab route).
  if (/power engineering lab|steam time/i.test(job.title || '')) route = 'Paid lab';
  else if (STEAM_RE.test(text) && (student || /power plant|power engineer/i.test(text))) route = 'Steam time';
  else if (certStatus(text) === 'asset') route = 'Certificate an asset only';
  else if (student) route = 'Student Opportunities';
  else if (PRESSURE_RE.test(text)) route = 'Pressure time';
  return { route, local, fifo, student, certStatus: certStatus(text) };
}

function dedupeKey(j) {
  const norm = s => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  return (j.jobId ? 'id:' + norm(j.jobId) : '') + '|' + norm(j.employer) + '|' + norm(j.title) + '|' + norm(j.location);
}
function mergeJobs(list) {
  const map = new Map();
  for (const j of list) {
    const k = dedupeKey(j);
    if (!map.has(k)) { map.set(k, { ...j, sources: [...(j.sources || [])] }); continue; }
    const ex = map.get(k);
    for (const s of (j.sources || [])) if (!ex.sources.some(x => x.url === s.url)) ex.sources.push(s);
    if (j.foundLive && !ex.foundLive) ex.foundLive = true;
    if (j.summary && (!ex.summary || ex.summary.length < j.summary.length)) ex.summary = j.summary;
  }
  return [...map.values()];
}

/* ---- Verified seed jobs (research, Dec 3, 2026). Kept as the baseline
 * so the page is never empty; a live scan re-finds them or keeps them
 * stamped "verified Dec 3, 2026 — re-check before applying". ---- */
const SEEDS = [
  { title:'Power Engineering Student', employer:'Canadian Natural Resources (CNRL)', location:'Fort McMurray, Bonnyville, Cold Lake, Grande Prairie, Lac la Biche, Hays / Medicine Hat, Conklin, AB / SK / BC', jobId:'2425546', posted:'August 17, 2026', certNote:'No certificate required yet — enrolment in a Power Engineering program required', route:'Steam time', tags:['Student','FIFO / camp'], local:false, fifo:true, student:true, closes:'June 25, 2027', summary:'Paid 4- or 6-month placement, starts January, May or July 2027. Posting says "you will gain your required steam time" and placements are reserved for students requiring steam time as per ABSA. Requires enrolment in a Power Engineering program, valid Class 5 licence, pre-screening A&D test. Camp / FIFO from Calgary or Edmonton for Oil Sands roles; relocation is optional, not required.', sources:[{name:'CNRL Campus Oracle — job 2425546',url:'https://ehaa.fa.ca2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CNRL-Campus/job/2425546'},{name:'Alberta.io copy',url:'https://alberta.io/jobs/6cbb1ab1-2e93-4112-bd5d-1f4bb80fcfdc-power-engineering-student'},{name:'CNRL Student Opportunities hub',url:'https://www.cnrl.com/careers/student-opportunities/'}], status:'active', verified:'2026-12-03' },
  { title:'Summer Students, Field Based', employer:'Keyera', posted:'November 23, 2026', certNote:'No certificate required — enrolment in a relevant post-secondary program', location:'Rimbey, Strachan, Gilby, Brazeau River, Wapiti, Empress, AB', route:'Student Opportunities', tags:['Student'], local:true, fifo:false, student:true, closes:'December 6, 2026', summary:'May–August 2027 summer students. Includes Rail Car Loader (Rimbey, Power Engineering enrolment required), General Labour (Strachan / Gilby) and Power Engineer Student — Empress Facility. General labour / rail loading is not boiler operation, so no steam time — foot in the door only. Steam time is NOT stated for the Empress role either.', sources:[{name:'Alberta.io copy',url:'https://alberta.io/jobs/7680435f-c6bf-4027-998f-7b214b15df40-summer-students-field-based'}], status:'active', verified:'2026-12-03' },
  { title:'Operations Summer Students (Hardisty & Edmonton 2027)', employer:'Gibson Energy', posted:'November 27, 2026', certNote:'No certificate required — Power Engineering enrolment preferred for the DRU role', location:'Hardisty / Edmonton, AB', route:'Student Opportunities', tags:['Student'], local:false, fifo:false, student:true, closes:'No closing date shown', summary:'May 3 – August 27, 2027. Student Maintenance, Student Relief Operator, Student DRU Operator (Diluent Recovery Unit). Power Engineering enrolment preferred but not required for DRU. No mention of steam time, ABSA, boilers or a power plant in the posting.', sources:[{name:'Gibson Energy careers',url:'https://careers.gibsonenergy.com/job/Hardisty-Operations-Summer-Students-%28Hardisty-2027%29-AB-T0B1V0/1445207900/'}], status:'active', verified:'2026-12-03' },
  { title:'Power Plant Operator (Summer Relief), May–Aug 2027', employer:'City of Medicine Hat', certNote:'3rd or 4th Class, or a first-year power engineering student', location:'Medicine Hat, AB', route:'Steam time', tags:['Student'], local:false, fifo:false, student:true, closes:'December 16, 2026', summary:'3rd or 4th Class OR a first-year power engineering student, minimum 1 year related experience. Student-friendly municipal power-plant relief role.', sources:[{name:'Indeed — Power Engineering Student, Alberta',url:'https://ca.indeed.com/jobs?q=%22Power+Engineering+Student%22&l=Alberta'},{name:'Alberta.io — Government sector',url:'https://alberta.io/jobs/sector/government'}], status:'active', verified:'2026-12-03' },
  { title:'Plant Operator', employer:'FLINT Corp.', location:'Didsbury, AB — sulphur forming facility 25 km west of Didsbury', route:'Certificate an asset only', tags:['Pressure time'], local:true, fifo:false, student:false, closes:'No closing date shown', summary:'"A 4th Class Power Engineering Certificate is considered an asset but is not required at the time of hire. Candidates must be willing to obtain the certification within a predetermined timeframe." 1–2 years in a processing facility preferred but not required. No camp / LOA / travel. Note: a Jobs.ca mirror adds a contradictory "must hold minimum 4th class" line — the SmartRecruiters ATS text is authoritative.', sources:[{name:'FLINT (SmartRecruiters)',url:'https://jobs.smartrecruiters.com/FLINTCorp1/3743990016315907'}], status:'active', verified:'2026-12-03' },
  { title:'Junior Plant Operator', employer:'Enerchem Partnership (AltaGas)', location:'Sundre, AB — Sundre Fractionation Plant', route:'Certificate an asset only', tags:['Pressure time'], local:true, fifo:false, student:false, closes:'No closing date shown', summary:'Entry-level, contract-based through a staffing agency, at the same Sundre fractionation plant as the AltaGas Operator 3 role. Operate / monitor plant process equipment, quality control in a small lab, load / unload product trucks. No camp mentioned — drive-in / live nearby.', sources:[{name:'Enerchem / AltaGas — Sundre',url:'https://www.jobs.ca/altagas-ltd/jobs/altagas-operator-3-sundre-canada-8438e3677efb'}], status:'active', verified:'2026-12-03' },
  { title:'Plant Operator, Jayar / Kakwa', employer:'ARC Resources', location:'Grande Prairie area, AB', route:'Certificate an asset only', tags:[], local:false, fifo:false, student:false, closes:'No closing date shown', summary:'"Ideal candidate will have a 4th Class Power Engineering certificate, or be willing to attain one within a year of being hired." 5 years oil & gas experience preferred.', sources:[{name:'HireChats — ARC Plant Operator',url:'https://hirechats.com/jobs/company-arc-resources-plant-operator-jayar-796662f2'},{name:'Indeed — ARC Plant Operator',url:'https://ca.indeed.com/viewjob?jk=c5ab577eda9b85b0&from=serp&vjs=3'}], status:'active', verified:'2026-12-03' },
  { title:'Building Operator (contract)', employer:'Colliers', location:'Calgary, AB', route:'Certificate an asset only', tags:[], local:false, fifo:false, student:false, closes:'No closing date shown', summary:'"5th or 4th class Power Engineering Certification is an asset, however not mandatory." Commercial building — boilers are likely under 750 kW heating-plant size, so ask for plant kW before counting time.', sources:[{name:'MapleStack — Colliers Building Operator',url:'https://maplestack.ca/jobs/colliers-com/building-operator-contract'}], status:'active', verified:'2026-12-03' },
  { title:'5th Class Power Engineer', employer:'Banff Centre for Arts and Creativity', location:'Banff, AB', route:'Certificate an asset only', tags:[], local:false, fifo:false, student:false, closes:'No closing date shown', summary:'5th Class, or willing to obtain within a prescribed timeframe. $43,056–$52,299/yr, permanent, union.', sources:[{name:'Glassdoor — Banff Centre 5th Class',url:'https://www.glassdoor.ca/job-listing/5th-class-power-engineer-banff-centre-for-arts-and-creativity-JV_IC2274946_KO0,24_KE25,61.htm?jl=1009703151193'}], status:'active', verified:'2026-12-03' },
  { title:'Building Operator, Bow Valley Square', employer:'Armco Capital', location:'Calgary, AB', route:'Certificate an asset only', tags:[], local:false, fifo:false, student:false, closes:'No closing date shown', summary:'4th Class licence; 5th Class acceptable if currently enrolled in 4th Class to complete within 12 months.', sources:[{name:'Jobsora — Building Operator, Calgary',url:'https://ca.jobsora.com/jobs-boiler-operator-calgary-ab'}], status:'active', verified:'2026-12-03' },
  { title:'Building Operator', employer:'Colliers', location:'Edmonton, AB', route:'Certificate an asset only', tags:[], local:false, fifo:false, student:false, closes:'No closing date shown', summary:'Minimum 5th Class, with consideration to candidates currently enrolled or willing to obtain.', sources:[{name:'LiftMyCV — Colliers Building Operator, Edmonton',url:'https://www.liftmycv.com/job/building-operator-colliers-macaulay-nicolls-inc-31f7cbfc/'}], status:'active', verified:'2026-12-03' },
  { title:'General Technician, Prentiss', employer:'Linde Canada', location:'Prentiss, Lacombe County, AB', route:'Certificate an asset only', tags:[], local:false, fifo:false, student:false, closes:'No closing date shown', summary:'"ABSA 4th Class Power Engineer is asset but not required." Valid Class 5 licence; P&ID reading an asset.', sources:[{name:'Recruit.net — Linde General Technician',url:'https://www.recruit.net/job/general-technician-prentiss-ab-jobs/4E1E68F7C58DC111'}], status:'active', verified:'2026-12-03' },
  { title:'Operator II, Building Maintenance', employer:'Rural Municipalities of Alberta / Fort Saskatchewan', location:'Fort Saskatchewan, AB', route:'Certificate an asset only', tags:[], local:false, fifo:false, student:false, closes:'December 17, 2026', summary:'5th Class Power Engineering considered an asset; 3 years building maintenance required.', sources:[{name:'RMA Alberta Jobs — Operator II',url:'https://rmalberta.com/jobs/operator-ii-building-maintenance-4/'}], status:'active', verified:'2026-12-03' },
  { title:'Process Operator', employer:'Millar Western — Slave Lake Pulp', location:'Slave Lake, AB', route:'Certificate an asset only', tags:[], local:false, fifo:false, student:false, closes:'No closing date shown', summary:'"Will hold a 4th Class Power Engineering Certificate (or be actively working toward one)".', sources:[{name:'Full Steam Ahead',url:'https://fullsteamahead.ca/jobs'}], status:'active', verified:'2026-12-03' },
  { title:'Production Worker', employer:'West Fraser — Rocky Mountain LVL', posted:'November 4, 2026', certNote:'No certificate required', location:'Rocky Mountain House, AB', route:'Pressure time', tags:[], local:true, fifo:false, student:false, closes:'No closing date shown', summary:'No certificate required. Production / maintenance work at the local LVL plant — a mixed-route (ABSA Route 2) lever only: it may count toward the 12-month pressure-equipment piece if duties are actually on pressure equipment, and still needs a separate 3-month power-plant stint.', sources:[{name:'West Fraser careers',url:'https://www.westfraser.com/jobs/4th-class-power-engineer'}], status:'active', verified:'2026-12-03' },
  { title:'Industrial Mechanic Millwright Apprentice', employer:'Saputo', location:'Alberta', route:'Pressure time', tags:['Certificate an asset only'], local:false, fifo:false, student:false, closes:'No closing date shown', summary:'$34.03/hr start. 4th Class Power Engineering or steam boiler experience listed as an asset — Route 2 pressure-equipment path.', sources:[{name:'Jobs.ca — Saputo Millwright Apprentice',url:'https://www.jobs.ca/saputo/jobs/industrial-mechanic-millwright-apprentice-alberta-d10f68fcaa6b'}], status:'active', verified:'2026-12-03' },
  { title:'Steamfitter-Pipefitter (Journeyman / Apprentice)', employer:'PPCL / Propak Systems', location:'Airdrie, AB', route:'Pressure time', tags:[], local:false, fifo:false, student:false, closes:'No closing date shown', summary:'Journeyman + apprentice pipefitters, shop in Airdrie, registered Alberta apprentice accepted — Route 2 pressure-equipment work.', sources:[{name:'MapleStack — Propak Steamfitter-Pipefitter',url:'https://maplestack.ca/jobs/propaksystems-com/ppcl-steamfitter-pipefitter-journeyman-apprentice'}], status:'active', verified:'2026-12-03' },
  { title:'Millwright, Journeyperson & Apprentice', employer:'Aecon', location:'Fort Saskatchewan / Calgary, AB', route:'Pressure time', tags:[], local:false, fifo:false, student:false, closes:'No closing date shown', summary:'Industrial construction millwright work — Route 2 pressure-equipment trade.', sources:[{name:'Aecon careers',url:'https://jobs.aecon.com/job/Fort-Saskatchewan-Millwright%2C-Journeyperson-&-Apprentice-AB/604453217/'}], status:'active', verified:'2026-12-03' },
  { title:'Boiler Operator', employer:'Shortgrass Ecosystems (via Saamis Employment)', location:'Brooks, AB', route:'Pressure time', tags:[], local:false, fifo:false, student:false, closes:'No closing date shown', summary:'$30–$40/hr, seasonal / full-time. First Aid, H2S Alive & CSO. Ask for plant kW and whether the chief will sign AB-66 before counting time.', sources:[{name:'Saamis Employment — Boiler Operator',url:'https://saamisemployment.com/job/boiler/'}], status:'active', verified:'2026-12-03' },
  { title:'Journeyperson Boilermaker', employer:'Stuart Olson', location:'Wood Buffalo, AB', route:'Pressure time', tags:['FIFO / camp'], local:false, fifo:true, student:false, closes:'No closing date shown', summary:'Camp provided. Route 2 pressure-equipment trade work.', sources:[{name:'Stuart Olson careers',url:'https://jobs.stuartolson.com/jobs/journeyperson-boilermaker/'}], status:'active', verified:'2026-12-03' },
  { title:'4th Class Steam Time (200 hours, 5 weeks)', employer:'Lakeland College — Cenovus Energy Power Labs, Lloydminster', certNote:'No certificate required — proof of 4th Class Part A or Part B theory required', location:'Lloydminster, AB', route:'Paid lab', tags:[], local:false, fifo:false, student:false, closes:'May 24 – June 25, 2027 session — registration opened Dec 1, 2026, seats limited', summary:'Paid fallback, not a job: $5,500 plus taxes/fees due in full at registration. 200 hours, Mon–Fri 7am–4pm. Prerequisite: proof of 4th Class Part A or Part B theory from an ABSA-approved school, emailed to energyconed@lakelandcollege.ca (review up to 10 business days). Apr 19 – May 21, 2027 session is full.', sources:[{name:'Lakeland College — 4th Class Steam Time',url:'https://www.lakelandcollege.ca/programs-and-courses/continuing-education/professional-energy-training/4th-class-steam-time.html'}], status:'active', verified:'2026-12-03' },
  { title:'Fourth Class Power Engineering Lab (200 hours)', employer:'SAIT', certNote:'No certificate required — SAIT PWEN 002 (Part A) and PWEN 112 (Part B) required first', location:'Calgary, AB', route:'Paid lab', tags:[], local:false, fifo:false, student:false, closes:'No closing date shown', summary:'SAIT states ABSA accepts completion as meeting the 6-month operating experience requirement. Requires SAIT PWEN 002 (Part A) and PWEN 112 (Part B) first; 100% attendance required. Cost / dates not verified Dec 3, 2026 — check SAIT directly.', sources:[{name:'SAIT — Fourth Class Power Engineering Lab',url:'https://www.sait.ca/continuing-education/courses-and-certificates/courses/fourth-class-power-engineering-lab'}], status:'active', verified:'2026-12-03' },
  { title:'4th Class Steam Time Lab', employer:'Northern Lakes College — Peace River', certNote:'No certificate required — check the college for prerequisites', location:'Peace River, AB', route:'Paid lab', tags:[], local:false, fifo:false, student:false, closes:'No closing date shown', summary:'Lab route listed at $6,290 total in search results Dec 3, 2026 — more expensive than Lakeland. Verify cost / dates with the college.', sources:[{name:'Full Steam Ahead',url:'https://fullsteamahead.ca/jobs'}], status:'active', verified:'2026-12-03' },
  // Closed / expired — never deleted.
  { title:'Power Engineering Technician Student, Kearl — May 2027', employer:'Imperial Oil / ExxonMobil', posted:'November 7, 2026', location:'Kearl, AB', route:'Steam time', tags:['Student','FIFO / camp'], local:false, fifo:true, student:true, closes:'Closed November 30, 2026', summary:'Explicit: "Qualify for ABSA steam time in a 1st Class Power Plant." 4 months, 14/14, camp, flights from Calgary / Edmonton. Closed Nov 30, 2026 — flag for next cycle.', sources:[{name:'Alberta.io copy',url:'https://alberta.io/jobs/2f63b408-8ff0-43e1-81e0-a31066c25f3e-power-engineering-technician-student-kearl-may'}], status:'closed', verified:'2026-12-03' },
  { title:'Student, Power Engineering', employer:'Nutrien', posted:'November 12, 2026', location:'Carseland, AB', route:'Student Opportunities', tags:['Student'], local:false, fifo:false, student:true, closes:'Closed November 26, 2026', summary:'Required an ABSA fourth class steam ticket + completion of 1st year of a Power Engineering Technology Diploma. Flag for next cycle (likely Nov 2027).', sources:[{name:'Alberta.io copy',url:'https://alberta.io/jobs/0111ab7e-ede3-4312-a676-6ff28102b31c-student-power-engineering'}], status:'closed', verified:'2026-12-03' },
  { title:'Operator 3', employer:'AltaGas / Enerchem Partnership', posted:'October 30, 2026', location:'Sundre, AB — Sundre Fractionation Plant', route:'Certificate an asset only', tags:['Pressure time'], local:true, fifo:false, student:false, closes:'Expired November 8, 2026 (re-posts seen late Nov 2026 — verify on AltaGas Workday, Req R7360)', summary:'"4th or 5th Class Power Engineering certification is considered an asset." Duties include heat exchanger systems, condenser, reflux, reboiler, pump-around systems. Expired Nov 8, 2026 on one copy; other copies showed a re-post — verify before acting.', sources:[{name:'Jobs.ca — AltaGas Operator 3, Sundre',url:'https://www.jobs.ca/altagas-ltd/jobs/altagas-operator-3-sundre-canada-8438e3677efb'}], status:'closed', verified:'2026-12-03' },
  { title:'Junior Plant Operator', employer:'Paramount Resources', location:'Alhambra / Leslieville, Rocky Mountain House, AB', route:'Certificate an asset only', tags:[], local:true, fifo:false, student:false, closes:'Reported expired — Indeed copy may already be filled', summary:'"Power Engineering certification or GPO would be considered an asset but not required." Brand-new gas plant, 7/7, must live within 70 km of Leslieville. Reported expired — kept here, not erased, so it is not chased again.', sources:[{name:'Indeed — Paramount Junior Plant Operator',url:'https://ca.indeed.com/viewjob?jk=d43626acfd3254e6'}], status:'closed', verified:'2026-12-03' },
  { title:'Power Engineering Summer Student', employer:'Methanex', location:'Medicine Hat, AB', route:'Steam time', tags:['Student'], local:false, fifo:false, student:true, closes:'Expired for 2026 — deadline was January 17, 2026; watch for Summer 2027 cycle, likely Jan 2027', summary:'"Acquire necessary time as per ABSA Power Engineering regulations Section 18 (7)", "gain steam time toward Third-Class". 3–4 month summer term, 12-hr rotating shifts.', sources:[{name:'Adzuna — Methanex Power Engineering Summer Student',url:'https://www.adzuna.ca/details/5547740579'}], status:'closed', verified:'2026-12-03' },
  { title:'Operations Student — Firebag', employer:'Suncor', location:'Firebag, AB', route:'Steam time', tags:['Student','FIFO / camp'], local:false, fifo:true, student:true, closes:'No dated May 2027 posting found Dec 3, 2026 — watch Dec/Jan for May starts', summary:'A MapleStack copy says enrolled in an accredited 3rd or 4th Class Power Engineering program, or recently graduated but requiring steam time; "Alberta Steam Ticket (ABSA) required". A separate May 2026 copy says applicants must already have steam time and the Pads and Gathering role "will not be provided steam time." Do not count on it — watch, do not apply blind.', sources:[{name:'MapleStack — Suncor / Firebag (via coverage cross-check)',url:'https://maplestack.ca/jobs/cenovus-com/plant-operator-1'}], status:'closed', verified:'2026-12-03' },
  { title:'Student Plant Operators, Summer 2027', employer:'Strathcona Resources', posted:'November 13, 2026', location:'Meota / Macklin, SK (Lloydminster Thermal)', route:'Steam time', tags:['Student'], local:false, fifo:false, student:true, closes:'Open, but requires a finished 4th Class Certificate — post-certification target', summary:'Explicit steam time toward 3rd Class, but requires a Fourth Class Certificate of Competency already + co-op enrolment. Kept in Closed / post-cert so it is not mistaken for an eligible lead.', sources:[{name:'MapleStack — Strathcona Student Plant Operator',url:'https://maplestack.ca/jobs/strathconaresources-com/student-plant-operator'},{name:'DeUnemployment copy',url:'https://deunemployment.com/job/workday/student-plant-operators-summer-2027~c3RyYXRoY29uYXJlc291cmNlcy53ZDEwLm15d29ya2RheWpvYnMuY29tHy9qb2IvTWVvdGEtU0svU3R1ZGVudC1QbGFudC1PcGVyYXRvcnMtLS1TdW1tZXItMjAyN19KUjEwMDgxMg'}], status:'closed', verified:'2026-12-03' },
  { title:'Maintenance Technician – Power Engineer', employer:'Westerner Park', location:'Red Deer, AB', route:'Certificate an asset only', tags:[], local:true, fifo:false, student:false, closes:'Published October 28, 2026 — requires 4th Class + 3 years experience (post-certification role)', summary:'$34.66–$39.27/hr. Boilers + ice plant / ammonia refrigeration. Genuine local power-engineer role, but not usable until certified — kept here, not in active results.', sources:[{name:'Jobs.ca — Westerner Park, Red Deer',url:'https://www.jobs.ca/westerner-park/jobs/maintenance-technician-power-engineer-red-deer-ab-cb8bf8bb72d6'}], status:'closed', verified:'2026-12-03' },
{
    "title": "Building Operator",
    "employer": "First Capital REIT",
    "location": "Calgary, AB",
    "route": "Certificate an asset only",
    "tags": [],
    "local": false,
    "fifo": false,
    "student": false,
    "closes": "No closing date shown — check the posting",
    "summary": "4th or 5th class Power Engineer Certification is an asset. 3+ years building operations, HVAC/fire alarm/electrical/plumbing.",
    "sources": [
      {
        "name": "Adzuna — First Capital REIT Building Operator",
        "url": "https://www.adzuna.ca/details/5578469719"
      }
    ],
    "status": "active",
    "verified": "2026-12-03"
  },
  {
    "title": "Building Operator I Floater",
    "employer": "Rocky View Schools",
    "location": "Calgary area, AB",
    "route": "Certificate an asset only",
    "tags": [],
    "local": false,
    "fifo": false,
    "student": false,
    "closes": "Open until a suitable candidate is found — temporary to June 30, 2027",
    "summary": "Valid Building Operator A or B Ticket or a 5th Class Power Engineering Certificate is considered an asset. Published Nov 23, 2026.",
    "sources": [
      {
        "name": "JobsInCalgary — Rocky View Schools Building Operator I Floater",
        "url": "https://jobsincalgary.ca/jobs/temporary-building-operator-i-floater-all-areas-mwwcetq3-kho7"
      }
    ],
    "status": "active",
    "verified": "2026-12-03"
  },
  {
    "title": "Building Operator",
    "employer": "Catholic Social Services",
    "location": "Edmonton, AB",
    "route": "Certificate an asset only",
    "tags": [],
    "local": false,
    "fifo": false,
    "student": false,
    "closes": "No closing date shown — check the posting",
    "summary": "4th or 5th class Power Engineering certificate is an asset. Published Sep 29, 2026.",
    "sources": [
      {
        "name": "ApplyNorth — Catholic Social Services Building Operator",
        "url": "https://www.applynorth.ca/jobs/2b64f5cb-b2b5-4e19-9aad-ba2991e57f15"
      }
    ],
    "status": "active",
    "verified": "2026-12-03"
  },
  {
    "title": "General Maintenance Technician",
    "employer": "Hyatt Regency Calgary",
    "location": "Calgary, AB",
    "route": "Certificate an asset only",
    "tags": [],
    "local": false,
    "fifo": false,
    "student": false,
    "closes": "No closing date shown — check the posting",
    "summary": "Class 5 Power Engineering Certificate considered a strong asset. 3-5 years hotel maintenance. $22/hr. Published Nov 6, 2026.",
    "sources": [
      {
        "name": "TechJobs — Hyatt Regency General Maintenance Technician",
        "url": "https://www.techjobs.ca/hyatt-regency/jobs/general-maintenance-technician-full-time-calgary-ab-bcb059849476"
      }
    ],
    "status": "active",
    "verified": "2026-12-03"
  },
  {
    "title": "Maintenance Worker",
    "employer": "Covenant Care — Foyer Lacombe",
    "location": "St. Albert, AB",
    "route": "Certificate an asset only",
    "tags": [],
    "local": false,
    "fifo": false,
    "student": false,
    "closes": "No closing date shown — check the posting",
    "summary": "Candidate must have 5th class Power Engineering Ticket or be willing to get one within the first 6 months of employment. Permanent part-time 0.50 FTE, seniors care. Published Nov 13, 2026.",
    "sources": [
      {
        "name": "MapleStack — Covenant Care Maintenance Worker",
        "url": "https://maplestack.ca/jobs/covenantcare-ca/maintenance-worker"
      }
    ],
    "status": "active",
    "verified": "2026-12-03"
  },
  {
    "title": "Warehouse / Bulk Plant Operator",
    "employer": "Quadra",
    "location": "Edmonton, AB",
    "route": "Certificate an asset only",
    "tags": [],
    "local": false,
    "fifo": false,
    "student": false,
    "closes": "No closing date shown — check the posting",
    "summary": "5th Class Power Engineering preferred; candidates willing to obtain certification will also be considered. $25.14-$37.75/hr. Published Oct 15, 2026.",
    "sources": [
      {
        "name": "ApplyNorth — Quadra Warehouse / Bulk Plant Operator",
        "url": "https://www.applynorth.ca/jobs/a39b315f-782a-4e9c-9580-b6ac36ff4f25"
      }
    ],
    "status": "active",
    "verified": "2026-12-03"
  },
  {
    "title": "Well Maintenance Specialist",
    "employer": "Whitecap Resources",
    "location": "Grande Prairie, AB",
    "route": "Certificate an asset only",
    "tags": [],
    "local": false,
    "fifo": false,
    "student": false,
    "closes": "No closing date shown — check the posting",
    "summary": "Post-secondary education or 4th Class Power Engineering Certificate would be considered an asset. Well maintenance (plunger/gas lift/pumpjack) — steam-time value likely nil.",
    "sources": [
      {
        "name": "MapleStack — Whitecap Well Maintenance Specialist",
        "url": "https://maplestack.ca/jobs/wcap-ca/well-maintenance-specialist"
      }
    ],
    "status": "active",
    "verified": "2026-12-03"
  },
  {
    "title": "Operations Coordinator",
    "employer": "Gibson Energy",
    "location": "Edmonton, AB",
    "route": "Certificate an asset only",
    "tags": [],
    "local": false,
    "fifo": false,
    "student": false,
    "closes": "No closing date shown — check the posting",
    "summary": "A 4th Class Power Engineering certificate is considered an asset. 5+ years oil and gas terminal operation required.",
    "sources": [
      {
        "name": "Sorce.jobs — Gibson Operations Coordinator",
        "url": "https://www.sorce.jobs/jobs/operations-coordinator-gibson-energy-j1_P4dEMkgnoxxt2C4Q4zNmBuqAamXweaB-jQ36sv5EyYpmvymQcA"
      }
    ],
    "status": "active",
    "verified": "2026-12-03"
  },
  {
    "title": "Certification Engineer",
    "employer": "Balchem",
    "location": "Barrhead, AB",
    "route": "Certificate an asset only",
    "tags": [],
    "local": false,
    "fifo": false,
    "student": false,
    "closes": "No closing date shown — check the posting",
    "summary": "Willing to obtain a 5th class power engineer certificate within the first year of employment.",
    "sources": [
      {
        "name": "Adzuna — Balchem Barrhead",
        "url": "https://www.adzuna.ca/athabasca-region/certification-engineer"
      }
    ],
    "status": "active",
    "verified": "2026-12-03"
  },
  {
    "title": "Journeyperson Millwright",
    "employer": "Startec Compression & Process",
    "location": "Calgary, AB",
    "route": "Pressure time",
    "tags": [],
    "local": false,
    "fifo": false,
    "student": false,
    "closes": "No closing date shown — check the posting",
    "summary": "Journeyman millwright, modular process systems, pipefitting. Route 2 pressure-equipment work. Posted Oct 23, 2026.",
    "sources": [
      {
        "name": "Simplify — Startec Journeyperson Millwright",
        "url": "https://simplify.jobs/p/993fbdee-8ac5-4181-b2ae-249e8e5b17dd/Journeyperson-Millwright"
      }
    ],
    "status": "active",
    "verified": "2026-12-03"
  },
  {
    "title": "Apprentice Millwright / Pipefitter",
    "employer": "Jardeg Construction — CNRL Albian", "posted": "November 25, 2026",
    "location": "Alberta",
    "route": "Pressure time",
    "tags": [
      "FIFO / camp"
    ],
    "local": false,
    "fifo": true,
    "student": false,
    "closes": "December 26, 2026",
    "summary": "Apprentice Millwright / Apprentice Pipefitter, CNRL Albian, camp + flights from Edmonton/Calgary. Posted Nov 25-26, 2026. Route 2.",
    "sources": [
      {
        "name": "SnapJobSearch — Jardeg Apprentice Millwright, CNRL Albian",
        "url": "https://ca.snapjobsearch.com/jobs/view/2487464"
      }
    ],
    "status": "active",
    "verified": "2026-12-03"
  },
  {
    "title": "Engineering Student, Industrial Controls",
    "employer": "Capital Power",
    "location": "Edmonton, AB",
    "route": "Student Opportunities",
    "tags": [
      "Student"
    ],
    "local": false,
    "fifo": false,
    "student": true,
    "closes": "Open until filled",
    "summary": "Engineering Student, Industrial Controls, Edmonton. $26-$35/hr. Found via the Alberta.io Power Engineering Student search, Dec 3, 2026.",
    "sources": [
      {
        "name": "Alberta.io Jobs",
        "url": "https://alberta.io/jobs"
      }
    ],
    "status": "active",
    "verified": "2026-12-03"
  },
  {
    "title": "Contract Field Operator",
    "employer": "TAQA North",
    "location": "Ferrier / Rocky Mountain House, AB",
    "route": "Pressure time",
    "tags": [],
    "local": true,
    "fifo": false,
    "student": false,
    "closes": "December 13, 2026",
    "summary": "Contract Field Operator, Ferrier field, 8/6 rotation (10-hour days). Field operating is not boiler operation — no steam time, foot in the door only.",
    "sources": [
      {
        "name": "TAQA — Contract Field Operator, Ferrier",
        "url": "https://jobs.taqa.com/vacancies/2843/"
      }
    ],
    "status": "active",
    "verified": "2026-12-03",
    "posted": "November 24, 2026"
  },
  {
    "title": "Operator, Hydrocarbons Facilities",
    "employer": "Dow",
    "location": "Fort Saskatchewan, AB",
    "route": "Steam time",
    "tags": [],
    "local": false,
    "fifo": false,
    "student": false,
    "closes": "No closing date shown — check the posting",
    "summary": "Operator, Hydrocarbons Facilities. Steam time up to First Class is available in some areas. ABSA power engineering certification 1st-4th, 3rd preferred — read the Qualifications line before applying.",
    "sources": [
      {
        "name": "MapleStack — Dow Operator, Fort Saskatchewan",
        "url": "https://maplestack.ca/jobs/dow-com/operator-1"
      }
    ],
    "status": "active",
    "verified": "2026-12-03",
    "certNote": "Valid ABSA certification required (1st–4th Class, 3rd preferred) — read the Qualifications line"
  },
  {
    "title": "Steam Plant Operator I (Temporary)",
    "employer": "TransAlta",
    "location": "Sheerness / Hanna, AB",
    "route": "Steam time",
    "tags": [
      "Student",
      "FIFO / camp"
    ],
    "local": false,
    "fifo": true,
    "student": true,
    "closes": "Summer 2027 intake, May-August, 5 positions — valid 4th Class required (post-certification)",
    "summary": "TransAlta Steam Plant Operator I (Temporary), Summer 2027. Valid 4th Class required — post-certification, kept so it is not mistaken for an eligible lead.",
    "sources": [
      {
        "name": "SparcWork — TransAlta Steam Plant Operator I",
        "url": "https://www.sparcwork.com/jobs/39191711/steam-plant-operator-i-temporary"
      }
    ],
    "status": "closed",
    "verified": "2026-12-03"
  },
  {
    "title": "Instrumentation & Controls Technician, Water Treatment Plants",
    "employer": "City of Red Deer",
    "location": "Red Deer, AB",
    "route": "Certificate an asset only",
    "tags": [],
    "local": true,
    "fifo": false,
    "student": false,
    "closes": "Closed November 27, 2026",
    "summary": "Fourth Class Power Engineering Certification will be considered an asset, but Journeyman Instrumentation & Controls is required. $48.47-$51.02/hr.",
    "sources": [
      {
        "name": "Alberta.io — City of Red Deer I&C Technician",
        "url": "https://alberta.io/jobs/4e8dff19-3747-455f-9d30-a96152b6057c-instrumentation-controls-technician-water-treatment-plants"
      }
    ],
    "status": "closed",
    "verified": "2026-12-03"
  },
  {
    "title": "Operations Supervisor, Camp Chief Hector",
    "employer": "YMCA Calgary",
    "location": "Calgary, AB",
    "route": "Certificate an asset only",
    "tags": [],
    "local": false,
    "fifo": false,
    "student": false,
    "closes": "Closed November 25, 2026",
    "summary": "5th Class Power Engineering Certificate or Journeyman ticket is an asset. $56,096-$70,120/yr.",
    "sources": [
      {
        "name": "Indeed — YMCA Calgary Operations Supervisor",
        "url": "https://ca.indeed.com/Supervisor-Ymca-jobs-in-Alberta"
      }
    ],
    "status": "closed",
    "verified": "2026-12-03"
  },
  {
    "title": "4th Class Power Engineer",
    "employer": "West Fraser — Blue Ridge",
    "location": "Blue Ridge, AB",
    "route": "Pressure time",
    "tags": [],
    "local": false,
    "fifo": false,
    "student": false,
    "closes": "Valid 4th Class designation, including firing time, required — post-certification",
    "summary": "A valid fourth-class power engineering designation, including firing time, is required — post-certification.",
    "sources": [
      {
        "name": "West Fraser — 4th Class Power Engineer, Blue Ridge",
        "url": "https://www.westfraser.com/jobs/4th-class-power-engineer"
      }
    ],
    "status": "closed",
    "verified": "2026-12-03"
  },
  {
    "title": "Senior Operator, WRF2",
    "employer": "Wolf Midstream",
    "location": "Alberta",
    "route": "Pressure time",
    "tags": [],
    "local": false,
    "fifo": false,
    "student": false,
    "closes": "Minimum 4th Class Power Engineering Certificate required — post-certification",
    "summary": "Senior Operator, NGL Recovery WRF2. Minimum 4th Class required (3rd Class is the asset on top) — post-certification.",
    "sources": [
      {
        "name": "Wolf Midstream — Senior Operator, WRF2",
        "url": "https://jobs.dayforcehcm.com/wolfmidstream/candidateportal/jobs/1374"
      }
    ],
    "status": "closed",
    "verified": "2026-12-03"
  },
  {
    "title": "Operator, Edmonton Ethane Extraction Plant (EEEP)",
    "employer": "AltaGas",
    "location": "Edmonton, AB",
    "route": "Pressure time",
    "tags": [],
    "local": false,
    "fifo": false,
    "student": false,
    "closes": "Valid ABSA 4th Class at a minimum required — post-certification",
    "summary": "Operator, Edmonton Ethane Extraction Plant. Valid ABSA 4th Class at a minimum (3rd Class is the asset on top) — post-certification.",
    "sources": [
      {
        "name": "GrabJobs — AltaGas Operator, EEEP",
        "url": "https://grabjobs.co/canada/job/full-time/others/altagas-operator-eeep-163707696"
      }
    ],
    "status": "closed",
    "verified": "2026-12-03"
  },
  {
    "title": "Operator — 4th Class",
    "employer": "McAsphalt",
    "location": "Clairmont, AB",
    "route": "Pressure time",
    "tags": [],
    "local": false,
    "fifo": false,
    "student": false,
    "closes": "Valid 4th class steam ticket required; crawled about 332 days before Dec 3, 2026 — likely expired",
    "summary": "Operator, 4th Class Power Engineer, hot oil heater / asphalt terminal. Valid 4th class steam ticket required — post-certification.",
    "sources": [
      {
        "name": "Adzuna — McAsphalt Operator, 4th Class",
        "url": "https://www.adzuna.ca/details/5480979248"
      }
    ],
    "status": "closed",
    "verified": "2026-12-03"
  },
  {
    "title": "Power Engineer, 4th Class",
    "employer": "BGIS",
    "location": "Edmonton, AB",
    "route": "Pressure time",
    "tags": [],
    "local": false,
    "fifo": false,
    "student": false,
    "closes": "4th/5th Class certification is required — post-certification",
    "summary": "Power Engineer, 4th Class, facilities / central heating and cooling plants. Certification is required — post-certification.",
    "sources": [
      {
        "name": "Simplify — BGIS Power Engineer",
        "url": "https://simplify.jobs/p/57c393c4-da30-4332-a2ea-59ddc114a58c/Power-Engineer"
      }
    ],
    "status": "closed",
    "verified": "2026-12-03"
  },
  {
    "title": "4th Class Power Engineer",
    "employer": "Edon Management",
    "location": "Fort McMurray, AB",
    "route": "Pressure time",
    "tags": [],
    "local": false,
    "fifo": false,
    "student": false,
    "closes": "4th Class Power Engineering certificate required, 5 years experience — post-certification",
    "summary": "Building Operator / Power Engineer, 4th Class, building HVAC/boilers/chillers. Certificate required — post-certification.",
    "sources": [
      {
        "name": "Glassdoor — Edon 4th Class Power Engineer",
        "url": "https://www.glassdoor.ca/job-listing/4th-class-power-engineer-edon-management-JV_IC2274645_KO0,24_KE25,40.htm?jl=1009859293584"
      }
    ],
    "status": "closed",
    "verified": "2026-12-03"
  },
  {
    "title": "Building Operator II",
    "employer": "Cadillac Fairview",
    "location": "Calgary, AB",
    "route": "Pressure time",
    "tags": [],
    "local": false,
    "fifo": false,
    "student": false,
    "closes": "4th Class Power Engineer License required — post-certification",
    "summary": "Building Operator II. 4th Class Power Engineer License required — post-certification.",
    "sources": [
      {
        "name": "Adzuna — Cadillac Fairview Building Operator II",
        "url": "https://www.adzuna.ca/details/5446692995"
      }
    ],
    "status": "closed",
    "verified": "2026-12-03"
  },
  {
    "title": "Fixed Plant Operator Trainee, Upgrading",
    "employer": "Suncor",
    "location": "Fort McMurray, AB",
    "route": "Steam time",
    "tags": [],
    "local": false,
    "fifo": false,
    "student": false,
    "closes": "3rd Class Power Engineering certification (or higher) required, despite Trainee in the title — post-certification",
    "summary": "Fixed Plant Operator Trainee, Upgrading. 3rd Class Power Engineering certification (or higher) required — post-certification.",
    "sources": [
      {
        "name": "Indeed — Suncor Fixed Plant Operator Trainee",
        "url": "https://ca.indeed.com/viewjob?from=social_facebook&jk=9c484e50a5b7268f"
      }
    ],
    "status": "closed",
    "verified": "2026-12-03"
  },
  {
    "title": "Power Engineering Summer Student",
    "employer": "Cavvy Energy — Jumping Pound",
    "location": "Jumping Pound, AB",
    "route": "Steam time",
    "tags": [
      "Student"
    ],
    "local": false,
    "fifo": false,
    "student": true,
    "closes": "Minimum 4th Class certificate required — post-certification target",
    "summary": "Power Engineering Summer Student, Jumping Pound Gas Plant. Gain qualifying steam time towards certification, but a minimum 4th Class certificate is required to apply.",
    "sources": [
      {
        "name": "Cavvy Energy — Power Engineering Summer Student (PDF)",
        "url": "https://cavvyenergy.com/content/uploads/2026/02/Power-Engineering-Summer-Student-Jumping-Pound.pdf"
      }
    ],
    "status": "closed",
    "verified": "2026-12-03"
  },
  {
    "title": "Gas Plant Operator",
    "employer": "Cavvy Energy — Caroline",
    "location": "Caroline, AB",
    "route": "Pressure time",
    "tags": [],
    "local": true,
    "fifo": false,
    "student": false,
    "closes": "Minimum 3rd Class required, 5 years gas processing — post-certification",
    "summary": "Gas Plant Operator, Caroline Gas Plant. $47.75-$68.10/hr, 12-hour shifts. Minimum 3rd Class, 5 years — post-certification.",
    "sources": [
      {
        "name": "Cavvy Energy — Gas Plant Operator, Caroline (PDF)",
        "url": "https://www.pieridaeenergy.com/wp-content/uploads/2026/11/CVVY-Job-Posting-Gas-Plant-Operator-Caroline.pdf"
      }
    ],
    "status": "closed",
    "verified": "2026-12-03"
  },
  {
    "title": "Kiln Operator / 4th Class Power Engineer",
    "employer": "Dunkley Lumber",
    "location": "Grande Cache, AB",
    "route": "Pressure time",
    "tags": [],
    "local": false,
    "fifo": false,
    "student": false,
    "closes": "Requires valid ABSA 4th Class — post-certification",
    "summary": "Kiln Operator / 4th Class Power Engineer, dual-cell 40 MMBTU wood-fired boiler, 7/7. Requires valid ABSA 4th Class — post-certification.",
    "sources": [
      {
        "name": "Dunkley Lumber — Kiln Operator / 4th Class",
        "url": "https://dunkleylumber.com/career/kiln-operator-4th-class-power-engineer/"
      }
    ],
    "status": "closed",
    "verified": "2026-12-03"
  },
  {
    "title": "Process Operator Class 4",
    "employer": "West Coast Reduction",
    "location": "Edmonton, AB",
    "route": "Pressure time",
    "tags": [],
    "local": false,
    "fifo": false,
    "student": false,
    "closes": "Requires valid Class 4 Power Engineering + Steam Engineer accreditation — post-certification",
    "summary": "Process Operator Class 4, boiler operations, steam generation. Requires valid Class 4 — post-certification.",
    "sources": [
      {
        "name": "MapleStack — West Coast Reduction Process Operator Class 4",
        "url": "https://maplestack.ca/jobs/wcrl-com/process-operator-class-4-2"
      }
    ],
    "status": "closed",
    "verified": "2026-12-03"
  },
  {
    "title": "Junior Building Operator, 5th Class",
    "employer": "FirstService Residential",
    "location": "Calgary, AB",
    "route": "Certificate an asset only",
    "tags": [],
    "local": false,
    "fifo": false,
    "student": false,
    "closes": "Valid ABSA 5th Class required, part-time",
    "summary": "Junior Building Operator, 5th Class, part-time, 2 days/week. Valid ABSA 5th Class required — watch as a 5th-Class-backdoor pattern.",
    "sources": [
      {
        "name": "FirstService Residential — Junior Building Operator 5th Class",
        "url": "https://careers.fsresidential.com/jobs/18449221-junior-building-operator-5th-class"
      }
    ],
    "status": "closed",
    "verified": "2026-12-03"
  },
  {
    "title": "3rd Class Power Engineer",
    "employer": "Cargill",
    "location": "High River, AB",
    "route": "Pressure time",
    "tags": [],
    "local": false,
    "fifo": false,
    "student": false,
    "closes": "3rd Class Power Engineer required, $41/hr — post-certification",
    "summary": "3rd Class Power Engineer, High River, $41/hr, boiler operation, rotating 12-hour shifts. 3rd Class required — post-certification.",
    "sources": [
      {
        "name": "CareersInFood — Cargill 3rd Class Power Engineer",
        "url": "https://mbeta.careersinfood.com/3rd-class-power-engineer-job-1909651.htm"
      }
    ],
    "status": "closed",
    "verified": "2026-12-03"
  },
  {
    "title": "Powerhouse Engineer",
    "employer": "Labatt Breweries",
    "location": "Edmonton, AB",
    "route": "Pressure time",
    "tags": [],
    "local": false,
    "fifo": false,
    "student": false,
    "closes": "Valid 3rd Class minimum, $48.23/hr — post-certification",
    "summary": "Powerhouse Engineer, Edmonton. Valid 3rd Class minimum, $48.23/hr. Ammonia/CO2/boiler/steam systems — post-certification.",
    "sources": [
      {
        "name": "Jobs.ca — Labatt Powerhouse Engineer, Edmonton",
        "url": "https://www.jobs.ca/labatt-breweries-of-canada/jobs/powerhouse-engineer-edmonton-ab-da51619403c6"
      }
    ],
    "status": "closed",
    "verified": "2026-12-03"
  },
  {
    "title": "Chief Power Engineer and Facilities Supervisor",
    "employer": "Alberta Distillers",
    "location": "Calgary, AB",
    "route": "Pressure time",
    "tags": [],
    "local": false,
    "fifo": false,
    "student": false,
    "closes": "ABSA 3rd Class required, 5-8 years supervisory experience — post-certification",
    "summary": "Chief Power Engineer and Facilities Supervisor, Calgary. ABSA 3rd Class required, supervises Class 2 and 3 operators — post-certification.",
    "sources": [
      {
        "name": "Glassdoor — Alberta Distillers Chief Power Engineer",
        "url": "https://www.glassdoor.ca/job-listing/chief-power-engineer-and-facilities-supervisor-alberta-distillers-limited-JV_IC2275123_KO0,46_KE47,73.htm?jl=1009703053056"
      }
    ],
    "status": "closed",
    "verified": "2026-12-03"
  },
  {
    "title": "Power & Recovery Operating Technician",
    "employer": "Mercer Peace River",
    "location": "Peace River, AB",
    "route": "Pressure time",
    "tags": [],
    "local": false,
    "fifo": false,
    "student": false,
    "closes": "4th Class ABSA required, $34.69/hr — post-certification",
    "summary": "Power and Recovery Operating Technician, 4th Class ABSA required, $34.69/hr + 12.5% ARP, 12-hour 28-day cycle. Posted Oct 27, 2026 — post-certification.",
    "sources": [
      {
        "name": "Mercer Peace River — Power & Recovery Operating Technician",
        "url": "https://www.facebook.com/Mercerpeaceriver/posts/pfbid05bZy6erii4EyHNn3Kepg4Bbz5Q7zYGWm9cNeNKRyV7c7m2ZKFJP5nHF5ufR2gZSrl"
      }
    ],
    "status": "closed",
    "verified": "2026-12-03"
  },
  {
    "title": "2nd Class Power Engineer",
    "employer": "JBS Food Canada",
    "location": "Brooks, AB",
    "route": "Pressure time",
    "tags": [],
    "local": false,
    "fifo": false,
    "student": false,
    "closes": "2nd Class Power Engineer required — post-certification",
    "summary": "2nd Class Power Engineer, Brooks, boiler room + ammonia refrigeration plant, 3rd Class + 2 years experience in one version — post-certification.",
    "sources": [
      {
        "name": "JBS Food Canada — Careers",
        "url": "https://jobs.jbsfoodsgroup.com"
      }
    ],
    "status": "closed",
    "verified": "2026-12-03"
  },
  {
    "title": "Gas Plant Operator",
    "employer": "Canlin Energy — Ferrier",
    "location": "Ferrier, AB",
    "route": "Pressure time",
    "tags": [],
    "local": true,
    "fifo": false,
    "student": false,
    "closes": "Requires 10 years gas plant + 3rd Class (2nd preferred) — post-certification",
    "summary": "Gas Plant Operator, Ferrier Gas Plant, 25 km NW of Rocky Mountain House, 12-hour rotating. Requires 10 years + 3rd Class — post-certification.",
    "sources": [
      {
        "name": "Adzuna — Canlin Gas Plant Operator, Ferrier",
        "url": "https://www.adzuna.ca/details/5597374639"
      }
    ],
    "status": "closed",
    "verified": "2026-12-03"
  },
  {
    "title": "Intermediate Plant Operator",
    "employer": "Keyera — Strachan",
    "location": "Strachan, AB",
    "route": "Pressure time",
    "tags": [],
    "local": true,
    "fifo": false,
    "student": false,
    "closes": "First Class ABSA-rated plant; 2nd Class or progression to 2nd within a year, 10 years experience — post-certification",
    "summary": "Intermediate Plant Operator, Strachan Gas Plant. First Class ABSA-rated plant, 2nd Class or progression to 2nd within a year, 10 years experience — post-certification.",
    "sources": [
      {
        "name": "Adzuna — Keyera Intermediate Plant Operator, Strachan",
        "url": "https://www.adzuna.ca/details/5659624063"
      }
    ],
    "status": "closed",
    "verified": "2026-12-03"
  }
];

const VERIFY_FIRST = [
  { title:'Maintenance Worker II / III — Rocky Mountain House Health Centre', employer:'Alberta Health Services', location:'Rocky Mountain House, AB', summary:'VERIFY FIRST: whether the hospital plant counts as a power plant over 250 kW, or a heating plant. Historical (2010) figures were 2,070 kW steam / 1,800 kW hot water, but both plants were scheduled for replacement in 2012–2013, so those figures do not establish the current plant. Current ABSA Plant Registry sheet is held by AHS / the chief engineer. Recent postings said a 5th Class certificate is required where boiler support is necessary. If it is a heating plant, time there could still count toward the 12-month pressure-equipment piece of ABSA Route 2 — it would not give steam time directly.', sources:[{name:'AHS — Maintenance Worker II',url:'https://careers.albertahealthservices.ca/jobs/maintenance-worker-ii-521793'}] },
  { title:'Sundre Fractionation Plant — ABSA classification', employer:'AltaGas / Enerchem Partnership', location:'Sundre, AB', summary:'VERIFY FIRST: is the Sundre fractionation plant an ABSA-registered power plant, or pressure equipment only? Work there is on heat exchangers, reboilers, condensers and other pressure equipment — that might count toward the 12-month pressure-equipment piece of Route 2 if ABSA accepts the duties, but it is not a power-plant boiler. Ask ABSA in writing, with the plant registry number.', sources:[{name:'Jobs.ca — AltaGas Operator 3, Sundre',url:'https://www.jobs.ca/altagas-ltd/jobs/altagas-operator-3-sundre-canada-8438e3677efb'}] },
  { title:'Rocky Mountain LVL plant — boiler / power-plant size', employer:'West Fraser', location:'Rocky Mountain House, AB', summary:'VERIFY FIRST: no boiler / power-plant size for the Rocky LVL plant was verified publicly. A 4th Class operator seat there requires a valid 4th Class designation including firing time, so it is post-certification; the pre-cert path is production / maintenance work, then internal transfer.', sources:[{name:'West Fraser — 4th Class Power Engineer',url:'https://www.westfraser.com/jobs/4th-class-power-engineer'}] },
  { title:'Special Oilwell Boiler / boilerhand work', employer:'WSK Well Services / Pitbull Energy / LV Energy Services', location:'Alberta', summary:'VERIFY FIRST: ask ABSA whether oilwell boiler time counts toward 4th Class at all. Postings require a Special Oilwell Boiler ticket or power engineer, plus H2S / First Aid / CSO, seasonal rotations 20/10 or 14/7. Do not count on this time until ABSA confirms in writing.', sources:[{name:'JobTarget — Pitbull Mobile Boiler Operator, Edmonton',url:'https://www.jobtarget.com/jobs/jt-m4htjs6szr/boiler-operator-edmonton-alberta'}] },
];

function seedJobs() {
  return SEEDS.map(s => ({ ...s, foundLive:false, seed:true }));
}

/* ---- Fetching ---- */
const UA = 'Mozilla/5.0 (compatible; SteamTimeDashboard/1.0; +https://alberta.io/jobs)';
const SIGNIN_HOSTS = ['linkedin.com','www.linkedin.com','ca.linkedin.com','facebook.com','www.facebook.com','instagram.com','www.instagram.com'];
async function fetchText(url, ms = 6000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': UA, Accept: 'text/html,application/json,*/*' }, redirect: 'follow' });
    const text = await res.text().catch(() => '');
    return { status: res.status, text, finalUrl: res.url || url };
  } catch (e) {
    return { status: 0, text: '', error: String(e && e.name || e) };
  } finally { clearTimeout(t); }
}
function stripHtml(h) { return (h || '').replace(/<script[\s\S]*?<\/script>/gi,' ').replace(/<style[\s\S]*?<\/style>/gi,' ').replace(/<[^>]+>/g,' ').replace(/&amp;/g,'&').replace(/&nbsp;/g,' ').replace(/\s+/g,' ').trim(); }
const BLOCK_TITLE_RE = /(exam|practice|pwen|course|certificate$|guide|systems$|learn more|→|operators$|engineers$|technicians$|\bjobs$)/i;
const JOB_NOUN_RE = /(operator|engineer|technician|worker|mechanic|millwright|pipefitter|steamfitter|student|labourer|lab technician|assistant|coordinator|specialist)/i;
function extractJobs(html, source, limit = 25) {
  const jobs = [];
  const re = /<a[^>]+href="([^"]+)"[^>]*>([\s\S]{0,200}?)<\/a>/gi;
  let m;
  while ((m = re.exec(html)) && jobs.length < limit) {
    let title = stripHtml(m[2]).replace(/\s+-\s*Apply$/i, '').replace(/\s+-\s*Save to favourites$/i, '').slice(0, 140).trim();
    if (title.length < 8 || !KEYWORDS_RE.test(title)) continue;
    if (/\(\s*(canada|u\.s\.|usa)\s*\)/i.test(title)) continue; // region category, not a job
    if (/^(1st|2nd|3rd|4th|5th)\s+class\s+power engineering$/i.test(title)) continue; // bare discipline = tutorial / course link, not a job
    if (/\/(courses?|course|exams?|study-guide|practice-exam|tutorial)/i.test(m[1])) continue; // course / exam / tutorial page, not a posting
    if (BLOCK_TITLE_RE.test(title)) continue;
    if (!JOB_NOUN_RE.test(title)) continue; // category / section headings are not jobs
    if (/^(home|jobs|careers|apply|search|login|sign in)$/i.test(title)) continue;
    const href = m[1].startsWith('http') ? m[1] : new URL(m[1], source.url).href;
    jobs.push({ title, employer: source.name, location: 'Alberta', summary: '', sources: [{ name: source.name, url: source.url }], applyUrl: href, foundLive: true });
  }
  return jobs;
}
function classifySourceStatus(source, r) {
  const host = new URL(source.url).hostname;
  if (SIGNIN_HOSTS.some(h => host.endsWith(h))) return { status:'LINK-ONLY', reason:'Sign-in required — no live fetch; open the link while signed in.' };
  if (r.status === 0) return { status:'LINK-ONLY', reason:'Could not fetch live (network / timeout) — open the link directly.' };
  if (r.status === 403 || r.status === 429 || r.status === 401) return { status:'LINK-ONLY', reason:`Blocked live (HTTP ${r.status} — bot / rate protection or sign-in wall) — open the link directly.` };
  if (r.status >= 400) return { status:'LINK-ONLY', reason:`Could not fetch live (HTTP ${r.status}) — open the link directly.` };
  if (/login|sign in to continue|verify you are human|captcha/i.test((r.text || '').slice(0, 4000))) return { status:'LINK-ONLY', reason:'Sign-in / bot check wall on the live page — open the link directly.' };
  return { status:'LIVE', reason:'Fetched live in this scan.' };
}

async function scanSource(source) {
  const r = await fetchText(source.url);
  const st = classifySourceStatus(source, r);
  let jobs = [];
  if (st.status === 'LIVE') {
    // Programme / guide / reference pages are not job boards: their seed
    // cards already cover them. Extracting their links would turn course
    // names and section headings into fake "jobs".
    const u = source.url.toLowerCase();
    const isProgrammePage = u.includes('lakelandcollege') || u.includes('sait.ca/continuing-education') || u.includes('/articles/') || source.kind === 'reference';
    if (!isProgrammePage) jobs = extractJobs(r.text || '', source);
  }
  return { source: { id: source.id, name: source.name, url: source.url, category: source.category }, status: st.status, reason: st.reason, jobs };
}


/* ---- Full-text enrichment (v2) ----
 * For each live-parsed job link, fetch the posting's own page and read
 * its full text. This is what the Muse dashboard does: the asset-only
 * rule must be applied to the Qualifications section, not the title.
 * Caps: at most 90 detail fetches per scan, 8 in flight, 4.5 s each,
 * so a scan stays a few minutes at most. Blocked / JS-only pages
 * return no text and fall back to the conservative title rule. */
function textFromHtml(html) {
  return stripHtml(html || '').slice(0, 12000);
}
function excerptAround(text, re, len = 320) {
  const m = (text || '').match(re);
  if (!m) return '';
  const i = Math.max(0, (m.index || 0) - 80);
  return (text || '').slice(i, i + len).trim();
}
async function enrichJob(j) {
  if (!j.applyUrl) return j;
  const r = await fetchText(j.applyUrl, 4500);
  if (r.status !== 200 || !r.text || r.text.length < 200) { j.fullTextFetched = false; return j; }
  const t = textFromHtml(r.text);
  // A detail page that is really a search / list / course page is not
  // a posting: require a qualifications-like or job-like marker, or a
  // title match, before trusting it.
  if (/search results|job search|browse jobs/i.test(t.slice(0, 500)) && !new RegExp(j.title.split(/\s+/).slice(0,3).join('.*'), 'i').test(t)) { j.fullTextFetched = false; return j; }
  j.fullText = t;
  j.fullTextFetched = true;
  const hit = excerptAround(t, /(considered an asset|is an asset|asset but not required|willing to (obtain|attain|get)|preferred|required|must have|minimum (4th|fourth|3rd|third) class|including firing time|steam time)/i);
  if (hit) j.summary = hit;
  return j;
}
async function enrichJobs(jobs) {
  // Most informative first: student / asset / steam / plant-operator
  // titles, so the 90-fetch cap is spent where it matters.
  const score = j => (/student/i.test(j.title) ? 0 : /asset|willing/i.test(j.title) ? 1 : /power engineer|plant operator|steam/i.test(j.title) ? 2 : 3);
  const ordered = [...jobs].sort((a, b) => score(a) - score(b));
  const CAP = 90, CONC = 8;
  const toFetch = ordered.slice(0, CAP);
  for (let i = 0; i < toFetch.length; i += CONC) {
    await Promise.all(toFetch.slice(i, i + CONC).map(enrichJob));
  }
  return jobs;
}
function classifyFull(j) {
  // Core text only: the posting's own first 6000 chars. Board pages
  // append "similar jobs" / footer listings after the description, and
  // their wording (another posting's "steam time", "required", town
  // names, "student") must not label this posting.
  const core = [j.title, j.employer, j.location, j.summary || '', (j.fullText || '').slice(0, 6000)].join(' ');
  const c = classify({ ...j, summary: core });
  c.local = isLocal(core);
  c.fifo = isFifo(core);
  c.student = STUDENT_RE.test(core);
  return c;
}


/* ---- Per-card essentials breakdown ----
 * Every card shows the same short breakdown on mobile and desktop:
 * Posted / Closes / Location / Gives you / Certificate / Shift, plus
 * Pay when the posting states it. Posted and Closes are extracted
 * from the full posting text where available; when a posting shows
 * no date, the line says so explicitly instead of staying blank.
 * Nothing is invented: no date is ever guessed. */
const MONTH_RE = '(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)';
function extractPosted(text) {
  const t = text || '';
  // ONLY a date explicitly labelled posted / published counts. An
  // unlabelled "Month D, YYYY" in a posting is usually a start date,
  // a session date or a closing date — never a posted date.
  const m = t.match(new RegExp('(?:posted|published|posting date|date posted|posted on)(?:\\s+on)?\\s*:?\\s*(' + MONTH_RE + '\\s+\\d{1,2},?\\s+\\d{4})', 'i'));
  return m ? m[1].replace(/\s+/g, ' ').trim() : '';
}
function extractPay(text) {
  const t = text || '';
  const m = t.match(/\$\s?[\d,]+(?:\.\d{2})?\s*(?:\u2013|-|to)\s*\$\s?[\d,]+(?:\.\d{2})?\s*(?:\/\s*(?:hr|hour|yr|year)|per\s+(?:hour|year))/i)
    || t.match(/\$\s?[\d,]+(?:\.\d{2})?\s*(?:\/\s*(?:hr|hour|yr|year)|per\s+(?:hour|year))/i);
  return m ? m[0].replace(/\s+/g, ' ').trim() : '';
}
function extractShift(text) {
  const t = text || '';
  const m = t.match(/\b(\d+\s*(?:on|off)\s*\/\s*\d+\s*(?:off|on)|(?<!\d)(?:[1-9]|1\d|2[0-8])\s*\/\s*(?:[1-9]|1\d|2[0-8])(?!\d)|12-?hour|10-?hour|8-?hour|rotating shifts?|day shift|night shift)\b/i);
  return m ? m[0] : '';
}
function givesLine(route) {
  return {
    'Steam time': 'Steam time in a power plant (ABSA operating experience)',
    'Pressure time': 'Pressure-equipment time (ABSA Route 2 — needs a separate 3-month power-plant stint)',
    'Certificate an asset only': 'Job where a 4th Class certificate is an asset, not required',
    'Student Opportunities': 'Student role — check the posting for steam time',
    'Paid lab': 'Paid steam-time lab — 200 hours, ABSA-accepted'
  }[route] || route || 'Check the posting';
}
function buildBreakdown(j) {
  const text = [j.fullText || '', j.summary || '', j.closes || ''].join(' ');
  const posted = j.posted || extractPosted(text);
  const closes = (j.closes && j.closes.trim()) ? j.closes.trim() : 'no closing date shown — check the posting';
  let cert;
  if (j.certNote) cert = j.certNote;
  else {
    const cs = j.fullTextFetched ? certStatus((j.fullText || '').slice(0, 6000)) : certStatus([j.summary || '', j.title || ''].join(' '));
    cert = cs === 'asset' ? 'Asset only — not required'
      : cs === 'required' ? 'Valid certificate required'
      : 'Check the posting\u2019s Qualifications section';
  }
  const shiftBits = [j.fifo ? 'FIFO / camp rotation' : 'Drive-in / local'];
  const sh = extractShift(text);
  if (sh) shiftBits.push(sh);
  const rows = [
    { label: 'Posted', value: posted || 'date not shown — check the posting' },
    { label: 'Closes', value: closes },
    { label: 'Location', value: j.location || 'Alberta' },
    { label: 'Gives you', value: givesLine(j.route) },
    { label: 'Certificate', value: cert },
    { label: 'Shift', value: shiftBits.join(' \u2014 ') }
  ];
  if (j.route !== 'Paid lab') {
    const pay = extractPay(text);
    if (pay) rows.push({ label: 'Pay', value: pay });
  }
  return rows;
}

function previousJobKeys() {
  // Keys of the previous SAVED scan on disk. If no scan has ever been
  // saved, this deployment has no baseline yet, so nothing is NEW —
  // the first scan establishes the baseline instead of tagging
  // everything.
  try {
    const prev = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    const keys = new Set();
    for (const j of [...(prev.jobs || []), ...(prev.closed || [])]) keys.add(dedupeKey(j));
    return { keys, hadScan: true };
  } catch { return { keys: new Set(), hadScan: false }; }
}

/* ---- Posted-date sort: newest first, no-date cards last. Never invent
 * a date: postedDate is null unless the posting actually shows one
 * (seed `posted` field or extracted "Posted <date>" text). ---- */
function byPostedDesc(a, b) { return (b.postedDate || 0) - (a.postedDate || 0); }
function attachPostedDate(j) {
  const pv = ((j.breakdown || []).find(r => r.label === 'Posted') || {}).value || '';
  const ms = /date not shown/i.test(pv) ? NaN : Date.parse(pv);
  j.postedDate = isNaN(ms) ? null : ms;
}

async function runScan() {
  const started = new Date();
  const prev = previousJobKeys();
  const results = [];
  const CONCURRENCY = 10;
  for (let i = 0; i < SOURCES.length; i += CONCURRENCY) {
    const chunk = SOURCES.slice(i, i + CONCURRENCY);
    results.push(...await Promise.all(chunk.map(scanSource)));
  }
  const rawLive = [];
  for (const r of results) for (const j of r.jobs) rawLive.push(j);
  // Full-text pass: fetch each live posting's own page (capped at 90)
  // and apply the asset-only rule to its Qualifications text.
  await enrichJobs(rawLive);
  const liveJobs = [];
  let filteredCertRequired = 0;
  let fullTextRead = 0;
  for (const j of rawLive) {
    if (j.fullTextFetched) fullTextRead++;
    const c = j.fullTextFetched ? classifyFull(j) : classify(j);
    if (!c.route) continue; // no qualifying route — do not add as a card
    if (c.certStatus === 'required') { filteredCertRequired++; continue; }
    if (j.fullTextFetched) {
      // Full text read: trust it. A class-named title is INCLUDED
      // when the body says asset / preferred / willing-to-obtain.
      // Chief / senior titles are still post-cert unless the body
      // says otherwise (student / asset wording in the body).
      if (/(chief|senior|foreman)/i.test(j.title) && !c.student && !/(considered an asset|asset but not required|(4th|fourth|5th|fifth|3rd|third) class[^.]{0,60}(asset|preferred|willing)|willing to (obtain|attain|get)[^.]{0,60}(certificate|certification|class)|certificate[^.]{0,40}asset)/i.test((j.fullText || '').slice(0, 6000))) { filteredCertRequired++; continue; }
    } else {
      // No full text (blocked / JS-only / timeout): conservative
      // title rule as before — a class-named title with no
      // student / asset wording is treated as likely
      // certificate-required and filtered out.
      if (/(4th|fourth|3rd|third|2nd|second|1st|first|5th|fifth)\s+class/i.test(j.title) && !/student|asset|willing/i.test(j.title)) { filteredCertRequired++; continue; }
      if (/(chief|senior|foreman)/i.test(j.title)) { filteredCertRequired++; continue; }
    }
    liveJobs.push({ ...j, route: c.route, local: c.local, fifo: c.fifo, student: c.student, fullTextFetched: !!j.fullTextFetched, tags: [...new Set([...(c.fifo ? ['FIFO / camp'] : []), ...(c.student ? ['Student'] : []), ...(c.local ? ['Local'] : [])])], status:'active' });
  }
  // CNRL: Oracle is JS-rendered, so a plain fetch rarely yields job links.
  // If the Oracle source fetched live (HTTP 200), the verified seed card
  // counts as found-live; otherwise it stays as a verified Dec 3 record.
  const cnrl = results.find(r => r.source.id === 5);
  const seeds = seedJobs();
  if (cnrl && cnrl.status === 'LIVE') {
    const s = seeds.find(x => x.jobId === '2425546'); if (s) s.foundLive = true;
  }
  // Aggregator mirrors of a seeded student posting (e.g. Jobsy re-listing
  // the CNRL Power Engineering Student role) carry the aggregator as the
  // "employer", so the employer-based dedupe key misses them. Merge any
  // live student-titled job whose title + route exactly match a seed into
  // that seed's Sources list instead of a second card.
  const mergedLive = [];
  for (const j of liveJobs) {
    const seed = seeds.find(s => s.status !== 'closed' && /student/i.test(s.title) && s.title.toLowerCase() === j.title.toLowerCase());
    if (seed) { for (const src of j.sources) if (!seed.sources.some(x => x.url === src.url)) seed.sources.push(src); seed.foundLive = true; continue; }
    mergedLive.push(j);
  }
  const all = mergeJobs([...mergedLive, ...seeds]);
  // NEW: a posting that was NOT in the previous saved scan. It carries
  // the tag only on the scan where it first appears — the next scan it
  // is already in the previous scan, so the tag clears by itself.
  for (const j of all) {
    j.isNew = prev.hadScan && !prev.keys.has(dedupeKey(j));
    if (j.isNew) j.firstSeenAt = new Date().toISOString();
  }
  const newCount = all.filter(j => j.isNew).length;
  for (const j of all) { j.breakdown = buildBreakdown(j); attachPostedDate(j); delete j.fullText; }
  const active = all.filter(j => j.status !== 'closed').sort(byPostedDesc);
  const closed = all.filter(j => j.status === 'closed').sort(byPostedDesc);
  const scan = {
    scannedAt: new Date().toISOString(),
    scannedAtLocal: started.toLocaleString('en-CA', { timeZone: 'America/Edmonton' }),
    sourcesAttempted: SOURCES.length,
    sourcesLive: results.filter(r => r.status === 'LIVE').length,
    sourcesLinkOnly: results.filter(r => r.status !== 'LIVE').length,
    activeCount: active.length,
    closedCount: closed.length,
    newCount,
    filteredCertRequired,
    fullTextRead,
    jobs: active,
    closed,
    verifyFirst: VERIFY_FIRST,
    sources: results.map(r => ({ ...r.source, status: r.status, reason: r.reason })),
    rejected: REJECTED,
    note: 'Manual scan only. No background schedule. Postings that first appear in a scan carry a bright NEW tag (and a New only filter) until the next scan, when the tag clears. Expired listings are moved to Closed / Expired and never deleted. Live parsing is FULL-TEXT (v2): each live posting\'s own page is fetched and its Qualifications text is read, so a title naming a certificate class is included when the body says asset / preferred / willing-to-obtain and excluded when the body requires it. Pages that block fetching or are JavaScript-only fall back to the conservative title rule — always read the posting\'s Qualifications section before applying. Verified seeds carry their full verified wording from Dec 3, 2026.' 
  };
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  fs.writeFileSync(DATA_FILE, JSON.stringify(scan, null, 2));
  lastScan = scan;
  return scan;
}

let lastScan = null;
function loadLastScan() {
  try { lastScan = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); } catch { lastScan = null; }
  if (!lastScan) {
    const seeds = seedJobs();
    for (const j of seeds) { j.breakdown = buildBreakdown(j); attachPostedDate(j); }
    lastScan = {
      scannedAt: null, scannedAtLocal: null, sourcesAttempted: SOURCES.length,
      sourcesLive: 0, sourcesLinkOnly: SOURCES.length,
      activeCount: seeds.filter(j => j.status !== 'closed').length,
      closedCount: seeds.filter(j => j.status === 'closed').length,
      newCount: 0,
      filteredCertRequired: 0, jobs: seeds.filter(j => j.status !== 'closed').sort(byPostedDesc),
      closed: seeds.filter(j => j.status === 'closed').sort(byPostedDesc), verifyFirst: VERIFY_FIRST,
      sources: SOURCES.map(s => ({ id: s.id, name: s.name, url: s.url, category: s.category, status: 'NOT SCANNED YET', reason: 'Press Scan Now — nothing runs in the background.' })),
      rejected: REJECTED,
      note: 'No scan has run yet in this deployment. Press Scan Now to attempt all 142 sources. The verified Dec 3, 2026 seed listings are shown until then.'
    };
  }
  return lastScan;
}

function sendJson(res, obj, code = 200) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}
function sendFile(res, file, type) {
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': type });
    res.end(data);
  });
}

let scanning = false;
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/api/results') return sendJson(res, loadLastScan());
  if (url.pathname === '/api/sources') return sendJson(res, { sources: SOURCES, rejected: REJECTED, count: SOURCES.length });
  if (url.pathname === '/api/scan' && (req.method === 'POST' || req.method === 'GET')) {
    if (scanning) return sendJson(res, { error: 'A scan is already running.' }, 409);
    scanning = true;
    try { const s = await runScan(); return sendJson(res, s); }
    catch (e) { return sendJson(res, { error: String(e && e.message || e) }, 500); }
    finally { scanning = false; }
  }
  if (url.pathname === '/' || url.pathname === '/index.html') return sendFile(res, path.join(ROOT, 'public', 'index.html'), 'text/html');
  if (url.pathname === '/app.js') return sendFile(res, path.join(ROOT, 'public', 'app.js'), 'text/javascript');
  if (url.pathname === '/style.css') return sendFile(res, path.join(ROOT, 'public', 'style.css'), 'text/css');
  res.writeHead(404); res.end('Not found');
});

loadLastScan();
server.listen(PORT, () => console.log(`Steam Time Search Dashboard listening on port ${PORT}. Open http://localhost:${PORT}/`));
