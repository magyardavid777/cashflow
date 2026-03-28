/* ═══════════════════════════════════════════════════════════════
   Cash·Flow Dashboard — main.js
   Teljes alkalmazás logika, Chart.js integráció
═══════════════════════════════════════════════════════════════ */

'use strict';

// ── Chart.js globális alapértékek ──────────────────────────────
Chart.defaults.color = '#64748b';
Chart.defaults.borderColor = 'rgba(70,165,253,0.08)';
Chart.defaults.font.family = 'system-ui, sans-serif';
Chart.defaults.plugins.legend.labels.usePointStyle = true;

// ── Globális state ─────────────────────────────────────────────
const state = {
  allData:        [],       // nyers tranzakciók (meta + tranzakciok)
  meta:           {},       // meta adatok
  filtered:       [],       // szűrt tranzakciók
  currentView:    'dashboard',
  dateFrom:       null,
  dateTo:         null,
  searchQuery:    '',
  typeFilter:     'all',
  categoryFilter: 'all',
  sortCol:        'datum',
  sortDir:        'desc',
  currentPage:    1,
  itemsPerPage:   20,
  charts:         {},       // Chart.js instance-ok
  csvParsed:      []        // importált CSV sorok
};

// ── Szín paletta ───────────────────────────────────────────────
const PALETTE = [
  '#46a5fd','#22c55e','#f59e0b','#ef4444',
  '#8b5cf6','#06b6d4','#f97316','#84cc16'
];

/* ═══════════════════════════════════════════════════════════════
   SEGÉDFÜGGVÉNYEK
═══════════════════════════════════════════════════════════════ */

/** "1 250 000 Ft" formázás */
function formatFt(n) {
  const abs = Math.abs(Math.round(n));
  const formatted = abs.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0');
  return formatted + '\u00a0Ft';
}

/** Előjeles formázás: "+250 000 Ft" vagy "−4 500 Ft" */
function formatFtSigned(n) {
  const sign = n >= 0 ? '+' : '−';
  return sign + formatFt(Math.abs(n));
}

/** "2025. jan. 5." formázás */
function formatDate(str) {
  if (!str) return '';
  const d = new Date(str + 'T00:00:00');
  return d.toLocaleDateString('hu-HU', { year: 'numeric', month: 'short', day: 'numeric' });
}

/** "2025-01" kulcs kiszámítása dátumból */
function monthKey(str) {
  return str.substring(0, 7);
}

/** Havi összesítő: [{month, bevetel, kiadas, netto}] */
function getMonthlyData(transactions) {
  const map = {};
  for (const t of transactions) {
    const mk = monthKey(t.datum);
    if (!map[mk]) map[mk] = { month: mk, bevetel: 0, kiadas: 0 };
    if (t.tipus === 'bevétel') map[mk].bevetel += Math.abs(t.osszeg);
    else map[mk].kiadas += Math.abs(t.osszeg);
  }
  return Object.values(map)
    .sort((a, b) => a.month.localeCompare(b.month))
    .map(m => ({ ...m, netto: m.bevetel - m.kiadas }));
}

/** Hónap label: "2025-01" → "jan '25" */
function monthLabel(mk) {
  const [y, m] = mk.split('-');
  const d = new Date(+y, +m - 1, 1);
  return d.toLocaleDateString('hu-HU', { month: 'short' }).replace('.','') + " '" + y.slice(2);
}

/** Trend számítás: százalékos változás */
function getTrend(current, prev) {
  if (prev === 0) return null;
  return ((current - prev) / Math.abs(prev)) * 100;
}

/** Előző időszak adatainak kiszámítása (ugyanolyan hosszú ablak) */
function getPreviousPeriodData() {
  if (!state.dateFrom || !state.dateTo) return state.allData;
  const from = new Date(state.dateFrom);
  const to   = new Date(state.dateTo);
  const diff  = to - from;
  const prevTo   = new Date(from - 1);
  const prevFrom = new Date(prevTo - diff);
  const pf = prevFrom.toISOString().slice(0, 10);
  const pt = prevTo.toISOString().slice(0, 10);
  return state.allData.filter(t => t.datum >= pf && t.datum <= pt);
}

