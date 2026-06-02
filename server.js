// 使用 Node.js 内置模块搭建一个无额外依赖的本地 HTTP 服务。
const http = require("http");
const fs = require("fs/promises");
const path = require("path");

// 服务监听地址；可通过环境变量覆盖，方便本地调试或部署时调整端口。
const PORT = Number(process.env.PORT || 8961);
const HOST = process.env.HOST || "127.0.0.1";

// 项目目录约定：public 存放前端静态资源，data 存放持久化数据文件。
const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, "public");
const DATA_DIR = process.env.WEIYU_DATA_DIR ? path.resolve(process.env.WEIYU_DATA_DIR) : path.join(ROOT, "data");
const DATA_FILE = path.join(DATA_DIR, "records.md");
const TANKS_FILE = path.join(DATA_DIR, "tanks.json");

// 首次启动或配置文件损坏时使用的默认鱼缸选项。
const DEFAULT_TANK_OPTIONS = ["60方", "110", "120"];

// 记录项可附带的操作图标，用于标识换水、喂食等状态。
const RECORD_ACTIONS = [
  { key: "water", icon: "💧" },
  { key: "feed", icon: "🍞" }
];

// 运行期缓存，减少重复读取磁盘；写入成功后会同步更新缓存。
let recordsCache = null;
let tankOptionsCache = null;

// 串行化写文件操作，避免并发请求同时覆盖 records.md 或 tanks.json。
let writeQueue = Promise.resolve();

// 常见静态资源的响应类型映射。
const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml; charset=utf-8"
};

/**
 * 统一输出 JSON 响应，并禁止浏览器缓存接口结果。
 * @param {import("http").ServerResponse} res HTTP 响应对象。
 * @param {number} status HTTP 状态码。
 * @param {object} payload 需要序列化输出的 JSON 数据。
 */
function json(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  res.end(body);
}

/**
 * 校验日期字符串是否为真实存在的 YYYY-MM-DD 日期。
 * @param {string} value 待校验的日期字符串。
 * @returns {boolean} 日期合法时返回 true。
 */
function isDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/**
 * 校验月份参数格式，接口按 YYYY-MM 查询月度记录。
 * @param {string} value 待校验的月份字符串。
 * @returns {boolean} 月份格式正确时返回 true。
 */
function isMonth(value) {
  return /^\d{4}-\d{2}$/.test(value);
}

/**
 * 将数组或中文/英文逗号分隔的字符串统一整理为去重后的鱼缸名称列表。
 * @param {Array<string>|string} value 原始鱼缸名称列表或分隔字符串。
 * @returns {string[]} 去重并清理空白后的鱼缸名称列表。
 */
function uniqueTankNames(value) {
  const values = Array.isArray(value) ? value : String(value || "").split(/[、,，\s]+/);
  return [...new Set(values.map((item) => String(item).trim()).filter(Boolean))];
}

/**
 * 解析 Markdown 中的单个鱼缸记录，例如 “60方💧🍞” 会拆成名称和操作状态。
 * @param {string} value Markdown 表格中的单个鱼缸记录文本。
 * @returns {{name: string, water: boolean, feed: boolean}} 标准化后的鱼缸记录对象。
 */
function parseRecordToken(value) {
  const raw = String(value || "").trim();
  const record = {
    name: raw,
    water: raw.includes("💧"),
    feed: raw.includes("🍞")
  };

  record.name = RECORD_ACTIONS.reduce((name, action) => name.replaceAll(action.icon, ""), record.name)
    .replace(/[()（）\[\]【】]/g, "")
    .trim();

  return record;
}

/**
 * 将前端请求、旧格式字符串或 Markdown 解析结果统一转换为标准记录数组。
 * options 控制输出顺序，并过滤掉当前配置中不存在的鱼缸。
 * @param {Array<object|string>|string} value 待整理的记录数据。
 * @param {string[]} [options] 当前可用的鱼缸名称列表，同时决定输出顺序。
 * @returns {{name: string, water: boolean, feed: boolean}[]} 标准化后的记录数组。
 */
