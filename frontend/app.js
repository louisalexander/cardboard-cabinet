function escapeHtml(str) {
  if (str == null) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const state = {
  facets: null,
  selectedMechanics: new Set(),
  filters: {},
  viewMode: "tile",
  sortColumn: null,
  sortDirection: "asc",
  lastGames: null,   // cached result for view toggle (M6.4)
  totalGames: 0,     // unfiltered collection size (M5.6)
  allGames: null,
};

async function ensureCollection() {
  if (state.allGames) return state.allGames;
  state.allGames = await loadCollection();
  state.totalGames = state.allGames.length;
  return state.allGames;
}

function qs(id) { return document.getElementById(id); }

function toQuery(params) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0)) continue;
    if (Array.isArray(v)) p.set(k, v.join(","));
    else p.set(k, v);
  }
  return p.toString();
}

// ── Error / state display ──────────────────────────────────────────────────

function showResultsError(message) {
  const container = qs("results");
  container.innerHTML = `
    <div class="empty-state">
      <span class="empty-icon" aria-hidden="true">⚠</span>
      <h3>${escapeHtml(message)}</h3>
      <p>Check your connection and try again.</p>
      <button type="button" class="ghost-btn" id="retry-results">Retry</button>
    </div>
  `;
  container.querySelector("#retry-results").addEventListener("click", applyFilters);
  container.setAttribute("tabindex", "-1");
  container.focus();
}

function showFacetsError() {
  const existing = document.getElementById("facets-error-banner");
  if (existing) existing.remove();

  const banner = document.createElement("div");
  banner.id = "facets-error-banner";
  banner.className = "error-banner";
  banner.innerHTML = `
    <span>⚠ Filter options failed to load — filters may be incomplete.</span>
    <span class="banner-actions">
      <button type="button" class="ghost-btn-sm" id="retry-facets">Retry</button>
      <button type="button" class="banner-close" aria-label="Dismiss" id="dismiss-facets-error">×</button>
    </span>
  `;
  const header = document.querySelector("header");
  header.after(banner);

  banner.querySelector("#retry-facets").addEventListener("click", () => {
    banner.remove();
    loadFacets();
  });
  banner.querySelector("#dismiss-facets-error").addEventListener("click", () => {
    banner.remove();
    qs("search").focus();
  });
}

// ── Facets / filters ───────────────────────────────────────────────────────

async function loadFacets() {
  try {
    const games = await ensureCollection();
    state.facets = computeFacets(games);
    renderTagCloud(state.facets.mechanics);
    fillSelect(qs("categories"), state.facets.categories);
    fillSelect(qs("designers"), state.facets.designers);
    fillSelect(qs("artists"), state.facets.artists);
    fillSelect(qs("publishers"), state.facets.publishers);
    updateSummary();
  } catch {
    showFacetsError();
  }
}

function fillSelect(sel, dict) {
  if (!sel) return;
  sel.innerHTML = "";
  const entries = Object.entries(dict).sort((a, b) => b[1] - a[1]);
  for (const [name, count] of entries) {
    const opt = document.createElement("option");
    opt.value = name;
    opt.textContent = `${name} (${count})`;
    sel.appendChild(opt);
  }
}

function renderTagCloud(mechanics) {
  const cloud = qs("mechanics-cloud");
  if (!cloud) return;
  cloud.innerHTML = "";
  const entries = Object.entries(mechanics).sort((a, b) => b[1] - a[1]);
  const max = entries.length ? entries[0][1] : 1;
  for (const [name, count] of entries) {
    const scale = 0.85 + (count / max) * 0.9;
    const tag = document.createElement("button");
    tag.type = "button";
    tag.className = "tag";
    tag.style.fontSize = `${(14 * scale).toFixed(1)}px`;
    tag.setAttribute("aria-label", `Filter by mechanic: ${name}`);
    tag.innerHTML = `<span>${escapeHtml(name)}</span><span class="count">(${count})</span>`;
    tag.addEventListener("click", () => {
      if (state.selectedMechanics.has(name)) state.selectedMechanics.delete(name);
      else state.selectedMechanics.add(name);
      tag.classList.toggle("active");
      updateSummary();
      applyFilters();
    });
    cloud.appendChild(tag);
  }
}

