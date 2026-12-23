import { buildReport, loadSources } from "./analyze.js";

const fmt = new Intl.NumberFormat("en-US");
const $ = (id) => document.getElementById(id);
const FORMAT_COLORS = { Text: "#4c9aff", Photo: "#9cc7ff", Video: "#0a66c2", Document: "#2f6fbf" };

let model = null;
let report = null;
const collected = new Map();
let loading = false;

function showError(message) {
  for (const id of ["error", "name-error", "report-error"]) {
    $(id).textContent = message;
    $(id).classList.toggle("hidden", !message);
  }
}

function reportName() {
  const onReport = !$("report").classList.contains("hidden");
  return ((onReport ? $("report-name-input") : $("name-input")).value || "").trim();
}

function setReportName(name) {
  $("name-input").value = name;
  $("report-name-input").value = name;
}

function escapeHtml(value) {
  return String(value || "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[ch]));
}

async function filesFromList(fileList) {
  const files = [];
  for (const file of fileList) {
    files.push({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) });
  }
  return files;
}

function showChosenFiles() {
  const names = [...collected.keys()];
  $("chosen-files").innerHTML = names.map((name) => `<li>${escapeHtml(name)}</li>`).join("");
  $("chosen-files").classList.toggle("hidden", !names.length);
  $("drop-title").textContent = names.length
    ? `${names.length} file${names.length === 1 ? "" : "s"} selected`
    : "Drop files here, or choose them.";
}

function setUploadStatus(message) {
  $("upload-status").textContent = message;
  $("upload-status").classList.toggle("hidden", !message);
}

function loadSummary() {
  if (!model) return "";
  const loaded = ["Shares.csv"];
  if (model.hasConnections) loaded.push("Connections.csv");
  if (model.hasComments) loaded.push("Comments.csv");
  if (model.hasMedia) loaded.push("Rich_Media.csv");
  if (model.hasAnalytics) loaded.push("the analytics workbook");
  const missing = [];
  if (!model.hasAnalytics) missing.push("the analytics Excel file");
  if (!model.hasMedia) missing.push("Rich_Media.csv");
  let text = `Loaded ${loaded.join(", ")}.`;
  if (missing.length) text += ` Add ${missing.join(" and ")} to complete the recap.`;
  return text;
}

function nextFrame() {
  return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
}

function showNameStep() {
  $("landing").classList.add("hidden");
  $("report").classList.add("hidden");
  $("name-step").classList.remove("hidden");
  $("name-step-summary").textContent = loadSummary();
  $("period").textContent = "Enter your name to see the recap";
  window.scrollTo(0, 0);
  $("name-input").focus();
}

function showReport() {
  const name = $("name-input").value.trim();
  if (!name) {
    showError("Enter the name that should appear on the report.");
    $("name-error").scrollIntoView({ block: "center" });
    $("name-input").focus();
    return false;
  }
  showError("");
  setReportName(name);
  $("landing").classList.add("hidden");
  $("name-step").classList.add("hidden");
  $("report").classList.remove("hidden");
  $("load-summary").textContent = loadSummary();
  render($("year-select").value || model.years.at(-1));
  window.scrollTo(0, 0);
  requestAnimationFrame(renderCharts);
  return true;
}

async function handleFiles(fileList) {
  if (loading || !fileList?.length) return;
  const onReport = !$("report").classList.contains("hidden");
  const onNameStep = !$("name-step").classList.contains("hidden");
  const previousYear = $("year-select").value;
  showError("");
  for (const file of fileList) collected.set(file.name, file);
  showChosenFiles();
  const reading = `Reading ${collected.size} file${collected.size === 1 ? "" : "s"}…`;
  setUploadStatus(reading);
  if (onReport) $("load-summary").textContent = reading;
  if (onNameStep) $("name-step-summary").textContent = reading;
  $("drop").classList.add("busy");
  $("add-files-button").disabled = true;
  $("name-add-files-button").disabled = true;
  loading = true;
  try {
    await nextFrame();
    const files = await filesFromList(collected.values());
    model = await loadSources(files);
    if (!model.years.length) throw new Error("No posts were found in Shares.csv.");
    const year = model.years.includes(Number(previousYear)) ? Number(previousYear) : model.years[model.years.length - 1];
    $("year-select").innerHTML = model.years.map((item) => `<option value="${item}">${item}</option>`).join("");
    $("year-select").value = String(year);
    if (!$("name-input").value && model.profileName) setReportName(model.profileName);
    setUploadStatus("Files ready.");
    if (onReport && reportName()) {
      $("load-summary").textContent = loadSummary();
      render(year);
      window.scrollTo(0, 0);
      requestAnimationFrame(renderCharts);
    } else {
      showNameStep();
    }
  } catch (error) {
    setUploadStatus("");
    if (onReport && model) $("load-summary").textContent = loadSummary();
    if (onNameStep && model) $("name-step-summary").textContent = loadSummary();
    showError(error.message || "The files could not be read.");
    $(onReport ? "report-error" : onNameStep ? "name-error" : "error").scrollIntoView({ block: "center" });
  } finally {
    loading = false;
    $("drop").classList.remove("busy");
    $("add-files-button").disabled = false;
    $("name-add-files-button").disabled = false;
    $("file-input").value = "";
  }
}