function normalizeRecordItems(value, options = tankOptionsCache || DEFAULT_TANK_OPTIONS) {
  const rows = Array.isArray(value) ? value : String(value || "").split(/[、,，]+/);
  const byName = new Map();

  for (const row of rows) {
    const parsed = typeof row === "object" && row
      ? {
          name: String(row.name || row.tank || row.value || "").trim(),
          water: Boolean(row.water),
          feed: Boolean(row.feed)
        }
      : parseRecordToken(row);

    if (!parsed.name) continue;
    const existing = byName.get(parsed.name);
    byName.set(parsed.name, {
      name: parsed.name,
      water: Boolean(parsed.water || existing?.water),
      feed: Boolean(parsed.feed || existing?.feed)
    });
  }

  return options.map((name) => byName.get(name)).filter(Boolean);
}

/**
 * 将标准记录对象还原成 Markdown 表格中使用的紧凑显示文本。
 * @param {{name: string, water?: boolean, feed?: boolean}} item 单条标准鱼缸记录。
 * @returns {string} 用于写入 Markdown 的记录文本。
 */
function formatRecordItem(item) {
  const icons = RECORD_ACTIONS.filter((action) => item[action.key]).map((action) => action.icon).join("");
  return `${item.name}${icons}`;
}

/**
 * 整理鱼缸配置请求，保留 previousName 以便后续迁移历史记录中的旧名称。
 * @param {Array<object|string>} value 前端提交的鱼缸配置列表。
 * @returns {{name: string, previousName: string}[]} 去重后的鱼缸配置列表。
 */
function normalizeTankPayload(value) {
  const rows = Array.isArray(value) ? value : [];
  const seen = new Set();
  const tanks = [];
  for (const row of rows) {
    const name = String(typeof row === "object" && row ? row.name : row).trim();
    const previousName = String(typeof row === "object" && row ? row.previousName || "" : "").trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    tanks.push({ name, previousName });
  }
  return tanks;
}

/**
 * 从 records.md 的表格行中解析日期和鱼缸记录。
 * @param {string} markdown records.md 文件内容。
 * @param {string[]} options 当前可用的鱼缸名称列表。
 * @returns {Record<string, {name: string, water: boolean, feed: boolean}[]>} 以日期为键的记录映射。
 */
function parseRecords(markdown, options) {
  const records = {};
  const lines = markdown.split(/\r?\n/);
  for (const line of lines) {
    const match = line.match(/^\|\s*(\d{4}-\d{2}-\d{2})\s*\|\s*([^|]+?)\s*\|$/);
    if (!match) continue;
    const date = match[1];
    const tanks = normalizeRecordItems(match[2], options);
    if (isDate(date) && tanks.length > 0) {
      records[date] = tanks;
    }
  }
  return records;
}

/**
 * 将内存中的记录对象渲染回 Markdown 表格，保持数据文件可读、可手动编辑。
 * @param {Record<string, Array<object|string>>} records 以日期为键的记录映射。
 * @returns {string} 可写入 records.md 的 Markdown 文本。
 */
function renderRecords(records) {
  const rows = Object.entries(records)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, tanks]) => `| ${date} | ${normalizeRecordItems(tanks).map(formatRecordItem).join("、")} |`)
    .join("\n");

  return [
    "# 鱼缸日历记录",
    "",
    "| 日期 | 鱼缸 |",
    "| --- | --- |",
    rows,
    ""
  ]
    .filter((line, index, arr) => !(line === "" && arr[index - 1] === ""))
    .join("\n");
}

/**
 * 确保 data 目录和两个数据文件存在；首次运行时自动创建默认内容。
 */
async function ensureDataFile() {
  await fs.mkdir(DATA_DIR, { recursive: true });
  try {
    await fs.access(DATA_FILE);
  } catch {
    await fs.writeFile(DATA_FILE, renderRecords({}), "utf8");
  }

  try {
    await fs.access(TANKS_FILE);
  } catch {
    await fs.writeFile(TANKS_FILE, `${JSON.stringify(DEFAULT_TANK_OPTIONS, null, 2)}\n`, "utf8");
  }
}

/**
 * 读取鱼缸选项，优先使用缓存；JSON 损坏时回退到默认选项并重写配置文件。
 */
async function loadTankOptions() {
  if (tankOptionsCache) return tankOptionsCache;
  await ensureDataFile();
  try {
    const data = JSON.parse(await fs.readFile(TANKS_FILE, "utf8"));
    tankOptionsCache = uniqueTankNames(data);
  } catch {
    tankOptionsCache = DEFAULT_TANK_OPTIONS;
    await persistTankOptions(tankOptionsCache);
  }
  return tankOptionsCache;
}

