# Agent guide source

`docs/TSC_Agent_Guide.pdf` is 9 A4 pages. The source of pages 1-7 was lost; pages 8-9 (swapping, common questions) were rebuilt on 5 Dec 2026 and live here.

To change pages 8-9:
1. Edit `pages-8-9.html` (it uses `swap.png` from this folder).
2. Render with headless Edge: `msedge --headless=new --no-pdf-header-footer --print-to-pdf=pages.pdf file:///<full path>/pages-8-9.html`
3. Replace pages 8-9 of the guide with the 2 rendered pages (for example with the `pypdf` Python package: keep pages 1-7 of the current PDF, then add the new ones).

Screenshots use made-up sample data.
