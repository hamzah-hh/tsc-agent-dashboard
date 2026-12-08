# Agent guide source

`docs/TSC_Agent_Guide.pdf` is 10 A4 pages. The source of pages 1-7 was lost; pages 8-10 (swapping, shift times, common questions) live here. They were rebuilt on 5 Dec 2026 and again on 8 Dec 2026 (new section 10, shift times; common questions became section 11).

To change pages 8-10:
1. Edit `pages-8-10.html` (it uses `swap.png` and `shifts.png` from this folder).
2. Render with headless Edge: `msedge --headless=new --no-pdf-header-footer --print-to-pdf=pages.pdf file:///<full path>/pages-8-10.html`
3. Replace pages 8-10 of the guide with the 3 rendered pages (for example with the `pypdf` Python package: keep pages 1-7 of the current PDF, then add the new ones).

Pages 1-7 can only be patched in place: on 8 Dec the line "Includes coaching tips." was removed from page 3 by deleting its text block from the page's content stream (pypdf).

Screenshots use made-up sample data. `shifts.png` is the agent's "My shift times" card, captured with headless Edge at 2x from a local preview with sample data.
