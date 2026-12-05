import {randomBytes, scrypt, scryptSync, timingSafeEqual} from "node:crypto";
import {promisify} from "node:util";

const derive = promisify(scrypt);

export function passwordHash(password) {
  const salt = randomBytes(16);
  return salt.toString("hex") + ":" + scryptSync(password, salt, 64).toString("hex");
}

export function ownerAuth(hash, secure) {
  if (hash && !/^[a-f0-9]{32}:[a-f0-9]{128}$/.test(hash)) {
    throw new Error("Неверный формат HISTORY_OWNER_HASH");
  }
  const [salt, expected] = hash?.split(":").map(value => Buffer.from(value, "hex")) ?? [];
  const sessions = new Map();
  const ttl = 8 * 60 * 60 * 1000;
  const name = secure ? "__Host-hcp_owner" : "hcp_owner";
  const cookie = (value, age) =>
    name + "=" + value + "; Path=/; HttpOnly; SameSite=Strict; Max-Age=" + age + (secure ? "; Secure" : "");
  let windowStart = Date.now();
  let attempts = 0;

  function session(req) {
    const token = req.headers.cookie?.split(/;\s*/).find(entry => entry.startsWith(name + "="))?.slice(name.length + 1);
    const expiry = sessions.get(token);
    if (expiry && expiry > Date.now()) return token;
    sessions.delete(token);
    return null;
  }

  return {
    enabled: Boolean(hash),
    session,
    async login(password) {
      const now = Date.now();
      if (now - windowStart > 60000) {
        windowStart = now;
        attempts = 0;
      }
      if (attempts >= 8) return {error: 429};
      attempts++;
      if (!expected || typeof password !== "string" || !password || password.length > 512) return {error: 401};
      if (!timingSafeEqual(await derive(password, salt, 64), expected)) return {error: 401};
      for (const [token, expiry] of sessions) {
        if (expiry <= now) sessions.delete(token);
      }
      if (sessions.size >= 32) sessions.delete(sessions.keys().next().value);
      const token = randomBytes(32).toString("hex");
      sessions.set(token, now + ttl);
      return {cookie: cookie(token, ttl / 1000)};
    },
    logout(token) {
      sessions.delete(token);
      return cookie("", 0);
    },
  };
}
