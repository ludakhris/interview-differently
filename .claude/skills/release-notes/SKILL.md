---
name: release-notes
description: Write or restyle a product's release notes page so every entry has the same parts and one fixed-size picture. Use when adding a release notes entry or setting up a release notes page.
---

# Release notes: one format for every entry

A release notes page looks clean when every entry follows the same rules, not when each one is designed by hand.
These rules hold for any product. The project's own instructions (CLAUDE.md) name the file, the areas and the
screenshot folder; where they differ from this skill, they win.

## Before writing

- Ask up front whether the change gets an entry at all. Default: yes for a feature a user would notice; no for fixes,
  wording, labels and admin-only tools. Never add an entry the owner didn't approve.
- An entry ships with its feature, in the same pull request.
- The repository may be public: fictional people, trips, amounts and emails only, in text and pictures. Never name a
  competitor.

## Every entry has these parts, in this order

1. **Date**, in its own column on the left (on a phone, above the card).
2. **Tags:** `New` or `Improved`; exactly one **area** (use the project's issue-title prefixes, e.g. Trip page, Guests,
   Payments, Comms, Platform); and a **Paid feature** pill when it is one.
3. **Title:** the feature in the user's words, 3 to 7 words. No internal names.
4. **Pitch:** one sentence that says the point, with a concrete example (a name, a dollar amount, a real-sounding
   to-do). "Deposit to you, the rest straight to the resort" beats "Flexible payment routing".
5. **How it works:** 3 or 4 short points. What you do, what happens, the one limit people will hit.
6. **Where to find it:** the path a person taps, joined with ›, using the button and screen names as they appear
   today: `Trip Control › Manage Guests › Details › Dropped out`. Check the names in the code before writing them.
7. **One picture** with a one-line caption (below).

Newest first, grouped under a heading per month. Keep the words true today: if a feature was renamed later, an old
entry uses the new name.

## The picture

- **Exactly one per entry.** Not a gallery, not phone and desktop side by side.
- **1600 x 1000 PNG (16:10)**, saved as `docs/screenshots/<feature>/release-note.png`.
- **Captured at 1280 px wide**, device scale 2, on fictional seed data, never a phone width.
- **Cropped to the card or dialog that changed**, with about 16 px of the page around it. Never a whole page,
  unless the feature is the whole page. Hide floating buttons (help, chat) that would sit on top of it.
- **Centred on the page's background colour** on the 1600 x 1000 canvas, scaled down to fit with 48 px of margin
  (never scaled up). If the crop would shrink below about 0.6, crop tighter (the top part of a dialog, the rows that
  matter) rather than showing everything small.
- For a dialog: paint the dimmed backdrop in the background colour and replace the dialog's big shadow with a 1 px
  outline, so the crop has clean edges.
- Fill forms with believable fictional text before capturing; an empty form says nothing.
- The page shows it in the same browser-style frame every time (a top bar with three dots, `aspect-ratio: 16/10`,
  `object-fit: contain`), full card width under the text, so the words in it stay readable. Clicking it opens it
  full size.

Capture with a throwaway Playwright script in the scratchpad, never in the repository:

```js
// 1. Open the screen at 1280 px and get the element's box.
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 })
const page = await ctx.newPage()
await page.goto(url, { waitUntil: 'networkidle' })
await page.addStyleTag({ content: '.fixed.inset-0{background:#F3F6F5!important}' }) // dialog backdrop, project colour
const el = page.getByRole('dialog') // or the card's <section>
await el.scrollIntoViewIfNeeded()
const b = await el.boundingBox(), pad = 16
const png = await page.screenshot({ clip: { x: b.x - pad, y: b.y - pad, width: b.width + 2 * pad, height: b.height + 2 * pad } })
// 2. Centre it on a 1600 x 1000 canvas.
const c = await browser.newPage({ viewport: { width: 800, height: 500 }, deviceScaleFactor: 2 })
await c.setContent(`<body style="margin:0;height:500px;display:grid;place-items:center;background:#F3F6F5">
  <img src="data:image/png;base64,${png.toString('base64')}" style="max-width:752px;max-height:452px"></body>`)
await c.screenshot({ path: 'docs/screenshots/<feature>/release-note.png' })
```

Look at every picture before committing: right screen, no cut-off text, nothing on top of it, fictional data.

## The page

- One static HTML file in the repository, published by the web build with only the pictures it links.
- At the top: the title, one line on what the page is, area chips with counts (pick one or more; All clears them),
  a search box, and "Jump to" links for each month. No status filter ("In review", "Shipped"): it means nothing to
  readers.
- Each entry is an `<article class="entry" id="<feature>" data-area="<area>" data-kind="new|improved">` (plus
  `data-paid` for a paid feature) inside its month's `<section class="month">`; the shortcuts read those attributes.
- A comment at the top of the file says how to add an entry, in short.
- Check the page at 1280 px and at 390 px: no sideways scroll, touch targets at least 44 px.
- Reference implementation to copy for a new project (styles, shortcuts script, picture viewer):
  https://github.com/chowworks/crewcontrol/blob/main/docs/release-notes/index.html. Swap in the project's colours,
  fonts, logo and areas.

## Entry template

```html
<article class="entry" id="vendor-reminders" data-area="payments" data-kind="new">
  <div class="when"><time datetime="2026-11-28">Nov 28</time><span>2026</span></div>
  <div class="card">
    <div class="text">
      <div class="tags"><span class="tag kind-new">New</span><span class="tag area">Payments</span></div>
      <h3>Vendor payment reminders</h3>
      <p class="pitch">Give a vendor cost a due date and get reminded to pay it, like the $1,200 chef deposit due Friday.</p>
      <h4>How it works</h4>
      <ul>
        <li>A week before it's due, and the morning it's due, everyone running the trip gets an email.</li>
        <li>Tap Mark paid once you've paid and the reminders stop.</li>
      </ul>
      <p class="where"><strong>Where to find it</strong> <span>Trip Control</span> <span aria-hidden="true">›</span> <span>Trip Financials</span></p>
    </div>
    <figure class="shot">
      <a href="../screenshots/vendor-reminders/release-note.png"><span class="frame"><img src="../screenshots/vendor-reminders/release-note.png" alt="A vendor payment due soon, in Actions" loading="lazy" width="1600" height="1000" /></span></a>
      <figcaption>A vendor payment due soon, in Actions</figcaption>
    </figure>
  </div>
</article>
```

## Restyling an existing page

Rewrite every old entry into the parts above and retake one picture for each; a fixed frame alone can't make old
phone screenshots of different heights look uniform. Leave the old screenshot files in place (older links may point
at them); the page just stops linking them.

## Done means

- [ ] The entry has every part, in order, and one picture at 1600 x 1000
- [ ] Button and screen names match the app today
- [ ] Fictional data only; no competitor named
- [ ] Checked at 1280 and 390 px
- [ ] The PR says whether release notes were updated
