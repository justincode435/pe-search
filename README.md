# Steam Time Search Dashboard — Render / GitHub version

One-click scan of **142 verified sources** for 4th Class Power Engineering
steam time and pressure-equipment routes in Alberta. For anyone working
toward a 4th Class Power Engineering certificate in Alberta — students
who still need steam time, and job-seekers looking for roles where a
4th Class certificate is an asset rather than a requirement.

**Manual scan only.** Nothing runs in the background and there is no
schedule. Press **Scan now** and the server attempts all 142 sources,
dedupes, labels, and saves the result. Reloading shows the last scan
with its date/time.

## What it does

- One **Scan now** button — no board-by-board clicking, no Step 1 / Step 2.
- Auto-labels every card by route:
  **Steam time** | **Pressure time** | **Certificate an asset only** |
  **Student Opportunities** | **Paid lab**
- **Local** tag only for: Rocky Mountain House, Sundre, Red Deer,
  Didsbury, Caroline, Eckville, Innisfail, Sylvan Lake, Clearwater
  County / Central Alberta (plus Ferrier, Ram River, Strachan,
  Alhambra, Leslieville).
- **FIFO / camp** vs **Drive-in / local** on every card.
- **Dedupe:** same employer + title + location / job ID = one card,
  with a **Sources** list naming every place it was found.
  Example: CNRL Power Engineering Student (job 2425546) is one card
  with CNRL Campus Oracle + Alberta.io + CNRL Student Opportunities
  hub, Steam time + FIFO/camp, Apply Before **June 25, 2027**.
- **Asset-only filtering:** a normal Power Engineer listing is included
  only if the certificate is an asset / preferred / "willing to obtain".
  Anything requiring a valid certificate or completed steam/firing
  time is filtered out of active results and counted, not shown.
- **Every card shows the same short essentials breakdown** on mobile
  and desktop — **Posted / Closes / Location / Gives you / Certificate /
  Shift**, plus **Pay** when the posting states it. Posted and Closes
  are extracted from the full posting text where available; when a
  posting shows no date, the line says so explicitly
  ("date not shown — check the posting") instead of staying blank.
  No date is ever guessed. The header ABSA explainer links to its
  source: **Source: ABSA Fourth Class** —
  https://www.absa.ca/examination-and-certification/power-engineers/1st-class-5th-class-pe/fourth-class/
- **Verify first:** roles where whether the time counts depends on
  plant type/size (e.g. Rocky Mountain House Health Centre, Sundre
  fractionation plant, Special Oilwell Boiler work) — ask for plant
  kW, ABSA registration, and whether the chief will sign AB-66.
- **Sources panel:** all 142 sources with **LIVE** or **LINK-ONLY**
  + reason per source (bot-blocked, sign-in-only, JavaScript-only,
  unreachable). Nothing is faked for blocked boards such as Indeed,
  LinkedIn, Adzuna, Jooble and Workopolis.
- **Multi-select filters:** pick more than one filter at a time —
  every selected button stays visibly active, and a card is shown
  only if it matches **ALL** selected filters (e.g. Local + Student
  Opportunities, or Steam time + FIFO / camp). Tap a selected
  filter again to turn it off, or **✕ Clear all** to reset to
  everything. The rule is stated in a note under the filters.
- **Colour-coded filters and pills:** each route has its own colour,
  used identically on the filter buttons and on the pills on every
  card — Steam time blue, Pressure time amber, Certificate an asset
  only purple, Student Opportunities vivid teal, Paid lab slate,
  Local green, FIFO / camp rose. Student Opportunities and FIFO /
  camp use bold solid fills so they jump out at a glance. The active
  filter is a solid fill. Colours hold up in dark mode too
  (`prefers-color-scheme`), and all text/background pairs meet
  4.5:1 contrast.
- **NEW tag:** any posting that first appears in the latest scan
  (compared against the saved previous scan) gets a bright yellow
  **NEW** tag on its card, and a **✦ New only** filter button in the
  same yellow. The tag lives only on the scan where the posting
  first appears — on the next scan it clears by itself. The scan
  headline shows the count, e.g. "3 new since last scan". The first
  scan in a fresh deployment establishes the baseline, so nothing
  is tagged NEW on it.
