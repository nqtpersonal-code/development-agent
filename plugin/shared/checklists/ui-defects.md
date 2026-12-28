# UI defect checklist

Used by screen-designer (to avoid), ui-checker (to detect) and reviewer.
Ordered by how much a defect hurts: **critical** first, so a report lists them first and a fix is never traded for a lower one.
Items marked *(measured)* are found by `nqt.mjs ui-check`, which also records script errors and failing server calls while the page loads; the rest need a look at the
screenshots against `projects/<project>/ui.md` and the sibling screen. A defect in a shared part (a menu, a header) the ticket does not change goes in the report only, never into this ticket's changes.

## Critical — people cannot use or reach it

1. **Horizontal overflow** *(measured)* — the page scrolls sideways at 375px.
2. **Clipped text** *(measured)* — labels or values cut off (ellipsis or hidden overflow) so the meaning is lost.
3. **Small tap targets** *(measured)* — buttons, links, inputs under 44px on phones; neighbours closer than 8px.
4. **Covered input** *(measured)* — a field hidden under a sticky header/footer or another element, also when the keyboard is open.
5. **Control without a name** *(measured)* — an icon-only button or link without text, `aria-label` or title; a field without a label.
6. **Image without alt** *(measured)* — no `alt` attribute (`alt=""` is right for a decorative image).
7. **Low contrast or invisible focus** — text under 4.5:1 against its background (3:1 for large text); the focused control cannot be seen; the Tab order jumps around.

## High — it works but is hard or inconsistent

8. **Style mismatch** — spacing, colours, fonts, buttons or table style differ from the sibling screen named in `ui.md`.
9. **Table unusable on mobile** — wide tables not turned into cards/rows or not scrollable inside their container.
10. **Primary action out of reach** — the main button is not visible or reachable without long scrolling on phones.
11. **Long form without grouping** — more than ~8 fields with no sections, headings or steps.

## Medium — it reads or feels wrong

12. **Small text** *(measured, phones)* — reading text under 16px; a field under 16px (iPhones zoom in on focus).
13. **Errors unclear or far from the field** — the user cannot tell which input is wrong; after a failed submit the focus does not go to the first wrong field.
13b. **Error message the user cannot act on** — an error or warning that is vague ("an error occurred"), blames the user without saying what to do next, or shows an internal id, code or record number. A failure ("error message UX") even when the behaviour behind it is right.
14. **Empty and loading states missing** — blank areas with no explanation.
15. **Motion ignores "reduce motion"** — animations or auto-moving content that do not stop for people who asked for less.
