import {editVariants} from "./admin-variants.js";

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
  $("unsaved").hidden = !dirty;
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

const secondaryTexts = [
  ["complaint", "Жалобы", 2], ["tail", "Послеоперационный статус", 2],
];
const recommendations = [
  ["rec1", "Назначения в выписке"], ["beh2", "Режим и правила поведения"], ["med2", "Препараты в выписке"],
];
const jsonFields = [
  ["services", "Коды услуг", 2],
  ["opts", "Поля, чекбоксы и варианты", 8], ["rules", "Условия подстановки", 8],
];
const numbers = [["order", "Порядок протоколов"], ["nord", "Порядок в списке"], ["dur", "Длительность, мин"]];
const flags = [
  ["implant", "Показать поля имплантов"], ["big", "Предложить ночёвку"],
  ["abx", "Предлагать антибиотик"], ["dress", "Предлагать перевязку"],
  ["hidden", "Скрыть в списке операций"],
  ["fixedProtocol", "Использовать введённый протокол целиком для всех встроенных вариантов"],
];

function control(id, label, value, {rows, type = "text", options, parent = $("operationForm")} = {}) {
  const wrapper = document.createElement("label");
  const input = document.createElement(options ? "select" : rows ? "textarea" : "input");
  input.id = "op-" + id;
  if (options) options.forEach(option => input.add(new Option(option, option)));
  if (rows) input.rows = rows;
  if (input.tagName === "INPUT") input.type = type;
  if (type === "checkbox") input.checked = Boolean(value);
  else input.value = value ?? "";
  input.dataset.initial = input.value;
  if (type === "checkbox") wrapper.append(input, label);
  else wrapper.append(label, input);
  parent.append(wrapper);
  return input;
}

function fold(parent, id, label) {
  const details = document.createElement("details");
  const summary = document.createElement("summary");
  details.id = id;
  summary.textContent = label;
  details.append(summary);
  parent.append(details);
  return details;
}

function hint(parent, message) {
  const note = document.createElement("p");
  note.className = "field-hint";
  note.textContent = message;
  parent.append(note);
}

function defaultDiagnosis(operation) {
  if (operation.base !== null) {
    const table = library.collections.TYPICAL_DIAGNOSES;
    return table[operation.id] ?? table[operation.base] ?? ["", ""];
  }
  const value = operation.diag ?? "";
  const match = /^([A-Z]\d{2}(?:\.[A-Z0-9]+)?)\s+(.+)$/u.exec(value);
  return match ? match.slice(1) : ["", value];
}

function showOperation() {
  const operation = library.operations.find(item => item.id === currentOperation);
  const form = $("operationForm");
  form.replaceChildren();
  $("duplicate").disabled = !operation || operation.id === "lipo";
  if (!operation) return;

  const lipo = operation.id === "lipo";
  const content = lipo ? library.collections.LIPO : operation;
  const title = document.createElement("div");
  title.className = "operation-title";
  form.append(title);
  control("label", "Название операции", operation.label, {parent:title}).placeholder = "Введите название";
  control("group", "Раздел", operation.group, {options:library.collections.OP_GROUPS,parent:title});

  const diagnosis = document.createElement("div");
  diagnosis.className = "operation-diagnosis";
  form.append(diagnosis);
  const [code, text] = operation.diagnosis ?? defaultDiagnosis(operation);
  control("diagnosis", "Диагноз", text, {rows:2,parent:diagnosis});
  control("diagnosis-code", "Код МКБ-10", code, {parent:diagnosis}).placeholder = "Если есть";
  control("local", "Локальный статус", content.local, {rows:3});
  control("protocol", "Протокол операции", content.protocol, {rows:10});
  if (lipo) hint(form, "Фигурные скобки в тексте обозначают подстановки зон и объёмов.");
  else if (operation.opts?.length && !operation.fixedProtocol) {
    hint(form, "Для этой операции варианты могут менять отдельные формулировки. Их можно проверить в предпросмотре.");
  }

  const other = fold(form, "operation-other", "Другие тексты");
  for (const [id, label, rows] of secondaryTexts) control(id, label, content[id], {rows,parent:other});
  if (!lipo) {
    hint(other, "В назначениях и режиме каждый пункт вводите с новой строки.");
    for (const [id, label] of recommendations) control(id, label, operation[id]?.join("\n"), {rows:4,parent:other});
  }

  const variants = lipo ? null : fold(form, "operation-variants", "Поля, варианты и условия");
  const settings = fold(form, "operation-settings", "Дополнительные настройки операции");
  control("id", "ID шаблона", operation.id, {parent:settings}).readOnly = true;
  control("name", "Другое название в документах", content.name === operation.label ? "" : content.name,
    {parent:settings}).placeholder = "Как в поле «Название операции»";
  for (const [id, label] of numbers) control(id, label, operation[id], {type:"number",parent:settings}).step = "any";
  if (lipo) {
    hint(settings, "Зоны и назначения липосакции можно изменить в настройках библиотеки.");
    return;
  }

  control("harvest", "Текст о заборе жира", operation.harvest, {rows:3,parent:settings});
  control("diag", "Исходная формулировка для встроенных вариантов", operation.diag, {rows:2,parent:settings});
  for (const [id, label] of flags) control(id, label, operation[id], {type:"checkbox",parent:settings});
  const json = fold(settings, "operation-json", "Дополнительно / JSON");
  for (const [id, label, rows] of jsonFields) {
    control(id, label, operation[id] === undefined ? "" : serialize(operation[id]), {rows,parent:json}).spellcheck = false;
  }
  editVariants(variants, {opts:$("op-opts"),rules:$("op-rules"),protocol:$("op-protocol")}, !!operation.base);
}

