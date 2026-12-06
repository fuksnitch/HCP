const remote = document.querySelector('meta[name="hcp-library-url"]')?.content;
const local = location.pathname === "/preview" ? "/api/admin/preview" : "/api/library";
const response = await fetch(remote || local, {cache: "no-store", credentials: remote ? "omit" : "same-origin"});

if (!response.ok) throw new Error("Библиотека недоступна");
const saved = await response.json();

function workingLibrary() {
  const opener = window.opener;
  if (!opener) return saved;
  return new Promise((resolve, reject) => {
    function receive(event) {
      if (event.origin !== location.origin || event.source !== opener || event.data?.type !== "hcp:preview-library") return;
      window.removeEventListener("message", receive);
      clearTimeout(expires);
      window.opener = null;
      resolve({draft:true, working:true, library:event.data.library});
    }
    window.addEventListener("message", receive);
    const expires = setTimeout(() => {
      window.removeEventListener("message", receive);
      reject(new Error("Редактор не передал данные предпросмотра"));
    }, 12000);
    opener.postMessage("hcp:preview-ready", location.origin);
  });
}

export const snapshot = saved.draft && location.hash === "#working" ? await workingLibrary() : saved;
document.querySelector("#libraryVersion").textContent = snapshot.working ? "Предпросмотр несохранённых правок" : snapshot.draft
  ? "Предпросмотр черновика"
  : "Версия " + snapshot.version;
