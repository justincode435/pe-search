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

const ASSET_RE = /(considered an asset|is an asset|asset but not required|asset, however not mandatory|would be considered an asset|willing to (obtain|attain|get)[^.]{0,60}(certificate|certification|class)|preferred|willing to obtain)/i;
const REQUIRED_RE = /(valid (4th|fourth|3rd|third|5th|fifth) class[^.]{0,40}(required|certificate)|minimum (4th|fourth|3rd|third) class|including firing time|must (have|possess)[^.]{0,50}(4th|5th|fourth|fifth) class|(4th|fourth) class[^.]{0,30}is required|certificate of competency[^.]{0,20}required|required where boiler support is necessary)/i;
const STEAM_RE = /steam time|gain.*steam|qualifying steam/i;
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
  { title:'Power Engineering Student', employer:'Canadian Natural Resources (CNRL)', location:'Fort McMurray, Bonnyville, Cold Lake, Grande Prairie, Lac la Biche, Hays / Medicine Hat, Conklin, AB / SK / BC', jobId:'2425546', route:'Steam time', tags:['Student','FIFO / camp'], local:false, fifo:true, student:true, closes:'June 25, 2027', summary:'Paid 4- or 6-month placement, starts January, May or July 2027. Posting says "you will gain your required steam time" and placements are reserved for students requiring steam time as per ABSA. Requires enrolment in a Power Engineering program, valid Class 5 licence, pre-screening A&D test. Camp / FIFO from Calgary or Edmonton for Oil Sands roles; relocation is optional, not required.', sources:[{name:'CNRL Campus Oracle — job 2425546',url:'https://ehaa.fa.ca2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CNRL-Campus/job/2425546'},{name:'Alberta.io copy',url:'https://alberta.io/jobs/6cbb1ab1-2e93-4112-bd5d-1f4bb80fcfdc-power-engineering-student'},{name:'CNRL Student Opportunities hub',url:'https://www.cnrl.com/careers/student-opportunities/'}], status:'active', verified:'2026-12-03' },
  { title:'Summer Students, Field Based', employer:'Keyera', location:'Rimbey, Strachan, Gilby, Brazeau River, Wapiti, Empress, AB', route:'Student Opportunities', tags:['Student'], local:true, fifo:false, student:true, closes:'December 6, 2026', summary:'May–August 2027 summer students. Includes Rail Car Loader (Rimbey, Power Engineering enrolment required), General Labour (Strachan / Gilby) and Power Engineer Student — Empress Facility. General labour / rail loading is not boiler operation, so no steam time — foot in the door only. Steam time is NOT stated for the Empress role either.', sources:[{name:'Alberta.io copy',url:'https://alberta.io/jobs/7680435f-c6bf-4027-998f-7b214b15df40-summer-students-field-based'}], status:'active', verified:'2026-12-03' },
  { title:'Operations Summer Students (Hardisty & Edmonton 2027)', employer:'Gibson Energy', location:'Hardisty / Edmonton, AB', route:'Student Opportunities', tags:['Student'], local:false, fifo:false, student:true, closes:'No closing date shown', summary:'May 3 – August 27, 2027. Student Maintenance, Student Relief Operator, Student DRU Operator (Diluent Recovery Unit). Power Engineering enrolment preferred but not required for DRU. No mention of steam time, ABSA, boilers or a power plant in the posting.', sources:[{name:'Gibson Energy careers',url:'https://careers.gibsonenergy.com/job/Hardisty-Operations-Summer-Students-%28Hardisty-2027%29-AB-T0B1V0/1445207900/'}], status:'active', verified:'2026-12-03' },
  { title:'Power Plant Operator (Summer Relief), May–Aug 2027', employer:'City of Medicine Hat', location:'Medicine Hat, AB', route:'Steam time', tags:['Student'], local:false, fifo:false, student:true, closes:'December 16, 2026', summary:'3rd or 4th Class OR a first-year power engineering student, minimum 1 year related experience. Student-friendly municipal power-plant relief role.', sources:[{name:'Indeed — Power Engineering Student, Alberta',url:'https://ca.indeed.com/jobs?q=%22Power+Engineering+Student%22&l=Alberta'}], status:'active', verified:'2026-12-03' },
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
  { title:'Production Worker', employer:'West Fraser — Rocky Mountain LVL', location:'Rocky Mountain House, AB', route:'Pressure time', tags:[], local:true, fifo:false, student:false, closes:'No closing date shown', summary:'No certificate required. Production / maintenance work at the local LVL plant — a mixed-route (ABSA Route 2) lever only: it may count toward the 12-month pressure-equipment piece if duties are actually on pressure equipment, and still needs a separate 3-month power-plant stint.', sources:[{name:'West Fraser careers',url:'https://www.westfraser.com/jobs/4th-class-power-engineer'}], status:'active', verified:'2026-12-03' },
  { title:'Industrial Mechanic Millwright Apprentice', employer:'Saputo', location:'Alberta', route:'Pressure time', tags:['Certificate an asset only'], local:false, fifo:false, student:false, closes:'No closing date shown', summary:'$34.03/hr start. 4th Class Power Engineering or steam boiler experience listed as an asset — Route 2 pressure-equipment path.', sources:[{name:'Jobs.ca — Saputo Millwright Apprentice',url:'https://www.jobs.ca/saputo/jobs/industrial-mechanic-millwright-apprentice-alberta-d10f68fcaa6b'}], status:'active', verified:'2026-12-03' },
  { title:'Steamfitter-Pipefitter (Journeyman / Apprentice)', employer:'PPCL / Propak Systems', location:'Airdrie, AB', route:'Pressure time', tags:[], local:false, fifo:false, student:false, closes:'No closing date shown', summary:'Journeyman + apprentice pipefitters, shop in Airdrie, registered Alberta apprentice accepted — Route 2 pressure-equipment work.', sources:[{name:'MapleStack — Propak Steamfitter-Pipefitter',url:'https://maplestack.ca/jobs/propaksystems-com/ppcl-steamfitter-pipefitter-journeyman-apprentice'}], status:'active', verified:'2026-12-03' },
  { title:'Millwright, Journeyperson & Apprentice', employer:'Aecon', location:'Fort Saskatchewan / Calgary, AB', route:'Pressure time', tags:[], local:false, fifo:false, student:false, closes:'No closing date shown', summary:'Industrial construction millwright work — Route 2 pressure-equipment trade.', sources:[{name:'Aecon careers',url:'https://jobs.aecon.com/job/Fort-Saskatchewan-Millwright%2C-Journeyperson-&-Apprentice-AB/604453217/'}], status:'active', verified:'2026-12-03' },
  { title:'Boiler Operator', employer:'Shortgrass Ecosystems (via Saamis Employment)', location:'Brooks, AB', route:'Pressure time', tags:[], local:false, fifo:false, student:false, closes:'No closing date shown', summary:'$30–$40/hr, seasonal / full-time. First Aid, H2S Alive & CSO. Ask for plant kW and whether the chief will sign AB-66 before counting time.', sources:[{name:'Saamis Employment — Boiler Operator',url:'https://saamisemployment.com/job/boiler/'}], status:'active', verified:'2026-12-03' },
  { title:'Journeyperson Boilermaker', employer:'Stuart Olson', location:'Wood Buffalo, AB', route:'Pressure time', tags:['FIFO / camp'], local:false, fifo:true, student:false, closes:'No closing date shown', summary:'Camp provided. Route 2 pressure-equipment trade work.', sources:[{name:'Stuart Olson careers',url:'https://jobs.stuartolson.com/jobs/journeyperson-boilermaker/'}], status:'active', verified:'2026-12-03' },
  { title:'4th Class Steam Time (200 hours, 5 weeks)', employer:'Lakeland College — Cenovus Energy Power Labs, Lloydminster', location:'Lloydminster, AB', route:'Paid lab', tags:[], local:false, fifo:false, student:false, closes:'May 24 – June 25, 2027 session — registration opened Dec 1, 2026, seats limited', summary:'Paid fallback, not a job: $5,500 plus taxes/fees due in full at registration. 200 hours, Mon–Fri 7am–4pm. Prerequisite: proof of 4th Class Part A or Part B theory from an ABSA-approved school, emailed to energyconed@lakelandcollege.ca (review up to 10 business days). Apr 19 – May 21, 2027 session is full.', sources:[{name:'Lakeland College — 4th Class Steam Time',url:'https://www.lakelandcollege.ca/programs-and-courses/continuing-education/professional-energy-training/4th-class-steam-time.html'}], status:'active', verified:'2026-12-03' },
  { title:'Fourth Class Power Engineering Lab (200 hours)', employer:'SAIT', location:'Calgary, AB', route:'Paid lab', tags:[], local:false, fifo:false, student:false, closes:'No closing date shown', summary:'SAIT states ABSA accepts completion as meeting the 6-month operating experience requirement. Requires SAIT PWEN 002 (Part A) and PWEN 112 (Part B) first; 100% attendance required. Cost / dates not verified Dec 3, 2026 — check SAIT directly.', sources:[{name:'SAIT — Fourth Class Power Engineering Lab',url:'https://www.sait.ca/continuing-education/courses-and-certificates/courses/fourth-class-power-engineering-lab'}], status:'active', verified:'2026-12-03' },
  { title:'4th Class Steam Time Lab', employer:'Northern Lakes College — Peace River', location:'Peace River, AB', route:'Paid lab', tags:[], local:false, fifo:false, student:false, closes:'No closing date shown', summary:'Lab route listed at $6,290 total in search results Dec 3, 2026 — more expensive than Lakeland. Verify cost / dates with the college.', sources:[{name:'Full Steam Ahead',url:'https://fullsteamahead.ca/jobs'}], status:'active', verified:'2026-12-03' },
  // Closed / expired — never deleted.
  { title:'Power Engineering Technician Student, Kearl — May 2027', employer:'Imperial Oil / ExxonMobil', location:'Kearl, AB', route:'Steam time', tags:['Student','FIFO / camp'], local:false, fifo:true, student:true, closes:'Closed November 30, 2026', summary:'Explicit: "Qualify for ABSA steam time in a 1st Class Power Plant." 4 months, 14/14, camp, flights from Calgary / Edmonton. Closed Nov 30, 2026 — flag for next cycle.', sources:[{name:'Alberta.io copy',url:'https://alberta.io/jobs/2f63b408-8ff0-43e1-81e0-a31066c25f3e-power-engineering-technician-student-kearl-may'}], status:'closed', verified:'2026-12-03' },
  { title:'Student, Power Engineering', employer:'Nutrien', location:'Carseland, AB', route:'Student Opportunities', tags:['Student'], local:false, fifo:false, student:true, closes:'Closed November 26, 2026', summary:'Required an ABSA fourth class steam ticket + completion of 1st year of a Power Engineering Technology Diploma, so it would not have qualified anyway. Flag for next cycle (likely Nov 2027).', sources:[{name:'Alberta.io copy',url:'https://alberta.io/jobs/0111ab7e-ede3-4312-a676-6ff28102b31c-student-power-engineering'}], status:'closed', verified:'2026-12-03' },
  { title:'Operator 3', employer:'AltaGas / Enerchem Partnership', location:'Sundre, AB — Sundre Fractionation Plant', route:'Certificate an asset only', tags:['Pressure time'], local:true, fifo:false, student:false, closes:'Expired November 8, 2026 (re-posts seen late Nov 2026 — verify on AltaGas Workday, Req R7360)', summary:'"4th or 5th Class Power Engineering certification is considered an asset." Duties include heat exchanger systems, condenser, reflux, reboiler, pump-around systems. Expired Nov 8, 2026 on one copy; other copies showed a re-post — verify before acting.', sources:[{name:'Jobs.ca — AltaGas Operator 3, Sundre',url:'https://www.jobs.ca/altagas-ltd/jobs/altagas-operator-3-sundre-canada-8438e3677efb'}], status:'closed', verified:'2026-12-03' },
  { title:'Junior Plant Operator', employer:'Paramount Resources', location:'Alhambra / Leslieville, Rocky Mountain House, AB', route:'Certificate an asset only', tags:[], local:true, fifo:false, student:false, closes:'Reported expired — Indeed copy may already be filled', summary:'"Power Engineering certification or GPO would be considered an asset but not required." Brand-new gas plant, 7/7, must live within 70 km of Leslieville. Justin confirmed this posting is expired — kept here, not erased, so it is not chased again.', sources:[{name:'Indeed — Paramount Junior Plant Operator',url:'https://ca.indeed.com/viewjob?jk=d43626acfd3254e6'}], status:'closed', verified:'2026-12-03' },
  { title:'Power Engineering Summer Student', employer:'Methanex', location:'Medicine Hat, AB', route:'Steam time', tags:['Student'], local:false, fifo:false, student:true, closes:'Expired for 2026 — deadline was January 17, 2026; watch for Summer 2027 cycle, likely Jan 2027', summary:'"Acquire necessary time as per ABSA Power Engineering regulations Section 18 (7)", "gain steam time toward Third-Class". 3–4 month summer term, 12-hr rotating shifts.', sources:[{name:'Adzuna — Methanex Power Engineering Summer Student',url:'https://www.adzuna.ca/details/5547740579'}], status:'closed', verified:'2026-12-03' },
  { title:'Operations Student — Firebag', employer:'Suncor', location:'Firebag, AB', route:'Steam time', tags:['Student','FIFO / camp'], local:false, fifo:true, student:true, closes:'No dated May 2027 posting found Dec 3, 2026 — watch Dec/Jan for May starts', summary:'A MapleStack copy says enrolled in an accredited 3rd or 4th Class Power Engineering program, or recently graduated but requiring steam time; "Alberta Steam Ticket (ABSA) required". A separate May 2026 copy says applicants must already have steam time and the Pads and Gathering role "will not be provided steam time." Do not count on it — watch, do not apply blind.', sources:[{name:'MapleStack — Suncor / Firebag (via coverage cross-check)',url:'https://maplestack.ca/jobs/cenovus-com/plant-operator-1'}], status:'closed', verified:'2026-12-03' },
  { title:'Student Plant Operators, Summer 2027', employer:'Strathcona Resources', location:'Meota / Macklin, SK (Lloydminster Thermal)', route:'Steam time', tags:['Student'], local:false, fifo:false, student:true, closes:'Open, but requires a finished 4th Class Certificate — post-certification target, not eligible now', summary:'Explicit steam time toward 3rd Class, but requires a Fourth Class Certificate of Competency already + co-op enrolment. Kept in Closed / post-cert so it is not mistaken for an eligible lead.', sources:[{name:'MapleStack — Strathcona Student Plant Operator',url:'https://maplestack.ca/jobs/strathconaresources-com/student-plant-operator'},{name:'DeUnemployment copy',url:'https://deunemployment.com/job/workday/student-plant-operators-summer-2027~c3RyYXRoY29uYXJlc291cmNlcy53ZDEwLm15d29ya2RheWpvYnMuY29tHy9qb2IvTWVvdGEtU0svU3R1ZGVudC1QbGFudC1PcGVyYXRvcnMtLS1TdW1tZXItMjAyN19KUjEwMDgxMg'}], status:'closed', verified:'2026-12-03' },
  { title:'Maintenance Technician – Power Engineer', employer:'Westerner Park', location:'Red Deer, AB', route:'Certificate an asset only', tags:[], local:true, fifo:false, student:false, closes:'Published October 28, 2026 — requires 4th Class + 3 years experience, so post-certification for Justin', summary:'$34.66–$39.27/hr. Boilers + ice plant / ammonia refrigeration. Genuine local power-engineer role, but not usable until certified — kept here, not in active results.', sources:[{name:'Jobs.ca — Westerner Park, Red Deer',url:'https://www.jobs.ca/westerner-park/jobs/maintenance-technician-power-engineer-red-deer-ab-cb8bf8bb72d6'}], status:'closed', verified:'2026-12-03' },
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
    let title = stripHtml(m[2]).replace(/\s+-\s*Apply$/i, '').slice(0, 140).trim();
    if (title.length < 8 || !KEYWORDS_RE.test(title)) continue;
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