/**
 * 持久化鱼缸选项，并通过写入队列保证多个写操作按顺序执行。
 * @param {Array<string>|string} options 需要保存的鱼缸名称列表。
 * @returns {Promise<void>} 写入完成后 resolve。
 */
async function persistTankOptions(options) {
  tankOptionsCache = uniqueTankNames(options);
  writeQueue = writeQueue.then(() => fs.writeFile(TANKS_FILE, `${JSON.stringify(tankOptionsCache, null, 2)}\n`, "utf8"));
  await writeQueue;
}

/**
 * 读取全部日历记录，首次读取后缓存在内存中。
 */
async function loadRecords() {
  if (recordsCache) return recordsCache;
  await ensureDataFile();
  const tankOptions = await loadTankOptions();
  const markdown = await fs.readFile(DATA_FILE, "utf8");
  recordsCache = parseRecords(markdown, tankOptions);
  return recordsCache;
}

/**
 * 将全部日历记录写回 Markdown 文件。
 * @param {Record<string, Array<object|string>>} records 需要持久化的日历记录。
 * @returns {Promise<void>} 写入完成后 resolve。
 */
async function persistRecords(records) {
  writeQueue = writeQueue.then(() => fs.writeFile(DATA_FILE, renderRecords(records), "utf8"));
  await writeQueue;
}

/**
 * 读取并解析 JSON 请求体，同时限制体积，避免异常大请求占用过多内存。
 * @param {import("http").IncomingMessage} req HTTP 请求对象。
 * @returns {Promise<object>} 解析后的 JSON 请求体；空请求体返回空对象。
 * @throws {Error} 请求体过大或 JSON 格式不正确时抛出错误。
 */
async function readBody(req) {
  let body = "";
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 16 * 1024) {
      throw new Error("REQUEST_TOO_LARGE");
    }
  }
  return body ? JSON.parse(body) : {};
}

/**
 * 处理所有 /api/ 开头的接口请求。
 * @param {import("http").IncomingMessage} req HTTP 请求对象。
 * @param {import("http").ServerResponse} res HTTP 响应对象。
 * @param {URL} url 已解析的请求 URL。
 * @returns {Promise<void>} 接口响应写入完成后 resolve。
 */
