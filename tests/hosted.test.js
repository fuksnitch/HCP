import assert from "node:assert/strict";
import {test} from "node:test";
import {application, initialState} from "../deployment.js";
import {hostedOwner, hostedPasswordHash} from "../hosting/owner.js";

test("hosted pages may read published data across origins, writes stay same-origin", async () => {
  const password = "synthetic-hosted-test-only";
  const secret = "ab".repeat(32);
  const auth = hostedOwner(await hostedPasswordHash(password), secret);
  let state = initialState;
  const handle = application({
    auth, secure: true, pages: true,
    readAsset: () => "",
    storage: {
      read: () => ({state}),
      save(current, next) {
        if (state !== current.state) return false;
        state = next;
        return true;
      },
    },
  });
  const host = "https://hcp.example.test";
  const pageOrigin = "https://fuksnitch.github.io";
  const request = (route, headers) => handle(new Request(host + route, {headers}));
  const write = (route, method, data, cookie, origin = host) =>
    handle(new Request(host + route, {
      method,
      headers: {"Content-Type": "application/json", "X-History-Request": "1", origin, ...(cookie && {cookie})},
      body: JSON.stringify(data),
    }));

  const published = await request("/api/library", {origin: pageOrigin});
  assert.equal(published.headers.get("access-control-allow-origin"), pageOrigin);
  assert.equal((await request("/api/library", {origin:"https://else.example"})).headers.get("access-control-allow-origin"), null);
  assert.equal((await request("/api/admin/preview", {origin:pageOrigin})).status, 401);
  assert.equal((await write("/api/admin/draft", "PUT", {})).status, 401);
  const login = await write("/api/admin/login", "POST", {password});
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie").split(";")[0];
  assert.match(login.headers.get("set-cookie"), /Secure; HttpOnly; SameSite=Strict/);
  const library = structuredClone(initialState.published.library);
  library.operations[0].label = "Синтетическая правка";
  assert.equal((await write("/api/admin/draft", "PUT", {revision:1, library}, cookie, pageOrigin)).status, 403);
  assert.equal((await write("/api/admin/draft", "PUT", {revision:1, library}, cookie)).status, 200);
  assert.equal((await request("/api/library")).headers.get("cache-control"), "no-store");
  assert.equal((await (await request("/api/library")).json()).version, 1);
  assert.equal((await write("/api/admin/publish", "POST", {revision:2}, cookie)).status, 200);
  assert.equal((await (await request("/api/library")).json()).library.operations[0].label, "Синтетическая правка");
});