function writeOperation() {
  const operation = library.operations.find(item => item.id === currentOperation);
  if (!operation) return;

  const lipo = operation.id === "lipo";
  const content = lipo ? library.collections.LIPO : operation;
  const parsed = Object.fromEntries(jsonFields.filter(([id]) => $("op-" + id)).map(([id, label]) => {
    const value = $("op-" + id).value.trim();
    return [id, value ? parse(value, label) : undefined];
  }));
  const diagnosisField = $("op-diagnosis");
  const codeField = $("op-diagnosis-code");
  const diagnosis = diagnosisField.value.trim();
  const code = codeField.value.trim().toUpperCase();
  if (diagnosisField.value !== diagnosisField.dataset.initial || codeField.value !== codeField.dataset.initial) {
    if (code && (!diagnosis || !/^[A-Z]\d{2}(?:\.[A-Z0-9]+)?$/u.test(code))) {
      throw new Error("Укажите формулировку диагноза и проверьте формат кода МКБ-10.");
    }
    if (diagnosis || operation.base === null) operation.diagnosis = [code, diagnosis];
    else delete operation.diagnosis;
  }
  operation.label = $("op-label").value.trim();
  operation.group = $("op-group").value;
  for (const id of ["name", "local", "protocol", ...secondaryTexts.map(([key]) => key), "diag", "harvest"]) {
    const field = $("op-" + id);
    if (!field) continue;
    if (lipo && field.value === field.dataset.initial) continue;
    const value = id === "name" ? field.value.trim() || operation.label : field.value;
    if (value || content[id] !== undefined || id === "name") content[id] = value;
  }
  for (const [id] of recommendations) {
    const field = $("op-" + id);
    if (!field || field.value === field.dataset.initial) continue;
    operation[id] = field.value.split("\n").map(line => line.trim()).filter(Boolean);
  }
  for (const [id] of numbers) {
    const value = $("op-" + id).value;
    if (value === "") delete operation[id];
    else operation[id] = Number(value);
  }
  for (const [id] of flags) {
    const field = $("op-" + id);
    if (field && (field.checked || operation[id] !== undefined)) operation[id] = field.checked;
  }
  for (const [id, value] of Object.entries(parsed)) {
    if (value === undefined) delete operation[id];
    else operation[id] = value;
  }
  if (lipo && currentCollection === "LIPO") $("collectionData").value = serialize(content);
}

function showList() {
  const select = $("operations");
  const query = $("search").value.trim().toLocaleLowerCase("ru");
  select.replaceChildren();
  for (const operation of library.operations) {
    if (operation.id === currentOperation || (operation.label + " " + operation.id).toLocaleLowerCase("ru").includes(query)) {
      select.add(new Option(operation.label || "Новая операция", operation.id));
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
  writeCollection();
  writeOperation();
  if (library.operations.some(operation => !operation.label)) throw new Error("Введите название новой операции.");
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
    writeCollection();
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
  writeCollection();
  writeOperation();
  const id = "tpl_" + crypto.getRandomValues(new Uint32Array(2)).join("_");
  const original = library.operations.find(item => item.id === currentOperation);
  const operation = copy ? {...structuredClone(original), id, label:original.label + " (копия)"} :
    {id, base:null, label:"", group:library.collections.OP_GROUPS.at(-1), order:100, protocol:""};
  library.operations.push(operation);
  currentOperation = id;
  showList();
  showOperation();
  setDirty(true);
  $("op-label").focus();
}
$("preview").addEventListener("click", event => {
  if (!dirty) return;
  event.preventDefault();
  let draft;
  try {
    draft = structuredClone(gather());
  } catch (error) {
    notice(error.message, true);
    return;
  }
  const popup = window.open("/preview#working", "_blank");
  if (!popup) {
    notice("Разрешите открыть вкладку предпросмотра в браузере.", true);
    return;
  }
  function transfer(event) {
    if (event.origin !== location.origin || event.source !== popup || event.data !== "hcp:preview-ready") return;
    window.removeEventListener("message", transfer);
    clearTimeout(expires);
    popup.postMessage({type:"hcp:preview-library", library:draft}, location.origin);
  }
  window.addEventListener("message", transfer);
  const expires = setTimeout(() => window.removeEventListener("message", transfer), 15000);
});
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
