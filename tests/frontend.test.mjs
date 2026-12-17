import assert from "node:assert/strict";
import { test } from "node:test";
import { displayEmail, errorMessage, matches, normalized, statusLabel, translator } from "../src/model.ts";

test("Quick Launch search matches unaccented Vietnamese and tokens across fields", () => {
  assert.equal(normalized("Điều phối"), "dieu phoi");
  assert.equal(matches("nghien claude app", ["Nghiên cứu", "lab@example.invalid", "Claude", "Native", "app"]), true);
  assert.equal(matches("nghien gemini app", ["Nghiên cứu", "Claude", "Native", "app"]), false);
});

test("Privacy masks both inherited and service-specific emails", () => {
  const account = { email: "work@example.invalid" };
  const identity = { expected_email: "service@example.invalid" };
  assert.equal(displayEmail(account, false, identity), "service@example.invalid");
  assert.equal(displayEmail(account, true, identity), "••••••@••••••");
  assert.equal(displayEmail(account, false), "work@example.invalid");
});

test("Dispatch labels describe launch rather than sign-in and errors are localized", () => {
  const en = translator("en");
  assert.equal(statusLabel("dispatched", en), "Launch dispatched");
  assert.match(errorMessage("NATIVE_BINDING_CONFLICT", en), /already bound/);
  assert.match(errorMessage("WRONG_WINDOWS_USER", translator("vi")), /Windows/);
});
