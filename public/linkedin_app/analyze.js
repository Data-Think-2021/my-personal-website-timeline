const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const FORMAT_ORDER = ["Text", "Photo", "Video", "Document"];
const MEDIA_RE = /You uploaded a (.+?) on ([A-Za-z]+ \d{1,2}, \d{4}) at (\d{1,2}:\d{2} [AP]M) \(GMT\)/;
const MONTH_INDEX = {
  january: 0, february: 1, march: 2, april: 3, may: 4, june: 5,
  july: 6, august: 7, september: 8, october: 9, november: 10, december: 11,
};
const STOP = new Set(`
a about after again all also am an and any are as at be because been before being between both but by
can could did do does doing done down during each few for from further had has have having he her here
hers him his how i if in into is it its itself just me more most my no nor not of off on once only or
other our ours out over own same she should so some such than that the their them then there these they
this those through to too under until up very was we were what when where which while who whom why will
with would you your yours
aber alle als also am an auch auf aus bei bin bis da damit dann das dass dem den der des die doch du
ein eine einem einen einer eines er es für hat habe haben hier ich ihr im in ist ja kann kein man
mein meine mit nach nicht noch nun nur oder schon sehr sein seine sich sie sind so um und uns unser
vom von vor war waren was wenn wer wie wir wird zu zum zur
linkedin post posts posting day days year years time people today
first thank thanks want something really work working one also just like make made know think going
still even much many well back way need help look looking good great new last next every always never
because thing things lot got get getting come coming take taking see seeing say said tell told
heute jahr jahre einfach immer schon mehr sehr start started share shared
`.trim().split(/\s+/));