function getMulti(sel) {
  if (!sel) return [];
  return Array.from(sel.selectedOptions).map(o => o.value);
}

function collectFilters() {
  state.filters = {
    mechanics:  [...state.selectedMechanics],
    categories: getMulti(qs("categories")),
    designers:  getMulti(qs("designers")),
    artists:    getMulti(qs("artists")),
    publishers: getMulti(qs("publishers")),
    year_min:   qs("year_min")?.value || null,
    year_max:   qs("year_max")?.value || null,
    players:    qs("players")?.value || null,
    time_max:   qs("time_max")?.value || null,
    weight_min: qs("weight_min")?.value || null,
    weight_max: qs("weight_max")?.value || null,
    rating_min: qs("rating_min")?.value || null,
    search:     qs("search")?.value || null,
  };
}

function updateSummary() {
  const container = qs("filter-summary");
  if (!container) return;
  collectFilters();

  const chips = [];

  for (const m of state.selectedMechanics) {
    chips.push({ label: escapeHtml(m), type: "mechanic", value: m });
  }

  const labelMap = {
    year_min: v => `From ${v}`,
    year_max: v => `Until ${v}`,
    players:  v => `Players: ${v}`,
    time_max: v => `Time ≤ ${v} min`,
    weight_min: v => `Weight ≥ ${v}`,
    weight_max: v => `Weight ≤ ${v}`,
    rating_min: v => `Rating ≥ ${v}`,
    search:   v => `Search: "${v}"`,
  };

  for (const [key, fn] of Object.entries(labelMap)) {
    const v = state.filters[key];
    if (v) chips.push({ label: escapeHtml(fn(v)), type: key, value: v });
  }

  for (const cat of state.filters.categories || [])
    chips.push({ label: escapeHtml(cat), type: "category", value: cat });
  for (const d of state.filters.designers || [])
    chips.push({ label: escapeHtml(d), type: "designer", value: d });
  for (const a of state.filters.artists || [])
    chips.push({ label: escapeHtml(a), type: "artist", value: a });
  for (const p of state.filters.publishers || [])
    chips.push({ label: escapeHtml(p), type: "publisher", value: p });

  if (chips.length === 0) {
    container.innerHTML = "";
    return;
  }

  container.innerHTML = `
    <div class="filter-chips">
      ${chips.map(c => `
        <button type="button" class="filter-chip" data-type="${escapeHtml(c.type)}" data-value="${escapeHtml(c.value)}">
          ${c.label} <span aria-hidden="true">×</span><span class="sr-only">Remove filter</span>
        </button>`).join("")}
    </div>`;

  container.querySelectorAll(".filter-chip").forEach(chip => {
    chip.addEventListener("click", () => removeFilterChip(chip.dataset.type, chip.dataset.value));
  });
}

function removeFilterChip(type, value) {
  if (type === "mechanic") {
    state.selectedMechanics.delete(value);
    document.querySelectorAll(".tag").forEach(tag => {
      if (tag.querySelector("span")?.textContent === value) tag.classList.remove("active");
    });
  } else if (type === "search") {
    const s = qs("search");
    if (s) s.value = "";
  } else if (type === "category") {
    const sel = qs("categories");
    if (sel) Array.from(sel.options).forEach(o => { if (o.value === value) o.selected = false; });
  } else if (type === "designer") {
    const sel = qs("designers");
    if (sel) Array.from(sel.options).forEach(o => { if (o.value === value) o.selected = false; });
  } else if (type === "artist") {
    const sel = qs("artists");
    if (sel) Array.from(sel.options).forEach(o => { if (o.value === value) o.selected = false; });
  } else if (type === "publisher") {
    const sel = qs("publishers");
    if (sel) Array.from(sel.options).forEach(o => { if (o.value === value) o.selected = false; });
  } else {
    const input = qs(type);
    if (input) input.value = "";
  }
  updateSummary();
  applyFilters();
}