function render(year) {
  const name = reportName();
  if (!name) return;
  report = buildReport(model, Number(year), name);
  const data = report;
  $("period").textContent = data.period;
  $("name").textContent = data.name;
  $("avatar").textContent = data.name.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase() || "LI";
  $("followers").textContent = data.kpis.followers == null ? "—" : fmt.format(data.kpis.followers);
  $("follower-gain").textContent = data.kpis.new_followers == null ? "Upload analytics to add followers" : `+${fmt.format(data.kpis.new_followers)} in ${data.year}`;
  $("total-posts").textContent = fmt.format(data.kpis.posts);
  $("posts-compare").textContent = `${fmt.format(data.compare.posts.prev)} in ${data.year - 1}`;
  $("impressions").textContent = data.kpis.impressions == null ? "—" : fmt.format(data.kpis.impressions);
  $("imp-per-post").textContent = data.kpis.impressions_per_post == null ? "Analytics workbook needed" : `${fmt.format(data.kpis.impressions_per_post)} per post`;
  $("engagements").textContent = data.kpis.engagements == null ? "—" : fmt.format(data.kpis.engagements);
  $("eng-per-post").textContent = data.kpis.engagements_per_post == null ? "Analytics workbook needed" : `${fmt.format(data.kpis.engagements_per_post)} per post`;
  $("post-count").textContent = `${data.kpis.posts} posts`;
  $("story").innerHTML = `<p>${escapeHtml(data.story.join(" "))}</p>`;
  $("methods").innerHTML = data.methods.map((line) => `<p>${escapeHtml(line)}</p>`).join("");
  $("posts-month-title").textContent = `Posts by month, ${data.year - 1} and ${data.year}`;
  $("year-chart-label").textContent = data.hasAnalytics ? "Impressions" : "Posts";
  $("week-label").textContent = data.hasAnalytics ? "Posting days x impressions" : "Posting days";

  $("week").innerHTML = data.weekday_board.map((col) => `
    <div class="day-col">
      <div class="dots">${col.days.map((day) => `<span class="dot ${day.above || !data.hasAnalytics ? "on" : ""}" title="${day.date}: ${data.hasAnalytics ? fmt.format(day.impressions) + " impressions" : day.posts + " posts"}"></span>`).join("")}</div>
      <div>${col.day}</div>
      <div class="muted" style="font-size:12px">${data.hasAnalytics ? fmt.format(col.impressions) : col.posts}</div>
    </div>`).join("");
  $("week-note").textContent = data.hasAnalytics
    ? `${data.best_weekday.day} had the most impressions, ${fmt.format(data.best_weekday.impressions)}. Bright squares are posting days at or above the median of ${fmt.format(data.median_day_impressions)} impressions.`
    : `${data.best_weekday.day} had the most posts, ${data.best_weekday.posts}.`;

  if (data.formats) {
    $("formats-wrap").classList.remove("hidden");
    const formatTotal = data.formats.reduce((sum, row) => sum + row.count, 0) || 1;
    $("formats").innerHTML = data.formats.filter((row) => row.count).map((row) => `
      <div class="fmt">
        <div class="fmt-label"><span class="swatch" style="background:${FORMAT_COLORS[row.label]}"></span>${row.label}</div>
        <div>${row.count} · ${Math.round((row.count / formatTotal) * 100)}%</div>
      </div>`).join("");
    $("formats-note").textContent = "Text, photo, video, and document posts from the media export.";
  } else {
    $("formats-wrap").classList.add("hidden");
    $("formats").innerHTML = "";
    $("formats-note").textContent = "Upload Rich_Media.csv to split posts into text, photo, video, and document.";
  }

  const rankedThemes = [...data.themes].sort((a, b) => b.count - a.count);
  $("themes").innerHTML = rankedThemes.length
    ? rankedThemes.map((theme, index) => `
      <div class="theme ${index === 0 ? "lead" : index === 1 ? "rank-2" : index === 2 ? "rank-3" : ""}" style="${index === 0 ? "grid-row: span 2" : ""}">
        <div class="name">${escapeHtml(theme.label)}</div>
        <div class="meta"><div class="n">${theme.count} posts</div><div>${theme.share}%</div></div>
      </div>`).join("")
    : `<div class="muted">Not enough repeated words or hashtags to form themes.</div>`;
  $("themes-note").textContent = `Each post is counted once. ${data.themes_unassigned} posts without a clear theme are left out.`;

  if (data.top_posts.length) {
    $("top-card").classList.remove("hidden");
    $("top-posts").innerHTML = data.top_posts.map((post, index) => `
      <a class="post" href="${escapeHtml(post.url)}" target="_blank" rel="noreferrer">
        <div class="rank">${index + 1}</div>
        <div>
          <div class="title">${escapeHtml(post.title)}</div>
        </div>
        <div class="stats">${escapeHtml(post.date)} · ${fmt.format(post.impressions || 0)} impressions · ${fmt.format(post.engagements || 0)} engagements</div>
      </a>`).join("");
  } else {
    $("top-card").classList.add("hidden");
  }

  renderCharts();
}