/** Összesítés */
function summarize(transactions) {
  let bevetel = 0, kiadas = 0;
  for (const t of transactions) {
    if (t.tipus === 'bevétel') bevetel += Math.abs(t.osszeg);
    else kiadas += Math.abs(t.osszeg);
  }
  return { bevetel, kiadas, netto: bevetel - kiadas, db: transactions.length };
}

/* ═══════════════════════════════════════════════════════════════
   ADATBETÖLTÉS
═══════════════════════════════════════════════════════════════ */

async function loadData() {
  try {
    // Előbb localStorage-ből
    const stored = localStorage.getItem('cashflow_data');
    let json;
    if (stored) {
      json = JSON.parse(stored);
    } else {
      const resp = await fetch('./data/data.json');
      if (!resp.ok) throw new Error('Nem sikerült betölteni a data.json fájlt.');
      json = await resp.json();
    }
    state.meta    = json.meta || {};
    state.allData = json.tranzakciok || [];

    // Utolsó frissítés megjelenítése
    const lastDate = state.allData
      .map(t => t.datum)
      .sort()
      .pop();
    const el = document.getElementById('last-updated');
    if (el) el.textContent = 'Utolsó frissítés: ' + formatDate(lastDate || '');

    // Alapértelmezett szűrő: ez az év
    setQuickFilter('year');

    // Kategória dropdown feltöltése
    populateCategoryFilter();

  } catch (err) {
    console.error('Adatbetöltési hiba:', err);
    alert('Hiba: ' + err.message + '\n\nEgyéni dátumszűrővel a demo adatok jelennek meg.');
  }
}

/* ═══════════════════════════════════════════════════════════════
   SZŰRŐK
═══════════════════════════════════════════════════════════════ */

function applyFilters() {
  let data = [...state.allData];

  // Dátum szűrő
  if (state.dateFrom) data = data.filter(t => t.datum >= state.dateFrom);
  if (state.dateTo)   data = data.filter(t => t.datum <= state.dateTo);

  // Keresés
  if (state.searchQuery) {
    const q = state.searchQuery.toLowerCase();
    data = data.filter(t =>
      t.leiras.toLowerCase().includes(q) ||
      t.kategoria.toLowerCase().includes(q)
    );
  }

  // Típus szűrő
  if (state.typeFilter !== 'all') {
    data = data.filter(t => t.tipus === state.typeFilter);
  }

  // Kategória szűrő
  if (state.categoryFilter !== 'all') {
    data = data.filter(t => t.kategoria === state.categoryFilter);
  }

  // Rendezés
  data.sort((a, b) => {
    let va = a[state.sortCol];
    let vb = b[state.sortCol];
    if (state.sortCol === 'osszeg') {
      va = parseFloat(va); vb = parseFloat(vb);
    }
    if (va < vb) return state.sortDir === 'asc' ? -1 : 1;
    if (va > vb) return state.sortDir === 'asc' ? 1 : -1;
    return 0;
  });

  state.filtered = data;
  state.currentPage = 1;
}

function populateCategoryFilter() {
  const cats = [...new Set(state.allData.map(t => t.kategoria))].sort();
  const sel = document.getElementById('cat-filter');
  // Megtartjuk az első opciót
  while (sel.options.length > 1) sel.remove(1);
  cats.forEach(c => {
    const opt = document.createElement('option');
    opt.value = c;
    opt.textContent = c;
    sel.appendChild(opt);
  });
}

/* ═══════════════════════════════════════════════════════════════
   QUICK FILTER
═══════════════════════════════════════════════════════════════ */

function setQuickFilter(type) {
  const now = new Date();
  let from, to;

  if (type === 'month') {
    from = new Date(now.getFullYear(), now.getMonth(), 1);
    to   = new Date(now.getFullYear(), now.getMonth() + 1, 0);
  } else if (type === 'prev-month') {
    from = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    to   = new Date(now.getFullYear(), now.getMonth(), 0);
  } else if (type === 'year') {
    from = new Date(now.getFullYear(), 0, 1);
    to   = new Date(now.getFullYear(), 11, 31);
  } else {
    from = null; to = null;
  }

  state.dateFrom = from ? from.toISOString().slice(0, 10) : null;
  state.dateTo   = to   ? to.toISOString().slice(0, 10)   : null;

  // Input mezők szinkronizálása
  const dfEl = document.getElementById('date-from');
  const dtEl = document.getElementById('date-to');
  if (dfEl) dfEl.value = state.dateFrom || '';
  if (dtEl) dtEl.value = state.dateTo   || '';

  applyFilters();
  renderAll();
}

