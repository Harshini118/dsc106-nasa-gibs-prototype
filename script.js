const state = {
  query: "",
  system: "All",
  category: "All",
  cadence: "All",
  timeOnly: false,
  selectedLayer: null,
};

const colors = new Map([
  ["Atmosphere", "#00897b"],
  ["Energy & Radiation", "#f05a28"],
  ["Ocean", "#2f74c0"],
  ["Cryosphere", "#7a5195"],
  ["Land & Hydrology", "#5a8f7b"],
  ["Biosphere", "#5f9e44"],
  ["Hazards", "#c84c67"],
  ["Human Systems", "#e6aa1e"],
  ["Reference & Imagery", "#87634a"],
  ["Other", "#697572"],
]);

const cadenceOrder = ["All", "Daily", "Monthly", "Composite", "Annual", "Sub-daily", "Time-enabled", "Static"];
const tooltip = d3.select("#tooltip");

let allLayers = [];
let metadata = null;
let resizeTimer = null;

function formatDate(value) {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function countBy(rows, key) {
  return Array.from(
    d3.rollup(rows, (values) => values.length, (row) => row[key]),
    ([name, count]) => ({ name, count }),
  ).sort((a, b) => d3.descending(a.count, b.count) || d3.ascending(a.name, b.name));
}

function median(values) {
  const clean = values.filter((value) => Number.isFinite(value) && value > 0).sort(d3.ascending);
  return clean.length ? d3.median(clean) : 0;
}

function truncate(value, length = 28) {
  return value.length > length ? `${value.slice(0, length - 3)}...` : value;
}

function filteredLayers() {
  const query = state.query.trim().toLowerCase();
  return allLayers.filter((layer) => {
    const matchesQuery =
      !query ||
      layer.id.toLowerCase().includes(query) ||
      layer.displayTitle.toLowerCase().includes(query) ||
      layer.category.toLowerCase().includes(query) ||
      layer.system.toLowerCase().includes(query);
    return (
      matchesQuery &&
      (state.system === "All" || layer.system === state.system) &&
      (state.category === "All" || layer.category === state.category) &&
      (state.cadence === "All" || layer.cadence === state.cadence) &&
      (!state.timeOnly || layer.hasTime)
    );
  });
}

function setSelectedLayer(layer) {
  state.selectedLayer = layer;
  renderPreview(layer);
}

function showTooltip(event, html) {
  tooltip
    .html(html)
    .style("opacity", 1)
    .style("left", `${Math.min(event.clientX + 14, window.innerWidth - 340)}px`)
    .style("top", `${event.clientY + 14}px`);
}

function hideTooltip() {
  tooltip.style("opacity", 0);
}

function setupControls() {
  const systems = ["All", ...countBy(allLayers, "system").map((item) => item.name)];
  const categories = ["All", ...countBy(allLayers, "category").map((item) => item.name)];
  const cadences = cadenceOrder.filter((cadence) => cadence === "All" || allLayers.some((layer) => layer.cadence === cadence));

  d3.select("#system-filter")
    .selectAll("option")
    .data(systems)
    .join("option")
    .attr("value", (d) => d)
    .text((d) => d);

  d3.select("#category-filter")
    .selectAll("option")
    .data(categories)
    .join("option")
    .attr("value", (d) => d)
    .text((d) => d);

  d3.select("#cadence-filter")
    .selectAll("button")
    .data(cadences)
    .join("button")
    .attr("type", "button")
    .classed("is-active", (d) => d === state.cadence)
    .text((d) => d)
    .on("click", (_, cadence) => {
      state.cadence = cadence;
      d3.selectAll("#cadence-filter button").classed("is-active", (d) => d === cadence);
      renderAll();
    });

  d3.select("#search-input").on("input", (event) => {
    state.query = event.target.value;
    renderAll();
  });

  d3.select("#system-filter").on("change", (event) => {
    state.system = event.target.value;
    renderAll();
  });

  d3.select("#category-filter").on("change", (event) => {
    state.category = event.target.value;
    renderAll();
  });

  d3.select("#time-toggle").on("change", (event) => {
    state.timeOnly = event.target.checked;
    renderAll();
  });

  d3.select("#reset-category").on("click", () => {
    state.category = "All";
    d3.select("#category-filter").property("value", "All");
    renderAll();
  });
}

function syncControls() {
  d3.select("#system-filter").property("value", state.system);
  d3.select("#category-filter").property("value", state.category);
  d3.selectAll("#cadence-filter button").classed("is-active", (d) => d === state.cadence);
}

function clearChart(selector) {
  d3.select(selector).selectAll("*").remove();
}

function emptyChart(selector, message) {
  clearChart(selector);
  d3.select(selector).append("div").attr("class", "empty-state").text(message);
}

function renderMetrics(rows) {
  d3.select("#visible-count").text(d3.format(",")(rows.length));

  const topCategory = countBy(rows, "category")[0];
  d3.select("#top-category").text(topCategory ? `${topCategory.name} (${topCategory.count})` : "-");

  const medianYears = median(rows.map((layer) => layer.yearsActive));
  d3.select("#median-years").text(medianYears ? `${Math.round(medianYears)} years` : "-");

  const timeShare = rows.length ? d3.mean(rows, (layer) => (layer.hasTime ? 1 : 0)) : 0;
  d3.select("#time-share").text(rows.length ? d3.format(".0%")(timeShare) : "-");
}

function renderCategoryChart(rows) {
  const data = countBy(rows, "category").slice(0, 14);
  if (!data.length) return emptyChart("#category-chart", "No layers match the current filters.");

  const container = d3.select("#category-chart");
  clearChart("#category-chart");

  const width = container.node().clientWidth;
  const height = Math.max(420, data.length * 30 + 68);
  const margin = { top: 10, right: 28, bottom: 36, left: 190 };
  const innerWidth = width - margin.left - margin.right;
  const innerHeight = height - margin.top - margin.bottom;

  const svg = container.append("svg").attr("viewBox", `0 0 ${width} ${height}`).attr("role", "img");
  const g = svg.append("g").attr("transform", `translate(${margin.left},${margin.top})`);
  const x = d3.scaleLinear().domain([0, d3.max(data, (d) => d.count)]).nice().range([0, innerWidth]);
  const y = d3.scaleBand().domain(data.map((d) => d.name)).range([0, innerHeight]).padding(0.24);

  g.append("g")
    .attr("class", "axis")
    .attr("transform", `translate(0,${innerHeight})`)
    .call(d3.axisBottom(x).ticks(4).tickSizeOuter(0));

  g.append("g")
    .attr("class", "axis")
    .call(d3.axisLeft(y).tickFormat((d) => truncate(d, 25)).tickSizeOuter(0));

  g.selectAll("rect")
    .data(data)
    .join("rect")
    .attr("class", "is-clickable")
    .attr("x", 0)
    .attr("y", (d) => y(d.name))
    .attr("width", (d) => x(d.count))
    .attr("height", y.bandwidth())
    .attr("rx", 4)
    .attr("fill", (d, i) => d3.schemeTableau10[i % 10])
    .attr("opacity", (d) => (state.category === "All" || state.category === d.name ? 0.95 : 0.4))
    .on("mousemove", (event, d) => showTooltip(event, `<strong>${d.name}</strong><br>${d.count.toLocaleString()} layers`))
    .on("mouseleave", hideTooltip)
    .on("click", (_, d) => {
      state.category = d.name;
      syncControls();
      renderAll();
    });

  g.selectAll(".bar-value")
    .data(data)
    .join("text")
    .attr("class", "chart-label")
    .attr("x", (d) => x(d.count) + 7)
    .attr("y", (d) => y(d.name) + y.bandwidth() / 2 + 4)
    .text((d) => d.count);
}

function renderSystemDonut(rows) {
  const data = countBy(rows, "system");
  if (!data.length) return emptyChart("#system-donut", "No earth systems to display.");

  const container = d3.select("#system-donut");
  clearChart("#system-donut");

  const width = container.node().clientWidth;
  const height = 420;
  const radius = Math.min(width, 300) / 2 - 12;
  const svg = container.append("svg").attr("viewBox", `0 0 ${width} ${height}`).attr("role", "img");
  const centerX = Math.min(width * 0.5, 210);
  const centerY = 164;

  const pie = d3.pie().value((d) => d.count).sort(null);
  const arc = d3.arc().innerRadius(radius * 0.58).outerRadius(radius);

  svg
    .append("g")
    .attr("transform", `translate(${centerX},${centerY})`)
    .selectAll("path")
    .data(pie(data))
    .join("path")
    .attr("class", "is-clickable")
    .attr("d", arc)
    .attr("fill", (d) => colors.get(d.data.name) || colors.get("Other"))
    .attr("stroke", "#fff")
    .attr("stroke-width", 2)
    .on("mousemove", (event, d) => showTooltip(event, `<strong>${d.data.name}</strong><br>${d.data.count.toLocaleString()} layers`))
    .on("mouseleave", hideTooltip)
    .on("click", (_, d) => {
      state.system = d.data.name;
      syncControls();
      renderAll();
    });

  svg
    .append("text")
    .attr("x", centerX)
    .attr("y", centerY - 2)
    .attr("text-anchor", "middle")
    .attr("class", "chart-label")
    .style("font-size", "20px")
    .text(d3.format(",")(rows.length));

  svg
    .append("text")
    .attr("x", centerX)
    .attr("y", centerY + 18)
    .attr("text-anchor", "middle")
    .attr("class", "chart-muted")
    .text("layers");

  const legend = svg.append("g").attr("transform", `translate(12,${height - 130})`);
  const legendItem = legend
    .selectAll("g")
    .data(data)
    .join("g")
    .attr("class", "is-clickable")
    .attr("transform", (_, i) => `translate(${(i % 2) * Math.max(180, width / 2)},${Math.floor(i / 2) * 25})`)
    .on("click", (_, d) => {
      state.system = d.name;
      syncControls();
      renderAll();
    });

  legendItem.append("rect").attr("width", 12).attr("height", 12).attr("rx", 3).attr("fill", (d) => colors.get(d.name) || colors.get("Other"));
  legendItem
    .append("text")
    .attr("x", 18)
    .attr("y", 11)
    .attr("class", "chart-muted")
    .text((d) => `${truncate(d.name, 18)} - ${d.count}`);
}

function renderHistogram(rows) {
  if (!rows.length) return emptyChart("#histogram-chart", "No layer names to summarize.");
  const container = d3.select("#histogram-chart");
  clearChart("#histogram-chart");

  const width = container.node().clientWidth;
  const height = 360;
  const margin = { top: 16, right: 18, bottom: 42, left: 48 };
  const innerWidth = width - margin.left - margin.right;
  const innerHeight = height - margin.top - margin.bottom;
  const values = rows.map((layer) => layer.nameLength);
  const x = d3.scaleLinear().domain(d3.extent(values)).nice().range([0, innerWidth]);
  const bins = d3.bin().domain(x.domain()).thresholds(18)(values);
  const y = d3.scaleLinear().domain([0, d3.max(bins, (bin) => bin.length)]).nice().range([innerHeight, 0]);

  const svg = container.append("svg").attr("viewBox", `0 0 ${width} ${height}`).attr("role", "img");
  const g = svg.append("g").attr("transform", `translate(${margin.left},${margin.top})`);

  g.append("g").attr("class", "axis").attr("transform", `translate(0,${innerHeight})`).call(d3.axisBottom(x).ticks(6));
  g.append("g").attr("class", "axis").call(d3.axisLeft(y).ticks(5));

  g.selectAll("rect")
    .data(bins)
    .join("rect")
    .attr("x", (d) => x(d.x0) + 1)
    .attr("y", (d) => y(d.length))
    .attr("width", (d) => Math.max(0, x(d.x1) - x(d.x0) - 2))
    .attr("height", (d) => innerHeight - y(d.length))
    .attr("rx", 3)
    .attr("fill", "#00897b")
    .on("mousemove", (event, d) =>
      showTooltip(event, `<strong>${d.length}</strong> layers<br>${Math.round(d.x0)}-${Math.round(d.x1)} characters`),
    )
    .on("mouseleave", hideTooltip);

  svg.append("text").attr("x", width / 2).attr("y", height - 4).attr("text-anchor", "middle").attr("class", "chart-muted").text("Layer name length");
}

function renderScatter(rows) {
  const data = rows.filter((layer) => layer.yearsActive > 0);
  if (!data.length) return emptyChart("#scatter-chart", "No time-enabled layers match the current filters.");

  const container = d3.select("#scatter-chart");
  clearChart("#scatter-chart");

  const width = container.node().clientWidth;
  const height = 360;
  const margin = { top: 16, right: 20, bottom: 44, left: 52 };
  const innerWidth = width - margin.left - margin.right;
  const innerHeight = height - margin.top - margin.bottom;

  const x = d3.scaleLinear().domain([0, d3.max(data, (d) => d.yearsActive)]).nice().range([0, innerWidth]);
  const y = d3.scaleLinear().domain(d3.extent(data, (d) => d.complexity)).nice().range([innerHeight, 0]);

  const svg = container.append("svg").attr("viewBox", `0 0 ${width} ${height}`).attr("role", "img");
  const g = svg.append("g").attr("transform", `translate(${margin.left},${margin.top})`);

  g.append("g").attr("class", "axis").attr("transform", `translate(0,${innerHeight})`).call(d3.axisBottom(x).ticks(6));
  g.append("g").attr("class", "axis").call(d3.axisLeft(y).ticks(5));

  g.selectAll("circle")
    .data(data)
    .join("circle")
    .attr("class", "is-clickable")
    .attr("cx", (d) => x(d.yearsActive))
    .attr("cy", (d) => y(d.complexity))
    .attr("r", 4)
    .attr("fill", (d) => colors.get(d.system) || colors.get("Other"))
    .attr("opacity", 0.66)
    .on("mousemove", (event, d) =>
      showTooltip(
        event,
        `<strong>${d.displayTitle}</strong><br>${d.category}<br>${d.yearsActive} years - complexity ${d.complexity}`,
      ),
    )
    .on("mouseleave", hideTooltip)
    .on("click", (_, d) => setSelectedLayer(d));

  svg.append("text").attr("x", width / 2).attr("y", height - 4).attr("text-anchor", "middle").attr("class", "chart-muted").text("Years with available imagery");
  svg
    .append("text")
    .attr("transform", "rotate(-90)")
    .attr("x", -height / 2)
    .attr("y", 14)
    .attr("text-anchor", "middle")
    .attr("class", "chart-muted")
    .text("Complexity score");
}

function renderBubbleChart(rows) {
  const data = countBy(rows, "category").slice(0, 34);
  if (!data.length) return emptyChart("#bubble-chart", "No categories match the current filters.");

  const systemLookup = new Map();
  for (const category of data) {
    const categoryRows = rows.filter((layer) => layer.category === category.name);
    systemLookup.set(category.name, countBy(categoryRows, "system")[0]?.name || "Other");
  }

  const container = d3.select("#bubble-chart");
  clearChart("#bubble-chart");

  const width = container.node().clientWidth;
  const height = Math.max(430, Math.min(620, width * 0.58));
  const root = d3
    .hierarchy({ children: data })
    .sum((d) => d.count)
    .sort((a, b) => b.value - a.value);
  d3.pack().size([width, height]).padding(7)(root);

  const svg = container.append("svg").attr("viewBox", `0 0 ${width} ${height}`).attr("role", "img");
  const node = svg
    .selectAll("g")
    .data(root.leaves())
    .join("g")
    .attr("class", "is-clickable")
    .attr("transform", (d) => `translate(${d.x},${d.y})`)
    .on("mousemove", (event, d) => showTooltip(event, `<strong>${d.data.name}</strong><br>${d.data.count.toLocaleString()} layers`))
    .on("mouseleave", hideTooltip)
    .on("click", (_, d) => {
      state.category = d.data.name;
      syncControls();
      renderAll();
    });

  node
    .append("circle")
    .attr("r", (d) => d.r)
    .attr("fill", (d) => colors.get(systemLookup.get(d.data.name)) || colors.get("Other"))
    .attr("opacity", 0.86);

  node
    .filter((d) => d.r > 31)
    .append("text")
    .attr("text-anchor", "middle")
    .attr("class", "chart-label")
    .selectAll("tspan")
    .data((d) => {
      const words = truncate(d.data.name, d.r > 55 ? 28 : 18).split(" ");
      return [...words.slice(0, 3), d.data.count];
    })
    .join("tspan")
    .attr("x", 0)
    .attr("dy", (_, i) => (i === 0 ? "-0.25em" : "1.1em"))
    .text((d) => d);
}

function renderLongestTable(rows) {
  const data = [...rows].sort((a, b) => d3.descending(a.nameLength, b.nameLength)).slice(0, 12);
  const tbody = d3.select("#longest-table");

  tbody
    .selectAll("tr")
    .data(data, (d) => d.id)
    .join("tr")
    .on("click", (_, d) => setSelectedLayer(d))
    .html(
      (d) => `
        <td><div class="layer-name">${d.id}</div><div class="chart-muted">${d.displayTitle}</div></td>
        <td>${d.category}</td>
        <td>${d.cadence}</td>
        <td>${d.yearsActive || "-"}</td>
        <td>${d.nameLength}</td>
      `,
    );
}

function buildPreviewUrl(layer) {
  const params = new URLSearchParams({
    SERVICE: "WMS",
    VERSION: "1.1.1",
    REQUEST: "GetMap",
    LAYERS: layer.id,
    STYLES: "",
    FORMAT: "image/jpeg",
    SRS: "EPSG:4326",
    BBOX: "-180,-90,180,90",
    WIDTH: "900",
    HEIGHT: "450",
  });
  if (layer.hasTime && layer.defaultTime) params.set("TIME", layer.defaultTime);
  return `https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?${params.toString()}`;
}

function renderPreview(layer) {
  const fallback =
    allLayers.find((item) => item.id === "MODIS_Terra_CorrectedReflectance_TrueColor") ||
    allLayers.find((item) => item.category === "Corrected Reflectance") ||
    allLayers[0];
  const target = layer || fallback;
  if (!target) return;

  d3.select("#preview-title").text(truncate(target.displayTitle, 42));
  d3.select("#preview-image").attr("src", buildPreviewUrl(target));
  d3.select("#preview-caption").text(
    `${target.id} - ${target.category} - ${target.cadence}${target.defaultTime ? ` - ${target.defaultTime}` : ""}`,
  );
}

function renderAll() {
  syncControls();
  const rows = filteredLayers();
  renderMetrics(rows);
  renderCategoryChart(rows);
  renderSystemDonut(rows);
  renderHistogram(rows);
  renderScatter(rows);
  renderBubbleChart(rows);
  renderLongestTable(rows);

  if (!state.selectedLayer || !rows.some((layer) => layer.id === state.selectedLayer.id)) {
    const preferred = rows.find((layer) => layer.id === "MODIS_Terra_CorrectedReflectance_TrueColor") || rows[0] || allLayers[0];
    renderPreview(preferred);
  }
}

async function init() {
  try {
    const response = await fetch("data/gibs-layers.json");
    metadata = await response.json();
    allLayers = metadata.layers;

    d3.select("#total-layers").text(d3.format(",")(metadata.source.layerCount));
    d3.select("#updated-at").text(formatDate(metadata.source.retrievedAt));

    setupControls();
    renderAll();
  } catch (error) {
    console.error(error);
    d3.select("main").html(`<div class="panel"><h2>Data failed to load</h2><p>${error.message}</p></div>`);
  }
}

window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(renderAll, 180);
});

init();