async function handleApi(req, res, url) {
  // 获取当前鱼缸选项列表。
  if (req.method === "GET" && url.pathname === "/api/tanks") {
    const tanks = await loadTankOptions();
    return json(res, 200, { tanks });
  }

  // 更新鱼缸选项，并同步迁移/过滤历史记录中的鱼缸名称。
  if (req.method === "PUT" && url.pathname === "/api/tanks") {
    let payload;
    try {
      payload = await readBody(req);
    } catch (error) {
      const message = error.message === "REQUEST_TOO_LARGE" ? "请求体过大" : "JSON 格式不正确";
      return json(res, 400, { error: message });
    }

    const tankRows = normalizeTankPayload(payload.tanks);
    const nextTanks = tankRows.map((item) => item.name);
    if (nextTanks.some((item) => item.length > 20)) {
      return json(res, 400, { error: "鱼缸名称最多 20 个字符" });
    }

    const records = await loadRecords();
    const renameMap = new Map();
    for (const row of tankRows) {
      if (row.previousName && row.previousName !== row.name) renameMap.set(row.previousName, row.name);
    }
    const allowed = new Set(nextTanks);

    // 鱼缸重命名后，历史记录也要跟随新名称；被删除的鱼缸会从历史记录中移除。
    for (const [date, tanks] of Object.entries(records)) {
      const renamed = normalizeRecordItems(tanks).map((tank) => ({
        ...tank,
        name: renameMap.get(tank.name) || tank.name
      }));
      const normalized = normalizeRecordItems(renamed, nextTanks).filter((tank) => allowed.has(tank.name));
      if (normalized.length) {
        records[date] = normalized;
      } else {
        delete records[date];
      }
    }

    await persistTankOptions(nextTanks);
    await persistRecords(records);
    return json(res, 200, { tanks: nextTanks });
  }

  // 按月份查询记录，返回该月所有日期及当前鱼缸配置。
  if (req.method === "GET" && url.pathname === "/api/records") {
    const month = url.searchParams.get("month");
    if (!month || !isMonth(month)) {
      return json(res, 400, { error: "month 参数格式应为 YYYY-MM" });
    }

    const records = await loadRecords();
    const tankOptions = await loadTankOptions();
    const monthlyRecords = {};
    for (const [date, tank] of Object.entries(records)) {
      if (date.startsWith(month)) {
        monthlyRecords[date] = normalizeRecordItems(tank, tankOptions);
      }
    }
    return json(res, 200, { records: monthlyRecords, tanks: tankOptions });
  }

  // 清理非指定月份的记录，用于保留当月数据并删除历史数据。
  if (req.method === "DELETE" && url.pathname === "/api/records") {
    const keepMonth = url.searchParams.get("keepMonth");
    if (!keepMonth || !isMonth(keepMonth)) {
      return json(res, 400, { error: "keepMonth 参数格式应为 YYYY-MM" });
    }

    const records = await loadRecords();
    const before = Object.keys(records).length;
    for (const date of Object.keys(records)) {
      if (!date.startsWith(keepMonth)) {
        delete records[date];
      }
    }
    const removed = before - Object.keys(records).length;
    await persistRecords(records);
    return json(res, 200, { keepMonth, removed });
  }

  // 新增或覆盖指定日期的记录。
  if (req.method === "PUT" && url.pathname === "/api/records") {
    let payload;
    try {
      payload = await readBody(req);
    } catch (error) {
      const message = error.message === "REQUEST_TOO_LARGE" ? "请求体过大" : "JSON 格式不正确";
      return json(res, 400, { error: message });
    }

    const { date } = payload;
    const tankOptions = await loadTankOptions();
    const tanks = normalizeRecordItems(payload.records || payload.tanks || payload.tank, tankOptions);
    if (!isDate(date) || tanks.length === 0) {
      return json(res, 400, { error: "日期或鱼缸选项不正确" });
    }

    const records = await loadRecords();
    records[date] = tanks;
    await persistRecords(records);
    return json(res, 200, { date, tanks });
  }

  // 删除指定日期的记录。
  if (req.method === "DELETE" && url.pathname.startsWith("/api/records/")) {
    const date = decodeURIComponent(url.pathname.replace("/api/records/", ""));
    if (!isDate(date)) {
      return json(res, 400, { error: "日期格式不正确" });
    }

    const records = await loadRecords();
    delete records[date];
    await persistRecords(records);
    return json(res, 200, { date, removed: true });
  }

  return json(res, 404, { error: "接口不存在" });
}

/**
 * 提供 public 目录下的静态文件，并对路径做归一化校验防止目录穿越。
 * @param {import("http").IncomingMessage} req HTTP 请求对象。
 * @param {import("http").ServerResponse} res HTTP 响应对象。
 * @param {URL} url 已解析的请求 URL。
 * @returns {Promise<void>} 静态资源响应写入完成后 resolve。
 */
async function serveStatic(req, res, url) {
  const safePath = url.pathname === "/" ? "/index.html" : decodeURIComponent(url.pathname);
  const filePath = path.normalize(path.join(PUBLIC_DIR, safePath));
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  try {
    const stat = await fs.stat(filePath);
    if (!stat.isFile()) throw new Error("Not file");

    const ext = path.extname(filePath);
    // HTML 不缓存，确保页面改动能立即生效；带 hash 或固定资源则使用长期缓存。
    res.writeHead(200, {
      "Content-Type": mimeTypes[ext] || "application/octet-stream",
      "Cache-Control": ext === ".html" ? "no-cache" : "public, max-age=31536000, immutable"
    });
    const file = await fs.readFile(filePath);
    res.end(file);
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not found");
  }
}

// 创建 HTTP 服务：API 请求交给 handleApi，其余请求尝试按静态资源处理。
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (url.pathname.startsWith("/api/")) {
      await handleApi(req, res, url);
      return;
    }
    await serveStatic(req, res, url);
  } catch (error) {
    console.error(error);
    json(res, 500, { error: "服务器内部错误" });
  }
});

// 启动前先准备数据文件，初始化失败时终止进程并输出错误。
ensureDataFile()
  .then(() => {
    server.listen(PORT, HOST, () => {
      console.log(`鱼缸日历已启动：http://${HOST}:${PORT}`);
    });
  })
  .catch((error) => {
    console.error("初始化数据文件失败", error);
    process.exit(1);
  });