/* ═══════════════════════════════════════════════════════════════
   RENDER — FŐ FÜGGVÉNY
═══════════════════════════════════════════════════════════════ */

function renderAll() {
  renderStatCards();
  if (state.currentView === 'dashboard') {
    renderCharts();
  }
  if (state.currentView === 'tranzakciok') {
    renderTable();
  }
  if (state.currentView === 'kategoriak') {
    renderCategories();
  }
}

/* ═══════════════════════════════════════════════════════════════
   STAT KÁRTYÁK
═══════════════════════════════════════════════════════════════ */

function renderStatCards() {
  const curr = summarize(state.filtered);
  const prev = summarize(getPreviousPeriodData());

  // Bevétel
  document.getElementById('val-bevetel').textContent = formatFt(curr.bevetel);
  renderTrend('trend-bevetel', getTrend(curr.bevetel, prev.bevetel));

  // Kiadás
  document.getElementById('val-kiadas').textContent = '−\u00a0' + formatFt(curr.kiadas);
  renderTrend('trend-kiadas', getTrend(curr.kiadas, prev.kiadas), true);

  // Nettó
  const nettoEl = document.getElementById('val-netto');
  nettoEl.textContent = (curr.netto >= 0 ? '+\u00a0' : '−\u00a0') + formatFt(Math.abs(curr.netto));
  nettoEl.className = 'stat-value ' + (curr.netto >= 0 ? 'blue' : 'danger');
  renderTrend('trend-netto', getTrend(curr.netto, prev.netto));

  // Tranzakciók száma
  document.getElementById('val-tranz').textContent = curr.db + ' db';
  renderTrend('trend-tranz', getTrend(curr.db, prev.db));
}

function renderTrend(elId, pct, invertColors) {
  const el = document.getElementById(elId);
  if (!el) return;
  if (pct === null) {
    el.innerHTML = '<span style="color:var(--muted)">Nincs előző adat</span>';
    return;
  }
  const up = pct >= 0;
  const cls = invertColors ? (up ? 'trend-down' : 'trend-up') : (up ? 'trend-up' : 'trend-down');
  const arrow = up
    ? '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="18 15 12 9 6 15"/></svg>'
    : '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="6 9 12 15 18 9"/></svg>';
  el.innerHTML = `<span class="${cls}">${arrow} ${Math.abs(pct).toFixed(1)}%</span><span style="color:var(--muted);margin-left:4px">előző időszakhoz</span>`;
}

/* ═══════════════════════════════════════════════════════════════
   GRAFIKONOK
═══════════════════════════════════════════════════════════════ */

function destroyChart(key) {
  if (state.charts[key]) {
    state.charts[key].destroy();
    delete state.charts[key];
  }
}

const TOOLTIP_DEFAULTS = {
  backgroundColor: '#0d1628',
  borderColor: 'rgba(70,165,253,0.3)',
  borderWidth: 1,
  padding: 10,
  titleFont: { size: 13, weight: '600' },
  bodyFont: { size: 12 }
};

function renderCharts() {
  renderBarChart();
  renderLineChart();
  renderNetChart();
  renderDonutChart();
}

