const assert = require("assert");
const { spawn } = require("child_process");
const fs = require("fs/promises");
const http = require("http");
const net = require("net");
const os = require("os");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const HOST = "127.0.0.1";

async function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on("error", reject);
    server.listen(0, HOST, () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

function requestJson(port, pathname, options = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: HOST,
        port,
        path: pathname,
        method: options.method || "GET",
        headers: { Accept: "application/json", ...(options.headers || {}) }
      },
      (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          body += chunk;
        });
        res.on("end", () => {
          resolve({
            status: res.statusCode,
            body: body ? JSON.parse(body) : {}
          });
        });
      }
    );
    req.on("error", reject);
    req.end(options.body || "");
  });
}

async function waitForServer(child) {
  let output = "";
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`server did not start\n${output}`));
    }, 5000);

    child.stdout.on("data", (chunk) => {
      output += chunk.toString();
      if (output.includes("http://")) {
        clearTimeout(timer);
        resolve();
      }
    });

    child.stderr.on("data", (chunk) => {
      output += chunk.toString();
    });

    child.on("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`server exited early with ${code}\n${output}`));
    });
  });
}

async function withServer(dataDir, run) {
  const port = await getFreePort();
  const child = spawn(process.execPath, ["server.js"], {
    cwd: ROOT,
    env: { ...process.env, HOST, PORT: String(port), WEIYU_DATA_DIR: dataDir },
    stdio: ["ignore", "pipe", "pipe"]
  });

  try {
    await waitForServer(child);
    await run(port);
  } finally {
    child.kill();
  }
}

async function main() {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "weiyu-records-"));
  const recordsPath = path.join(dataDir, "records.md");
  await fs.writeFile(path.join(dataDir, "tanks.json"), `${JSON.stringify(["60方", "110"], null, 2)}\n`, "utf8");
  await fs.writeFile(
    recordsPath,
    [
      "# 鱼缸日历记录",
      "",
      "| 日期 | 鱼缸 |",
      "| --- | --- |",
      "| 2026-05-31 | 60方💧 |",
      "| 2026-06-01 | 60方🍞 |",
      "| 2026-06-02 | 110💧🍞 |",
      "| 2026-07-01 | 60方 |",
      ""
    ].join("\n"),
    "utf8"
  );

  await withServer(dataDir, async (port) => {
    const response = await requestJson(port, "/api/records?keepMonth=2026-06", { method: "DELETE" });
    assert.strictEqual(response.status, 200);
    assert.deepStrictEqual(response.body, { keepMonth: "2026-06", removed: 2 });

    const after = await fs.readFile(recordsPath, "utf8");
    assert.match(after, /\| 2026-06-01 \| 60方🍞 \|/);
    assert.match(after, /\| 2026-06-02 \| 110💧🍞 \|/);
    assert.doesNotMatch(after, /2026-05-31/);
    assert.doesNotMatch(after, /2026-07-01/);
  });
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
