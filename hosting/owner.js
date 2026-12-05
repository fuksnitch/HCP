const encoder = new TextEncoder();
const cookieName = "__Host-hcp_owner";
const sessionSeconds = 60 * 60;
const iterations = 100000;
const predicate = /^[a-f0-9]{32}:[a-f0-9]{64}$/u;

const hex = bytes => Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
const bytes = value => Uint8Array.from(value.match(/../g), byte => parseInt(byte, 16));
function equal(left, right) {
  if (left.length !== right.length) return false;
  let different = 0;
  for (let index = 0; index < left.length; index++) different |= left.charCodeAt(index) ^ right.charCodeAt(index);
  return different === 0;
}

async function derive(password, salt) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  const value = await crypto.subtle.deriveBits({name: "PBKDF2", hash: "SHA-256", salt, iterations}, key, 256);
  return hex(value);
}

export async function hostedPasswordHash(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return hex(salt) + ":" + await derive(password, salt);
}

let windowStart = 0;
let loginCount = 0;
export function hostedOwner(hash, sessionSecret) {
  const enabled = predicate.test(hash ?? "") && /^[a-f0-9]{64}$/u.test(sessionSecret ?? "");
  const cookie = (value, age) =>
    cookieName + "=" + value + "; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=" + age;

  async function sign(text) {
    const key = await crypto.subtle.importKey("raw", bytes(sessionSecret), {name: "HMAC", hash: "SHA-256"}, false, ["sign"]);
    return hex(await crypto.subtle.sign("HMAC", key, encoder.encode(hash + ":" + text)));
  }

  return {
    enabled,
    async session(request) {
      if (!enabled) return null;
      const token = request.headers.get("cookie")?.split(/;\s*/)
        .find(entry => entry.startsWith(cookieName + "="))?.slice(cookieName.length + 1);
      if (!/^[1-9]\d{9}\.[a-f0-9]{32}\.[a-f0-9]{64}$/u.test(token ?? "")) return null;
      const [expires, nonce, signature] = token.split(".");
      if (Number(expires) <= Math.floor(Date.now() / 1000)) return null;
      return equal(signature, await sign(expires + "." + nonce)) ? token : null;
    },
    async login(password) {
      const now = Date.now();
      if (now - windowStart >= 60000) {
        windowStart = now;
        loginCount = 0;
      }
      if (loginCount >= 8) return {error: 429};
      loginCount++;
      if (!enabled || typeof password !== "string" || !password || password.length > 512) return {error: 401};
      const [salt, expected] = hash.split(":");
      if (!equal(await derive(password, bytes(salt)), expected)) return {error: 401};
      const expires = Math.floor(now / 1000) + sessionSeconds;
      const payload = expires + "." + hex(crypto.getRandomValues(new Uint8Array(16)));
      return {cookie: cookie(payload + "." + await sign(payload), sessionSeconds)};
    },
    logout() {
      return cookie("", 0);
    },
  };
}