function size(svg) {
  const box = svg.getBoundingClientRect();
  svg.setAttribute("viewBox", `0 0 ${box.width} ${box.height}`);
  return { w: box.width, h: box.height };
}

function axis(svg, w, h, pad, max) {
  const ns = "http://www.w3.org/2000/svg";
  for (let i = 0; i <= 4; i++) {
    const y = pad.t + ((h - pad.t - pad.b) * i) / 4;
    const line = document.createElementNS(ns, "line");
    line.setAttribute("x1", pad.l); line.setAttribute("x2", w - pad.r);
    line.setAttribute("y1", y); line.setAttribute("y2", y);
    line.setAttribute("stroke", "#24324c");
    svg.appendChild(line);
    const label = document.createElementNS(ns, "text");
    label.setAttribute("x", pad.l - 8); label.setAttribute("y", y + 4);
    label.setAttribute("text-anchor", "end"); label.setAttribute("fill", "#93a0b8");
    label.setAttribute("font-size", "11");
    const value = Math.round(max - (max * i) / 4);
    label.textContent = value >= 1000 ? `${(value / 1000).toFixed(value >= 10000 ? 0 : 1)}k` : String(value);
    svg.appendChild(label);
  }
}

function drawBars(id, labels, series) {
  const svg = $(id);
  if (!svg) return;
  svg.innerHTML = "";
  const { w, h } = size(svg);
  if (!w || !h || !labels.length) return;
  const pad = { t: 12, r: 8, b: 28, l: 36 };
  const max = Math.max(...series.flatMap((s) => s.values), 1);
  axis(svg, w, h, pad, max);
  const ns = "http://www.w3.org/2000/svg";
  const groupW = (w - pad.l - pad.r) / labels.length;
  const barW = Math.min(16, (groupW - 6) / series.length);
  labels.forEach((label, i) => {
    series.forEach((s, si) => {
      const val = s.values[i];
      const bh = ((h - pad.t - pad.b) * val) / max;
      const rect = document.createElementNS(ns, "rect");
      const x = pad.l + i * groupW + (groupW - barW * series.length) / 2 + si * barW;
      rect.setAttribute("x", x);
      rect.setAttribute("y", h - pad.b - bh);
      rect.setAttribute("width", Math.max(barW - 2, 2));
      rect.setAttribute("height", bh);
      rect.setAttribute("fill", s.color);
      rect.setAttribute("rx", "2");
      svg.appendChild(rect);
    });
    if (labels.length <= 12 || i % 2 === 0 || i === labels.length - 1) {
      const text = document.createElementNS(ns, "text");
      text.setAttribute("x", pad.l + i * groupW + groupW / 2);
      text.setAttribute("y", h - 8);
      text.setAttribute("text-anchor", "middle");
      text.setAttribute("fill", "#93a0b8");
      text.setAttribute("font-size", "11");
      text.textContent = /^\d{4}$/.test(label) && labels.length > 10 ? label.slice(2) : label;
      svg.appendChild(text);
    }
  });
}