// ── Games fetch / render ───────────────────────────────────────────────────

let filterAbortController = null;
let searchTimer = null;

async function applyFilters() {
  if (filterAbortController) filterAbortController.abort();
  filterAbortController = new AbortController();
  const signal = filterAbortController.signal;

  const resultsEl = qs("results");
  let loadingBar = null;
  let showBarTimer = null;

  // Show in-flight indicator after 150ms (skip for very fast responses)
  showBarTimer = setTimeout(() => {
    if (resultsEl && resultsEl.querySelector(".card")) {
      resultsEl.style.opacity = "0.5";
    }
    loadingBar = document.createElement("div");
    loadingBar.className = "filter-loading-bar";
    loadingBar.innerHTML = `<div class="filter-loading-fill"></div>`;
    const statsEl = qs("stats");
    if (statsEl) statsEl.after(loadingBar);
  }, 150);

  try {
    collectFilters();
    const games = await ensureCollection();
    const filtered = queryGames(games, state.filters);
    state.lastGames = filtered;
    state.totalGames = games.length;
    renderResults(filtered, games.length, filtered.length);
  } catch (err) {
    showResultsError("Could not load games.");
  } finally {
    clearTimeout(showBarTimer);
    if (loadingBar) loadingBar.remove();
    if (resultsEl) resultsEl.style.opacity = "";
  }
}