function decodeXml(text) {
  return String(text || "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, "&");
}

function u16(view, offset) {
  return view.getUint16(offset, true);
}

function u32(view, offset) {
  return view.getUint32(offset, true);
}

async function inflateRaw(bytes) {
  if (globalThis.process?.versions?.node) {
    const { inflateRawSync } = await import("node:zlib");
    return new Uint8Array(inflateRawSync(bytes));
  }
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function unzip(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let eocd = -1;
  for (let i = data.length - 22; i >= 0; i--) {
    if (u32(view, i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("This ZIP file could not be read.");
  const entries = u16(view, eocd + 10);
  let offset = u32(view, eocd + 16);
  const files = [];
  for (let i = 0; i < entries; i++) {
    if (u32(view, offset) !== 0x02014b50) throw new Error("This ZIP file could not be read.");
    const method = u16(view, offset + 10);
    const compSize = u32(view, offset + 20);
    const nameLen = u16(view, offset + 28);
    const extraLen = u16(view, offset + 30);
    const commentLen = u16(view, offset + 32);
    const localOffset = u32(view, offset + 42);
    const name = new TextDecoder().decode(data.slice(offset + 46, offset + 46 + nameLen));
    const localNameLen = u16(view, localOffset + 26);
    const localExtraLen = u16(view, localOffset + 28);
    const start = localOffset + 30 + localNameLen + localExtraLen;
    const compressed = data.slice(start, start + compSize);
    let content = compressed;
    if (method === 8) content = await inflateRaw(compressed);
    else if (method !== 0) throw new Error(`Unsupported ZIP compression in ${name}.`);
    files.push({ name, bytes: content });
    offset += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}

export function parseCsv(text) {
  const source = String(text || "").replace(/^\uFEFF/, "").replace(/\\"/g, '""');
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (quoted) {
      if (ch === '"') {
        if (source[i + 1] === '"') {
          field += '"';
          i += 1;
        } else quoted = false;
      } else field += ch;
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (ch !== "\r") field += ch;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((item) => item.some((cell) => String(cell).trim()));
}

export function csvObjects(text, skipUntil) {
  let source = String(text || "");
  if (skipUntil) {
    const lines = source.split(/\n/);
    const index = lines.findIndex((line) => line.replace(/^\uFEFF/, "").startsWith(skipUntil));
    if (index >= 0) source = lines.slice(index).join("\n");
  }
  const rows = parseCsv(source);
  if (!rows.length) return [];
  const header = rows[0].map((cell) => cell.trim());
  return rows.slice(1).map((row) => {
    const item = {};
    header.forEach((key, i) => {
      item[key] = row[i] == null ? "" : row[i];
    });
    return item;
  });
}

function colRow(ref) {
  const col = ref.replace(/\d/g, "");
  const row = Number(ref.replace(/\D/g, ""));
  let n = 0;
  for (const ch of col) n = n * 26 + (ch.charCodeAt(0) - 64);
  return [n, row];
}

function xmlTexts(block) {
  return [...block.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((match) => decodeXml(match[1])).join("");
}

export async function parseXlsx(bytes) {
  const files = await unzip(bytes);
  const byName = Object.fromEntries(files.map((file) => [file.name.replace(/^\//, ""), file]));
  const read = (name) => {
    const file = byName[name] || byName[`xl/${name}`];
    if (!file) throw new Error(`Missing ${name} in the analytics workbook.`);
    return new TextDecoder().decode(file.bytes);
  };
  const workbook = read("xl/workbook.xml");
  const rels = read("xl/_rels/workbook.xml.rels");
  const relmap = Object.fromEntries(
    [...rels.matchAll(/Id="([^"]+)"[^>]*Target="([^"]+)"|Target="([^"]+)"[^>]*Id="([^"]+)"/g)].map((match) => {
      const id = match[1] || match[4];
      const target = match[2] || match[3];
      return [id, target];
    })
  );
  const sharedXml = byName["xl/sharedStrings.xml"] ? new TextDecoder().decode(byName["xl/sharedStrings.xml"].bytes) : "";
  const shared = [...sharedXml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((match) => xmlTexts(match[1]));
  const sheets = {};
  for (const match of workbook.matchAll(/<sheet\b([^>]*)\/?>/g)) {
    const attrs = match[1];
    const name = decodeXml((attrs.match(/\bname="([^"]+)"/) || [])[1] || "");
    const rid = (attrs.match(/\br:id="([^"]+)"/) || [])[1];
    let target = relmap[rid] || "";
    if (!target.startsWith("xl/")) target = `xl/${target.replace(/^\//, "")}`;
    const sheet = read(target);
    const rows = {};
    let maxc = 0;
    for (const cell of sheet.matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)) {
      const ref = (cell[1].match(/\br="([^"]+)"/) || [])[1];
      if (!ref) continue;
      const [col, row] = colRow(ref);
      maxc = Math.max(maxc, col);
      const type = (cell[1].match(/\bt="([^"]+)"/) || [])[1];
      const valueNode = cell[2].match(/<v\b[^>]*>([\s\S]*?)<\/v>/);
      let value = null;
      if (type === "s" && valueNode) value = shared[Number(valueNode[1])] ?? null;
      else if (type === "inlineStr") value = xmlTexts(cell[2]);
      else if (valueNode) value = decodeXml(valueNode[1]);
      rows[row] = rows[row] || {};
      rows[row][col] = value;
    }
    sheets[name] = Object.keys(rows)
      .map(Number)
      .sort((a, b) => a - b)
      .map((row) => Array.from({ length: maxc }, (_, i) => rows[row][i + 1] ?? null));
  }
  return sheets;
}

function parseShareDate(value) {
  const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
  if (!match) return null;
  return new Date(Date.UTC(+match[1], +match[2] - 1, +match[3], +match[4], +match[5], +match[6]));
}

function parseConnectionDate(value) {
  const match = String(value || "").trim().match(/^(\d{1,2}) ([A-Za-z]{3}) (\d{4})$/);
  if (!match) return null;
  const month = MONTHS.findIndex((item) => item.toLowerCase() === match[2].toLowerCase());
  if (month < 0) return null;
  return new Date(Date.UTC(+match[3], month, +match[1]));
}

function parseUsDate(value) {
  const text = String(value || "").trim();
  const us = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (us) return new Date(Date.UTC(+us[3], +us[1] - 1, +us[2]));
  if (/^\d+(\.\d+)?$/.test(text)) {
    const serial = Number(text);
    return new Date(Date.UTC(1899, 11, 30) + serial * 86400000);
  }
  return null;
}

function parseMediaDate(day, time) {
  const match = String(day).match(/^([A-Za-z]+) (\d{1,2}), (\d{4})$/);
  const clock = String(time).match(/^(\d{1,2}):(\d{2}) ([AP]M)$/);
  if (!match || !clock) return null;
  const month = MONTH_INDEX[match[1].toLowerCase()];
  if (month == null) return null;
  let hour = Number(clock[1]) % 12;
  if (clock[3] === "PM") hour += 12;
  return new Date(Date.UTC(+match[3], month, +match[2], hour, +clock[2]));
}

function isoDate(dt) {
  return dt.toISOString().slice(0, 10);
}

function yearOf(dt) {
  return dt.getUTCFullYear();
}

function monthOf(dt) {
  return dt.getUTCMonth();
}

function weekdayName(dt) {
  return WEEKDAYS[(dt.getUTCDay() + 6) % 7];
}

function seriesByYear(dates) {
  const counts = new Map();
  for (const dt of dates) counts.set(yearOf(dt), (counts.get(yearOf(dt)) || 0) + 1);
  if (!counts.size) return [];
  const years = [...counts.keys()];
  const start = Math.min(...years);
  const end = Math.max(...years);
  const rows = [];
  for (let year = start; year <= end; year++) rows.push({ year, count: counts.get(year) || 0 });
  return rows;
}

function monthlyCounts(dates, year) {
  const counts = Array(12).fill(0);
  for (const dt of dates) if (yearOf(dt) === year) counts[monthOf(dt)] += 1;
  return counts;
}

function firstLine(text, limit = 110) {
  const cleaned = String(text || "").replace(/"/g, "").replace(/\s+/g, " ").trim();
  if (!cleaned) return "Untitled post";
  return cleaned.length <= limit ? cleaned : `${cleaned.slice(0, limit - 1).trim()}…`;
}

function slugTitle(url) {
  const match = String(url || "").match(/\/posts\/[^_]+_(.+)-(?:share|ugcPost|activity)-/);
  if (!match) return "LinkedIn post";
  const words = match[1].replace(/-/g, " ").trim();
  return words ? words[0].toUpperCase() + words.slice(1) : "LinkedIn post";
}

function tokens(text) {
  return new Set((String(text || "").toLowerCase().match(/[a-z0-9]+/g) || []).filter((tok) => tok.length > 2));
}

function linkedinId(url) {
  const text = String(url || "").replace(/%3A/gi, ":");
  const match = text.match(/(?:share|ugcPost|activity)[:\-](\d{10,})/);
  return match ? match[1] : null;
}

function titleCase(label) {
  const text = label.startsWith("#") ? label : label;
  return text
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => (word.startsWith("#") ? `#${word.slice(1, 2).toUpperCase()}${word.slice(2)}` : word[0].toUpperCase() + word.slice(1)))
    .join(" ");
}

function postTerms(text) {
  const lowered = String(text || "")
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/www\.\S+/g, " ");
  const tags = [...lowered.matchAll(/#([\p{L}\p{N}_]{3,})/gu)]
    .map((match) => `#${match[1].replace(/_/g, "")}`)
    .filter((tag) => tag !== "#linkedin");
  const words = [...lowered.matchAll(/\p{L}{5,}/gu)].map((match) => match[0]).filter((word) => !STOP.has(word));
  const bigrams = [];
  for (let i = 0; i < words.length - 1; i++) bigrams.push(`${words[i]} ${words[i + 1]}`);
  return { tags: [...new Set(tags)], words: [...new Set(words)], bigrams: [...new Set(bigrams)] };
}

export function extractThemes(posts) {
  const usable = posts.filter((post) => String(post.text || "").trim().length >= 24);
  const df = new Map();
  const kind = new Map();
  for (const post of usable) {
    const { tags, words, bigrams } = postTerms(post.text);
    for (const tag of tags) {
      df.set(tag, (df.get(tag) || 0) + 1);
      kind.set(tag, "tag");
    }
    for (const gram of bigrams) {
      df.set(gram, (df.get(gram) || 0) + 1);
      kind.set(gram, kind.get(gram) || "bigram");
    }
    for (const word of words) {
      df.set(word, (df.get(word) || 0) + 1);
      kind.set(word, kind.get(word) || "word");
    }
  }
  const minWord = Math.max(4, Math.round(usable.length * 0.04));
  const maxShare = Math.max(3, Math.round(usable.length * 0.4));
  const rank = { tag: 0, bigram: 1, word: 2 };
  const candidates = [...df.entries()]
    .filter(([term, count]) => {
      if (count > maxShare) return false;
      if (kind.get(term) === "tag") return count >= 2;
      if (kind.get(term) === "bigram") return count >= 3;
      return count >= minWord;
    })
    .sort((a, b) => rank[kind.get(a[0])] - rank[kind.get(b[0])] || b[1] - a[1] || a[0].localeCompare(b[0]));

  const matches = (text, term) => {
    const { tags, words, bigrams } = postTerms(text);
    if (tags.includes(term) || words.includes(term) || bigrams.includes(term)) return true;
    if (term.startsWith("#")) return words.includes(term.slice(1));
    return false;
  };
  const selected = [];
  const remaining = new Set(usable.map((_, index) => index));
  const pick = (allowed) => {
    while (selected.length < 5 && remaining.size) {
      let best = null;
      let bestHits = [];
      for (const [term] of candidates) {
        if (selected.includes(term) || !allowed(term)) continue;
        const hits = [...remaining].filter((index) => matches(usable[index].text, term));
        if (hits.length > bestHits.length) {
          best = term;
          bestHits = hits;
        }
      }
      if (!best || bestHits.length < 2) break;
      selected.push(best);
      for (const index of bestHits) remaining.delete(index);
    }
  };
  pick((term) => kind.get(term) === "tag" && (df.get(term) || 0) >= 4);
  pick((term) => kind.get(term) !== "tag");

  const assigned = new Map();
  for (const post of posts) {
    const hits = selected
      .filter((term) => matches(post.text, term))
      .sort((a, b) => rank[kind.get(a)] - rank[kind.get(b)] || (df.get(a) || 0) - (df.get(b) || 0));
    assigned.set(post, hits[0] || null);
  }
  const counts = new Map(selected.map((term) => [term, 0]));
  let unassigned = 0;
  for (const post of posts) {
    const term = assigned.get(post);
    if (!term) unassigned += 1;
    else counts.set(term, counts.get(term) + 1);
  }
  const themes = selected
    .map((term) => ({
      label: titleCase(term.startsWith("#") ? term.slice(1) : term),
      count: counts.get(term) || 0,
      share: posts.length ? Math.round(((counts.get(term) || 0) / posts.length) * 100) : 0,
    }))
    .filter((theme) => theme.count);
  return { themes, unassigned, assigned };
}

function classifyFormats(shares, mediaEvents, year) {
  const sharesYear = shares.filter((item) => yearOf(item.dt) === year);
  const kindsByIndex = new Map();
  for (const event of mediaEvents) {
    if (yearOf(event.dt) !== year || !sharesYear.length) continue;
    let best = 0;
    let bestDelta = Infinity;
    sharesYear.forEach((share, index) => {
      const delta = Math.abs(share.dt - event.dt);
      if (delta < bestDelta) {
        best = index;
        bestDelta = delta;
      }
    });
    if (bestDelta <= 15 * 60 * 1000) {
      const set = kindsByIndex.get(best) || new Set();
      set.add(event.kind);
      kindsByIndex.set(best, set);
    }
  }
  const counts = { Text: 0, Photo: 0, Video: 0, Document: 0 };
  sharesYear.forEach((_, index) => {
    const kinds = kindsByIndex.get(index) || new Set();
    if (kinds.has("video")) counts.Video += 1;
    else if (kinds.has("feed document")) counts.Document += 1;
    else if (kinds.has("feed photo") || kinds.has("article cover photo")) counts.Photo += 1;
    else counts.Text += 1;
  });
  return FORMAT_ORDER.map((label) => ({ label, count: counts[label] }));
}

function longestGap(dates) {
  const days = [...new Set(dates.map(isoDate))].sort();
  if (days.length < 2) return null;
  let best = { days: 0, from: days[0], to: days[1] };
  for (let i = 0; i < days.length - 1; i++) {
    const gap = Math.round((Date.parse(days[i + 1]) - Date.parse(days[i])) / 86400000);
    if (gap > best.days) best = { days: gap, from: days[i], to: days[i + 1] };
  }
  return best;
}

const MONTH_FULL = {
  Jan: "January", Feb: "February", Mar: "March", Apr: "April",
  May: "May", Jun: "June", Jul: "July", Aug: "August",
  Sep: "September", Oct: "October", Nov: "November", Dec: "December",
};
const WEEK_WORDS = {
  1: "one", 2: "two", 3: "three", 4: "four", 5: "five",
  6: "six", 7: "seven", 8: "eight", 9: "nine", 10: "ten",
};

function joinList(items) {
  if (!items.length) return "";
  if (items.length === 1) return items[0];
  return `${items.slice(0, -1).join(", ")}, and ${items[items.length - 1]}`;
}

function formatDay(iso) {
  const date = new Date(`${iso}T00:00:00Z`);
  return `${date.getUTCDate()} ${MONTH_FULL[MONTHS[date.getUTCMonth()]]}`;
}

function buildStory({ year, posts, postsPrev, comments, commentsPrev, connections, connectionsPrev, peakPostsMonth, peakImpMonth, hasPerf, gap, themes, topPosts }) {
  const prev = year - 1;
  let pace = `at a similar pace to ${prev}`;
  if (postsPrev && posts >= postsPrev * 2) pace = `more than twice as often as in ${prev}`;
  else if (posts > postsPrev) pace = `more often than in ${prev}`;
  else if (posts < postsPrev) pace = `less often than in ${prev}`;
  const rose = [];
  if (comments > commentsPrev) rose.push("comments");
  if (connections > connectionsPrev) rose.push("new connections");
  const first = rose.length
    ? `You posted ${pace}, and ${rose.join(" and ")} rose with that pace.`
    : `You posted ${pace}.`;

  const busy = MONTH_FULL[MONTHS[peakPostsMonth]];
  let second = `${busy} was the busiest month to publish.`;
  if (hasPerf && peakImpMonth) {
    const reach = MONTH_FULL[peakImpMonth];
    second = busy === reach
      ? `${busy} led both publishing and reach.`
      : `${busy} was the busiest month to publish, while ${reach} still led reach, so a fuller calendar did not automatically mean more attention.`;
  }

  let third = "Publishing stayed fairly steady across the year.";
  if (gap) {
    const weeks = Math.max(1, Math.round(gap.days / 7));
    third = `The longest quiet stretch lasted nearly ${WEEK_WORDS[weeks] || weeks} weeks, and publishing resumed on ${formatDay(gap.to)}.`;
  }

  const themeNames = [...themes].sort((a, b) => b.count - a.count).map((theme) => theme.label);
  let fourth = topPosts.length
    ? "A few posts carried much of the year's reach."
    : "The year's posts are counted in the sections above.";
  if (themeNames.length) {
    fourth = topPosts.length
      ? `Most posts sat in ${joinList(themeNames)}, and a few posts carried much of the year's reach.`
      : `Most posts sat in ${joinList(themeNames)}.`;
  }
  return [first, second, third, fourth];
}

function fileKey(name) {
  return String(name || "").split("/").pop().toLowerCase();
}

function decodeText(bytes) {
  return new TextDecoder("utf-8").decode(bytes);
}

export async function loadSources(inputs) {
  const files = [];
  for (const input of inputs) {
    const name = input.name;
    const bytes = input.bytes instanceof Uint8Array ? input.bytes : new Uint8Array(input.bytes);
    if (fileKey(name).endsWith(".zip")) files.push(...(await unzip(bytes)));
    else files.push({ name, bytes });
  }
  const find = (wanted) => files.find((file) => fileKey(file.name) === wanted);
  const sharesFile = find("shares.csv");
  if (!sharesFile) throw new Error("Shares.csv is required. Upload the LinkedIn data export ZIP or Shares.csv.");
  const commentsFile = find("comments.csv");
  const connectionsFile = find("connections.csv");
  const mediaFile = find("rich_media.csv") || find("rich media.csv");
  const profileFile = find("profile.csv");
  const analyticsFile = files.find((file) => fileKey(file.name).endsWith(".xlsx"));

  const shares = csvObjects(decodeText(sharesFile.bytes))
    .map((row) => {
      const dt = parseShareDate(row.Date);
      if (!dt) return null;
      const text = row.ShareCommentary || "";
      return {
        dt,
        text,
        reshare: Boolean(String(row.SharedUrl || "").trim()),
        empty: !text.trim(),
        id: linkedinId(row.ShareLink || ""),
        url: row.ShareLink || "",
      };
    })
    .filter(Boolean);

  const comments = commentsFile
    ? csvObjects(decodeText(commentsFile.bytes))
        .map((row) => {
          const dt = parseShareDate(row.Date);
          return dt ? { dt, link: row.Link || "", length: String(row.Message || "").length } : null;
        })
        .filter(Boolean)
    : [];

  const connections = connectionsFile
    ? csvObjects(decodeText(connectionsFile.bytes), "First Name")
        .map((row) => {
          const dt = parseConnectionDate(row["Connected On"]);
          return dt
            ? {
                dt,
                company: String(row.Company || "").trim() || "(blank)",
                position: String(row.Position || "").trim() || "(blank)",
              }
            : null;
        })
        .filter(Boolean)
    : [];

  const mediaEvents = [];
  if (mediaFile) {
    const seen = new Set();
    for (const row of csvObjects(decodeText(mediaFile.bytes))) {
      const match = MEDIA_RE.exec(row["Date/Time"] || "");
      if (!match) continue;
      const dt = parseMediaDate(match[2], match[3]);
      if (!dt) continue;
      const kind = match[1].trim().toLowerCase();
      const key = `${dt.toISOString()}|${kind}`;
      if (seen.has(key)) continue;
      seen.add(key);
      mediaEvents.push({ dt, kind });
    }
  }

  let profileName = "";
  if (profileFile) {
    const rows = csvObjects(decodeText(profileFile.bytes));
    const row = rows[0] || {};
    profileName = [row["First Name"], row["Last Name"]].filter(Boolean).join(" ").trim();
  }

  const workbook = analyticsFile ? await parseXlsx(analyticsFile.bytes) : null;
  const years = [...new Set(shares.map((item) => yearOf(item.dt)))].sort((a, b) => a - b);
  return {
    shares,
    comments,
    connections,
    mediaEvents,
    workbook,
    profileName,
    years,
    hasComments: Boolean(commentsFile),
    hasConnections: Boolean(connectionsFile),
    hasMedia: Boolean(mediaFile),
    hasAnalytics: Boolean(workbook),
  };
}

function analyticsForYear(workbook, year) {
  if (!workbook?.ENGAGEMENT || !workbook?.DISCOVERY || !workbook?.FOLLOWERS) return null;
  const engagement = [];
  for (const row of workbook.ENGAGEMENT.slice(1)) {
    const dt = parseUsDate(row?.[0]);
    if (!dt) continue;
    engagement.push({
      date: isoDate(dt),
      year: yearOf(dt),
      impressions: Number(row[1] || 0),
      engagements: Number(row[2] || 0),
    });
  }
  const years = [...new Set(engagement.map((row) => row.year))];
  if (!years.includes(year)) return { availableYears: years, rows: [] };
  const rows = engagement.filter((row) => row.year === year);
  const discovery = Object.fromEntries((workbook.DISCOVERY || []).slice(1).filter((row) => row?.[0]).map((row) => [row[0], row[1]]));
  const followerHeaderIndex = workbook.FOLLOWERS.findIndex((row) => row?.[0] === "Date");
  const followerRows = [];
  if (followerHeaderIndex >= 0) {
    for (const row of workbook.FOLLOWERS.slice(followerHeaderIndex + 1)) {
      const dt = parseUsDate(row?.[0]);
      if (!dt || yearOf(dt) !== year) continue;
      followerRows.push({ date: isoDate(dt), new: Number(row[1] || 0) });
    }
  }
  const top = [];
  const posts = workbook["TOP POSTS"] || [];
  const headerIndex = posts.findIndex((row) => row?.[0] === "Post URL");
  if (headerIndex >= 0) {
    const merged = new Map();
    for (const row of posts.slice(headerIndex + 1)) {
      if (row?.[0] && row?.[1]) {
        const dt = parseUsDate(row[1]);
        if (dt) {
          const item = merged.get(row[0]) || {
            url: row[0],
            date: isoDate(dt),
            year: yearOf(dt),
            engagements: null,
            impressions: null,
          };
          item.date = isoDate(dt);
          item.year = yearOf(dt);
          item.engagements = Math.round(Number(row[2] || 0));
          merged.set(row[0], item);
        }
      }
      if (row?.[4] && row?.[5]) {
        const dt = parseUsDate(row[5]);
        if (dt) {
          const item = merged.get(row[4]) || {
            url: row[4],
            date: isoDate(dt),
            year: yearOf(dt),
            engagements: null,
            impressions: null,
          };
          item.impressions = Math.round(Number(row[6] || 0));
          item.date = isoDate(dt);
          item.year = yearOf(dt);
          merged.set(row[4], item);
        }
      }
    }
    top.push(...merged.values());
  }
  return {
    availableYears: years,
    rows,
    discovery,
    followerRows,
    totalFollowers: Number(workbook.FOLLOWERS[0]?.[1] || 0),
    top,
  };
}

function matchShare(sharesByDate, sharesById, publish, url) {
  const id = linkedinId(url);
  if (id && sharesById.has(id)) return sharesById.get(id);
  const key = isoDate(publish);
  let candidates = sharesByDate.get(key) || [];
  if (!candidates.length) {
    const prev = new Date(publish.getTime() - 86400000);
    const next = new Date(publish.getTime() + 86400000);
    candidates = [...(sharesByDate.get(isoDate(prev)) || []), ...(sharesByDate.get(isoDate(next)) || [])];
  }
  if (!candidates.length) return null;
  if (candidates.length === 1) return candidates[0];
  const slug = tokens(slugTitle(url));
  return candidates.reduce((best, share) => {
    const score = [...slug].filter((tok) => tokens(share.text).has(tok)).length;
    return score > best.score ? { share, score } : best;
  }, { share: candidates[0], score: -1 }).share;
}

export function buildReport(model, year, name = "") {
  const sharesYear = model.shares.filter((item) => yearOf(item.dt) === year);
  const commentsYear = model.comments.filter((item) => yearOf(item.dt) === year);
  const connectionsYear = model.connections.filter((item) => yearOf(item.dt) === year);
  const prev = year - 1;
  const analytics = analyticsForYear(model.workbook, year);
  const hasPerf = Boolean(analytics?.rows?.length);
  const impressions = hasPerf ? analytics.rows.reduce((sum, row) => sum + row.impressions, 0) : null;
  const engagements = hasPerf ? analytics.rows.reduce((sum, row) => sum + row.engagements, 0) : null;
  const discoveryImpressions = hasPerf && analytics.availableYears.length === 1 ? Number(analytics.discovery.Impressions || impressions) : impressions;
  const reached = hasPerf ? Number(analytics.discovery["Members reached"] || 0) : null;
  const newFollowers = hasPerf ? analytics.followerRows.reduce((sum, row) => sum + row.new, 0) : null;
  const totalFollowers = hasPerf ? analytics.totalFollowers : null;

  const monthlyPerf = MONTHS.map((month, index) => {
    const rows = hasPerf ? analytics.rows.filter((row) => Number(row.date.slice(5, 7)) === index + 1) : [];
    const monthImpressions = rows.reduce((sum, row) => sum + row.impressions, 0);
    const monthEngagements = rows.reduce((sum, row) => sum + row.engagements, 0);
    return {
      month,
      impressions: monthImpressions,
      engagements: monthEngagements,
      rate: monthImpressions ? Math.round((monthEngagements / monthImpressions) * 10000) / 100 : 0,
    };
  });

  const monthlyFollowers = [];
  let running = totalFollowers != null && newFollowers != null ? totalFollowers - newFollowers : 0;
  for (let month = 1; month <= 12; month++) {
    const added = hasPerf
      ? analytics.followerRows.filter((row) => Number(row.date.slice(5, 7)) === month).reduce((sum, row) => sum + row.new, 0)
      : 0;
    running += added;
    monthlyFollowers.push({ month: MONTHS[month - 1], new: added, total: running });
  }

  const sharesByDate = new Map();
  const sharesById = new Map();
  for (const item of model.shares) {
    const key = isoDate(item.dt);
    sharesByDate.set(key, [...(sharesByDate.get(key) || []), item]);
    if (item.id) sharesById.set(item.id, item);
  }
  const topPosts = (analytics?.top || [])
    .filter((item) => item.year === year)
    .map((item) => {
      const publish = new Date(`${item.date}T00:00:00Z`);
      const matched = matchShare(sharesByDate, sharesById, publish, item.url);
      return { ...item, title: matched ? firstLine(matched.text) : slugTitle(item.url) };
    })
    .sort((a, b) => (b.impressions || 0) - (a.impressions || 0))
    .slice(0, 3);

  const themeResult = extractThemes(sharesYear);
  const impressionsByDate = Object.fromEntries((analytics?.rows || []).map((row) => [row.date, row.impressions]));
  const postingDays = [...new Set(sharesYear.map((item) => isoDate(item.dt)))].sort();
  const postingDayImpressions = postingDays.map((day) => impressionsByDate[day] || 0);
  const sortedDayImpressions = [...postingDayImpressions].sort((a, b) => a - b);
  const medianDayImpressions = sortedDayImpressions.length ? sortedDayImpressions[Math.floor(sortedDayImpressions.length / 2)] : 0;
  const weekdayBoard = WEEKDAYS.map((dayName) => {
    const days = postingDays
      .filter((day) => weekdayName(new Date(`${day}T00:00:00Z`)) === dayName)
      .map((day) => ({
        date: day,
        posts: sharesYear.filter((item) => isoDate(item.dt) === day).length,
        impressions: impressionsByDate[day] || 0,
        above: (impressionsByDate[day] || 0) >= medianDayImpressions,
      }));
    return {
      day: dayName.slice(0, 3),
      posts: days.reduce((sum, item) => sum + item.posts, 0),
      impressions: hasPerf
        ? analytics.rows.filter((row) => weekdayName(new Date(`${row.date}T00:00:00Z`)) === dayName).reduce((sum, row) => sum + row.impressions, 0)
        : 0,
      days,
    };
  });
  const bestWeekday = weekdayBoard.reduce((best, row) => ((hasPerf ? row.impressions : row.posts) > (hasPerf ? best.impressions : best.posts) ? row : best), weekdayBoard[0]);

  const postsMonthly = monthlyCounts(model.shares.map((item) => item.dt), year);
  const peakPostsMonth = postsMonthly.indexOf(Math.max(...postsMonthly, 0));
  const peakImpMonth = monthlyPerf.reduce((best, row) => (row.impressions > best.impressions ? row : best), monthlyPerf[0]);
  const gap = longestGap(sharesYear.map((item) => item.dt));
  const postsPrev = model.shares.filter((item) => yearOf(item.dt) === prev).length;
  const commentsPrev = model.comments.filter((item) => yearOf(item.dt) === prev).length;
  const connectionsPrev = model.connections.filter((item) => yearOf(item.dt) === prev).length;

  const story = buildStory({
    year,
    posts: sharesYear.length,
    postsPrev,
    comments: commentsYear.length,
    commentsPrev,
    connections: connectionsYear.length,
    connectionsPrev,
    peakPostsMonth,
    peakImpMonth: peakImpMonth.month,
    hasPerf,
    gap,
    themes: themeResult.themes,
    topPosts,
  });

  const connectionYears = seriesByYear(model.connections.map((item) => item.dt));
  let runningConn = 0;
  const cumulative = connectionYears.map((row) => {
    runningConn += row.count;
    return { year: row.year, total: runningConn, new: row.count };
  });

  const methods = [
    "Shares, comments, and connections come from the LinkedIn CSV export. Performance and followers come from the analytics workbook when it is uploaded.",
    "Files are read in this browser only. They are not uploaded or stored.",
    "Connection names and emails are excluded from this recap.",
    "Impressions per post and engagements per post are yearly totals divided by posts published in that year. Daily impressions can include older posts still circulating.",
    "Post types come from Rich_Media.csv when it is uploaded: each post is matched to the nearest media upload within 15 minutes. Posts with no nearby upload count as text only.",
    "Themes are extracted from the posts of the selected year. Each post is counted once. Short posts without a clear theme are left out.",
  ];

  return {
    name: name || model.profileName || "Your LinkedIn recap",
    year,
    period: `1 Jan ${year} – 31 Dec ${year}`,
    hasAnalytics: hasPerf,
    hasMedia: model.hasMedia,
    hasComments: model.hasComments,
    hasConnections: model.hasConnections,
    years: model.years,
    kpis: {
      posts: sharesYear.length,
      impressions: discoveryImpressions,
      followers: totalFollowers,
      connections: model.connections.length,
      comments: commentsYear.length,
      new_connections: connectionsYear.length,
      new_followers: newFollowers,
      reached,
      engagements,
      impressions_per_post: hasPerf && sharesYear.length ? Math.round(discoveryImpressions / sharesYear.length) : null,
      engagements_per_post: hasPerf && sharesYear.length ? Math.round((engagements / sharesYear.length) * 10) / 10 : null,
    },
    compare: {
      posts: { prev: postsPrev, current: sharesYear.length },
      comments: { prev: commentsPrev, current: commentsYear.length },
      connections: { prev: connectionsPrev, current: connectionsYear.length },
    },
    story,
    months: MONTHS,
    posts_monthly: {
      prev: monthlyCounts(model.shares.map((item) => item.dt), prev),
      current: postsMonthly,
    },
    connections_monthly: monthlyCounts(model.connections.map((item) => item.dt), year),
    performance_monthly: monthlyPerf,
    followers_monthly: monthlyFollowers,
    weekday_board: weekdayBoard,
    best_weekday: { day: bestWeekday.day, impressions: bestWeekday.impressions, posts: bestWeekday.posts },
    median_day_impressions: medianDayImpressions,
    formats: model.hasMedia ? classifyFormats(model.shares, model.mediaEvents, year) : null,
    yearly: {
      posts: seriesByYear(model.shares.map((item) => item.dt)),
      comments: seriesByYear(model.comments.map((item) => item.dt)),
      connections: cumulative.map((row) => ({ year: row.year, count: row.new })),
    },
    themes: themeResult.themes,
    themes_unassigned: themeResult.unassigned,
    top_posts: topPosts,
    methods,
  };
}