async function runScan() {
  const started = new Date();
  const results = [];
  const CONCURRENCY = 10;
  for (let i = 0; i < SOURCES.length; i += CONCURRENCY) {
    const chunk = SOURCES.slice(i, i + CONCURRENCY);
    results.push(...await Promise.all(chunk.map(scanSource)));
  }
  const liveJobs = [];
  let filteredCertRequired = 0;
  for (const r of results) {
    for (const j of r.jobs) {
      const c = classify(j);
      if (!c.route) continue; // no qualifying route — do not add as a card
      if (c.certStatus === 'required') { filteredCertRequired++; continue; }
      // Title-only live parsing cannot read a posting's Qualifications
      // section. A live title that names a certificate class (e.g.
      // "4th Class Power Engineer", "Steam Chief") with no student /
      // asset wording is treated as likely certificate-required and
      // filtered out of active results, per the asset-only rule — it
      // must be checked on the employer's own posting before counting.
      if (/(4th|fourth|3rd|third|2nd|second|1st|first|5th|fifth)\s+class/i.test(j.title) && !/student|asset|willing/i.test(j.title)) { filteredCertRequired++; continue; }
      if (/^(chief|senior|foreman)/i.test(j.title)) { filteredCertRequired++; continue; }
      liveJobs.push({ ...j, route: c.route, local: c.local, fifo: c.fifo, student: c.student, tags: [...new Set([...(c.fifo ? ['FIFO / camp'] : []), ...(c.student ? ['Student'] : []), ...(c.local ? ['Local'] : [])])], status:'active' });
    }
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
  const active = all.filter(j => j.status !== 'closed');
  const closed = all.filter(j => j.status === 'closed');
  const scan = {
    scannedAt: new Date().toISOString(),
    scannedAtLocal: started.toLocaleString('en-CA', { timeZone: 'America/Edmonton' }),
    sourcesAttempted: SOURCES.length,
    sourcesLive: results.filter(r => r.status === 'LIVE').length,
    sourcesLinkOnly: results.filter(r => r.status !== 'LIVE').length,
    activeCount: active.length,
    closedCount: closed.length,
    filteredCertRequired,
    jobs: active,
    closed,
    verifyFirst: VERIFY_FIRST,
    sources: results.map(r => ({ ...r.source, status: r.status, reason: r.reason })),
    rejected: REJECTED,
    note: 'Manual scan only. No background schedule. Expired listings are moved to Closed / Expired and never deleted. Live-parsed jobs are title-only (the scan reads link titles, not each posting\'s full Qualifications text), so a live title naming a certificate class with no student/asset wording is filtered out of active results as likely certificate-required — always read the posting\'s Qualifications section before applying. Verified seeds carry their full verified wording.' 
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
    lastScan = {
      scannedAt: null, scannedAtLocal: null, sourcesAttempted: SOURCES.length,
      sourcesLive: 0, sourcesLinkOnly: SOURCES.length,
      activeCount: seeds.filter(j => j.status !== 'closed').length,
      closedCount: seeds.filter(j => j.status === 'closed').length,
      filteredCertRequired: 0, jobs: seeds.filter(j => j.status !== 'closed'),
      closed: seeds.filter(j => j.status === 'closed'), verifyFirst: VERIFY_FIRST,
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
