import {createServer} from "node:http";
import {existsSync, mkdirSync, readFileSync, renameSync, writeFileSync} from "node:fs";
import {join, resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {seed, validateLibrary} from "./library.js";
import {ownerAuth} from "./auth.js";

const root = fileURLToPath(new URL(".", import.meta.url));
const storage = resolve(process.env.HISTORY_DATA_DIR || join(root, "var"));
const storeFile = join(storage, "templates.json");
const host = process.env.HOST || "127.0.0.1";
const port = Number(process.env.PORT || 3000);
const secure = process.env.HISTORY_SECURE_COOKIE === "1";
if (!["127.0.0.1", "::1", "localhost"].includes(host) && process.env.HISTORY_OWNER_HASH && !secure) {
  throw new Error("Для доступа к аккаунту через сеть настройте HTTPS и HISTORY_SECURE_COOKIE=1");
}
const auth = ownerAuth(process.env.HISTORY_OWNER_HASH, secure);
const staticDir = existsSync(join(root, "dist", "builder.html")) ? "dist" : "public";
const routes = new Map([
  ["/", ["home.html", "text/html"]], ["/builder", ["builder.html", "text/html"]],
  ["/preview", ["builder.html", "text/html"]], ["/admin", ["admin.html", "text/html"]],
  ...["builder.css", "review.css", "site.css"].map(file => ["/" + file, [file, "text/css"]]),
  ...["bootstrap", "engine", "review", "word-runs", "snapshot", "admin", "admin-variants"].map(name =>
    ["/" + name + ".js", [name + ".js", "text/javascript"]]),
]);

validateLibrary(seed);
mkdirSync(storage, {recursive: true, mode: 0o700});
let state = existsSync(storeFile)
  ? JSON.parse(readFileSync(storeFile, "utf8"))
  : {revision: 1, published: {version: 1, library: seed}, draft: null, previous: null};
for (const snapshot of [state.published, state.previous]) {
  if (snapshot) validateLibrary(snapshot.library);
}
if (state.draft) validateLibrary(state.draft);

function persist(next) {
  const tempFile = storeFile + ".next";
  writeFileSync(tempFile, JSON.stringify(next), {mode: 0o600, flush: true});
  renameSync(tempFile, storeFile);
  state = next;
}

const headers = {
  "Cache-Control": "no-store",
  "Content-Security-Policy": "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; script-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline'",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  ...(secure ? {"Strict-Transport-Security": "max-age=31536000"} : {}),
};

function send(res, status, data, type = "application/json", extra = {}) {
  res.writeHead(status, {...headers, "Content-Type": type + "; charset=utf-8", ...extra});
  res.end(type === "application/json" ? JSON.stringify(data) : data);
}
const problem = (res, status, error) => send(res, status, {error});
const adminState = () => ({
  revision: state.revision, version: state.published.version,
  hasDraft: state.draft !== null, previousVersion: state.previous?.version ?? null,
  library: state.draft ?? state.published.library,
});

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function body(req, limit = 2 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= limit) chunks.push(chunk);
  }
  if (size > limit) throw new RequestError(413, "Файл слишком большой");
  let data;
  try {
    data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new RequestError(400, "Ожидается корректный JSON");
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new RequestError(400, "Ожидается объект JSON");
  return data;
}

async function handle(req, res) {
  const path = req.url?.split("?")[0];
  if (req.method === "GET" && path === "/api/library") return send(res, 200, state.published);
  if (req.method === "GET" && path === "/api/admin/session") {
    return send(res, 200, {enabled: auth.enabled, authenticated: Boolean(auth.session(req))});
  }
  if (req.method === "GET" && routes.has(path)) {
    if (path === "/preview" && !auth.session(req)) return problem(res, 401, "Войдите как владелец");
    const [file, type] = routes.get(path);
    return send(res, 200, readFileSync(join(root, staticDir, file)), type);
  }
  if (!path?.startsWith("/api/admin/")) return problem(res, 404, "Страница не найдена");
  const token = auth.session(req);
  if (req.method === "GET") {
    if (!token) return problem(res, 401, "Войдите как владелец");
    if (path === "/api/admin/library") return send(res, 200, adminState());
    if (path === "/api/admin/preview") {
      return send(res, 200, {draft: true, library: state.draft ?? state.published.library});
    }
    return problem(res, 404, "Страница не найдена");
  }
  const login = path === "/api/admin/login" && req.method === "POST";
  if (!login && !token) return problem(res, 401, "Войдите как владелец");
  if (req.headers["x-history-request"] !== "1" ||
      req.headers["content-type"]?.split(";")[0].trim() !== "application/json" ||
      req.headers["sec-fetch-site"] === "cross-site") {
    return problem(res, 403, "Запрос разрешён из редактора библиотеки");
  }
  if (login) {
    if (!auth.enabled) return problem(res, 503, "Владелец ещё не настроен");
    const {password} = await body(req, 4096);
    const result = await auth.login(password);
    if (result.error) return problem(res, result.error, result.error === 429 ? "Повторите вход через минуту" : "Неверный пароль");
    return send(res, 200, {authenticated: true}, "application/json", {"Set-Cookie": result.cookie});
  }
  if (path === "/api/admin/logout" && req.method === "POST") {
    return send(res, 200, {authenticated: false}, "application/json", {"Set-Cookie": auth.logout(token)});
  }
  const draftWrite = path === "/api/admin/draft" && req.method === "PUT";
  const importing = path === "/api/admin/import" && req.method === "POST";
  const publishing = path === "/api/admin/publish" && req.method === "POST";
  const rollingBack = path === "/api/admin/rollback" && req.method === "POST";
  if (!draftWrite && !importing && !publishing && !rollingBack) return problem(res, 404, "Операция не найдена");
  const data = await body(req);
  if (!auth.session(req)) return problem(res, 401, "Войдите как владелец");
  if (data.revision !== state.revision) return problem(res, 409, "Библиотека изменилась. Экспортируйте свои правки и обновите редактор.");
  if (draftWrite || importing) {
    let draft;
    try {
      draft = validateLibrary(data.library);
    } catch (error) {
      return problem(res, 422, error.message);
    }
    persist({...state, draft, revision: state.revision + 1});
  } else {
    if ((publishing && !state.draft) || (rollingBack && !state.previous)) return problem(res, 409, "Версия для операции отсутствует");
    const library = publishing ? state.draft : state.previous.library;
    persist({
      revision: state.revision + 1,
      published: {version: state.published.version + 1, library},
      previous: state.published,
      draft: publishing ? null : state.draft,
    });
  }
  return send(res, 200, adminState());
}

const server = createServer({requestTimeout: 15000}, (req, res) => {
  handle(req, res).catch(error => {
    if (!res.headersSent) problem(res, error.status || 500, error.status ? error.message : "Ошибка сервера");
  });
});
server.listen(port, host, () => console.log("HCP · HTTP port " + server.address().port));
