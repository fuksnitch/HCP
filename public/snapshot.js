const url = location.pathname === "/preview" ? "/api/admin/preview" : "/api/library";
const response = await fetch(url, {cache: "no-store"});

if (!response.ok) throw new Error("Библиотека недоступна");
export const snapshot = await response.json();
document.querySelector("#libraryVersion").textContent = snapshot.draft
  ? "Предпросмотр черновика"
  : "Версия " + snapshot.version;