function renderResults(games, total, filtered) {
  const stats = qs("stats");
  if (stats) {
    const hasFilters = Object.entries(state.filters).some(([, v]) =>
      v && (Array.isArray(v) ? v.length > 0 : true)
    );
    const gameWord = total === 1 ? "game" : "games";
    if (hasFilters && total !== filtered) {
      const activeCount = Object.entries(state.filters).filter(([, v]) =>
        v && (Array.isArray(v) ? v.length > 0 : true)
      ).length;
      stats.innerHTML = `${filtered} of ${total} ${gameWord} <span class="filter-count-badge">${activeCount} filter${activeCount !== 1 ? "s" : ""} active</span>`;
    } else {
      stats.textContent = `${total} ${gameWord}`;
    }
    updateFilterBar(hasFilters ? `${filtered} of ${total} ${gameWord}` : `${total} ${gameWord}`, hasFilters, filtered);
  }

  const container = qs("results");
  if (!container) return;
  container.innerHTML = "";

  if (total === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <span class="empty-icon" aria-hidden="true">📦</span>
        <h3>No games yet</h3>
        <p>The collection data hasn't been loaded. Run <strong>make export</strong> to fetch your BoardGameGeek collection, then redeploy.</p>
      </div>
    `;
    return;
  }

  if (games.length === 0) {
    const searchVal = qs("search")?.value;
    const searchHint = searchVal
      ? ` Search is also active — clear it above to search by name only.`
      : "";
    container.innerHTML = `
      <div class="empty-state">
        <span class="empty-icon" aria-hidden="true">🔍</span>
        <h3>No games match your filters</h3>
        <p>Try removing a filter or broadening your search.${escapeHtml(searchHint)}</p>
        <button type="button" class="ghost-btn" id="clear-from-empty">Clear all filters</button>
      </div>
    `;
    container.querySelector("#clear-from-empty").addEventListener("click", clearAll);
    return;
  }

  if (state.viewMode === "list") {
    renderListView(games, container);
  } else {
    renderTileView(games, container);
  }
}

// ── Filter bar (phones and tablets) ─────────────────────────────────────────
// The sidebar is collapsed on narrow screens; this bar stays in view with the
// result count, a Clear button and the toggle that opens the filters.

const narrowScreen = () => window.matchMedia("(max-width: 1024px)").matches;

function updateFilterBar(countText, hasFilters, shown) {
  const count = qs("filter-bar-count");
  if (count) count.textContent = countText;
  const clear = qs("filter-bar-clear");
  if (clear) clear.hidden = !hasFilters;
  state.shownCount = shown;
  paintFiltersToggle();
}

function paintFiltersToggle() {
  const toggle = qs("filters-toggle");
  if (!toggle) return;
  const open = document.body.classList.contains("filters-open");
  toggle.setAttribute("aria-expanded", open ? "true" : "false");
  const n = state.shownCount;
  toggle.textContent = open ? `Show ${n == null ? "" : n + " "}${n === 1 ? "game" : "games"}` : "Filters";
  toggle.classList.toggle("primary", open);
}

function toggleFilters() {
  const open = document.body.classList.toggle("filters-open");
  paintFiltersToggle();
  const target = open ? qs("sidebar") : qs("filter-bar");
  if (target && narrowScreen()) target.scrollIntoView({ block: "start" });
}

// ── Overlays ────────────────────────────────────────────────────────────────
// While the showdown or the play log is open, the page behind is inert (no
// focus, no screen-reader access) and does not scroll.
function syncModalState() {
  const open = ["showdown-overlay", "plays-overlay"].some(id => {
    const el = qs(id);
    return el && !el.hidden;
  });
  document.body.classList.toggle("modal-open", open);
  document.querySelectorAll("body > header, body > main, body > footer").forEach(el => { el.inert = open; });
}
window.syncModalState = syncModalState;

// Play-log additions for one game: its record line and a "Log play" button.
// Empty when the play log is not available (see plays-ui.js).
function playExtras(g) {
  if (!window.PlaysUI) return "";
  const html = window.PlaysUI.recordHtml(g) + window.PlaysUI.logButtonHtml(g);
  return html ? `<div class="play-extras">${html}</div>` : "";
}

function renderTileView(games, container) {
  for (const g of games) {
    const el = document.createElement("div");
    el.className = "card";
    el.innerHTML = `
      <img src="${escapeHtml(g.image || g.thumbnail || "")}" alt="${escapeHtml(g.name)} box art">
      <div class="body">
        <a class="name" href="https://boardgamegeek.com/boardgame/${escapeHtml(String(g.id))}"
           target="_blank" rel="noopener noreferrer">${escapeHtml(g.name)}</a>
        <div class="meta">
          ${escapeHtml(String(g.year || "—"))} •
          ${escapeHtml(String(g.min_players || "?"))}–${escapeHtml(String(g.max_players || "?"))} players •
          ${escapeHtml(String(g.playing_time || "?"))} min •
          weight ${escapeHtml(String(g.weight?.toFixed ? g.weight.toFixed(2) : (g.weight ?? "—")))}
        </div>
        <div class="meta">
          Rating: ${escapeHtml(String(g.avg_rating?.toFixed ? g.avg_rating.toFixed(2) : (g.avg_rating ?? "—")))}
          (Bayes: ${escapeHtml(String(g.bayes_rating?.toFixed ? g.bayes_rating.toFixed(2) : (g.bayes_rating ?? "—")))}) •
          My: ${escapeHtml(String(g.my_rating ?? "—"))}
        </div>
        <div class="badges">
          ${g.mechanics.slice(0, 3).map(m =>
            `<button type="button" class="badge" data-type="mechanics" data-value="${escapeHtml(m)}"
              aria-label="Filter by mechanic: ${escapeHtml(m)}">${escapeHtml(m)}</button>`
          ).join("")}
        </div>
        ${playExtras(g)}
      </div>
    `;
    el.querySelectorAll(".badge").forEach(badge => {
      badge.addEventListener("click", () => filterByValue(badge.dataset.type, badge.dataset.value));
    });
    container.appendChild(el);
  }
}

// List rows show three badges; the rest are counted ("+7 more").
function moreCount(list) {
  const extra = (list?.length || 0) - 3;
  return extra > 0 ? ` <span class="more" title="${escapeHtml(list.slice(3).join(", "))}">+${extra} more</span>` : "";
}

const SORT_LABELS = { name:"Name", year:"Year", players:"Players", playing_time:"Time (min)",
  weight:"Weight", avg_rating:"Avg Rating", bayes_rating:"Bayes Rating", my_rating:"My Rating" };
const SORT_COLUMNS = Object.keys(SORT_LABELS);

// The "Sort by" control above the list: what to sort on, and which way.
function renderSortBar(container) {
  const bar = document.createElement("div");
  bar.className = "sort-bar";
  const asc = state.sortDirection === "asc";
  bar.innerHTML = `
    <label for="sort-by">Sort by</label>
    <select id="sort-by">
      ${SORT_COLUMNS.map(col =>
        `<option value="${col}"${state.sortColumn === col ? " selected" : ""}>${SORT_LABELS[col]}</option>`
      ).join("")}
    </select>
    <button type="button" id="sort-direction" class="ghost-btn-sm"
      aria-label="${asc ? "Ascending. Switch to descending" : "Descending. Switch to ascending"}">
      ${state.sortColumn === "name" ? (asc ? "↑ A to Z" : "↓ Z to A") : (asc ? "↑ Low to high" : "↓ High to low")}
    </button>
  `;
  bar.querySelector("#sort-by").addEventListener("change", e => {
    state.sortColumn = e.target.value;
    rerenderSorted("sort-by");
  });
  bar.querySelector("#sort-direction").addEventListener("click", () => {
    state.sortDirection = asc ? "desc" : "asc";
    rerenderSorted("sort-direction");
  });
  container.appendChild(bar);
}

function renderListView(games, container) {
  if (state.sortColumn) {
    // Games with no value for the chosen attribute go last, either way.
    games = [...games].sort((a, b) => {
      const aVal = getSortValue(a, state.sortColumn);
      const bVal = getSortValue(b, state.sortColumn);
      if (aVal == null || bVal == null) return (aVal == null) - (bVal == null);
      const cmp = typeof aVal === "string" ? aVal.localeCompare(bVal) : aVal - bVal;
      return state.sortDirection === "asc" ? cmp : -cmp;
    });
  }

  renderSortBar(container);

  const wrapper = document.createElement("div");
  wrapper.className = "table-scroll";

  const table = document.createElement("table");
  // On a phone the sorted column takes the place of Time when it is one the
  // narrow layout hides.
  const narrowCols = ["name", "players", "playing_time"];
  table.className = "list-table" + (state.sortColumn && !narrowCols.includes(state.sortColumn) ? " sorted-extra" : "");

  const thead = document.createElement("thead");
  thead.innerHTML = `
    <tr>
      <th>Image</th>
      ${SORT_COLUMNS
        .map(col => {
          const labels = SORT_LABELS;
          const ariaSort = state.sortColumn === col
            ? (state.sortDirection === "asc" ? "ascending" : "descending")
            : "none";
          return `<th class="sortable${state.sortColumn === col ? " sorted-col" : ""}" data-column="${col}" role="columnheader" aria-sort="${ariaSort}">
            ${labels[col]} <span class="sort-indicator" aria-hidden="true">${getSortIndicator(col)}</span>
          </th>`;
        }).join("")}
      <th>Mechanics</th>
      <th>Categories</th>
    </tr>
  `;
  thead.querySelectorAll(".sortable").forEach(th => {
    th.addEventListener("click", () => handleSort(th.dataset.column));
  });
  table.appendChild(thead);

  const tbody = document.createElement("tbody");
  for (const g of games) {
    const row = document.createElement("tr");
    row.innerHTML = `
      <td><img src="${escapeHtml(g.image || g.thumbnail || "")}" alt="${escapeHtml(g.name)} box art" class="list-thumbnail"></td>
      <td class="game-name">
        <a href="https://boardgamegeek.com/boardgame/${escapeHtml(String(g.id))}"
           target="_blank" rel="noopener noreferrer">${escapeHtml(g.name)}</a>
        ${playExtras(g)}
      </td>
      <td${sortedAttr("year")}>${escapeHtml(String(g.year || "—"))}</td>
      <td${sortedAttr("players")}>${escapeHtml(String(g.min_players || "?"))}–${escapeHtml(String(g.max_players || "?"))}</td>
      <td${sortedAttr("playing_time")}>${escapeHtml(String(g.playing_time || "?"))}</td>
      <td${sortedAttr("weight")}>${escapeHtml(String(g.weight?.toFixed ? g.weight.toFixed(2) : (g.weight ?? "—")))}</td>
      <td${sortedAttr("avg_rating")}>${escapeHtml(String(g.avg_rating?.toFixed ? g.avg_rating.toFixed(2) : (g.avg_rating ?? "—")))}</td>
      <td${sortedAttr("bayes_rating")}>${escapeHtml(String(g.bayes_rating?.toFixed ? g.bayes_rating.toFixed(2) : (g.bayes_rating ?? "—")))}</td>
      <td${sortedAttr("my_rating")}>${escapeHtml(String(g.my_rating ?? "—"))}</td>
      <td>${g.mechanics?.slice(0, 3).map(m =>
        `<button type="button" class="badge" data-type="mechanics" data-value="${escapeHtml(m)}"
          aria-label="Filter by mechanic: ${escapeHtml(m)}">${escapeHtml(m)}</button>`
      ).join(" ") || "—"}${moreCount(g.mechanics)}</td>
      <td>${g.categories?.slice(0, 3).map(c =>
        `<button type="button" class="badge" data-type="categories" data-value="${escapeHtml(c)}"
          aria-label="Filter by category: ${escapeHtml(c)}">${escapeHtml(c)}</button>`
      ).join(" ") || "—"}${moreCount(g.categories)}</td>
    `;
    row.querySelectorAll(".badge").forEach(badge => {
      badge.addEventListener("click", () => filterByValue(badge.dataset.type, badge.dataset.value));
    });
    tbody.appendChild(row);
  }
  table.appendChild(tbody);
  wrapper.appendChild(table);
  container.appendChild(wrapper);
}

// The value to sort on, or null when the game has none (0 means unknown).
function getSortValue(game, column) {
  const value = column === "players" ? game.min_players : game[column];
  return SORT_COLUMNS.includes(column) && value ? value : null;
}

// Marks the cells of the sorted column, so a phone can show a column it hides.
function sortedAttr(column) {
  return state.sortColumn === column ? ' class="sorted-col"' : "";
}

// Draws the list again after a sort change, keeping focus on the control used.
function rerenderSorted(focusId) {
  if (state.lastGames) {
    renderResults(state.lastGames, state.totalGames, state.lastGames.length);
  } else {
    applyFilters();
  }
  if (focusId) qs(focusId)?.focus({ preventScroll: true });
}

function getSortIndicator(column) {
  if (state.sortColumn !== column) return "⇅";
  return state.sortDirection === "asc" ? "↑" : "↓";
}

function handleSort(column) {
  if (state.sortColumn === column) {
    state.sortDirection = state.sortDirection === "asc" ? "desc" : "asc";
  } else {
    state.sortColumn = column;
    state.sortDirection = "asc";
  }
  rerenderSorted();
}

function filterByValue(type, value) {
  if (type === "mechanics") {
    if (state.selectedMechanics.has(value)) state.selectedMechanics.delete(value);
    else state.selectedMechanics.add(value);
    document.querySelectorAll(".tag").forEach(tag => {
      if (tag.querySelector("span")?.textContent === value)
        tag.classList.toggle("active", state.selectedMechanics.has(value));
    });
  } else if (type === "categories") {
    const sel = qs("categories");
    if (sel) Array.from(sel.options).forEach(o => { if (o.value === value) o.selected = true; });
  }
  updateSummary();
  applyFilters();
}

function toggleView() {
  state.viewMode = state.viewMode === "tile" ? "list" : "tile";
  const button = qs("view-toggle");
  if (state.viewMode === "list") {
    button.textContent = "Tile view";
    button.setAttribute("aria-label", "Switch to tile view");
    button.classList.add("active");
    // Apply default sort on first entry to list view
    if (state.sortColumn === null) {
      state.sortColumn = "avg_rating";
      state.sortDirection = "desc";
    }
  } else {
    button.textContent = "List view";
    button.setAttribute("aria-label", "Switch to list view");
    button.classList.remove("active");
  }
  // Use cached games if available; avoid redundant API call
  if (state.lastGames) {
    renderResults(state.lastGames, state.totalGames, state.lastGames.length);
  } else {
    applyFilters();
  }
}

function clearAll() {
  state.selectedMechanics.clear();
  document.querySelectorAll(".tag.active").forEach(t => t.classList.remove("active"));
  ["categories", "designers", "artists", "publishers"].forEach(id => {
    const el = qs(id);
    if (el) el.selectedIndex = -1;
  });
  ["year_min","year_max","players","time_max","weight_min","weight_max","rating_min"].forEach(id => {
    const el = qs(id);
    if (el) el.value = "";
  });
  const search = qs("search");
  if (search) search.value = "";
  updateSummary();
  applyFilters();
  // On a phone, focusing search would jump to the top and open the keyboard.
  if (search && !narrowScreen()) search.focus();
}

// ── Refresh ────────────────────────────────────────────────────────────────

const REFRESH_GROUP = 15; // games per details request; the server's limit
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Reads the collection again from BoardGameGeek: the server lists the games,
// fetches their details in groups, then swaps the new collection in.
async function doRefresh() {
  const Api = window.PlaysApi;
  const refreshBtn = qs("refresh");
  if (!Api || !refreshBtn || refreshBtn.disabled) return;
  const originalText = refreshBtn.textContent;
  refreshBtn.disabled = true;
  refreshBtn.innerHTML = '<span class="rolling-dice" aria-hidden="true">🎲</span> Refreshing…';

  document.querySelectorAll(".refresh-progress").forEach((el) => el.remove());
  const progressDiv = document.createElement("div");
  progressDiv.className = "refresh-progress";
  progressDiv.setAttribute("role", "status");
  progressDiv.innerHTML = `
    <div class="progress-bar"><div class="progress-fill indeterminate"></div></div>
    <div class="progress-text">Reading your collection from BoardGameGeek…</div>
  `;
  const toolbar = document.querySelector(".toolbar");
  if (toolbar) toolbar.after(progressDiv);
  const fill = progressDiv.querySelector(".progress-fill");
  const text = progressDiv.querySelector(".progress-text");

  const need = (res) => {
    if (res.ok) return res.data;
    throw new Error(res.status === 401 ? "Your sign-in has expired. Reload the page and sign in again." : res.error);
  };

  try {
    const ids = need(await Api.refreshStart()).ids;
    fill.classList.remove("indeterminate");

    let fetched = 0;
    const fetchGroup = async (group) => {
      const out = need(await Api.refreshDetails(group));
      fetched += out.done.length;
      fill.style.width = Math.round((fetched / ids.length) * 100) + "%";
      text.textContent = `Fetching game details: ${fetched} of ${ids.length}`;
      return out.failed;
    };

    let failed = [];
    for (let i = 0; i < ids.length; i += REFRESH_GROUP) {
      failed = failed.concat(await fetchGroup(ids.slice(i, i + REFRESH_GROUP)));
    }
    // BoardGameGeek sometimes drops a request; one more try usually gets it.
    if (failed.length) {
      await pause(2000);
      const again = failed;
      for (let i = 0; i < again.length; i += REFRESH_GROUP) await fetchGroup(again.slice(i, i + REFRESH_GROUP));
    }

    const result = need(await Api.refreshFinish());
    fill.style.width = "100%";

    // Compare with what this page was showing, which on the first refresh
    // is the collection the site was deployed with.
    const oldIds = new Set((state.allGames || []).map((g) => g.id));
    const newIds = new Set(ids);
    const added = ids.filter((id) => !oldIds.has(id)).length;
    const removed = [...oldIds].filter((id) => !newIds.has(id)).length;
    const changes = [];
    if (added) changes.push(`${added} added`);
    if (removed) changes.push(`${removed} removed`);
    let summary = `Refreshed: ${result.total} games` + (changes.length ? ` (${changes.join(", ")})` : ", nothing added or removed") + ".";
    if (result.incomplete) {
      summary += ` BoardGameGeek did not answer for ${result.incomplete} of them, so their details are as they were.`;
    }
    text.textContent = summary;

    // Show the new collection without a page reload.
    loadCollection._cache = null;
    state.allGames = null;
    state.lastGames = null;
    await loadFacets();
    await applyFilters();
    if (window.PlaysUI) window.PlaysUI.state.games = state.allGames || [];
    updateLastSynced();

    setTimeout(() => progressDiv.remove(), result.incomplete ? 12000 : 6000);
  } catch (err) {
    fill.classList.remove("indeterminate");
    fill.style.width = "100%";
    fill.style.background = "var(--accent-4)";
    text.textContent = `Refresh failed: ${err.message} Your collection is unchanged.`;
    setTimeout(() => progressDiv.remove(), 12000);
  } finally {
    refreshBtn.disabled = false;
    refreshBtn.textContent = originalText;
  }
}

function updateLastSynced() {
  const footer = document.querySelector("footer small");
  if (!footer) return;
  const date = loadCollection.refreshedAt ? new Date(loadCollection.refreshedAt) : null;
  if (!date || isNaN(date)) {
    footer.textContent = "Collection data from BoardGameGeek";
    return;
  }
  const secs = Math.max(0, Math.floor((Date.now() - date) / 1000));
  const count = (n, unit) => `${n} ${unit}${n === 1 ? "" : "s"} ago`;
  let rel;
  if (secs < 60) rel = "just now";
  else if (secs < 3600) rel = count(Math.floor(secs / 60), "minute");
  else if (secs < 86400) rel = count(Math.floor(secs / 3600), "hour");
  else rel = count(Math.floor(secs / 86400), "day");
  footer.textContent = `Refreshed from BoardGameGeek ${rel}`;
}

// ── Event binding ──────────────────────────────────────────────────────────

function bindFilterListeners() {
  const clearBtn = qs("clear");
  if (clearBtn) clearBtn.addEventListener("click", clearAll);

  ["categories","designers","artists","publishers"].forEach(id => {
    const el = qs(id);
    if (el) el.addEventListener("change", applyFilters);
  });

  ["year_min","year_max","rating_min"].forEach(id => {
    const el = qs(id);
    if (el) el.addEventListener("input", () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(applyFilters, 500);
    });
  });

  ["players","time_max","weight_min","weight_max"].forEach(id => {
    const el = qs(id);
    if (el) el.addEventListener("input", () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(applyFilters, 500);
    });
  });
}

window.addEventListener("DOMContentLoaded", async () => {
  updateLastSynced();

  qs("refresh").addEventListener("click", doRefresh);
  qs("view-toggle").addEventListener("click", toggleView);
  qs("filters-toggle")?.addEventListener("click", toggleFilters);
  qs("filter-bar-clear")?.addEventListener("click", clearAll);
  qs("play-picker").addEventListener("click", () => window.Showdown.open(state.allGames || []));

  // Debounced search (M5.3)
  qs("search").addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(applyFilters, 300);
  });
  qs("search").addEventListener("keydown", e => {
    if (e.key === "Enter") {
      clearTimeout(searchTimer);
      applyFilters();
    }
  });

  bindFilterListeners();

  // Show skeleton while loading
  const results = qs("results");
  results.innerHTML = Array(3).fill(`
    <div class="card skeleton">
      <div class="skeleton-img"></div>
      <div class="body">
        <div class="skeleton-line wide"></div>
        <div class="skeleton-line narrow"></div>
      </div>
    </div>
  `).join("");

  await loadFacets();
  updateLastSynced();
  await applyFilters();

  // The play log loads after the collection and never blocks it.
  if (window.PlaysUI) {
    window.PlaysUI.init({
      games: state.allGames || [],
      rerender: () => {
        if (state.lastGames) renderResults(state.lastGames, state.totalGames, state.lastGames.length);
      },
    }).then(() => {
      // Refreshing changes the collection for everyone, so it needs sign-in.
      qs("refresh").hidden = !window.PlaysUI.state.email;
    });
  }
});
