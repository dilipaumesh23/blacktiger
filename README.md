# Platinumlist Scan Dashboard

A one-tap bookmark that turns a Platinumlist event's **Scanning** page
(`…/event-tickets/<id>/<slug>/edit_usage-status`) into a full-screen live dashboard
that refreshes every 10 seconds.

## What it shows

- **KPIs:** validated scans, tickets sold, attendance %, yet to arrive, and scan rate per minute
- **By ticket category:** checked in / sold, with progress bars
- **By scanner:** validated and reactivated per user
- **Scan times:** the time of the last scan, the first scan logged, and a log of each new scan with its category and scanner
- **Trend:** validated scans over time since the dashboard opened

Platinumlist only shows totals, so a scan time is the moment the dashboard saw the total go up,
within 10 seconds of the actual scan. It logs only while the dashboard is open. Scans that happen
while it is closed or offline appear as a time range.

## Files

| File | What it is |
|---|---|
| `index.html` | The setup page with the draggable **Scan Dashboard** bookmark button, plus instructions for computer, Android and iPad |
| `scan-dashboard.js` | The readable source of the bookmark code |

## Install

1. Open `index.html` in a browser.
2. **Computer:** drag the blue **Scan Dashboard** button onto your bookmarks bar.
   **Tablet/phone:** tap **Copy bookmark code**, save any page as a bookmark, then replace its URL with the copied code.
3. Log in to Platinumlist, open the event's **Scanning** page and tap the bookmark.

## Updating the bookmark after editing `scan-dashboard.js`

The bookmark in `index.html` is the URL-encoded script inside `<script type="text/plain" id="code">`.
To rebuild it:

```bash
python3 -c "import urllib.parse as u;print('javascript:'+u.quote(open('scan-dashboard.js').read(),safe=\"-_.!~*'()\")+';void 0')"
```

Paste the output into that script tag, then drag or copy the bookmark again.

## Privacy

The script runs inside your logged-in Platinumlist tab. It only re-reads the same Scanning page
and sends no data anywhere else. History and the scan log are kept in the tab's `sessionStorage`.
