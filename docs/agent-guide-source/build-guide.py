"""Rebuild docs/TSC_Agent_Guide.pdf.

1. Print guide-pages.html to PDF with headless Edge (or Chrome), no header/footer:
     msedge --headless=new --no-pdf-header-footer --print-to-pdf=new-pages.pdf guide-pages.html
2. Run:  python build-guide.py new-pages.pdf
   (needs pypdf). It splices the 8 rebuilt pages with the 4 kept original pages in
   base-pages-2-3-4-7.pdf (Home, Revenue, Call Metrics and Breaks, Google Authenticator)
   and writes ../TSC_Agent_Guide.pdf.

Page order: new 1 | base 2, 3, 4 | new 5, 6 | base 7 | new 8, 9, 10, 11, 12
"""
import os
import sys

from pypdf import PdfReader, PdfWriter

here = os.path.dirname(os.path.abspath(__file__))
new = PdfReader(sys.argv[1] if len(sys.argv) > 1 else os.path.join(here, 'new-pages.pdf'))
base = PdfReader(os.path.join(here, 'base-pages-2-3-4-7.pdf'))
assert len(new.pages) == 8, f'expected 8 rebuilt pages, got {len(new.pages)}'
assert len(base.pages) == 4

order = [new.pages[0], base.pages[0], base.pages[1], base.pages[2], new.pages[1], new.pages[2], base.pages[3]] + list(new.pages[3:8])
out = PdfWriter()
for page in order:
    out.add_page(page)
out.add_metadata({'/Title': 'TSC Agent Dashboard - Agent Guide (December 2026)'})
target = os.path.join(here, '..', 'TSC_Agent_Guide.pdf')
with open(target, 'wb') as f:
    out.write(f)
print(f'wrote {os.path.normpath(target)} ({len(order)} pages)')
