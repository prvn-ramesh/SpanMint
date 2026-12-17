import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";

const db =
  process.env.TEST_DATABASE_URL ||
  "sqlite:///" + join(mkdtempSync(join(tmpdir(), "spanmint-")), "db.sqlite");
async function start(t) {
  const proc = spawn(process.execPath, ["server.js"], {
    env: {
      ...process.env,
      PORT: 0,
      HOST: "127.0.0.1",
      SECURE_COOKIE: "false",
      DATABASE_URL: db,
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  t.after(() => proc.kill());
  const msg = await Promise.race([
    once(proc.stdout, "data"),
    once(proc, "exit").then(() => {
      throw Error("Startup failed");
    }),
  ]);
  return "http://127.0.0.1:" + msg[0].toString().trim().split(" ").at(-1);
}
function client(base) {
  let cookie = "";
  return async (path, data = {}, status = 200, secret = "") => {
    const response = await fetch(base + "/api/" + path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        cookie,
        authorization: "Bearer " + secret,
      },
      body: JSON.stringify(data),
    });
    cookie = response.headers.get("set-cookie")?.split(";")[0] ?? cookie;
    const body = await response.json();
    assert.equal(response.status, status, JSON.stringify(body));
    return body;
  };
}
test("accounts, access controls, key rotation and scoped traces", async (t) => {
  const base = await start(t),
    owner = client(base),
    guest = client(base);
  const account = {
    email: "owner@example.com",
    name: "Owner",
    password: "testpass123",
  };
  await owner("signup", account);
  const project = (await owner("state")).projects[0].id;
  const { secret } = await owner("key", { project, name: "test" });
  await guest("traces", { name: "abc" }, 401);
  const trace = {
    name: "chat",
    environment: "qa",
    tags: ["voice"],
    type: "AGENT",
    spans: [{ name: "tool", type: "TOOL" }],
    tokens: 35,
    sessionId: "s",
    input: "Hello",
  };
  const { id } = await guest("traces", trace, 200, secret);
  await guest("traces", { ...trace, id, tokens: 44 }, 200, secret);
  assert.equal((await owner("data", { project })).traces.length, 1);
  assert.equal((await owner("data", { project })).traces[0].tokens, 44);
  assert.equal((await owner("data", { project })).traces[0].input, undefined);
  assert.equal((await owner("detail", { project, id })).input, "Hello");
  const obs = (await owner("data", { project, observations: true })).traces[0];
  assert.equal(obs.environment, "qa");
  assert.equal(obs.spans[0].type, "TOOL");
  assert.deepEqual(obs.tags, ["voice"]);
  const second = await owner("project", { project, name: "isolated" });
  assert.equal((await owner("data", { project: second.id })).traces.length, 0);
  await owner("detail", { project: second.id, id }, 404);
  const email = "guest@example.com";
  const { invite } = await owner("invite", { project, email, role: "Viewer" });
  await owner("accept", { invite }, 403);
  await guest("signup", { ...account, email, invite });
  await guest("data", { project }, 403);
  await guest("accept", { invite });
  await guest("accept", { invite }, 403);
  await guest("data", { project });
  await guest("add", { project, trace }, 403);
  await guest("key", { project, name: "test" }, 403);
  const uid = (await guest("state")).user.id;
  await owner("role", { project, id: uid, role: "Member" });
  await guest("add", { project, trace });
  await owner("role", { project, id: uid, role: "Remove" });
  await guest("data", { project }, 403);
  await owner("revoke", {
    project,
    id: (await owner("keys", { project }))[0].id,
  });
  await owner("traces", trace, 401, secret);
  await owner("logout");
  await owner("data", { project }, 401);
  await owner("login", account);
  await owner("data", { project });
});
test("browser walkthrough", { skip: !process.env.BROWSER_TEST }, async (t) => {
  const base = await start(t);
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH,
  });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e));
  const click = (action) => page.click('[data-do="' + action + '"]');
  await page.goto(base);
  await click("Sessions");
  await page.locator("tbody tr").first().click();
  await page.waitForSelector('[data-do="clear"]');
  await click("signup");
  for (const [k, v] of Object.entries({
    name: "Browser",
    email: "browser@example.org",
    password: "testpassword",
  }))
    await page.fill('[name="' + k + '"]', v);
  await page.click("form button");
  await page.waitForSelector("[data-do=add]");
  await click("add");
  await page.click("form button");
  await page.locator("tbody tr").first().click();
  await page.waitForSelector('dialog h2:text("chat")');
  await click("close");
  await page.click('[data-tr="expand:root"]');
  await page.check("[data-pick=root][value=True]");
  await page.fill("#traceQuery", "env:production");
  await page.selectOption("#auto", "5");
  const send = async (path, data) =>
    (await page.request.post(base + "/api/" + path, { data })).json();
  const project = (await send("state", {})).projects[0].id;
  await send("add", {
    project,
    trace: {
      name: "live",
      environment: "production",
      type: "AGENT",
      input: { text: "prompt" },
      spans: [{ type: "TOOL", name: "child", metadata: { attempt: 3 } }],
    },
  });
  await page.waitForSelector('td:text("live")', { timeout: 8000 });
  assert.equal(await page.locator("tbody tr").count(), 1);
  assert.equal(await page.inputValue("#traceQuery"), "env:production");
  await page.selectOption("#auto", "0");
  await page.locator("tbody tr").first().click();
  await page.click('[data-tr="Messages"]');
  await page.waitForSelector('dialog pre:text("prompt")');
  await page.click('[data-tr="Graph"]');
  await page.click('[data-tr="node:1"]');
  await page.click('[data-tr="Metadata"]');
  await page.waitForSelector('dialog small:text("attempt")');
  await click("close");
  await page.click('[data-tr="reset"]');
  await page.click('[data-tr="text:name"]');
  await page.fill("#text-name", "child");
  assert.equal(await page.locator("tbody tr").count(), 1);
  await click("Dashboard");
  await page.waitForSelector("text=Model usage");
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth),
    390,
  );
  assert.deepEqual(errors, []);
});
test(
  "theme follows system, persists across views and reloads",
  { skip: !process.env.BROWSER_TEST },
  async (t) => {
    const base = await start(t);
    const browser = await chromium.launch({
      executablePath: process.env.CHROME_PATH,
    });
    t.after(() => browser.close());
    const page = await browser.newPage({ colorScheme: "dark" });
    page.setDefaultTimeout(4000);
    const toggle = page.locator('[data-do="theme"]');
    const scheme = () =>
      page.evaluate(
        () => getComputedStyle(document.documentElement).colorScheme,
      );
    await page.goto(base);
    await toggle.waitFor();
    assert.equal(await scheme(), "dark");
    await toggle.click();
    for (const view of ["Dashboard", "Tracing", "Sessions", "Home"]) {
      await page.click('[data-do="' + view + '"]');
      assert.equal(await scheme(), "light");
      if (view === "Tracing") {
        await page.fill("#traceQuery", "env:staging");
        await toggle.click();
        assert.equal(await page.inputValue("#traceQuery"), "env:staging");
        await toggle.click();
        await page.locator("tbody tr").first().click();
        assert.equal(
          await page
            .locator("dialog")
            .evaluate((el) => getComputedStyle(el).colorScheme),
          "light",
        );
        await page.keyboard.press("Escape");
      }
    }
    await page.reload();
    await toggle.waitFor();
    assert.equal(await scheme(), "light");
    await page.setViewportSize({ width: 390, height: 844 });
    await toggle.click();
    assert.equal(await scheme(), "dark");
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth),
      390,
    );
  },
);
