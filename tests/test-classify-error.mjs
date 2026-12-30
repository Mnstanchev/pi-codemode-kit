import assert from "node:assert";
import { classifyError } from "../extensions/ledger-writer.ts";

assert.equal(classifyError("request timed out"), "timeout");
assert.equal(classifyError(new Error("permission denied: EACCES")), "denied");
assert.equal(classifyError("SyntaxError: unexpected token"), "syntax");
assert.equal(classifyError("ENOENT no such file"), "not-found");
assert.equal(classifyError("AssertionError: expected 1"), "assertion");
assert.equal(classifyError("boom"), "other");
console.log("test-classify-error OK");
