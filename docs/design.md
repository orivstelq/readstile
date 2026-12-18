# Readstile design

Readstile helps an editor check the intended order of text regions on a PDF. Import a file, compare the suggested order with the rendered page, edit the ordered regions, and download a structured review for downstream use. Editors can mark headings, captions, sidebars and footnotes, draw missing regions, or replace garbled text. Export captures the confirmed sequence and region geometry, including handwritten corrections to scanned pages.

PDF.js renders each page and yields positioned text fragments. Similar adjacent fragments can form a draft region. Untagged PDF content order and visual order can differ. The draft is a geometric suggestion and always remains editable. A single current page is painted on a capped canvas. The review records normalized bounds relative to the visible page and associates the saved draft with the original PDF's SHA-256.

PDF bytes stay in the browser. Use a dedicated PDF worker, skip embedded document scripts and network assets, bound file size, page count, paint area, and extracted data, and terminate the worker when an operation times out. Export JSON with explicit text, roles and order. Reopen a review only alongside the matching PDF. Keep the original file immutable.

Each committed change records the affected page's ordered regions and selection before and after the change. The last 100 changes share unchanged region objects. Each edit creates a new array and replaces only the changed region. Export marks the current position in history as saved. Navigation and history actions share the render lock to prevent overlapping paints. The editor keeps the current history until a replacement PDF renders its first page or a replacement review passes validation.

The acceptance fixture puts two text columns, a sidebar, caption and footnote on one page, followed by a continuation page. Verify actual PDF rendering plus user corrections in a real browser and compare exported structured data after importing it again.

- [PDF.js rendering and extraction API](https://mozilla.github.io/pdf.js/api/draft/module-pdfjsLib-PDFPageProxy.html)
- [W3C PDF reading order technique](https://www.w3.org/WAI/WCAG22/Techniques/pdf/PDF3)
