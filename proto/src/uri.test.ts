import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCtxUri, buildCtxUri, tryParseCtxUri } from "./uri.js";

test("parses three-segment uri", () => {
  const p = parseCtxUri("ctx://ws-demo-acme/engineering/welcome");
  assert.deepEqual(p, { workspaceId: "ws-demo-acme", dept: "engineering", folders: [], slug: "welcome" });
});

test("parses uri with intermediate folders", () => {
  const p = parseCtxUri("ctx://ws-acme/engineering/team-x/squad-y/postmortem-q3");
  assert.deepEqual(p, {
    workspaceId: "ws-acme",
    dept: "engineering",
    folders: ["team-x", "squad-y"],
    slug: "postmortem-q3",
  });
});

test("rejects missing protocol", () => {
  assert.throws(() => parseCtxUri("ws-acme/engineering/welcome"));
});

test("rejects trailing slash", () => {
  assert.throws(() => parseCtxUri("ctx://ws-acme/engineering/welcome/"));
});

test("rejects empty workspace", () => {
  assert.throws(() => parseCtxUri("ctx:///engineering/welcome"));
});

test("rejects too-shallow uri", () => {
  assert.throws(() => parseCtxUri("ctx://ws-acme/welcome"));
});

test("rejects empty intermediate segment", () => {
  assert.throws(() => parseCtxUri("ctx://ws-acme/engineering//welcome"));
});

test("round-trips", () => {
  const original = "ctx://ws-acme/eng/squad-1/team-2/postmortem-q3";
  assert.equal(buildCtxUri(parseCtxUri(original)), original);
});

test("buildCtxUri rejects segment with slash", () => {
  assert.throws(() =>
    buildCtxUri({ workspaceId: "ws-acme", dept: "engineering", folders: ["bad/folder"], slug: "x" }),
  );
});

test("tryParseCtxUri returns null for malformed", () => {
  assert.equal(tryParseCtxUri("not-a-uri"), null);
});
