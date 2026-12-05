const $ = id => document.getElementById(id);
const serialize = value => JSON.stringify(value, null, 2);
let state;
let library;
let currentOperation;
let currentCollection;
let dirty = false;

async function api(path, method = "GET", data) {
  const options = {method, cache: "no-store"};
  if (method !== "GET") {
    options.headers = {"Content-Type": "application/json", "X-History-Request": "1"};
    options.body = JSON.stringify(data ?? {});
  }
  const response = await fetch("/api/admin/" + path, options);
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

function notice(message, error = false) {
  $("notice").textContent = message;
  $("notice").classList.toggle("error", error);
  if (error) $("notice").scrollIntoView({block: "nearest"});
}

function updateButtons() {
  $("publish").disabled = dirty || !state?.hasDraft;
  $("rollback").disabled = dirty || !state?.previousVersion;
}
function setDirty(value) {
  dirty = value;
  updateButtons();
}
function parse(value, label) {
  try {
    return JSON.parse(value);
  } catch {
    throw new Error("Некорректный JSON в разделе «" + label + "»");
  }
}
function writeCollection() {
  library.collections[currentCollection] = parse($("collectionData").value, currentCollection);
}

const texts = [
  ["label", "Название в списке"], ["name", "Наименование в документах"],
  ["complaint", "Жалобы", 2], ["local", "Локальный статус", 3], ["diag", "Формулировка диагноза", 2],
  ["protocol", "Протокол", 8], ["tail", "Послеоперационный статус", 2], ["harvest", "Забор жира", 3],
];
const jsonFields = [
  ["diagnosis", "Подсказка диагноза [код МКБ, текст]", 3], ["services", "Коды услуг", 2],
  ["rec1", "Назначения в выписке", 4], ["beh2", "Режим и правила поведения", 4], ["med2", "Препараты в выписке", 4],
  ["opts", "Поля, чекбоксы и варианты", 8], ["rules", "Условия подстановки", 8],
];
const flags = [
  ["implant", "Показать поля имплантов"], ["big", "Предложить сценарий с ночёвкой"],
  ["abx", "Предлагать антибиотик"], ["dress", "Предлагать перевязку"],
  ["hidden", "Скрыть в списке операций"],
];

function control(id, label, value, {rows, type = "text", options} = {}) {
  const wrapper = document.createElement("label");
  const input = document.createElement(options ? "select" : rows ? "textarea" : "input");
  input.id = "op-" + id;
  if (options) options.forEach(option => input.add(new Option(option, option)));
  if (rows) input.rows = rows;
  if (input.tagName === "INPUT") input.type = type;
  if (type === "checkbox") input.checked = Boolean(value);
  else input.value = value ?? "";
  if (type === "checkbox") wrapper.append(input, label);
  else wrapper.append(label, input);
  $("operationForm").append(wrapper);
  return input;
}

function showOperation() {
  const operation = library.operations.find(item => item.id === currentOperation);
  $("operationForm").replaceChildren();
  $("duplicate").disabled = !operation || operation.id === "lipo";
  if (!operation) return;
  if (operation.id === "lipo") {
    const note = document.createElement("p");
    note.textContent = "Общий текст и зоны липосакции находятся в справочниках LIPO и LIPO_ZONES.";
    $("operationForm").append(note);
  }
  control("id", "ID шаблона", operation.id).readOnly = true;
  control("base", "Исходная логика", operation.base || "Новый шаблон").readOnly = true;
  control("group", "Раздел", operation.group, {options:library.collections.OP_GROUPS});
  for (const [id, label, rows] of texts) control(id, label, operation[id], {rows});
  for (const [id, label] of [["order", "Порядок протоколов"], ["nord", "Порядок в списке"], ["dur", "Длительность, мин"]]) {
    control(id, label, operation[id], {type:"number"}).step = "any";
  }
  for (const [id, label] of flags) {
    const input = control(id, label, operation[id], {type:"checkbox"});
    if (operation.id === "lipo" && id === "hidden") input.disabled = true;
  }
  for (const [id, label, rows] of jsonFields) {
    const input = control(id, label, operation[id] === undefined ? "" : serialize(operation[id]), {rows});
    input.spellcheck = false;
  }
}

function writeOperation() {
  const operation = library.operations.find(item => item.id === currentOperation);
  if (!operation) return;
  const parsed = Object.fromEntries(jsonFields.map(([id, label]) => {
    const value = $("op-" + id).value.trim();
    return [id, value ? parse(value, label) : undefined];
  }));
  for (const [id] of texts) {
    const value = $("op-" + id).value;
    if (value || operation[id] !== undefined || id === "label") operation[id] = value;
  }
  for (const id of ["order", "nord", "dur"]) {
    const value = $("op-" + id).value;
    if (value === "") delete operation[id];
    else operation[id] = Number(value);
  }
  for (const [id] of flags) {
    const value = $("op-" + id).checked;
    if (value || operation[id] !== undefined) operation[id] = value;
  }
  operation.group = $("op-group").value;
  for (const [id, value] of Object.entries(parsed)) {
    if (value === undefined) delete operation[id];
    else operation[id] = value;
  }
}

function showList() {
  const select = $("operations");
  const query = $("search").value.trim().toLocaleLowerCase("ru");
  select.replaceChildren();
  for (const operation of library.operations) {
    if (operation.id === currentOperation || (operation.label + " " + operation.id).toLocaleLowerCase("ru").includes(query)) {
      select.add(new Option(operation.label, operation.id));
    }
  }
  select.value = currentOperation;
}
function render(next, keepSelection = false) {
  state = next;
  library = structuredClone(state.library);
  if (!keepSelection || !library.operations.some(item => item.id === currentOperation)) currentOperation = library.operations[0]?.id;
  $("versions").textContent = "Опубликована версия " + state.version +
    (state.hasDraft ? " · есть сохранённый черновик" : "") +
    (state.previousVersion ? " · доступен откат к содержимому версии " + state.previousVersion : "");
  $("fields").value = serialize(library.fields);
  $("blocks").value = serialize(library.blocks);
  $("collections").replaceChildren(...Object.keys(library.collections).map(key => new Option(key, key)));
  currentCollection = $("collections").value;
  $("collectionData").value = serialize(library.collections[currentCollection]);
  showList();
  showOperation();
  setDirty(false);
}
function gather() {
  writeOperation();
  writeCollection();
  library.fields = parse($("fields").value, "Общие поля");
  library.blocks = parse($("blocks").value, "Блоки документов");
  return library;
}

let busy = false;
function action(id, handler) {
  $(id).addEventListener("click", async () => {
    if (busy) return;
    busy = true;
    try {
      await handler();
    } catch (error) {
      notice(error.message, true);
    } finally {
      busy = false;
    }
  });
}
async function enter() {
  render(await api("library"));
  $("editor").hidden = false;
  $("login").hidden = true;
  $("logout").hidden = false;
}
$("login").addEventListener("submit", async event => {
  event.preventDefault();
  const password = $("password").value;
  $("password").value = "";
  try {
    await api("login", "POST", {password});
    await enter();
    notice("");
  } catch (error) {
    notice(error.message, true);
  }
});
$("editor").addEventListener("input", event => {
  if (!["search", "operations", "collections", "import"].includes(event.target.id)) setDirty(true);
});
$("search").addEventListener("input", showList);
$("operations").addEventListener("change", () => {
  try {
    writeOperation();
    currentOperation = $("operations").value;
    showList();
    showOperation();
  } catch (error) {
    $("operations").value = currentOperation;
    notice(error.message, true);
  }
});
$("collections").addEventListener("change", () => {
  try {
    writeCollection();
    currentCollection = $("collections").value;
    $("collectionData").value = serialize(library.collections[currentCollection]);
  } catch (error) {
    $("collections").value = currentCollection;
    notice(error.message, true);
  }
});
function addOperation(copy) {
  writeOperation();
  const id = "tpl_" + crypto.getRandomValues(new Uint32Array(2)).join("_");
  const original = library.operations.find(item => item.id === currentOperation);
  const operation = copy ? {...structuredClone(original), id, label:original.label + " (копия)"} :
    {id, base:null, label:"Новый шаблон", name:"Новый шаблон", group:library.collections.OP_GROUPS[0], order:100, protocol:""};
  library.operations.push(operation);
  currentOperation = id;
  showList();
  showOperation();
  setDirty(true);
  $("op-label").focus();
}
action("create", () => addOperation(false));
action("duplicate", () => addOperation(true));
action("save", async () => {
  render(await api("draft", "PUT", {revision:state.revision, library:gather()}), true);
  notice("Черновик сохранён.");
});
action("publish", async () => {
  if (!confirm("Опубликовать сохранённый черновик для коллег?")) return;
  render(await api("publish", "POST", {revision:state.revision}), true);
  notice("Опубликована версия " + state.version + ".");
});
action("rollback", async () => {
  if (!confirm("Опубликовать содержимое предыдущей версии?")) return;
  render(await api("rollback", "POST", {revision:state.revision}), true);
  notice("Библиотека восстановлена в версии " + state.version + ".");
});
action("logout", async () => {
  if (dirty && !confirm("Выйти без сохранения текущих правок?")) return;
  await api("logout", "POST");
  setDirty(false);
  location.reload();
});
action("export", () => {
  const url = URL.createObjectURL(new Blob([serialize(gather())], {type:"application/json"}));
  const link = document.createElement("a");
  link.href = url;
  link.download = "hcp-library.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
$("import").addEventListener("change", async () => {
  const file = $("import").files[0];
  $("import").value = "";
  if (!file || busy) return;
  if ((dirty || state.hasDraft) && !confirm("Заменить рабочий черновик импортируемым файлом?")) return;
  busy = true;
  try {
    if (file.size > 2 * 1024 * 1024) throw new Error("Файл слишком большой");
    const imported = parse(await file.text(), "Импорт");
    render(await api("import", "POST", {revision:state.revision, library:imported}));
    notice("Файл проверен и сохранён как черновик.");
  } catch (error) {
    notice(error.message, true);
  } finally {
    busy = false;
  }
});
window.addEventListener("beforeunload", event => {
  if (dirty) event.preventDefault();
});
try {
  const status = await api("session");
  if (status.authenticated) await enter();
  else if (status.enabled) $("login").hidden = false;
  else notice("Настройте пароль владельца на сервере по инструкции в README.");
} catch (error) {
  notice(error.message, true);
}
