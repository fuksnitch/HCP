import assert from "node:assert/strict";
import {test} from "node:test";
import {seed, validateLibrary} from "../library.js";
import {ownerAuth, passwordHash} from "../auth.js";
import {wrun} from "../public/word-runs.js";

test("migrated catalog validates and keeps the major choices", () => {
  assert.equal(validateLibrary(seed), seed);
  assert.equal(seed.operations.length, 53);
  assert.equal(seed.collections.EXT_TEMPLATES.length, 1);
  assert.ok(seed.operations.some(({id}) => id === "mastopexy_aug"));
  assert.ok(seed.operations.some(({id, opts}) => id === "rhino" && opts.length === 4));
});

test("invalid imports reject malformed fields and legacy option changes", () => {
  const candidate = structuredClone(seed);
  candidate.operations.find(({id}) => id === "rhino").opts = [];
  assert.throws(() => validateLibrary(candidate), /opts/);
  candidate.operations = structuredClone(seed.operations);
  candidate.collections.EX_PRESET.noshow.concl[0] = "not_a_chip";
  assert.throws(() => validateLibrary(candidate), /EX_PRESET/);
  candidate.collections = structuredClone(seed.collections);
  candidate.fields = [{id:"constructor",type:"text",label:"Тест"}];
  assert.throws(() => validateLibrary(candidate), /fields/);
});

test("XML runs keep Cyrillic, formatting, tabs and valid line breaks", () => {
  const xml = wrun("Ёлка & < > \" ' 🧪\tБ\u000BВ\u0000Г\u000cД\uffff\ud800\r\nЕ\nЖ", true, true);
  assert.match(xml, /<w:b\/>.*<w:u /);
  assert.match(xml, /Ёлка &amp; &lt; &gt; &quot; &apos; 🧪/);
  assert.match(xml, /<w:tab\/>.*Б.*<w:br\/>.*ВГД.*<w:br\/>.*Е.*<w:br\/>.*Ж/);
  assert.doesNotMatch(xml, /[\x00\x0b\x0c\uffff\ud800]/u);
});

test("owner secret is checked and logged-out sessions are revoked", async () => {
  const password = "synthetic-test-password";
  const auth = ownerAuth(passwordHash(password), true);
  assert.equal((await auth.login("incorrect")).error, 401);
  const {cookie} = await auth.login(password);
  assert.match(cookie, /^__Host-hcp_owner=.*HttpOnly; SameSite=Strict;.*Secure$/);
  const request = {headers: {cookie: cookie.split(";")[0]}};
  const token = auth.session(request);
  assert.ok(token);
  auth.logout(token);
  assert.equal(auth.session(request), null);
});