function drawArea(id, labels, values) {
  const svg = $(id);
  svg.innerHTML = "";
  const { w, h } = size(svg);
  if (!w || !h || values.length < 2) return;
  const pad = { t: 16, r: 10, b: 28, l: 40 };
  const max = Math.max(...values, 1);
  axis(svg, w, h, pad, max);
  const ns = "http://www.w3.org/2000/svg";
  const innerW = w - pad.l - pad.r;
  const innerH = h - pad.t - pad.b;
  const points = values.map((val, i) => {
    const x = pad.l + (innerW * i) / (values.length - 1);
    const y = pad.t + innerH - (innerH * val) / max;
    return [x, y];
  });
  const area = document.createElementNS(ns, "path");
  area.setAttribute("d", `M ${points[0][0]} ${h - pad.b} ` + points.map((p) => `L ${p[0]} ${p[1]}`).join(" ") + ` L ${points[points.length - 1][0]} ${h - pad.b} Z`);
  area.setAttribute("fill", "rgba(76,154,255,0.22)");
  svg.appendChild(area);
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", points.map((p, i) => (i ? "L" : "M") + p[0] + " " + p[1]).join(" "));
  path.setAttribute("fill", "none");
  path.setAttribute("stroke", "#4c9aff");
  path.setAttribute("stroke-width", "2.5");
  svg.appendChild(path);
  labels.forEach((label, i) => {
    const text = document.createElementNS(ns, "text");
    text.setAttribute("x", points[i][0]);
    text.setAttribute("y", h - 8);
    text.setAttribute("text-anchor", "middle");
    text.setAttribute("fill", "#93a0b8");
    text.setAttribute("font-size", "11");
    text.textContent = label;
    svg.appendChild(text);
  });
}

function polar(cx, cy, r, angle) {
  const rad = ((angle - 90) * Math.PI) / 180;
  return [cx + r * Math.cos(rad), cy + r * Math.sin(rad)];
}

function donutSlice(cx, cy, rOuter, rInner, start, end) {
  const large = end - start > 180 ? 1 : 0;
  const [x1, y1] = polar(cx, cy, rOuter, start);
  const [x2, y2] = polar(cx, cy, rOuter, end);
  const [x3, y3] = polar(cx, cy, rInner, end);
  const [x4, y4] = polar(cx, cy, rInner, start);
  return `M ${x1} ${y1} A ${rOuter} ${rOuter} 0 ${large} 1 ${x2} ${y2} L ${x3} ${y3} A ${rInner} ${rInner} 0 ${large} 0 ${x4} ${y4} Z`;
}

function drawPie(id, rows) {
  const svg = $(id);
  svg.innerHTML = "";
  const { w, h } = size(svg);
  if (!w || !h) return;
  const ns = "http://www.w3.org/2000/svg";
  const cx = w / 2;
  const cy = h / 2;
  const rOuter = Math.min(w, h) / 2 - 4;
  const rInner = rOuter * 0.62;
  const slices = rows.filter((row) => row.count);
  const total = slices.reduce((sum, row) => sum + row.count, 0) || 1;
  let angle = 0;
  slices.forEach((row) => {
    const sweep = (row.count / total) * 360;
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", donutSlice(cx, cy, rOuter, rInner, angle, angle + sweep));
    path.setAttribute("fill", FORMAT_COLORS[row.label] || "#4c9aff");
    svg.appendChild(path);
    angle += sweep;
  });
  const totalText = document.createElementNS(ns, "text");
  totalText.setAttribute("x", cx);
  totalText.setAttribute("y", cy - 2);
  totalText.setAttribute("text-anchor", "middle");
  totalText.setAttribute("fill", "#f4f7fb");
  totalText.setAttribute("font-size", "22");
  totalText.setAttribute("font-weight", "700");
  totalText.textContent = String(total);
  svg.appendChild(totalText);
}

