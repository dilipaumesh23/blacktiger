# Platinumlist Scan Dashboard

A one-tap bookmark that turns a Platinumlist event's **Scanning** page
(`…/event-tickets/<id>/<slug>/edit_usage-status`) into a full-screen live entry dashboard
that refreshes every 5 seconds.

## How the numbers are worked out

Platinumlist keeps each scanned ticket in one state: its latest scan was either an entry or an exit.

| Dashboard | Platinumlist column | Meaning |
|---|---|---|
| **Arrived** | Used | Tickets scanned at least once |
| **Inside now** | Scan In | Tickets whose latest scan was an entry |
| **Out right now** | Scan Out | Tickets whose latest scan was an exit (they may come back) |
| **Yet to arrive** | Sold − Used | Tickets never scanned |

Scan In + Scan Out = Used, so people who step out are never counted as missing.
Both the **Valued** and **Complimentary** sections of the table are read and added together.

## What it shows

- **KPIs:** arrived, inside now, out right now, yet to arrive, arrivals per minute, and scans per attendee
- **Ring:** arrived and inside now as a share of all tickets
- **By tier and by ticket type:** arrived / sold, with the share that is currently outside shown faded
- **Live feed:** each refresh's arrivals, exits and returns by category, with the scanner when only one scanned
- **Alerts:** reactivation surges, scanners that have gone idle while others are busy, tiers with many guests outside,
  and stale data. (Denied scans aren't on the Scanning page, so they can't be shown.)
- **Check-ins over time:** arrived and inside lines, one day at a time, plus the busiest 15 minutes and arrivals per day
- **By channel:** complimentary tickets grouped by the prefix of their name (Sponsors, Infopartners, Digital, TC, Onsite,
  Speaker guests, Speakers, Special), with paid tickets as one row, showing issued vs. came and turnout
- **Scanners:** scans, share, reactivations and time of last scan per scanner
- **No-shows:** never-scanned tickets by category, exportable
- **Re-entry:** tickets out right now by tier, scans per attendee and reactivations
- **Breakdown:** every ticket category. Categories whose names clash (e.g. two "Business" rows, "Standard" and
  "Standard.") get their ticket-type ID added
- **Summary mode:** a post-event wrap-up (turnout, no-shows, VIP turnout, busiest 15 minutes, busiest day, best and
  lowest channel turnout). It switches on by itself when nothing has been scanned for 3 hours
- **Export CSV:** the full breakdown, or just the no-shows
- **Venue · 3D:** the Festival Arena 3D map (`arena.html`) embedded in the dashboard, fed with the live counts.
  See [3D venue map](#3d-venue-map) below

Platinumlist only shows totals, so the timeline, live feed and busiest-15-minutes figure come from what the dashboard
sees while it is open. They are kept in the browser's `localStorage` for that event, so they survive page reloads and
build up across event days. Arrivals that happened while it was closed are marked as approximate.

## 3D venue map

`arena.html` is a Three.js model of Festival Arena (Dubai Festival City). Opened with `?live=1` (which the dashboard
does for you), it takes the ticket counts from the dashboard on every refresh:

- Each Platinumlist **tier** fills a list of arena **sections**. Platinumlist has no seat numbers, so tickets fill a
  section front row first, centre outwards.
- Seat colours show the tier's real split: **inside now**, **stepped out**, **sold but not arrived**, **unsold**.
  The standing pit shows one figure per ticket inside.
- If a tier has more tickets than its sections hold, the extra are listed as "don't fit" and the colours are kept in
  proportion.
- **Colour: entry / sales** switches between scan state and plain sold / unsold.

The arena is zoned for the event's three Platinumlist ticket types (list prices from the sales report):

| Ticket type | Price | Sections, in fill order | Places |
|---|---|---|---|
| VIP | AED 3,633 | VIP2, VIP1, VIP3: front floor, 12 rows | 648 |
| Business | AED 1,207 | B2, B1, B3: rear floor, 17 rows | 918 |
| Standard | AED 694 | PIT (standing), side stands N/S 1–3, rear stand E1–3, accessible platform | 2,832 |
| Afterparty | – | not placed (separate event) | – |

Click any section on the map to move it to another ticket type; changes are saved in that browser.

Live page: <https://dilipaumesh23.github.io/blacktiger/arena.html?live=1> (empty until the dashboard sends data).
Without `?live=1` it runs as the original box-office seat picker with sample inventory.

Message the page sends/accepts: `{type:'arena:liveData', event, updated, tiers:[{key, sold, used, inside, out}]}`,
plus the original `arena:*` postMessage API.

## Files

| File | What it is |
|---|---|
| `index.html` | The setup page with the draggable **Scan Dashboard** bookmark button, plus instructions for computer, Android and iPad |
| `scan-dashboard.js` | The readable source of the bookmark code |
| `arena.html` | Festival Arena 3D map; live mode is fed by the dashboard |
| `build.py` | Rebuilds the bookmark inside `index.html` from `scan-dashboard.js` |

## Install

1. Open `index.html` in a browser.
2. **Computer:** drag the **Scan Dashboard** button onto your bookmarks bar.
   **Tablet/phone:** tap **Copy bookmark code**, save any page as a bookmark, then replace its URL with the copied code.
3. Log in to Platinumlist, open the event's **Scanning** page and tap the bookmark.

## Updating the bookmark after editing `scan-dashboard.js`

```bash
python3 build.py
```

Then drag or copy the bookmark again from `index.html`. The old bookmark keeps running the old code until you replace it.

## Privacy

The script runs inside your logged-in Platinumlist tab. It only re-reads the same Scanning page
and sends no data anywhere else. The timeline, live feed and scanner activity are kept in that tab's `localStorage`.
