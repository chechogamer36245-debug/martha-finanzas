(() => {
  const b64ToBytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

  async function decryptPayload(enc, pin) {
    const salt = b64ToBytes(enc.salt);
    const iv = b64ToBytes(enc.iv);
    const mac = b64ToBytes(enc.mac);
    const ct = b64ToBytes(enc.ct);

    const baseKey = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(pin),
      "PBKDF2",
      false,
      ["deriveBits"]
    );
    const keyBits = await crypto.subtle.deriveBits(
      { name: "PBKDF2", salt, iterations: enc.iter || 100000, hash: "SHA-256" },
      baseKey,
      256
    );

    const hmacKey = await crypto.subtle.importKey(
      "raw",
      keyBits,
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"]
    );
    const ivAndCt = new Uint8Array(iv.length + ct.length);
    ivAndCt.set(iv, 0);
    ivAndCt.set(ct, iv.length);

    const valid = await crypto.subtle.verify("HMAC", hmacKey, mac, ivAndCt);
    if (!valid) throw new Error("PIN_INVALID");

    const aesKey = await crypto.subtle.importKey("raw", keyBits, "AES-CBC", false, ["decrypt"]);
    const plainBuf = await crypto.subtle.decrypt({ name: "AES-CBC", iv }, aesKey, ct);
    return JSON.parse(new TextDecoder().decode(plainBuf));
  }

  let enteredPin = "";
  let busy = false;
  const pinOverlay = document.getElementById("pinOverlay");
  const pinCard = document.getElementById("pinCard");
  const pinDots = document.querySelectorAll("#pinDots span");
  const pinError = document.getElementById("pinError");
  const pinPad = document.getElementById("pinPad");
  const appShell = document.getElementById("appShell");

  const paintDots = () =>
    pinDots.forEach((d, idx) => d.classList.toggle("filled", idx < enteredPin.length));

  async function tryUnlock(pin) {
    if (busy) return;
    busy = true;
    pinError.textContent = "Verificando";
    try {
      const data = await decryptPayload(window.DATOS_MARTHA_CIFRADOS, pin);
      sessionStorage.setItem("mf_pin_ok", pin);
      pinOverlay.classList.add("hidden");
      appShell.classList.remove("hidden");
      initDashboard(data);
    } catch {
      pinError.textContent = "PIN incorrecto";
      pinCard.classList.remove("shake");
      void pinCard.offsetWidth;
      pinCard.classList.add("shake");
      enteredPin = "";
      paintDots();
    } finally {
      busy = false;
    }
  }

  function handleKey(k) {
    if (busy) return;
    pinError.textContent = "";
    if (k === "clear") { enteredPin = ""; paintDots(); return; }
    if (k === "back") { enteredPin = enteredPin.slice(0, -1); paintDots(); return; }
    if (/^\d$/.test(k) && enteredPin.length < 4) {
      enteredPin += k;
      paintDots();
      if (enteredPin.length === 4) tryUnlock(enteredPin);
    }
  }

  pinPad.addEventListener("click", (e) => {
    const btn = e.target.closest("button");
    if (btn && btn.dataset.k) handleKey(btn.dataset.k);
  });

  window.addEventListener("keydown", (e) => {
    if (pinOverlay.classList.contains("hidden")) return;
    if (/^\d$/.test(e.key)) handleKey(e.key);
    else if (e.key === "Backspace") handleKey("back");
    else if (e.key === "Escape") handleKey("clear");
  });

  const savedPin = sessionStorage.getItem("mf_pin_ok");
  if (savedPin && window.DATOS_MARTHA_CIFRADOS) {
    tryUnlock(savedPin);
  }

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }

  function initDashboard(data) {
    const fmtCOP = (n) =>
      "$" + Math.round(Number(n) || 0).toLocaleString("es-CO");

    const fmtShort = (n) => {
      n = Number(n) || 0;
      const sign = n < 0 ? "-" : "";
      n = Math.abs(n);
      if (n >= 1000000) return sign + (n / 1000000).toFixed(1) + "M";
      if (n >= 1000) return sign + Math.round(n / 1000) + "k";
      return sign + String(Math.round(n));
    };

    const CAT_COLORS = {
      MERCADO: "#10b981",
      SERVICIOS: "#a78bfa",
      COMIDA: "#f59e0b",
      COMPRAS: "#60a5fa",
      TRANSPORTES: "#e06c75",
      SALUD: "#38bdf8"
    };

    const CAT_LABELS = {
      MERCADO: "Mercado",
      SERVICIOS: "Servicios",
      COMIDA: "Comida",
      COMPRAS: "Compras",
      TRANSPORTES: "Transportes",
      SALUD: "Salud"
    };

    const DAYS = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];
    const MONTHS_SHORT = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

    function formatDayHeading(isoDate, mesFallback) {
      if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) {
        return `Sin fecha registrada · ${mesFallback || ""}`.trim();
      }
      const [y, m, d] = isoDate.split("-").map(Number);
      const dt = new Date(y, m - 1, d);
      const dayName = DAYS[dt.getDay()];
      return `${dayName} ${d} ${MONTHS_SHORT[m - 1]} ${y}`;
    }

    function formatShortDate(isoDate, mesFallback) {
      if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return (mesFallback || "—").slice(0, 3);
      const [, m, d] = isoDate.split("-").map(Number);
      return `${String(d).padStart(2, "0")} ${MONTHS_SHORT[m - 1]}`;
    }

    let state = {
      view: "dashboard",
      period: data.mes_actual || "Diciembre",
      search: "",
      cat: "ALL",
      met: "ALL",
      sortAsc: false,
      incomeSearch: "",
      incomeMet: "ALL"
    };

    const els = {
      syncStamp: document.getElementById("syncStamp"),
      pageTitle: document.getElementById("pageTitle"),
      pageSub: document.getElementById("pageSub"),
      btnExportCsv: document.getElementById("btnExportCsv"),
      btnLock: document.getElementById("btnLock"),
      kpiGrid: document.getElementById("kpiGrid"),
      monthlyChart: document.getElementById("monthlyChart"),
      chartModeLabel: document.getElementById("chartModeLabel"),
      chartPeakLabel: document.getElementById("chartPeakLabel"),
      catPeriodBadge: document.getElementById("catPeriodBadge"),
      categoryBars: document.getElementById("categoryBars"),
      methodsBadge: document.getElementById("methodsBadge"),
      methodsGrid: document.getElementById("methodsGrid"),
      recentPurchases: document.getElementById("recentPurchases"),
      btnSeeAllPurchases: document.getElementById("btnSeeAllPurchases"),
      searchInput: document.getElementById("searchInput"),
      filterCat: document.getElementById("filterCat"),
      filterMet: document.getElementById("filterMet"),
      btnSortDate: document.getElementById("btnSortDate"),
      sortDateLabel: document.getElementById("sortDateLabel"),
      timelineSummary: document.getElementById("timelineSummary"),
      timelineFeed: document.getElementById("timelineFeed"),
      searchIncomeInput: document.getElementById("searchIncomeInput"),
      filterIncomeMet: document.getElementById("filterIncomeMet"),
      incomeSummary: document.getElementById("incomeSummary"),
      incomeFeed: document.getElementById("incomeFeed"),
      annualBody: document.getElementById("annualBody"),
      annualFoot: document.getElementById("annualFoot")
    };

    els.syncStamp.textContent = data.ultima_actualizacion || "Actualizado";

    const getMonthTotal = (m) => Number(m.total_personal) || 0;
    const getMonthIncome = (m) => Number(m.ingresos) || 0;

    function getPeriodTotals() {
      const meses = data.resumen_anual_2026 || [];
      if (state.period === "Anual") {
        const agg = { mercado: 0, servicios: 0, comida: 0, compras: 0, transportes: 0, salud: 0, total: 0, ingresos: 0 };
        meses.forEach((m) => {
          agg.mercado += m.mercado || 0;
          agg.servicios += m.servicios || 0;
          agg.comida += m.comida || 0;
          agg.compras += m.compras || 0;
          agg.transportes += m.transportes || 0;
          agg.salud += m.salud || 0;
          agg.total += getMonthTotal(m);
          agg.ingresos += getMonthIncome(m);
        });
        return agg;
      }
      const found = meses.find((m) => m.mes === state.period) || { mercado: 0, servicios: 0, comida: 0, compras: 0, transportes: 0, salud: 0, total_personal: 0, ingresos: 0 };
      return {
        mercado: found.mercado || 0,
        servicios: found.servicios || 0,
        comida: found.comida || 0,
        compras: found.compras || 0,
        transportes: found.transportes || 0,
        salud: found.salud || 0,
        total: getMonthTotal(found),
        ingresos: getMonthIncome(found)
      };
    }

    function getSortedList(rawList, applyFilters, isIncome) {
      const mesRank = { Diciembre: 12, Noviembre: 11, Octubre: 10, Septiembre: 9, Agosto: 8, Julio: 7, Junio: 6, Mayo: 5, Abril: 4, Marzo: 3, Febrero: 2, Enero: 1 };
      let list = (rawList || []).filter((m) => state.period === "Anual" || m.mes === state.period);
      if (applyFilters) {
        list = list.filter((m) => {
          if (!isIncome && state.cat !== "ALL" && m.categoria !== state.cat) return false;
          const metFilter = isIncome ? state.incomeMet : state.met;
          const searchStr = isIncome ? state.incomeSearch : state.search;
          if (metFilter !== "ALL" && m.metodo !== metFilter) return false;
          if (searchStr && !(m.descripcion || "").toLowerCase().includes(searchStr.toLowerCase())) return false;
          return true;
        });
      }
      return list.slice().sort((a, b) => {
        const da = a.fecha || "";
        const db = b.fecha || "";
        if (da && db) {
          return (!isIncome && state.sortAsc) ? da.localeCompare(db) : db.localeCompare(da);
        }
        if (da && !db) return -1;
        if (!da && db) return 1;
        return (mesRank[b.mes] || 0) - (mesRank[a.mes] || 0);
      });
    }

    const getSortedMovs = (applyFilters) => getSortedList(data.movimientos, applyFilters, false);
    const getSortedIncomes = (applyFilters) => getSortedList(data.ingresos, applyFilters, true);

    function updateHeader() {
      const titles = {
        dashboard: state.period === "Anual" ? "Resumen 2026" : `${state.period} 2026`,
        compras: `Gastos por fecha · ${state.period === "Anual" ? "2026" : state.period}`,
        ingresos: `Ingresos · ${state.period === "Anual" ? "2026" : state.period}`,
        anual: "Resumen anual 2026"
      };
      const subs = {
        dashboard: `Sincronizado (${data.ultima_actualizacion})`,
        compras: "Listado cronológico agrupado por día con subtotal diario",
        ingresos: "Registro de entradas e ingresos personales",
        anual: "Comparativo de enero a diciembre por categoría e ingresos"
      };
      els.pageTitle.textContent = titles[state.view];
      els.pageSub.textContent = subs[state.view];
    }

    function renderKPIs() {
      const meses = data.resumen_anual_2026 || [];
      const cur = getPeriodTotals();
      const balance = cur.ingresos - cur.total;

      const cats = [
        ["Mercado", cur.mercado],
        ["Servicios", cur.servicios],
        ["Comida", cur.comida],
        ["Compras", cur.compras],
        ["Transportes", cur.transportes],
        ["Salud", cur.salud]
      ].sort((a, b) => b[1] - a[1]);
      const top = cats[0] && cats[0][1] > 0 ? cats[0] : ["Sin datos", 0];

      const movCount = getSortedMovs(false).length;
      const incCount = getSortedIncomes(false).length;
      const balanceClass = balance >= 0 ? "good" : "warn";

      els.kpiGrid.innerHTML = `
        <div class="kpi-card">
          <div class="kpi-label">Gastos del período</div>
          <div class="kpi-value">${fmtCOP(cur.total)}</div>
          <div class="kpi-sub">${movCount} ${movCount === 1 ? "gasto" : "gastos"}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Ingresos del período</div>
          <div class="kpi-value">${fmtCOP(cur.ingresos)}</div>
          <div class="kpi-sub">${incCount} ${incCount === 1 ? "ingreso" : "ingresos"}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Balance neto</div>
          <div class="kpi-value">${fmtCOP(balance)}</div>
          <div class="kpi-sub ${balanceClass}">${balance >= 0 ? "Saldo a favor" : "Gastos superan ingresos"}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Mayor categoría</div>
          <div class="kpi-value">${top[0]}</div>
          <div class="kpi-sub">${fmtCOP(top[1])} · ${cur.total ? Math.round((top[1] / cur.total) * 100) : 0}%</div>
        </div>
      `;
    }

    function renderMonthlyChart() {
      const meses = data.resumen_anual_2026 || [];
      const maxVal = Math.max(...meses.map((m) => getMonthTotal(m)), 1);
      const peakMonth = meses.reduce((best, m) => (getMonthTotal(m) > getMonthTotal(best) ? m : best), meses[0]);
      els.chartModeLabel.textContent = "Gastos mensuales";
      els.chartPeakLabel.textContent = peakMonth && getMonthTotal(peakMonth) > 0 ? `Pico: ${peakMonth.mes} (${fmtShort(getMonthTotal(peakMonth))})` : "Sin registros aún";

      els.monthlyChart.innerHTML = meses
        .map((m) => {
          const val = getMonthTotal(m);
          const pct = val > 0 ? Math.max(4, Math.round((val / maxVal) * 100)) : 0;
          const isActive = m.mes === state.period;
          return `
            <div class="bar-col ${isActive ? "active" : ""}" data-mes="${m.mes}" title="${m.mes}: ${fmtCOP(val)}">
              <span class="bar-val">${val > 0 ? fmtShort(val) : ""}</span>
              <div class="bar-track">
                <div class="bar-fill" style="height:${pct}%"></div>
              </div>
              <span class="bar-lbl">${m.mes.slice(0, 3)}</span>
            </div>
          `;
        })
        .join("");
    }

    function renderCategories() {
      const cur = getPeriodTotals();
      els.catPeriodBadge.textContent = state.period === "Anual" ? "Todo 2026" : `${state.period} 2026`;
      const items = [
        { key: "MERCADO", val: cur.mercado },
        { key: "SERVICIOS", val: cur.servicios },
        { key: "COMIDA", val: cur.comida },
        { key: "COMPRAS", val: cur.compras },
        { key: "TRANSPORTES", val: cur.transportes },
        { key: "SALUD", val: cur.salud }
      ];
      items.sort((a, b) => b.val - a.val);

      const total = items.reduce((a, b) => a + b.val, 0);
      els.categoryBars.innerHTML = items
        .filter((i) => i.val > 0)
        .map((i) => {
          const pct = total > 0 ? Math.round((i.val / total) * 100) : 0;
          const color = CAT_COLORS[i.key] || "#6b7280";
          return `
            <div>
              <div class="cat-item-top">
                <span class="cat-name"><span class="cat-dot" style="background:${color}"></span>${CAT_LABELS[i.key] || i.key}</span>
                <span class="cat-amt">${fmtCOP(i.val)}<span class="cat-pct">${pct}%</span></span>
              </div>
              <div class="cat-track">
                <div class="cat-fill" style="width:${pct}%;background:${color}"></div>
              </div>
            </div>
          `;
        })
        .join("") || `<p class="panel-meta">Sin gastos registrados en este período</p>`;
    }

    function renderMethods() {
      const movs = getSortedMovs(false);
      els.methodsBadge.textContent = state.period === "Anual" ? "Todo 2026" : `${state.period} 2026`;
      const map = {};
      let total = 0;
      movs.forEach((m) => {
        if (!map[m.metodo]) map[m.metodo] = { val: 0, count: 0 };
        map[m.metodo].val += m.valor || 0;
        map[m.metodo].count += 1;
        total += m.valor || 0;
      });
      const sorted = Object.entries(map).sort((a, b) => b[1].val - a[1].val);
      els.methodsGrid.innerHTML = sorted
        .map(([name, info]) => {
          const pct = total > 0 ? Math.round((info.val / total) * 100) : 0;
          return `
            <div class="method-row">
              <div>
                <div class="method-name">${name}</div>
                <div class="method-meta">${info.count} ${info.count === 1 ? "gasto" : "gastos"} · ${pct}%</div>
              </div>
              <div class="method-amt">${fmtCOP(info.val)}</div>
            </div>
          `;
        })
        .join("") || `<p class="panel-meta">Sin movimientos detallados</p>`;
    }

    function renderRecentPreview() {
      const prevAsc = state.sortAsc;
      state.sortAsc = false;
      const top5 = getSortedMovs(false).slice(0, 6);
      state.sortAsc = prevAsc;

      els.recentPurchases.innerHTML = top5
        .map((m) => `
          <div class="recent-row">
            <span class="recent-date">${formatShortDate(m.fecha, m.mes)}</span>
            <div>
              <div class="recent-desc">${m.descripcion}</div>
              <div class="recent-sub">${CAT_LABELS[m.categoria] || m.categoria} · ${m.metodo}</div>
            </div>
            <span class="recent-val">${fmtCOP(m.valor)}</span>
          </div>
        `)
        .join("") || `<p class="panel-meta">Sin gastos en este período</p>`;
    }

    function renderGroupedFeed(rows, summaryEl, feedEl, emptyLabel, nounSingular, nounPlural, isIncome) {
      const total = rows.reduce((a, b) => a + (b.valor || 0), 0);
      summaryEl.innerHTML = `
        <span>${rows.length} ${rows.length === 1 ? nounSingular : nounPlural}</span>
        <strong>${fmtCOP(total)}</strong>
      `;

      if (rows.length === 0) {
        feedEl.innerHTML = `<p class="panel-meta">${emptyLabel}</p>`;
        return;
      }

      const groups = [];
      const groupMap = new Map();
      rows.forEach((m) => {
        const key = m.fecha ? m.fecha : `NO_DATE_${m.mes}`;
        if (!groupMap.has(key)) {
          const g = { key, fecha: m.fecha, mes: m.mes, items: [], subtotal: 0 };
          groupMap.set(key, g);
          groups.push(g);
        }
        const g = groupMap.get(key);
        g.items.push(m);
        g.subtotal += m.valor || 0;
      });

      feedEl.innerHTML = groups
        .map((g) => `
          <div class="day-group">
            <div class="day-header">
              <div class="day-title-wrap">
                <span class="ledger-dot"></span>
                <span class="day-title">${formatDayHeading(g.fecha, g.mes)}</span>
                <span class="day-count">${g.items.length} ${g.items.length === 1 ? "item" : "items"}</span>
              </div>
              <span class="day-total">${fmtCOP(g.subtotal)}</span>
            </div>
            <div class="day-items">
              ${g.items
                .map((m) => {
                  const color = isIncome ? "#10b981" : (CAT_COLORS[m.categoria] || "#6b7280");
                  const catLabel = isIncome ? "Ingreso" : (CAT_LABELS[m.categoria] || m.categoria);
                  return `
                    <div class="purchase-row">
                      <span class="p-desc">${m.descripcion}</span>
                      <span class="p-cat"><span class="cat-dot" style="background:${color}"></span>${catLabel}</span>
                      <span class="p-met">${m.metodo}</span>
                      <span class="p-val">${fmtCOP(m.valor)}</span>
                    </div>
                  `;
                })
                .join("")}
            </div>
          </div>
        `)
        .join("");
    }

    function renderTimeline() {
      renderGroupedFeed(
        getSortedMovs(true),
        els.timelineSummary,
        els.timelineFeed,
        "No hay gastos con estos filtros",
        "gasto encontrado",
        "gastos encontrados",
        false
      );
    }

    function renderIngresos() {
      renderGroupedFeed(
        getSortedIncomes(true),
        els.incomeSummary,
        els.incomeFeed,
        "Sin ingresos registrados en este período",
        "ingreso encontrado",
        "ingresos encontrados",
        true
      );
    }

    function renderAnnualTable() {
      const meses = data.resumen_anual_2026 || [];
      const sum = { mercado: 0, servicios: 0, comida: 0, compras: 0, transportes: 0, salud: 0, total: 0, ingresos: 0 };
      els.annualBody.innerHTML = meses
        .map((m) => {
          const t = getMonthTotal(m);
          const ing = getMonthIncome(m);
          const bal = ing - t;
          sum.mercado += m.mercado || 0;
          sum.servicios += m.servicios || 0;
          sum.comida += m.comida || 0;
          sum.compras += m.compras || 0;
          sum.transportes += m.transportes || 0;
          sum.salud += m.salud || 0;
          sum.total += t;
          sum.ingresos += ing;
          return `
            <tr>
              <td>${m.mes}</td>
              <td class="num">${fmtCOP(m.mercado)}</td>
              <td class="num">${fmtCOP(m.servicios)}</td>
              <td class="num">${fmtCOP(m.comida)}</td>
              <td class="num">${fmtCOP(m.compras)}</td>
              <td class="num">${fmtCOP(m.transportes)}</td>
              <td class="num">${fmtCOP(m.salud)}</td>
              <td class="num">${fmtCOP(t)}</td>
              <td class="num">${fmtCOP(ing)}</td>
              <td class="num">${fmtCOP(bal)}</td>
            </tr>
          `;
        })
        .join("");

      const sumBal = sum.ingresos - sum.total;
      els.annualFoot.innerHTML = `
        <tr>
          <td>Total 2026</td>
          <td class="num">${fmtCOP(sum.mercado)}</td>
          <td class="num">${fmtCOP(sum.servicios)}</td>
          <td class="num">${fmtCOP(sum.comida)}</td>
          <td class="num">${fmtCOP(sum.compras)}</td>
          <td class="num">${fmtCOP(sum.transportes)}</td>
          <td class="num">${fmtCOP(sum.salud)}</td>
          <td class="num">${fmtCOP(sum.total)}</td>
          <td class="num">${fmtCOP(sum.ingresos)}</td>
          <td class="num">${fmtCOP(sumBal)}</td>
        </tr>
      `;
    }

    function switchView(viewName) {
      state.view = viewName;
      document.querySelectorAll(".view-pane").forEach((p) => p.classList.add("hidden"));
      const target = document.getElementById(`view-${viewName}`);
      if (target) target.classList.remove("hidden");
      document.querySelectorAll("[data-view]").forEach((b) =>
        b.classList.toggle("active", b.dataset.view === viewName)
      );
      updateHeader();
    }

    function setPeriod(period) {
      state.period = period;
      document.querySelectorAll("[data-period]").forEach((b) =>
        b.classList.toggle("active", b.dataset.period === period)
      );
      renderAll();
    }

    function renderAll() {
      updateHeader();
      renderKPIs();
      renderMonthlyChart();
      renderCategories();
      renderMethods();
      renderRecentPreview();
      renderTimeline();
      renderIngresos();
      renderAnnualTable();
    }

    document.querySelectorAll("[data-view]").forEach((btn) =>
      btn.addEventListener("click", () => switchView(btn.dataset.view))
    );

    document.querySelectorAll("[data-period]").forEach((btn) =>
      btn.addEventListener("click", () => setPeriod(btn.dataset.period))
    );

    els.btnSeeAllPurchases.addEventListener("click", () => switchView("compras"));

    els.searchInput.addEventListener("input", () => {
      state.search = els.searchInput.value;
      renderTimeline();
    });

    els.filterCat.addEventListener("change", () => {
      state.cat = els.filterCat.value;
      renderTimeline();
    });

    els.filterMet.addEventListener("change", () => {
      state.met = els.filterMet.value;
      renderTimeline();
    });

    els.btnSortDate.addEventListener("click", () => {
      state.sortAsc = !state.sortAsc;
      els.btnSortDate.classList.toggle("asc", state.sortAsc);
      els.sortDateLabel.textContent = state.sortAsc ? "Más antiguo" : "Más reciente";
      renderTimeline();
    });

    els.searchIncomeInput.addEventListener("input", () => {
      state.incomeSearch = els.searchIncomeInput.value;
      renderIngresos();
    });

    els.filterIncomeMet.addEventListener("change", () => {
      state.incomeMet = els.filterIncomeMet.value;
      renderIngresos();
    });

    const lockApp = () => {
      sessionStorage.removeItem("mf_pin_ok");
      location.reload();
    };
    els.btnLock.addEventListener("click", lockApp);
    const btnLockMobile = document.getElementById("btnLockMobile");
    if (btnLockMobile) btnLockMobile.addEventListener("click", lockApp);

    els.btnExportCsv.addEventListener("click", () => {
      const movs = getSortedMovs(true).map((r) => ({ tipo: "Gasto", ...r }));
      const incs = getSortedIncomes(true).map((r) => ({ tipo: "Ingreso", categoria: "INGRESO", ...r }));
      const rows = [...movs, ...incs];
      const header = ["Tipo", "Mes", "Fecha", "Categoria", "Descripcion", "Metodo", "Valor"];
      const csv = [
        header.join(","),
        ...rows.map((r) => [r.tipo, r.mes, r.fecha, r.categoria, `"${(r.descripcion || "").replace(/"/g, '""')}"`, r.metodo, r.valor].join(","))
      ].join("\n");
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `finanzas_martha_${state.period.toLowerCase()}.csv`;
      a.click();
    });

    renderAll();
  }
})();
