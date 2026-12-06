import {seed, validateLibrary} from "./library.js";

export const initialState = {revision: 1, published: {version: 1, library: seed}, draft: null, previous: null};

export const routes = new Map([
  ["/", ["home.html", "text/html"]], ["/builder", ["builder.html", "text/html"]],
  ["/preview", ["builder.html", "text/html"]], ["/admin", ["admin.html", "text/html"]],
  ...["builder.css", "review.css", "site.css"].map(file => ["/" + file, [file, "text/css"]]),
  ...["bootstrap", "engine", "review", "word-runs", "snapshot", "admin", "admin-variants"].map(name =>
    ["/" + name + ".js", [name + ".js", "text/javascript"]]),
]);

const pagesOrigin = "https://fuksnitch.github.io";

export class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function body(request, limit = 2 * 1024 * 1024) {
  let size = 0;
  const chunks = [];
  if (request.body) {
    for await (const chunk of request.body) {
      size += chunk.length;
      if (size > limit) throw new RequestError(413, "Файл слишком большой");
      chunks.push(chunk);
    }
  }
  let data;
  try {
    data = JSON.parse(await new Blob(chunks).text());
  } catch {
    throw new RequestError(400, "Ожидается корректный JSON");
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new RequestError(400, "Ожидается объект JSON");
  return data;
}

function adminState(state) {
  return {
    revision: state.revision, version: state.published.version,
    hasDraft: state.draft !== null, previousVersion: state.previous?.version ?? null,
    library: state.draft ?? state.published.library,
  };
}

function updateState(state, action, data) {
  if (data.revision !== state.revision) throw new RequestError(409, "Библиотека изменилась. Экспортируйте свои правки и обновите редактор.");
  if (action === "draft" || action === "import") {
    let draft;
    try {
      draft = validateLibrary(data.library);
    } catch (error) {
      throw new RequestError(422, error.message);
    }
    return {...state, draft, revision: state.revision + 1};
  }
  const publishing = action === "publish";
  const library = publishing ? state.draft : state.previous?.library;
  if (!library) throw new RequestError(409, "Версия для операции отсутствует");
  return {
    revision: state.revision + 1,
    published: {version: state.published.version + 1, library},
    previous: state.published,
    draft: publishing ? null : state.draft,
  };
}

export function application({auth, storage, readAsset, secure, pages = false}) {
  const headers = {
    "Cache-Control": "no-store",
    "Content-Security-Policy": "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; script-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline'",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    ...(secure ? {"Strict-Transport-Security": "max-age=31536000"} : {}),
  };
  function send(status, data, type = "application/json", extra = {}) {
    return new Response(type === "application/json" ? JSON.stringify(data) : data, {
      status, headers: {...headers, "Content-Type": type + "; charset=utf-8", ...extra},
    });
  }

  async function handle(request) {
    const {pathname: path, origin} = new URL(request.url);
    const {method} = request;
    if (method === "GET" && path === "/api/library") {
      const {state} = await storage.read();
      const cors = pages && request.headers.get("origin") === pagesOrigin
        ? {"Access-Control-Allow-Origin": pagesOrigin, "Vary": "Origin"} : {};
      return send(200, state.published, "application/json", cors);
    }
    if (method === "GET" && path === "/api/admin/session") {
      return send(200, {enabled: auth.enabled, authenticated: Boolean(await auth.session(request))});
    }
    if (method === "GET" && routes.has(path)) {
      if (path === "/preview" && !await auth.session(request)) throw new RequestError(401, "Войдите как владелец");
      const [file, type] = routes.get(path);
      return send(200, await readAsset(file), type);
    }
    if (!path.startsWith("/api/admin/")) throw new RequestError(404, "Страница не найдена");
    const token = await auth.session(request);
    if (method === "GET") {
      if (!token) throw new RequestError(401, "Войдите как владелец");
      const {state} = await storage.read();
      if (path === "/api/admin/library") return send(200, adminState(state));
      if (path === "/api/admin/preview") return send(200, {draft: true, library: state.draft ?? state.published.library});
      throw new RequestError(404, "Страница не найдена");
    }
    const login = path === "/api/admin/login" && method === "POST";
    if (!login && !token) throw new RequestError(401, "Войдите как владелец");
    const requestOrigin = request.headers.get("origin");
    if (request.headers.get("x-history-request") !== "1" ||
        request.headers.get("content-type")?.split(";")[0].trim() !== "application/json" ||
        (requestOrigin && requestOrigin !== origin) ||
        request.headers.get("sec-fetch-site") === "cross-site") {
      throw new RequestError(403, "Запрос разрешён из редактора библиотеки");
    }
    if (login) {
      if (!auth.enabled) throw new RequestError(503, "Владелец ещё не настроен");
      const {password} = await body(request, 4096);
      const result = await auth.login(password);
      if (result.error) throw new RequestError(result.error, result.error === 429 ? "Повторите вход через минуту" : "Неверный пароль");
      return send(200, {authenticated: true}, "application/json", {"Set-Cookie": result.cookie});
    }
    if (path === "/api/admin/logout" && method === "POST") {
      return send(200, {authenticated: false}, "application/json", {"Set-Cookie": await auth.logout(token)});
    }
    const action = path.slice("/api/admin/".length);
    const actionMethod = {draft: "PUT", import: "POST", publish: "POST", rollback: "POST"};
    if (!Object.hasOwn(actionMethod, action) || actionMethod[action] !== method) {
      throw new RequestError(404, "Операция не найдена");
    }
    const data = await body(request);
    if (!await auth.session(request)) throw new RequestError(401, "Войдите как владелец");
    const current = await storage.read();
    const next = updateState(current.state, action, data);
    if (!await storage.save(current, next)) throw new RequestError(409, "Библиотека изменилась. Обновите редактор.");
    return send(200, adminState(next));
  }

  return async request => {
    try {
      return await handle(request);
    } catch (error) {
      return send(error.status || 500, {error: error.status ? error.message : "Ошибка сервера"});
    }
  };
}
