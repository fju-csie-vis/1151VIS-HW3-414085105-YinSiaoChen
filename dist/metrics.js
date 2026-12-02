/*
 * The data helper functions
 * These functions are shared by the news page and the downloadable tables.
 * No network or DOM required.
 */

(() => {
  "use strict";

  const windows = [
    { id: "all", label: "07:00–09:00", start: 420, end: 540 },
    { id: "early", label: "07:00–08:00", start: 420, end: 480 },
    { id: "late", label: "08:00–09:00", start: 480, end: 540 },
  ];
  const minimumCoverage = 0.8;
  const byName = new Intl.Collator("zh-Hant-TW");
  const clock = (minute) =>
    String(Math.floor(minute / 60)).padStart(2, "0") + ":" + String(minute % 60).padStart(2, "0");
  const isIn = (minute, window) => minute >= window.start && minute < window.end;

  function prepare(data) {
    return data.groups.map((group) => {
      const days = data.dates.map((date, day) =>
        data.grid.map((minute, point) => {
          const values = group.docks.map((dock) => dock.values[day][point]);
          return values.includes(null) ? null : values.reduce((sum, value) => sum + value, 0);
        }),
      );
      return {
        ...group,
        days,
        episodes: days.flatMap((values, index) => scanDay(values, data.grid, data.dates[index])),
      };
    });
  }

  function scanDay(values, grid, date) {
    const episodes = [];
    for (let i = 0; i < values.length; i++) {
      if (values[i] !== 0 || (i > 0 && values[i - 1] === 0)) continue;
      let j = i + 1;
      while (j < values.length && values[j] === 0) j++;
      const recovered = j < values.length && values[j] !== null;
      const knownStart = i > 0 && values[i - 1] !== null && values[i - 1] > 0;
      episodes.push({
        date,
        start: grid[i],
        lastZero: grid[j - 1],
        end: recovered ? grid[j] : null,
        status: recovered ? "recovered" : j === values.length ? "boundary" : "gap",
        knownStart,
        duration: recovered && knownStart ? grid[j] - grid[i] : null,
      });
      i = j - 1;
    }
    return episodes;
  }

  function summary(group, grid, window) {
    const indices = grid
      .map((minute, index) => (isIn(minute, window) ? index : -1))
      .filter((index) => index >= 0);
    const bins = indices.map((index) => {
      const valid = group.days.map((day) => day[index]).filter((value) => value !== null);
      return {
        minute: grid[index],
        valid: valid.length,
        empty: valid.filter((value) => value === 0).length,
      };
    });
    const valid = bins.reduce((n, bin) => n + bin.valid, 0);
    const empty = bins.reduce((n, bin) => n + bin.empty, 0);
    const expected = group.days.length * bins.length;
    const known = group.episodes.filter((e) => e.knownStart && isIn(e.start, window));
    const complete = known.filter((e) => e.status === "recovered");
    const durations = complete.map((e) => e.duration).sort((a, b) => a - b);
    const mid = Math.floor(durations.length / 2);
    const median = !durations.length
      ? null
      : (durations[(durations.length - 1) >> 1] + durations[mid]) / 2;
    return {
      group,
      bins,
      valid,
      empty,
      expected,
      rate: valid ? empty / valid : null,
      eligible: valid >= minimumCoverage * expected,
      coverage: valid / expected,
      known,
      complete,
      median,
      censored: known.length - complete.length,
    };
  }

  function rank(groups, data, window) {
    const rows = groups.map((group) => summary(group, data.grid, window));
    rows.sort(
      (a, b) =>
        Number(b.eligible) - Number(a.eligible) ||
        (b.rate ?? -1) - (a.rate ?? -1) ||
        byName.compare(a.group.name, b.group.name),
    );
    let previous = null;
    rows.forEach((row, index) => {
      if (!row.eligible) {
        row.rank = null;
        return;
      }
      const tied = previous && row.empty * previous.valid === previous.empty * row.valid;
      row.rank = tied ? previous.rank : index + 1;
      previous = row;
    });
    return rows;
  }

  globalThis.MorningMetrics = {
    windows,
    minimumCoverage,
    clock,
    isIn,
    prepare,
    scanDay,
    summary,
    rank,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = globalThis.MorningMetrics;
})();
