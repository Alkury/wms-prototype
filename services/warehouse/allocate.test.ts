import assert from "node:assert/strict";
import { allocate } from "./allocate.ts";

const rows = [
  { locationId: "a", locationCode: "A-01", available: 3 },
  { locationId: "b", locationCode: "B-01", available: 4 },
];

const split = allocate(rows, 5);
assert.deepEqual(split, [
  { locationId: "a", locationCode: "A-01", qty: 3 },
  { locationId: "b", locationCode: "B-01", qty: 2 },
]);

assert.equal(allocate(rows, 8), null);
assert.equal(allocate(rows, 0), null);
assert.deepEqual(allocate(rows, 3), [{ locationId: "a", locationCode: "A-01", qty: 3 }]);

console.log("allocate: ok");