function renderCharts() {
  if (!report) return;
  if (report.formats) drawPie("formats-pie", report.formats);
  drawArea(
    "year-impressions",
    report.months,
    report.hasAnalytics ? report.performance_monthly.map((d) => d.impressions) : report.posts_monthly.current
  );
  drawBars("posts-year", report.yearly.posts.map((d) => String(d.year)), [{ values: report.yearly.posts.map((d) => d.count), color: "#4c9aff" }]);
  drawBars("connections-year", report.yearly.connections.map((d) => String(d.year)), [{ values: report.yearly.connections.map((d) => d.count), color: "#4c9aff" }]);
  drawBars("posts-month", report.months, [
    { values: report.posts_monthly.prev, color: "#3a4d6d" },
    { values: report.posts_monthly.current, color: "#4c9aff" },
  ]);
}

$("file-input").addEventListener("change", (event) => handleFiles(event.target.files));
$("drop").addEventListener("click", (event) => {
  if (event.target.closest("label, input, button, a")) return;
  $("file-input").click();
});
$("drop").addEventListener("dragover", (event) => {
  event.preventDefault();
  $("drop").classList.add("over");
});
$("drop").addEventListener("dragleave", () => $("drop").classList.remove("over"));
$("drop").addEventListener("drop", (event) => {
  event.preventDefault();
  $("drop").classList.remove("over");
  handleFiles(event.dataTransfer.files);
});
$("add-files-button").addEventListener("click", () => $("file-input").click());
$("name-add-files-button").addEventListener("click", () => $("file-input").click());
document.addEventListener("dragover", (event) => event.preventDefault());
document.addEventListener("drop", (event) => {
  event.preventDefault();
  if (event.target.closest("#drop")) return;
  handleFiles(event.dataTransfer.files);
});
$("year-select").addEventListener("change", (event) => render(event.target.value));
$("name-form").addEventListener("submit", (event) => {
  event.preventDefault();
  if (model) showReport();
});
$("report-name-input").addEventListener("change", () => {
  const name = $("report-name-input").value.trim();
  if (!name) {
    $("report-name-input").value = report?.name || "";
    showError("Enter the name that should appear on the report.");
    return;
  }
  showError("");
  setReportName(name);
  if (model) render($("year-select").value || model.years.at(-1));
});
function recapFileName() {
  const year = report?.year || "recap";
  const name = (report?.name || "linkedin-wrapped")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "linkedin-wrapped";
  return `${name}-linkedin-wrapped-${year}.png`;
}

async function downloadImage() {
  const button = $("image-button");
  const wrap = document.querySelector(".wrap");
  if (!window.htmlToImage || !wrap || !report) return;
  const previous = button.textContent;
  button.disabled = true;
  button.textContent = "Preparing image…";
  document.body.classList.add("share-capture");
  try {
    renderCharts();
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const width = Math.ceil(Math.max(wrap.scrollWidth, wrap.offsetWidth, wrap.getBoundingClientRect().width));
    const height = Math.ceil(Math.max(wrap.scrollHeight, wrap.offsetHeight, wrap.getBoundingClientRect().height));
    const dataUrl = await window.htmlToImage.toPng(wrap, {
      backgroundColor: "#070b16",
      pixelRatio: 2,
      cacheBust: true,
      width,
      height,
      style: {
        width: `${width}px`,
        height: `${height}px`,
        maxWidth: "none",
        margin: "0",
        transform: "none",
      },
    });
    const link = document.createElement("a");
    link.download = recapFileName();
    link.href = dataUrl;
    link.click();
  } catch (error) {
    button.textContent = "Image download failed";
    await new Promise((resolve) => setTimeout(resolve, 1800));
  } finally {
    document.body.classList.remove("share-capture");
    renderCharts();
    button.disabled = false;
    button.textContent = previous;
  }
}

$("image-button").addEventListener("click", downloadImage);
function resetUpload() {
  model = null;
  report = null;
  collected.clear();
  showChosenFiles();
  setUploadStatus("");
  showError("");
  setReportName("");
  $("load-summary").textContent = "";
  $("name-step-summary").textContent = "";
  $("report").classList.add("hidden");
  $("name-step").classList.add("hidden");
  $("landing").classList.remove("hidden");
  $("file-input").value = "";
  $("period").textContent = "Upload your export to start";
  $("upload-card").scrollIntoView({ block: "start" });
}
$("reset-button").addEventListener("click", resetUpload);
$("name-reset-button").addEventListener("click", resetUpload);
window.addEventListener("resize", renderCharts);
