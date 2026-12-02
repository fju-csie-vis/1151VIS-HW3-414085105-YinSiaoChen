(() => {
  "use strict";

  const ds = globalThis.MORNING_DATA;
  const M = globalThis.MorningMetrics;
  const groups = M.prepare(ds);
  const pct = (rate) => (rate === null ? "—" : (rate * 100).toFixed(1) + "%");
  const one = (selector) => document.querySelector(selector);
  const collator = new Intl.Collator("zh-Hant-TW");
  const heat = d3
    .scaleLinear()
    .domain([0, 0.1, 0.25, 0.5])
    .range(["#e9eee4", "#ead0a0", "#d28650", "#9b342b"])
    .clamp(true);

  let period = M.windows[0];
  let rows = M.rank(groups, ds, period);
  let group = rows.find((row) => row.eligible).group;
  let expanded = false;
  let day = 0;
  let point = ds.grid.indexOf(480);
  let chartX;

  const stateLabel = (event) =>
    ({ gap: "遇到缺測", boundary: "已到追蹤邊界", recovered: "已恢復" })[event.status];
  const periodRow = () => rows.find((row) => row.group === group);
  const dockLabel = (dock, station) => {
    const suffix = dock.name.slice(("捷運" + station).length).replace(/^[（(]|[)）]$/g, "");
    return suffix || "站名本址";
  };
  const weekday = (date) =>
    ["日", "一", "二", "三", "四", "五", "六"][new Date(date + "T12:00:00+08:00").getUTCDay()];
  const displayDate = (date) => date.slice(5).replace("-", "/") + "（" + weekday(date) + "）";
  const reduceMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

  function chooseDate() {
    const row = periodRow();
    const example = [...row.complete].sort((a, b) => b.duration - a.duration)[0] || row.known[0];
    if (example) {
      day = ds.dates.indexOf(example.date);
      point = ds.grid.indexOf(example.start);
      return;
    }
    const indices = ds.grid
      .map((minute, i) => (M.isIn(minute, period) ? i : -1))
      .filter((i) => i >= 0);
    let best = -1;
    group.days.forEach((values, i) => {
      const score = indices.filter((j) => values[j] !== null).length;
      if (score > best) {
        day = i;
        best = score;
      }
    });
    point = indices.find((i) => group.days[day][i] !== null) ?? indices[0];
  }

  function selectGroup(selected, move, example) {
    group = selected;
    if (example) {
      day = example.day;
      point = example.point;
    } else chooseDate();
    one("#station-selector").value = group.name;
    d3.selectAll(".station-btn").attr("aria-pressed", (row) => String(row.group === group));
    drawCase();
    if (move) {
      one("#station-selector").focus({ preventScroll: true });
      one("#recovery").scrollIntoView({
        behavior: reduceMotion() ? "instant" : "smooth",
        block: "start",
      });
    }
  }

  function describeBin(button, row, bin) {
    d3.selectAll(".bin.marked").classed("marked", false);
    d3.select(button).classed("marked", true);
    const detail = bin.valid
      ? "零輛 " + bin.empty + "／有效 " + bin.valid + " 筆（" + pct(bin.empty / bin.valid) + "）"
      : "沒有有效觀測";
    one("#bin-readout").textContent = row.group.name + " · " + M.clock(bin.minute) + " · " + detail;
  }

  function handleBinKeys(event) {
    const directions = {
      ArrowRight: [0, 1],
      ArrowLeft: [0, -1],
      ArrowDown: [1, 0],
      ArrowUp: [-1, 0],
    };
    const delta = directions[event.key];
    if (!delta) return;
    event.preventDefault();
    const cell = event.currentTarget;
    const target = one(
      '#rank-plot [data-row="' +
        (+cell.dataset.row + delta[0]) +
        '"][data-col="' +
        (+cell.dataset.col + delta[1]) +
        '"]',
    );
    if (target) target.focus();
  }

  function drawRank() {
    const eligible = rows.filter((row) => row.eligible);
    const excluded = rows.filter((row) => !row.eligible);
    const shown = expanded ? eligible : eligible.slice(0, 8);
    const first = eligible[0];
    const bounds = first.bins;
    one("#rank-coverage").textContent =
      period.label +
      " · " +
      eligible.length +
      "／" +
      groups.length +
      " 站達到覆蓋門檻 · 每站最多 " +
      first.expected +
      " 筆";
    const finding = d3.select("#rank-finding").text("");
    finding
      .append("b")
      .text(first.group.name + "在 " + eligible.length + " 個入榜站中空站觀測率最高。");
    finding
      .append("span")
      .text(
        "在 " +
          first.valid +
          " 個有效觀測點中，有 " +
          first.empty +
          " 次所有納入的租借站都無車可借，占 " +
          pct(first.rate) +
          "。",
      );
    const allComplete = eligible.flatMap((row) => row.complete);
    const totalKnown = d3.sum(eligible, (row) => row.known.length);
    const recoveredNext = allComplete.filter((event) => event.duration === ds.step).length;
    const overview = d3.select("#all-events").text("");
    overview
      .append("b")
      .text(
        period.label +
          " 的 " +
          eligible.length +
          " 個入榜站共出現 " +
          totalKnown +
          " 起可辨識起點的零車事件。",
      );
    overview
      .append("span")
      .text(
        "其中 " +
          allComplete.length +
          " 起看到恢復，有 " +
          recoveredNext +
          " 起在下一個十分鐘觀測點就看到車。另有 " +
          (totalKnown - allComplete.length) +
          " 起追蹤中斷。",
      );
    const container = d3.select("#rank-plot");
    container.selectAll("*").remove();
    const table = container
      .append("table")
      .attr("class", "rank-table")
      .attr("aria-label", "捷運站晨間空站率與各十分鐘觀測結果");
    const header = table.append("thead").append("tr");
    [
      ["col-rank", "名次"],
      ["col-name", "捷運站"],
      ["col-rate", "空站率"],
    ].forEach(([c, t]) => header.append("th").attr("scope", "col").attr("class", c).text(t));
    const axis = header
      .append("th")
      .attr("scope", "col")
      .attr("class", "col-time")
      .attr("aria-label", "十分鐘觀測點")
      .append("div")
      .attr("class", "heat-axis");
    axis.append("span").text(M.clock(bounds[0].minute));
    axis.append("span").attr("class", "axis-middle").text("十分鐘觀測點");
    axis.append("span").text(M.clock(bounds.at(-1).minute));
    const tr = table.append("tbody").selectAll("tr").data(shown).join("tr");
    tr.append("td")
      .attr("class", "rank-num")
      .text((row) => String(row.rank).padStart(2, "0"));
    tr.append("td")
      .append("button")
      .attr("class", "station-btn")
      .attr("type", "button")
      .attr("aria-pressed", (row) => String(row.group === group))
      .attr("title", (row) => "查看" + row.group.name + "的恢復時間")
      .text((row) => row.group.name)
      .on("click", (event, row) => selectGroup(row.group, true));
    const rate = tr.append("td").append("div").attr("class", "rate-cell");
    rate.append("span").text((row) => pct(row.rate));
    rate
      .append("div")
      .attr("class", "rate-track")
      .attr("aria-hidden", "true")
      .append("span")
      .attr("class", "rate-fill")
      .style("width", (row) => Math.min(100, (row.rate / 0.1) * 100) + "%");
    tr.append("td").each(function (row, rowIndex) {
      const strip = d3
        .select(this)
        .append("div")
        .attr("class", "heat-strip")
        .style("grid-template-columns", "repeat(" + row.bins.length + ",1fr)");
      strip
        .selectAll("button")
        .data(row.bins)
        .join("button")
        .attr("type", "button")
        .attr("class", (bin) => (bin.valid ? "bin" : "bin unknown"))
        .attr("data-row", rowIndex)
        .attr("data-col", (bin, i) => i)
        .attr("tabindex", (bin, i) => (rowIndex === 0 && i === 0 ? 0 : -1))
        .style("background", (bin) => (bin.valid ? heat(bin.empty / bin.valid) : null))
        .attr(
          "aria-label",
          (bin) =>
            row.group.name +
            " " +
            M.clock(bin.minute) +
            "，" +
            (bin.valid ? "零車 " + bin.empty + "／有效 " + bin.valid + " 筆" : "缺測"),
        )
        .attr("title", (bin) => M.clock(bin.minute) + " · " + bin.empty + "／" + bin.valid + " 筆")
        .on("click", function (event, bin) {
          describeBin(this, row, bin);
        })
        .on("focus", function (event, bin) {
          d3.selectAll(".bin").attr("tabindex", -1);
          this.tabIndex = 0;
          describeBin(this, row, bin);
        })
        .on("keydown", handleBinKeys);
    });
    one("#rank-more").textContent = expanded
      ? "收合至前八列"
      : "展開全部 " + eligible.length + " 個入榜站";
    one("#rank-more").setAttribute("aria-expanded", String(expanded));
    one("#rank-more").hidden = eligible.length <= 8;
    one("#excluded-label").textContent = "查看 " + excluded.length + " 個覆蓋不足的站點";
    d3.select("#excluded-list")
      .selectAll("button")
      .data(
        [...excluded].sort((a, b) => collator.compare(a.group.name, b.group.name)),
        (row) => row.group.name,
      )
      .join("button")
      .attr("type", "button")
      .text((row) => row.group.name + " " + pct(row.coverage))
      .on("click", (event, row) => selectGroup(row.group, true));
    one("#bin-readout").textContent = "選取色塊可查看該時刻的觀測筆數。";
  }

  function drawExit() {
    const station = groups.find((item) => item.name === "信義安和站");
    const samples = station.days.flatMap((values, dayIndex) =>
      values.flatMap((n, i) =>
        n !== null && M.isIn(ds.grid[i], period) ? [{ n, day: dayIndex, point: i }] : [],
      ),
    );
    const values = [...station.docks]
      .sort((a, b) => collator.compare(dockLabel(a, station.name), dockLabel(b, station.name)))
      .map((dock) => ({
        label: dockLabel(dock, station.name),
        count: samples.filter((s) => dock.values[s.day][s.point] === 0).length,
        dock,
      }));
    const outlet = values.find((value) => value.label === "2號出口");
    const total = { label: "三處合計", count: samples.filter((s) => s.n === 0).length };
    one("#exit-narrative").textContent =
      "信義安和站有 " +
      samples.length +
      " 次三處都有資料。2 號出口在其中 " +
      outlet.count +
      " 次沒有車，三處同時無車則有 " +
      total.count +
      " 次。";
    const chart = d3.select("#exit-plot");
    chart.selectAll("*").remove();
    const list = [...values, total];
    const mini = chart
      .selectAll("div.mini-row")
      .data(list)
      .join("div")
      .attr("class", (d) => "mini-row" + (d === total ? " total" : ""));
    mini.append("span").text((d) => d.label);
    mini
      .append("div")
      .attr("class", "track")
      .append("span")
      .attr("class", "fill")
      .style("width", (d) => (d.count / samples.length) * 100 + "%");
    mini
      .append("span")
      .attr("class", "amount")
      .text((d) => pct(d.count / samples.length));
    one("#see-exit").onclick = () =>
      selectGroup(
        station,
        true,
        samples.find((s) => s.n > 0 && outlet.dock.values[s.day][s.point] === 0),
      );
  }

  function metric(selector, value, unit) {
    const box = d3.select(selector).text(value === null ? "—" : value);
    if (value !== null) box.append("small").text(unit);
  }

  function drawCase() {
    const row = periodRow();
    metric("#median", row.median, "分鐘");
    metric("#complete", row.complete.length, "起");
    metric("#censored", row.censored, "起");
    const nonRank = row.eligible ? "" : " 本站覆蓋不足八成，未列入此時段排行。";
    one("#case-note").textContent =
      group.name +
      " · " +
      period.label +
      " · 四週合計 " +
      row.known.length +
      " 起可辨識起點的事件。" +
      (row.median === null ? "此時段沒有完整事件可計算中位數。" : "中位數只計可完整追蹤的事件。") +
      nonRank;
    one("#date-selector").value = String(day);
    one("#timeline-title").textContent =
      group.name + " · " + displayDate(ds.dates[day]) + " 可借車數";
    one("#timeline-subtitle").textContent =
      "06:30–10:30 · 合計 " + group.docks.length + " 處租借站 · 單位為輛";
    one("#time-selector").value = String(point);
    drawTimeline();
    drawEvents();
    drawProbe();
  }

  function drawEvents() {
    const list = d3.select("#day-events");
    list.selectAll("*").remove();
    const today = group.episodes.filter(
      (e) =>
        e.date === ds.dates[day] &&
        e.start < period.end &&
        (e.end !== null ? e.end > period.start : e.lastZero >= period.start),
    );
    if (!today.length) {
      const valid = group.days[day].filter(
        (n, i) => n !== null && M.isIn(ds.grid[i], period),
      ).length;
      list
        .append("li")
        .attr("class", "dim")
        .text(valid ? "這一天所選時段的有效觀測未見零輛。" : "這一天所選時段缺少有效觀測。");
      return;
    }
    today.forEach((e) => {
      const li = list.append("li");
      li.append("strong").text(
        M.clock(e.start) + (e.end !== null ? " – " + M.clock(e.end) : " 起"),
      );
      let text;
      if (!e.knownStart) text = "首次見零時，前一格缺測或已到資料起點，完整時長未知。";
      else if (e.status === "recovered")
        text = "首次見零到再見有車，觀察間隔 " + e.duration + " 分鐘。";
      else
        text =
          "最後一次見零在 " + M.clock(e.lastZero) + "，之後" + stateLabel(e) + "，恢復時間未知。";
      if (!M.isIn(e.start, period)) text += " 事件起點在所選時段之前。";
      li.append("span").text("　" + text);
    });
  }

  function drawTimeline() {
    const box = one("#timeline");
    const width = Math.max(300, Math.floor(box.clientWidth));
    const height = width < 580 ? 216 : 245;
    const pad = { left: 43, right: 20, top: 23, bottom: 35 };
    const base = height - pad.bottom;
    const values = group.days[day];
    const x = d3
      .scaleLinear()
      .domain([ds.grid[0], ds.grid.at(-1)])
      .range([pad.left, width - pad.right]);
    chartX = x;
    const y = d3
      .scaleLinear()
      .domain([0, Math.max(4, d3.max(values) || 0)])
      .nice(5)
      .range([base, pad.top]);
    const svg = d3
      .select(box)
      .selectAll("svg")
      .data([null])
      .join("svg")
      .attr("viewBox", "0 0 " + width + " " + height)
      .attr("role", "img")
      .attr(
        "aria-label",
        one("#timeline-title").textContent + "。可用下方的逐時讀數查詢每個租借站。",
      );
    svg.selectAll("*").remove();
    svg
      .append("rect")
      .attr("x", x(period.start))
      .attr("y", pad.top - 9)
      .attr("width", x(period.end) - x(period.start))
      .attr("height", base - pad.top + 12)
      .attr("fill", "#eef1df");
    const ticks = y.ticks(4).filter(Number.isInteger);
    svg
      .append("g")
      .selectAll("line")
      .data(ticks)
      .join("line")
      .attr("x1", pad.left)
      .attr("x2", width - pad.right)
      .attr("y1", (d) => y(d))
      .attr("y2", (d) => y(d))
      .attr("stroke", "#d5ddcf")
      .attr("stroke-dasharray", (d) => (d === 0 ? null : "3,4"));
    const data = values.map((value, i) => ({ minute: ds.grid[i], value }));
    const series = d3
      .line()
      .defined((d) => d.value !== null)
      .x((d) => x(d.minute))
      .y((d) => y(d.value));
    svg
      .append("path")
      .datum(data)
      .attr("d", series)
      .attr("fill", "none")
      .attr("stroke", "#318474")
      .attr("stroke-width", 2.1);
    svg
      .selectAll("circle.sample")
      .data(data.filter((d) => d.value !== null))
      .join("circle")
      .attr("class", "sample")
      .attr("cx", (d) => x(d.minute))
      .attr("cy", (d) => y(d.value))
      .attr("r", (d) => (d.value === 0 ? 4.5 : 3.5))
      .attr("fill", (d) => (d.value === 0 ? "#c75430" : "#17685b"))
      .append("title")
      .text((d) => M.clock(d.minute) + " · " + d.value + " 輛");
    const missing = svg.append("g").attr("stroke", "#78877a").attr("stroke-width", 1.6);
    missing
      .selectAll("path")
      .data(data.filter((d) => d.value === null))
      .join("path")
      .attr("d", (d) => "M" + (x(d.minute) - 3) + "," + (base + 6) + " l6,-6 m-6,0 l6,6")
      .append("title")
      .text((d) => M.clock(d.minute) + " · 缺測");
    const xt = width < 600 ? [390, 450, 510, 570, 630] : d3.range(390, 631, 30);
    svg
      .append("g")
      .attr("class", "axis")
      .attr("transform", "translate(0," + (base + 7) + ")")
      .call(d3.axisBottom(x).tickValues(xt).tickFormat(M.clock).tickSizeOuter(0));
    svg
      .append("g")
      .attr("class", "axis")
      .attr("transform", "translate(" + pad.left + ",0)")
      .call(d3.axisLeft(y).tickValues(ticks).tickFormat(d3.format("d")).tickSize(0).tickPadding(7))
      .call((g) => g.select(".domain").remove());
    svg
      .append("line")
      .attr("class", "cursor")
      .attr("y1", pad.top - 7)
      .attr("y2", base + 5)
      .attr("stroke", "#494a3e")
      .attr("stroke-dasharray", "4,3");
    svg.on("click", (event) => {
      const minute = x.invert(d3.pointer(event, svg.node())[0]);
      point = Math.min(
        ds.grid.length - 1,
        Math.max(0, Math.round((minute - ds.grid[0]) / ds.step)),
      );
      drawProbe();
    });
  }

  function drawProbe() {
    if (!chartX) return;
    const minute = ds.grid[point];
    one("#time-selector").value = point;
    one("#time-selector").setAttribute("aria-valuetext", M.clock(minute));
    one("#time-output").textContent = M.clock(minute);
    d3.select("#timeline .cursor").attr("x1", chartX(minute)).attr("x2", chartX(minute));
    const box = d3.select("#dock-readout");
    box.selectAll("*").remove();
    const total = group.days[day][point];
    box.append("b").text(total === null ? "合計缺測" : "合計 " + total + " 輛");
    group.docks.forEach((dock) => {
      const n = dock.values[day][point];
      box
        .append("span")
        .text(dockLabel(dock, group.name) + " " + (n === null ? "缺測" : n + " 輛"));
    });
  }

  d3.select("#station-selector")
    .selectAll("option")
    .data([...groups].sort((a, b) => collator.compare(a.name, b.name)))
    .join("option")
    .attr("value", (g) => g.name)
    .text((g) => g.name);
  d3.select("#date-selector")
    .selectAll("option")
    .data(ds.dates)
    .join("option")
    .attr("value", (date, i) => i)
    .text(displayDate);
  one("#station-selector").value = group.name;
  one("#station-selector").addEventListener("change", (event) =>
    selectGroup(
      groups.find((g) => g.name === event.target.value),
      false,
    ),
  );
  one("#date-selector").addEventListener("change", (event) => {
    day = Number(event.target.value);
    drawCase();
  });
  one("#time-selector").max = String(ds.grid.length - 1);
  one("#time-selector").addEventListener("input", (event) => {
    point = Number(event.target.value);
    drawProbe();
  });
  one("#rank-more").addEventListener("click", () => {
    expanded = !expanded;
    drawRank();
  });
  one("#window-controls").addEventListener("change", (event) => {
    period = M.windows.find((w) => w.id === event.target.value);
    rows = M.rank(groups, ds, period);
    expanded = false;
    chooseDate();
    drawRank();
    drawExit();
    drawCase();
  });
  chooseDate();
  drawRank();
  drawExit();
  drawCase();
  if (typeof ResizeObserver === "function") {
    let width = 0;
    new ResizeObserver((entries) => {
      const current = Math.round(entries[0].contentRect.width);
      if (current !== width) {
        width = current;
        drawTimeline();
        drawProbe();
      }
    }).observe(one("#timeline"));
  }
})();
