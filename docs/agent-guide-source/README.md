# Agent guide source

`docs/TSC_Agent_Guide.pdf` is 12 A4 pages, rebuilt on 11 Dec 2026.

| Pages | Source |
|---|---|
| 1 (sign-in, tabs), 5 (6. Roster), 6 (7. Weekly offs, planned leave, optional holidays), 8 (9. Swapping), 9 (10. Shift times), 10 (11. Attendance marks), 11 (12. Trainings), 12 (13. Common questions) | `guide-pages.html` |
| 2 (3. Home), 3 (4. Revenue), 4 (5. Call Metrics and Breaks), 7 (8. Google Authenticator) | `base-pages-2-3-4-7.pdf`: kept from the earlier PDF; their HTML source was lost, so they can only be patched in place (pypdf) |

## Rebuilding

1. Edit `guide-pages.html`. It uses `allowances.png`, `calendar.png`, `pkts.png`, `swap.png` and `shifts.png` from this folder. Keep each page's footer number in step with its place in the PDF.
2. Print it: `msedge --headless=new --no-pdf-header-footer --print-to-pdf=<scratch>\new-pages.pdf file:///<full path>/guide-pages.html` (8 pages; check that none spills onto a ninth).
3. Splice: `python build-guide.py <scratch>\new-pages.pdf` (needs `pypdf`). It writes `../TSC_Agent_Guide.pdf`.

## Screenshots

Made-up data from the roster sandbox (`npm run sandbox`). The sandbox accepts `?as=<email>&theme=light` to sign in as a seeded person in light mode, and the agent view opens a tab from the hash (`#roster`, `#trainings`), so headless Edge can capture a screen directly:

    msedge --headless=new --hide-scrollbars --user-data-dir=<fresh scratch folder> --window-size=1200,1500 --force-device-scale-factor=2 --virtual-time-budget=20000 --screenshot=roster.png "http://localhost:3100/?as=riya@sandbox.local&theme=light#roster"

Use a fresh `--user-data-dir` per capture, or Edge may silently write nothing. Crops were made by loading the PNG in a small HTML page with a negative offset and screenshotting that at 1x.

- `calendar.png`, `allowances.png`: Riya (Store), 11 Dec, with a pending swap on 17 Dec and a waiting weekly off on 19 Dec.
- `pkts.png`: Imran (HO) Trainings tab.
- `swap.png`, `shifts.png`: from the 8 Dec build.