- **Sorted by posted date, newest first:** active listings and the
  Closed / Expired list are both sorted by posted date, newest
  first, on desktop and mobile. Every card shows its posted date
  in its short breakdown (`Posted: <date>`, or "Posted: date not
  shown" when the posting gives none — a date is never invented).
  Cards with no posted date go at the bottom of the list.
- **Checked and rejected** (21 sources) is likewise behind a
  collapsed triangle dropdown by default; the list and its reasons
  are intact, just hidden until expanded.
- No ads, no AdSense code, no ad slots.

## Files

| File | What it is |
|---|---|
| `server.js` | Node server (no dependencies). Serves the page, runs the scan, saves `data/last-scan.json`. |
| `sources.json` | The 142 verified sources (URLs taken verbatim from the Dec 3, 2026 research — see `SOURCES.md` note below). |
| `rejected.json` | The 21 checked-and-rejected sources with reasons. |
| `public/index.html` | The page. |
| `public/app.js` | Filters, search, rendering. |
| `public/style.css` | Styling. |
| `package.json` | `start`: `node server.js`. Port from `PORT` (Render sets it). |
| `render.yaml` | Render Web Service, Node, free plan. |
| `.gitignore` | `node_modules/`, `data/last-scan.json`. |

Sources: the 142 URLs in `sources.json` were taken verbatim from the
research of Dec 3, 2026 (`report.md`, `notes/triple-verify-20261203.md`,
`notes/fourth-scan-verification-p1-5.md`,
`notes/exhaustive-sweep-20261203.md`, `notes/asset-only-20261203.md`,
`notes/cnrl-albertaio-20261203.md`). Two URLs are printed in those
files with characters that break a plain text extraction, and are
restored here exactly as written there: the Lakeland College steam-time
page and the Birchcliff Energy Plant Operator PDF. No source URL was
invented. Re-check any listing before applying — postings close early
and aggregator copies go stale.

## Run it locally

```bash
cd render-dashboard
npm install   # no dependencies — this just creates package-lock / verifies Node
node server.js
# open http://localhost:3000/
```

Node 18+ is required (global `fetch`).

## Put it on GitHub (private repo works)

1. On GitHub, create a new repository. **Private is fine** — Render
   connects to GitHub and can read a private repo you grant it access
   to. Do not make it public just for Render.
2. Upload / push these files to that repository (same as any other
   upload: repo → **Add file → Upload files**, or `git push`).
   To update later, upload the changed files again with the same
   names — GitHub overwrites them — and commit to the **main**
   branch. Render redeploys from that branch.
3. Do **not** delete the repository Render points at, and check which
   repo the live service uses before deleting old duplicate repos.

## Deploy on Render

1. In Render: **New → Web Service → Build and deploy from a Git
   repository** → pick the repository above.
2. Render reads `render.yaml` automatically: Node, free plan,
   build `npm install`, start `node server.js`.
3. If Render asks, set: Environment `Node`, Build Command
   `npm install`, Start Command `node server.js`, Plan **Free**.
4. No environment variables / secrets are needed. There is no
   database and no API key.
5. Click **Create Web Service** and wait for the deploy. Open the
   Render URL, press **Scan now**, and check the results.
6. Free-plan note: a free Render web service spins down after
   inactivity, so the first load / first Scan after a pause can be
   slow. The last scan is saved to `data/last-scan.json` on the
   service's disk; Render's free disk is ephemeral, so after a
   redeploy or a long sleep the page falls back to the verified
   Dec 3, 2026 seed listings until you press Scan Now again.

## Test it

```bash
node server.js &
curl -s http://localhost:3000/api/results | head -c 500
curl -s -X POST http://localhost:3000/api/scan > /tmp/scan.json
python3 -c "import json; d=json.load(open('/tmp/scan.json')); print(d['sourcesAttempted'], d['sourcesLive'], d['sourcesLinkOnly'], d['activeCount'], d['closedCount'], d['filteredCertRequired'])"
```

A scan attempts all 142 sources, so it takes a minute or two.
Expect many LINK-ONLY results — Indeed, LinkedIn, Adzuna, Jooble,
Workopolis and most Workday / Oracle portals block automated
fetching. That is the honest result, not a failure: those sources
are listed as link-only with the reason, and their listings are
still reachable by opening the link.
