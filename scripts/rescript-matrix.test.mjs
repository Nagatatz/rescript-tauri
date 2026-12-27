import assert from "node:assert/strict";
import test from "node:test";
import { discover, matrix } from "./rescript-matrix.mjs";

test("stable and versioned preview tags keep separate results", () => {
  const tags = { latest: "12.3.1", "next-12": "12.4.0-beta.1", "next-13": "13.0.0-alpha.7", old: "11.0.0" };
  assert.deepEqual(discover(() => JSON.stringify(tags)), [
    { tag: "latest", version: "12.3.1" },
    { tag: "next-12", version: "12.4.0-beta.1" },
    { tag: "next-13", version: "13.0.0-alpha.7" },
  ]);
});

test("missing optional tags leave the stable job enabled", () => {
  assert.deepEqual(matrix({ latest: "12.3.1" }), [{ tag: "latest", version: "12.3.1" }]);
});

test("registry errors and invalid metadata fail discovery", () => {
  assert.throws(() => discover(() => { throw new Error("offline"); }), /offline/);
  assert.throws(() => discover(() => "<html>"));
  for (const tags of [null, {}, { error: "unavailable" }, { latest: "12.3.1", beta: "invalid" }]) {
    assert.throws(() => matrix(tags));
  }
});