/* 1. Bevétel vs Kiadás — havi grouped bar */
function renderBarChart() {
  destroyChart('bar');
  const monthly = getMonthlyData(state.filtered);
  const labels  = monthly.map(m => monthLabel(m.month));
  const bevData = monthly.map(m => m.bevetel);
  const kiadData= monthly.map(m => m.kiadas);

  const ctx = document.getElementById('chart-bar');
  if (!ctx) return;

  state.charts.bar = new Chart(ctx, {
    type: 'bar',
    data: {
      labels,
      datasets: [
        {
          label: 'Bevétel',
          data: bevData,
          backgroundColor: 'rgba(70,165,253,0.75)',
          borderColor: '#46a5fd',
          borderWidth: 1,
          borderRadius: 4,
          borderSkipped: false
        },
        {
          label: 'Kiadás',
          data: kiadData,
          backgroundColor: 'rgba(239,68,68,0.7)',
          borderColor: '#ef4444',
          borderWidth: 1,
          borderRadius: 4,
          borderSkipped: false
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        tooltip: {
          ...TOOLTIP_DEFAULTS,
          callbacks: {
            label: ctx => ctx.dataset.label + ': ' + formatFt(ctx.parsed.y)
          }
        },
        legend: { position: 'top' }
      },
      scales: {
        x: { grid: { display: false } },
        y: {
          ticks: { callback: v => formatFt(v) },
          beginAtZero: true
        }
      }
    }
  });
}

/* 2. Egyenleg trend — line chart */
function renderLineChart() {
  destroyChart('line');

  // Napi kumulált egyenleg
  const kezdo = state.meta.kezdo_egyenleg || 0;
  const sorted = [...state.allData].sort((a, b) => a.datum.localeCompare(b.datum));

  // Havi gördülő egyenleg a szűrt időszakra
  const monthly = getMonthlyData(state.filtered);

  // Kumulált összeg: kezdő + összes tranzakció az időszak végéig
  let cum = kezdo;
  // Összes tranzakció az időszak előtt
  const allSorted = [...state.allData].sort((a, b) => a.datum.localeCompare(b.datum));
  if (state.dateFrom) {
    for (const t of allSorted) {
      if (t.datum < state.dateFrom) cum += t.tipus === 'bevétel' ? Math.abs(t.osszeg) : -Math.abs(t.osszeg);
    }
  } else {
    // Ha nincs dateFrom, kezdő egyenleg
    cum = kezdo;
  }

  const labels = [];
  const data   = [];

  for (const m of monthly) {
    cum += m.bevetel - m.kiadas;
    labels.push(monthLabel(m.month));
    data.push(cum);
  }

  const ctx = document.getElementById('chart-line');
  if (!ctx) return;

  state.charts.line = new Chart(ctx, {
    type: 'line',
    data: {
      labels,
      datasets: [{
        label: 'Egyenleg',
        data,
        borderColor: '#46a5fd',
        borderWidth: 2,
        backgroundColor: 'rgba(70,165,253,0.08)',
        fill: true,
        tension: 0.4,
        pointBackgroundColor: '#46a5fd',
        pointRadius: 3,
        pointHoverRadius: 5
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        tooltip: {
          ...TOOLTIP_DEFAULTS,
          callbacks: {
            label: ctx => 'Egyenleg: ' + formatFt(ctx.parsed.y)
          }
        },
        legend: { display: false }
      },
      scales: {
        x: { grid: { display: false } },
        y: { ticks: { callback: v => formatFt(v) } }
      }
    }
  });
}

/* 3. Donut — kiadások kategóriánként */
function renderDonutChart() {
  destroyChart('donut');

  const kiadasok = state.filtered.filter(t => t.tipus === 'kiadás');
  const catMap = {};
  for (const t of kiadasok) {
    if (!catMap[t.kategoria]) catMap[t.kategoria] = 0;
    catMap[t.kategoria] += Math.abs(t.osszeg);
  }
  const entries = Object.entries(catMap).sort((a, b) => b[1] - a[1]);
  const labels  = entries.map(e => e[0]);
  const data    = entries.map(e => e[1]);
  const total   = data.reduce((s, v) => s + v, 0);
  const colors  = entries.map((_, i) => PALETTE[i % PALETTE.length]);

  // Donut center sum
  const sumEl = document.getElementById('donut-sum');
  if (sumEl) sumEl.textContent = '−\u00a0' + formatFt(total);

  // Legend
  const legendEl = document.getElementById('donut-legend');
  if (legendEl) {
    legendEl.innerHTML = entries.map((e, i) =>
      `<div class="legend-item">
        <div class="legend-dot" style="background:${colors[i]}"></div>
        <span class="legend-name">${e[0]}</span>
        <span class="legend-val">${formatFt(e[1])}</span>
      </div>`
    ).join('');
  }

  const ctx = document.getElementById('chart-donut');
  if (!ctx) return;

  state.charts.donut = new Chart(ctx, {
    type: 'doughnut',
    data: {
      labels,
      datasets: [{
        data,
        backgroundColor: colors,
        borderColor: 'rgba(8,13,26,0.6)',
        borderWidth: 2,
        hoverOffset: 6
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: '68%',
      plugins: {
        tooltip: {
          ...TOOLTIP_DEFAULTS,
          callbacks: {
            label: ctx => {
              const val = ctx.parsed;
              const pct = total > 0 ? ((val / total) * 100).toFixed(1) : 0;
              return ' ' + formatFt(val) + '  (' + pct + '%)';
            }
          }
        },
        legend: { display: false }
      }
    }
  });
}

/* 4. Havi nettó — bar (pozitív/negatív) */
function renderNetChart() {
  destroyChart('net');
  const monthly = getMonthlyData(state.filtered);
  const labels  = monthly.map(m => monthLabel(m.month));
  const data    = monthly.map(m => m.netto);
  const colors  = data.map(v => v >= 0 ? 'rgba(34,197,94,0.75)' : 'rgba(239,68,68,0.75)');
  const borders = data.map(v => v >= 0 ? '#22c55e' : '#ef4444');

  const ctx = document.getElementById('chart-net');
  if (!ctx) return;

  state.charts.net = new Chart(ctx, {
    type: 'bar',
    data: {
      labels,
      datasets: [{
        label: 'Havi nettó',
        data,
        backgroundColor: colors,
        borderColor: borders,
        borderWidth: 1,
        borderRadius: 4,
        borderSkipped: false
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        tooltip: {
          ...TOOLTIP_DEFAULTS,
          callbacks: {
            label: ctx => 'Nettó: ' + formatFtSigned(ctx.parsed.y)
          }
        },
        legend: { display: false }
      },
      scales: {
        x: { grid: { display: false } },
        y: {
          ticks: { callback: v => formatFt(v) },
          grid: { color: 'rgba(70,165,253,0.08)' }
        }
      }
    }
  });
}

/* ═══════════════════════════════════════════════════════════════
   TÁBLÁZAT
═══════════════════════════════════════════════════════════════ */

function renderTable() {
  const tbody = document.getElementById('tranz-tbody');
  if (!tbody) return;

  const total = state.filtered.length;
  const start = (state.currentPage - 1) * state.itemsPerPage;
  const end   = Math.min(start + state.itemsPerPage, total);
  const page  = state.filtered.slice(start, end);

  tbody.innerHTML = page.map(t => {
    const displayAmt = t.tipus === 'kiadás' ? -Math.abs(t.osszeg) : Math.abs(t.osszeg);
    const amtClass = displayAmt >= 0 ? 'amount-pos' : 'amount-neg';
    const amtText  = formatFtSigned(displayAmt);
    const badgeCls = t.tipus === 'bevétel' ? 'badge-bev' : 'badge-kiad';
    const badgeTxt = t.tipus === 'bevétel' ? 'Bevétel' : 'Kiadás';
    return `<tr>
      <td>${formatDate(t.datum)}</td>
      <td>${escHtml(t.leiras)}</td>
      <td><span class="badge badge-cat">${escHtml(t.kategoria)}</span></td>
      <td class="${amtClass}">${amtText}</td>
      <td><span class="badge ${badgeCls}">${badgeTxt}</span></td>
    </tr>`;
  }).join('');

  // Lapozás info
  const infoEl = document.getElementById('page-info');
  if (infoEl) {
    infoEl.textContent = total > 0
      ? `${start + 1}–${end} / ${total} tranzakció`
      : '0 tranzakció';
  }

  const prevBtn = document.getElementById('prev-page');
  const nextBtn = document.getElementById('next-page');
  if (prevBtn) prevBtn.disabled = state.currentPage <= 1;
  if (nextBtn) nextBtn.disabled = end >= total;

  // Rendezés jelzők
  document.querySelectorAll('.sortable').forEach(th => {
    th.classList.remove('sort-asc', 'sort-desc');
    if (th.dataset.col === state.sortCol) {
      th.classList.add(state.sortDir === 'asc' ? 'sort-asc' : 'sort-desc');
    }
  });
}

function escHtml(str) {
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/* ═══════════════════════════════════════════════════════════════
   KATEGÓRIÁK NÉZET
═══════════════════════════════════════════════════════════════ */

function renderCategories() {
  const grid = document.getElementById('cat-grid');
  if (!grid) return;

  const catMap = {};
  for (const t of state.filtered) {
    const k = t.kategoria;
    if (!catMap[k]) catMap[k] = { osszeg: 0, db: 0, tipus: t.tipus };
    const signed = t.tipus === 'bevétel' ? Math.abs(t.osszeg) : -Math.abs(t.osszeg);
    catMap[k].osszeg += signed;
    catMap[k].db++;
  }

  const entries = Object.entries(catMap).sort((a, b) => Math.abs(b[1].osszeg) - Math.abs(a[1].osszeg));
  const maxAbs  = entries.reduce((m, e) => Math.max(m, Math.abs(e[1].osszeg)), 0);

  grid.innerHTML = entries.map(([name, val], i) => {
    const pct   = maxAbs > 0 ? (Math.abs(val.osszeg) / maxAbs * 100).toFixed(1) : 0;
    const color = PALETTE[i % PALETTE.length];
    const cls   = val.osszeg >= 0 ? 'success' : 'danger';
    return `<div class="cat-card">
      <div class="cat-card-header">
        <span class="cat-name">${escHtml(name)}</span>
        <span class="cat-count">${val.db} tranzakció</span>
      </div>
      <div class="cat-amount" style="color:var(--${cls})">${formatFtSigned(val.osszeg)}</div>
      <div class="cat-bar-bg">
        <div class="cat-bar-fill" style="width:${pct}%;background:${color}"></div>
      </div>
    </div>`;
  }).join('');
}

/* ═══════════════════════════════════════════════════════════════
   NAVIGÁCIÓ
═══════════════════════════════════════════════════════════════ */

const VIEW_TITLES = {
  dashboard:   'Dashboard',
  tranzakciok: 'Tranzakciók',
  kategoriak:  'Kategóriák',
  import:      'Importálás'
};

function navigateTo(view) {
  state.currentView = view;

  // Aktív nézet megjelenítése
  document.querySelectorAll('.view').forEach(el => el.classList.remove('active'));
  const target = document.getElementById('view-' + view);
  if (target) target.classList.add('active');

  // Cím frissítése
  const titleEl = document.getElementById('view-title');
  if (titleEl) titleEl.textContent = VIEW_TITLES[view] || view;

  // Nav aktív állapot
  document.querySelectorAll('.nav-item, .tab-item').forEach(el => {
    el.classList.toggle('active', el.dataset.view === view);
  });

  // Tartalom renderelése
  if (view === 'dashboard') {
    setTimeout(renderCharts, 50);
  } else if (view === 'tranzakciok') {
    renderTable();
  } else if (view === 'kategoriak') {
    renderCategories();
  }
}

/* ═══════════════════════════════════════════════════════════════
   CSV EXPORT
═══════════════════════════════════════════════════════════════ */

function exportCSV() {
  const rows = state.filtered;
  if (!rows.length) { alert('Nincs exportálható adat.'); return; }

  const header = 'Dátum,Leírás,Kategória,Összeg,Típus\n';
  const body = rows.map(t =>
    `${t.datum},"${t.leiras.replace(/"/g, '""')}","${t.kategoria}",${t.osszeg},"${t.tipus}"`
  ).join('\n');

  const bom     = '\uFEFF';
  const content = bom + header + body;
  const blob    = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const url     = URL.createObjectURL(blob);
  const a       = document.createElement('a');
  const from    = state.dateFrom || 'all';
  const to      = state.dateTo   || 'now';
  a.href        = url;
  a.download    = `cashflow_${from}_${to}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/* ═══════════════════════════════════════════════════════════════
   TÉMA TOGGLE
═══════════════════════════════════════════════════════════════ */

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem('cashflow_theme', theme);
  const sunIcon  = document.getElementById('icon-sun');
  const moonIcon = document.getElementById('icon-moon');
  if (sunIcon && moonIcon) {
    sunIcon.style.display  = theme === 'dark' ? 'none' : 'block';
    moonIcon.style.display = theme === 'dark' ? 'block' : 'none';
  }
}

function toggleTheme() {
  const current = document.documentElement.getAttribute('data-theme') || 'dark';
  applyTheme(current === 'dark' ? 'light' : 'dark');
}

/* ═══════════════════════════════════════════════════════════════
   CSV IMPORT
═══════════════════════════════════════════════════════════════ */

function parseCSV(text) {
  const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n').filter(l => l.trim());
  if (!lines.length) throw new Error('Üres fájl.');

  // BOM eltávolítása
  const headerLine = lines[0].replace(/^\uFEFF/, '');
  const headers = headerLine.split(',').map(h => h.trim().toLowerCase().replace(/"/g, ''));

  const required = ['datum', 'leiras', 'kategoria', 'osszeg', 'tipus'];
  for (const req of required) {
    if (!headers.includes(req)) {
      throw new Error(`Hiányzó oszlop: "${req}". Elvárt fejléc: datum,leiras,kategoria,osszeg,tipus`);
    }
  }

  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const vals = parseCSVLine(lines[i]);
    const row  = {};
    headers.forEach((h, idx) => { row[h] = (vals[idx] || '').trim(); });
    if (row.datum) rows.push(row);
  }
  return rows;
}

function parseCSVLine(line) {
  const result = [];
  let current  = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') { current += '"'; i++; }
      else inQuotes = !inQuotes;
    } else if (ch === ',' && !inQuotes) {
      result.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current);
  return result;
}

function showImportPreview(rows) {
  state.csvParsed = rows;
  const preview = document.getElementById('import-preview');
  const thead   = document.getElementById('preview-thead');
  const tbody   = document.getElementById('preview-tbody');
  if (!preview || !thead || !tbody) return;

  const cols = ['datum', 'leiras', 'kategoria', 'osszeg', 'tipus'];
  thead.innerHTML = '<tr>' + cols.map(c => `<th>${c}</th>`).join('') + '</tr>';

  const previewRows = rows.slice(0, 10);
  tbody.innerHTML = previewRows.map(row =>
    '<tr>' + cols.map(c => `<td>${escHtml(String(row[c] || ''))}</td>`).join('') + '</tr>'
  ).join('');

  preview.style.display = 'block';
}

function handleCSVFile(file) {
  const errorEl   = document.getElementById('import-error');
  const previewEl = document.getElementById('import-preview');

  if (errorEl)   errorEl.style.display = 'none';
  if (previewEl) previewEl.style.display = 'none';

  if (!file || !file.name.endsWith('.csv')) {
    if (errorEl) { errorEl.textContent = 'Csak .csv fájl fogadható el.'; errorEl.style.display = 'block'; }
    return;
  }

  const reader = new FileReader();
  reader.onload = e => {
    try {
      const rows = parseCSV(e.target.result);
      showImportPreview(rows);
    } catch (err) {
      if (errorEl) { errorEl.textContent = err.message; errorEl.style.display = 'block'; }
    }
  };
  reader.readAsText(file, 'UTF-8');
}

function importConfirm() {
  if (!state.csvParsed.length) return;

  const tranzakciok = state.csvParsed.map(row => ({
    datum:     row.datum,
    leiras:    row.leiras,
    kategoria: row.kategoria,
    osszeg:    parseFloat(row.osszeg) || 0,
    tipus:     row.tipus
  }));

  const json = {
    meta: state.meta.nev ? state.meta : { nev: 'Importált', valuta: 'Ft', kezdo_egyenleg: 0 },
    tranzakciok
  };

  localStorage.setItem('cashflow_data', JSON.stringify(json));
  alert(`Sikeres importálás! ${tranzakciok.length} tranzakció betöltve.\nAz adatok visszaállításához töröld a localStorage bejegyzést.`);

  // Újratöltés
  state.csvParsed = [];
  document.getElementById('import-preview').style.display = 'none';
  loadData().then(() => navigateTo('dashboard'));
}

/* ═══════════════════════════════════════════════════════════════
   ESEMÉNYKEZELŐK
═══════════════════════════════════════════════════════════════ */

function bindEvents() {
  // Navigáció — sidebar
  document.querySelectorAll('.nav-item, .tab-item').forEach(el => {
    el.addEventListener('click', e => {
      e.preventDefault();
      navigateTo(el.dataset.view);
    });
  });

  // Quick filter pillek
  document.querySelectorAll('.pill[data-quick]').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.pill[data-quick]').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      setQuickFilter(btn.dataset.quick);
    });
  });

  // Egyéni dátum range
  document.getElementById('date-from').addEventListener('change', e => {
    state.dateFrom = e.target.value || null;
    clearActivePill();
    applyFilters();
    renderAll();
  });
  document.getElementById('date-to').addEventListener('change', e => {
    state.dateTo = e.target.value || null;
    clearActivePill();
    applyFilters();
    renderAll();
  });

  // Export CSV
  document.getElementById('export-btn').addEventListener('click', exportCSV);

  // Téma toggle
  document.getElementById('theme-btn').addEventListener('click', toggleTheme);

  // Keresés
  document.getElementById('search-input').addEventListener('input', e => {
    state.searchQuery = e.target.value;
    applyFilters();
    renderTable();
  });

  // Típus szűrő
  document.getElementById('type-filter').addEventListener('change', e => {
    state.typeFilter = e.target.value;
    applyFilters();
    renderTable();
  });

  // Kategória szűrő
  document.getElementById('cat-filter').addEventListener('change', e => {
    state.categoryFilter = e.target.value;
    applyFilters();
    renderTable();
  });

  // Rendezés
  document.querySelectorAll('.sortable').forEach(th => {
    th.addEventListener('click', () => {
      const col = th.dataset.col;
      if (state.sortCol === col) {
        state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc';
      } else {
        state.sortCol = col;
        state.sortDir = 'asc';
      }
      applyFilters();
      renderTable();
    });
  });

  // Lapozás
  document.getElementById('prev-page').addEventListener('click', () => {
    if (state.currentPage > 1) { state.currentPage--; renderTable(); }
  });
  document.getElementById('next-page').addEventListener('click', () => {
    const maxPage = Math.ceil(state.filtered.length / state.itemsPerPage);
    if (state.currentPage < maxPage) { state.currentPage++; renderTable(); }
  });

  // Import — drop zone
  const dropZone   = document.getElementById('drop-zone');
  const fileInput  = document.getElementById('csv-file-input');

  dropZone.addEventListener('dragover', e => {
    e.preventDefault();
    dropZone.classList.add('dragover');
  });
  dropZone.addEventListener('dragleave', () => dropZone.classList.remove('dragover'));
  dropZone.addEventListener('drop', e => {
    e.preventDefault();
    dropZone.classList.remove('dragover');
    const file = e.dataTransfer.files[0];
    handleCSVFile(file);
  });
  fileInput.addEventListener('change', e => {
    handleCSVFile(e.target.files[0]);
    e.target.value = '';
  });

  // Import confirm / cancel
  document.getElementById('import-confirm-btn').addEventListener('click', importConfirm);
  document.getElementById('import-cancel-btn').addEventListener('click', () => {
    state.csvParsed = [];
    document.getElementById('import-preview').style.display = 'none';
    const errEl = document.getElementById('import-error');
    if (errEl) errEl.style.display = 'none';
  });
}

function clearActivePill() {
  document.querySelectorAll('.pill[data-quick]').forEach(b => b.classList.remove('active'));
}

/* ═══════════════════════════════════════════════════════════════
   INIT
═══════════════════════════════════════════════════════════════ */

async function init() {
  // Téma visszaállítása
  const savedTheme = localStorage.getItem('cashflow_theme') || 'dark';
  applyTheme(savedTheme);

  // Eseménykezelők kötése
  bindEvents();

  // Adatbetöltés
  await loadData();
}

document.addEventListener('DOMContentLoaded', init);
