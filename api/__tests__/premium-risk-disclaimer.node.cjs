const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { runInNewContext } = require("node:vm");

const source = readFileSync(
  resolve(__dirname, "../_premium_handlers/config.js"),
  "utf8",
);

function fixture({
  user = null,
  row = null,
  error = null,
  allowed = true,
} = {}) {
  const calls = [];
  const query = {
    select(field) {
      calls.push(["select", field]);
      return this;
    },
    eq(field, value) {
      calls.push(["eq", field, value]);
      return this;
    },
    async maybeSingle() {
      return { data: row, error };
    },
  };
  const mockModules = {
    "../../src/lib/deriv-affiliate": {
      normalizeDerivAffiliateUrl: (value) => value,
    },
    "../../src/lib/range-trader/gold-rise-fall": {
      goldMinimum: () => 300,
      GOLD_MIN_SETTING: "gold_min",
    },
    "./_autonomous_duration": { resolveMinAutonomousSeconds: () => 900 },
    "./_strategy_posts": {
      getStrategyPosts: (posts) => posts,
      readStrategySettings: async () => ({ posts: [] }),
    },
    "./_prem": {
      serviceClient() {
        calls.push(["client"]);
        return {
          from(table) {
            calls.push(["from", table]);
            return query;
          },
        };
      },
      async getAppSettings() {
        return { app_name: "Premium" };
      },
      async getUserFromRequest() {
        calls.push(["auth"]);
        return user;
      },
      consumeRateLimit() {
        return { allowed };
      },
      prepareCors() {},
      sendJson(res, statusCode, body) {
        res.setHeader("Cache-Control", "no-store");
        res.statusCode = statusCode;
        res.body = JSON.parse(JSON.stringify(body));
      },
    },
  };
  const module = { exports: {} };
  runInNewContext(source, {
    require(path) {
      assert.ok(path in mockModules, path);
      return mockModules[path];
    },
    module,
    process: { env: {} },
  });
  return {
    calls,
    async request(view = "risk-disclaimer", method = "GET") {
      const res = {
        headers: {},
        setHeader(name, value) {
          this.headers[name] = value;
        },
        end() {},
      };
      await module.exports({ method, query: { view } }, res);
      return res;
    },
  };
}

test("anonymous and unapproved calls never read the disclaimer setting", async () => {
  const anonymous = fixture();
  const pending = fixture({ user: { premiumMembershipStatus: "pending" } });
  assert.equal((await anonymous.request()).statusCode, 401);
  assert.equal((await pending.request()).statusCode, 403);
  assert.deepEqual(anonymous.calls, [["auth"]]);
  assert.deepEqual(pending.calls, [["auth"]]);
});

test("reads only an approved user’s uncached risk-disclaimer value verbatim", async () => {
  const value = "Admin line one.\n\nAdmin line two <not markup>.";
  const f = fixture({
    user: { premiumMembershipStatus: "approved" },
    row: { value, private_field: true },
  });
  const response = await f.request();
  assert.equal(response.statusCode, 200);
  assert.equal(response.headers["Cache-Control"], "no-store");
  assert.deepEqual(response.body, { risk_disclaimer: value });
  assert.deepEqual(f.calls, [
    ["auth"],
    ["client"],
    ["from", "app_settings"],
    ["select", "value"],
    ["eq", "key", "risk_disclaimer"],
  ]);
});

test("returns an empty setting or an opaque availability error without exposing private data", async () => {
  const user = { premiumMembershipStatus: "approved" };
  const absent = await fixture({ user }).request();
  assert.equal(absent.statusCode, 200);
  assert.deepEqual(absent.body, { risk_disclaimer: null });
  const failure = await fixture({
    user,
    error: { message: "internal diagnostic" },
  }).request();
  assert.equal(failure.statusCode, 503);
  assert.deepEqual(failure.body, { error: "Risk disclaimer unavailable" });
});

test("preserves method/rate guards and existing public config branches", async () => {
  const ordinary = fixture({ row: { value: "signup" } });
  assert.equal(
    (await ordinary.request("risk-disclaimer", "POST")).statusCode,
    405,
  );
  assert.equal(
    (await ordinary.request("risk-disclaimer", "OPTIONS")).statusCode,
    204,
  );
  assert.equal((await fixture({ allowed: false }).request()).statusCode, 429);
  assert.deepEqual((await ordinary.request("affiliate")).body, {
    affiliate_link: "signup",
  });
  assert.deepEqual((await ordinary.request("strategies")).body, {
    strategies: [],
  });
  const root = await ordinary.request("unknown-view");
  assert.equal(root.body.app_name, "Premium");
  assert.ok(!Object.hasOwn(root.body, "risk_disclaimer"));
  assert.ok(!ordinary.calls.some(([operation]) => operation === "auth"));
});
