const remote = document.querySelector('meta[name="hcp-library-url"]')?.content;
const local = location.pathname === "/preview" ? "/api/admin/preview" : "/api/library";
const response = await fetch(remote || local, {cache: "no-store", credentials: remote ? "omit" : "same-origin"});

if (!response.ok) throw new Error("Библиотека недоступна");
export const snapshot = await response.json();
document.querySelector("#libraryVersion").textContent = snapshot.draft
  ? "Предпросмотр черновика"
  : "Версия " + snapshot.version;
