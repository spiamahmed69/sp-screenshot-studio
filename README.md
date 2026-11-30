# SP Screenshot Studio

Annotate, crop and frame screenshots — entirely in the browser. Free, no sign-up, no upload.

**Live site:** https://spiamahmed69.github.io/sp-screenshot-studio/

## What it does

- Upload a screenshot (file picker, drag-and-drop, or paste with Ctrl+V — JPEG, PNG, WebP, up to 20 MB)
- Annotate with arrows, rectangles, circles, freehand lines and text labels (6 colours, stroke width)
- Crop with a drag selection or preset ratios (free, 16:9, 4:3, 1:1), with rule-of-thirds guides
- Wrap the result in a browser-window or phone mock frame, in five frame colours
- Export as PNG or JPEG at 0.5×, 1× or 2×, or copy the image to the clipboard
- Undo/redo (Ctrl+Z / Ctrl+Y), erase last annotation, start over
- A built-in demo screenshot (a picture drawn by the tool, clearly labelled) to practise on
- Recent screenshots kept in the current tab's memory only — never in localStorage, never uploaded

## Honest limits

A static website cannot take a screenshot of another website — browsers block
cross-origin capture for privacy and security. This tool does **not** offer a
"screenshot any URL" feature, and it never pretends to. It edits screenshots
you already have. The browser and phone frames are drawn mock frames, and the
demo picture is drawn by the tool itself, not a capture of a real website.

## Stack

HTML5 + CSS3 + Vanilla JavaScript (ES6+) only. No build step, no libraries,
no server, no external requests for the core tool.

## Structure

- `index.html` — the screenshot studio
- `features.html`, `how-to.html`, `faq.html`, `developer.html`, `404.html`
- `css/style.css`, `css/responsive.css`
- `js/app.js` — UI and canvas logic
- `js/modules/studio.js` — pure logic (crop maths, annotation model, frames, demo drawing), testable in Node
- `favicon.svg`, `manifest.json`, `robots.txt`, `sitemap.xml`

## Privacy

All processing happens in the visitor's browser. No image leaves the device.
Only tool settings (colour, frame, format) are saved in localStorage.

## Developer

Developed by **SP Siam Ahmed** — Full Stack Web Developer, CEO Nlith Agency.
Project by Nlith Agency — https://nlith-agency.netlify.app/
Part of the SP Siam Ahmed Projects collection.
