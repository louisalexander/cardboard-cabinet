# UX/UI audit fixes — plan

Source: the expert audit of 2026-12-10 (5 High, 9 Medium, 8 Low findings).
Owner's instruction: implement all findings, then deploy, with no check-ins.
Branch: `play-log`. Deploy: `wrangler pages deploy --branch=main` (production).

## Constraints

- Vanilla JS, no build step, no new dependencies.
- No change to the API, the database or the sign-in check.
- iOS Safari rules already in the stylesheet stay: solid overlay background, no
  `backdrop-filter` on overlays, no clipped rounded image containers in overlays,
  inputs at 16px or more.
- Score inputs stay `type="number"` (earlier ruling: gives iPhones minus and decimal keys).
- `make test-js` stays green. Browser behaviour is verified with headless Chrome at
  390x844 and 1280x800 against `wrangler pages dev`.

## Work, in order

### 1. Page structure (H1, H2, M1, M9, L6, L7)
- `index.html`: a filter bar above the sidebar (`#filter-bar`: result count, Filters
  toggle, Clear). `for=` on every filter label, `aria-label` on search.
- Phones and tablets (1024px or narrower): sidebar collapsed until Filters is tapped;
  the bar is sticky so the count and Clear are always in view. The Filters button
  becomes "Show N games" while open and scrolls back to the results when closed.
- Mechanics cloud capped in height with its own scroll (it was ~7,000px tall).
- List view: the table spans the whole results grid. On phones it keeps image, name,
  players and time, and drops the other columns.
- Header on phones: search, then "Log a play" as a full-width primary button, then the
  other buttons two to a row. "Log a play" is the primary button at every width.
- Multi-select "Hold Ctrl" hints hidden on touch devices.
- Sign-in link styled as a button, with a title saying what it is for.
- View toggle label says the view it switches to (it was inverted after the first tap).

### 2. Overlays as dialogs (H4)
- Both overlays: `role="dialog"`, `aria-modal`, `aria-label`, `tabindex="-1"`.
- While either is open: `inert` on header, main and footer; body scroll locked;
  `overscroll-behavior: contain` on the overlay.
- Focus moves into the overlay on open and survives history re-renders.

### 3. Log form (H3, H5, M4, M5, M6, L1–L4)
- Toast (`#toast`, `role="status"`) after save and delete: "Saved: Ark Nova · Her 92 – You 87".
- Closing a changed form (Cancel, X, Escape) asks "Discard this play?" inline. Untouched forms close at once.
- Delete play asks inline, naming the game; no browser `confirm`.
- Invalid fields: red border that actually applies, `aria-describedby` to the error,
  focus moves to the first invalid field, a bad score keeps its typed text, the
  message counts the problems, the game search is marked invalid when no game is chosen.
- Save / Cancel row sticks to the bottom of the screen.
- 44px tap targets: close, winner star, remove, score, links, checkboxes.
- Unselected star and placeholders at readable contrast; checkboxes use the accent colour.
- Hints for the empty game picker and for a form with no players. Long names truncate on one line.

### 4. History (M2, M3, M6, L5, L6)
- With a game filter on, standings and head-to-head are for that game, and say so.
- A one-line note when ties exist: a tied game counts as a win for each tied player.
- Rename is an inline edit row; delete player is an inline two-step. No browser dialogs.
- Play cards are a list, with rounded corners.

### 5. Tiles and showdown (M4, M7, M8)
- Tile play row: separated from the badges, 44px targets on touch, solid "Log play" button, record marked with 📒.
- Showdown: solid background, primary button filled, cards keyboard-focusable with a
  visible focus ring, shorter card images on phones so both options fit, 44px close,
  "Log a play" as the primary action on the champion screen.

### 6. Ship
- Bump asset version to `?v=12`.
- Update the browser check script for the new flows; add checks for each audit item that can be measured.
- `make test-js`, browser checks, commit, deploy to production, check the live responses.

## Not done, on purpose

- No change to where notes sit in the form (the audit suggested collapsing them; with a sticky Save it is not needed).
- No W–L–T columns in standings; the tie note covers it.
- No "loading" state for the play log: it loads after the collection and its controls simply appear.
