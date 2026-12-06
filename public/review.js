import {snapshot} from "./snapshot.js";

const {fields, blocks} = snapshot.library;
const controls = new Map();
const textTags = new Set(["DIV", "P", "SPAN", "B", "STRONG", "I", "U", "BR", "TABLE", "THEAD", "TBODY", "TR", "TH", "TD"]);
const formattingAttrs = new Set(["align", "class", "role", "data-key", "data-doc-part", "data-label"]);

function sanitize(fragment) {
  for (const element of fragment.querySelectorAll("*")) {
    if (!textTags.has(element.tagName)) {
      element.replaceWith(element.textContent);
      continue;
    }
    for (const attribute of [...element.attributes]) {
      if (attribute.name === "style") {
        const style = attribute.value.split(";")
          .filter(rule => /^[a-z-]+\s*:[^(){}\\]*$/i.test(rule.trim())).join(";");
        element.setAttribute("style", style);
      } else if (!formattingAttrs.has(attribute.name)) {
        element.removeAttribute(attribute.name);
      }
    }
  }
}

export function safeDocument(html) {
  const template = document.createElement("template");
  template.innerHTML = html;
  sanitize(template.content);
  return template.content;
}

const conditionMatches = (condition, values) =>
  !condition || values[condition.field] === condition.equals;

function interpolate(text, values) {
  return text.replace(/\{field:([a-z0-9_]+)\}/g, (_, field) => {
    const value = values[field];
    if (value === true) return "Да";
    if (value === false) return "Нет";
    return value || "________";
  });
}

export function applyRules(operation, options) {
  for (const rule of operation.rules || []) {
    if (!conditionMatches(rule.when, options)) continue;
    const text = interpolate(rule.text, options);
    if (rule.target === "diag") operation.diagOverride = true;
    if (rule.find !== undefined) {
      operation[rule.target] = operation[rule.target]?.replace(rule.find, () => text) ?? "";
    } else {
      operation[rule.target] = text;
    }
  }
  for (const target of ["name", "complaint", "local", "diag", "protocol", "tail"]) {
    if (operation[target]) operation[target] = interpolate(operation[target], options);
  }
}

function fieldValues() {
  return Object.fromEntries([...controls].map(([id, element]) => [
    id, element.type === "checkbox" ? element.checked : element.value,
  ]));
}

export function renderLibraryFields() {
  if (!fields.length || controls.size) return;
  const container = document.querySelector("#libraryFields");
  for (const field of fields) {
    const label = document.createElement("label");
    label.className = "library-field";
    const input = document.createElement(field.type === "select" ? "select" : "input");
    if (field.type === "select") {
      input.add(new Option("Не указано", ""));
      field.choices.forEach(([value, name]) => input.add(new Option(name, value)));
    } else {
      input.type = field.type === "check" ? "checkbox" : "text";
    }
    label.append(field.label, input);
    controls.set(field.id, input);
    container.append(label);
  }
}

export function resetLibraryFields() {
  for (const element of controls.values()) {
    if (element.type === "checkbox") element.checked = false;
    else element.value = "";
  }
}

export function showTemplateOptions(container, fields, values) {
  for (const control of container.querySelectorAll("[data-o]")) {
    const field = fields.find(option => option.id === control.dataset.o);
    control.closest(".optsel, .optchk").hidden = !conditionMatches(field.showWhen, values);
  }
}

export function applyBlockRules(sheet, operations) {
  const body = sheet.querySelector(".docbody");
  const values = fieldValues();
  const original = [...body.children];
  for (const block of blocks) {
    if (block.document !== sheet.dataset.key && !sheet.dataset.key.startsWith(block.document + ":")) continue;
    if (block.operation && !operations.some(operation => operation.key === block.operation)) continue;
    if (!conditionMatches(block.when, values)) continue;
    const source = original[block.match - 1];
    if (block.match && !source?.isConnected && !body.contains(source)) continue;
    if (source && block.hidden) {
      source.remove();
      continue;
    }
    const paragraph = source || document.createElement("p");
    if (!source || block.text !== undefined) {
      paragraph.dataset.docPart = "library:" + block.id;
      const heading = document.createElement("b");
      heading.dataset.label = "";
      heading.textContent = block.label;
      paragraph.replaceChildren(heading, " " + interpolate(block.text, values));
    }
    if (block.position !== undefined) {
      const anchor = original.slice(Math.max(0, block.position - 1))
        .find(element => element !== paragraph && body.contains(element));
      if (anchor) anchor.before(paragraph);
      else body.append(paragraph);
    }
  }
}

export function blockFingerprint(candidate) {
  return candidate.innerHTML;
}

export function blankBlock(candidate) {
  const blank = candidate.matches(".caprini-layout") ? document.createElement("div") : candidate.cloneNode(false);
  const label = candidate.querySelector(":scope > [data-label]");
  if (label) blank.append(label.cloneNode(true), " ");
  else if (candidate.matches(".caprini-layout")) blank.textContent = "Шкала Каприни";
  blank.dataset.empty = blank.innerHTML;
  return blank;
}

export function restoreBlock(draft, html) {
  draft.innerHTML = html;
}

export function compareBlock(draft, candidate, id, onAccept) {
  const row = document.createElement("div");
  row.className = "comparison";
  const panel = document.createElement("details");
  panel.className = "candidate";
  const title = document.createElement("summary");
  title.textContent = "Вариант из шаблона";
  const button = document.createElement("button");
  button.type = "button";
  button.className = "qchip accept-block";
  button.textContent = "Перенести в черновик";
  button.addEventListener("click", () => {
    draft.innerHTML = candidate.matches(".caprini-layout") ? candidate.outerHTML : candidate.innerHTML;
    onAccept(draft);
    panel.open = false;
  });
  panel.append(title, candidate, button);
  draft.before(row);
  row.append(panel, draft);
  if (!document.body.classList.contains("mode-exam")) {
    const status = document.createElement("span");
    status.className = "comparison-status";
    status.setAttribute("aria-hidden", "true");
    row.append(status);
  }
  if (draft.isContentEditable) {
    draft.setAttribute("aria-label", "Черновик · " + id);
    draft.setAttribute("role", "textbox");
  }
}

export function stripReviewChrome(copy) {
  copy.querySelectorAll(".candidate, .comparison-status, .comparison-conflict").forEach(element => element.remove());
  copy.querySelectorAll(".comparison").forEach(element => element.replaceWith(...element.childNodes));
  for (const element of copy.querySelectorAll("[contenteditable], [data-block]")) {
    for (const attribute of ["contenteditable", "aria-label", "role", "data-block", "data-base", "data-empty", "data-modified"]) {
      element.removeAttribute(attribute);
    }
  }
}

export function exportBody(body) {
  const copy = body.cloneNode(true);
  if (body.closest(".caprini-sheet")) copy.classList.add("word-caprini");
  stripReviewChrome(copy);
  for (const container of copy.querySelectorAll("div:has(> .caprini-layout)")) {
    container.replaceWith(container.querySelector(".caprini-layout"));
  }
  return copy;
}
