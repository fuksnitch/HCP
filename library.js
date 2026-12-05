import {readFileSync} from "node:fs";

export const seed = JSON.parse(readFileSync(new URL("./data/library.json", import.meta.url)));
const originals = new Map(seed.operations.map(operation => [operation.id, operation]));
const idPattern = /^[a-z][a-z0-9_]{0,63}$/;
const forbidden = new Set(["__proto__", "prototype", "constructor"]);
const textTargets = ["name", "complaint", "local", "diag", "protocol", "tail"];
const optionalText = ["code", "zone", "harvest"];
const flags = ["big", "abx", "dress", "low", "implant", "bandage", "long", "abdomen", "hidden"];
const numbered = ["order", "nord", "dur"];
const lists = ["rec1", "beh2", "med2"];
const documents = /^(admission|preop|operation|caprini|consult(?::(?:one|two|external))?|(?:ward|followup|discharge)(?::[a-z0-9_-]+){0,2})$/;

const fail = path => { throw new Error("Проверьте структуру библиотеки: " + path); };
const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isId = value => typeof value === "string" && idPattern.test(value) && !forbidden.has(value);
const isText = value => typeof value === "string" && value.length <= 24000 &&
  !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]|<\s*[!/a-z]/i.test(value);
const keys = (value, allowed, path) => {
  if (!isObject(value) || Object.keys(value).some(key => !allowed.includes(key) || forbidden.has(key))) fail(path);
};
const array = (value, limit, path) => {
  if (!Array.isArray(value) || value.length > limit) fail(path);
};
const text = (value, path, required = false) => {
  if (!isText(value) || (required && !value.trim())) fail(path);
};
const number = (value, path, max = 10000) => {
  if (!Number.isFinite(value) || value < 0 || value > max) fail(path);
};
const sameSet = (left, right) => left.length === right.length && left.every(value => right.includes(value));

function field(value, path, withDefault) {
  keys(value, ["id", "type", "label", "choices", ...(withDefault ? ["def", "ph", "showWhen"] : [])], path);
  if (!isId(value.id) || !["text", "check", "select"].includes(value.type)) fail(path);
  text(value.label, path + ".label", true);
  if (value.type === "select") {
    array(value.choices, 60, path + ".choices");
    const codes = new Set();
    for (const choice of value.choices) {
      if (!Array.isArray(choice) || choice.length !== 2) fail(path + ".choices");
      text(choice[0], path + ".choices");
      if (choice[0] === "__template") fail(path + ".choices");
      text(choice[1], path + ".choices", true);
      if (codes.has(choice[0])) fail(path + ".choices");
      codes.add(choice[0]);
    }
    if (!codes.size || (withDefault && !codes.has(value.def))) fail(path + ".def");
  } else if (value.choices !== undefined) fail(path + ".choices");
  if (withDefault && value.type === "check" && typeof value.def !== "boolean") fail(path + ".def");
  if (withDefault && value.type === "text") text(value.def, path + ".def");
  if (value.ph !== undefined) text(value.ph, path + ".ph");
}

function condition(value, fields, path) {
  if (value === undefined) return;
  keys(value, ["field", "equals"], path);
  const target = fields.find(item => item.id === value.field);
  if (!target) fail(path + ".field");
  if (target.type === "check" && typeof value.equals !== "boolean") fail(path + ".equals");
  if (target.type === "text") text(value.equals, path + ".equals");
  if (target.type === "select" && value.equals !== "" &&
      !target.choices.some(([option]) => option === value.equals)) fail(path + ".equals");
}

function unique(items, path) {
  if (new Set(items.map(item => item.id)).size !== items.length) fail(path + " (повтор ID)");
}

// Shared legacy tables have keys referenced by compiled cross-table rules.
// Allow editing display text while keeping those keys and row layouts intact.
function collection(value, baseline, path, fixed = false) {
  if (Array.isArray(baseline)) {
    if (!Array.isArray(value) || value.length !== baseline.length) fail(path);
    baseline.forEach((item, index) => collection(value[index], item, path + "." + index, fixed));
  } else if (isObject(baseline)) {
    keys(value, Object.keys(baseline), path);
    for (const [key, item] of Object.entries(baseline)) {
      collection(value[key], item, path + "." + key, fixed ||
        ["id", "f", "z", "x", "ops", "link", "kind", "type"].includes(key));
    }
  } else if (typeof baseline === "string" && !fixed) text(value, path);
  else if (value !== baseline) fail(path);
}

export function validateLibrary(value) {
  keys(value, ["schema", "operations", "collections", "fields", "blocks"], "JSON");
  if (value.schema !== 1) fail("schema");
  keys(value.collections, Object.keys(seed.collections), "collections");
  for (const [name, baseline] of Object.entries(seed.collections)) {
    const current = value.collections[name];
    if (["EX_TYPES", "LIPO_ZONES"].includes(name)) {
      if (!Array.isArray(current) || current.length !== baseline.length) fail(name);
      baseline.forEach(([key, data], index) => {
        const row = current[index];
        if (!Array.isArray(row) || row.length !== 2) fail(name);
        collection(row[0], key, name, name === "EX_TYPES");
        collection(row[1], data, name);
      });
    } else {
      collection(current, baseline, name, name === "EX_PRESET");
    }
  }
  array(value.operations, 250, "operations");
  array(value.fields, 80, "fields");
  array(value.blocks, 200, "blocks");
  for (const operation of value.operations) {
    const path = "operations." + (isId(operation?.id) ? operation.id : "id");
    keys(operation, ["id", "base", "group", "label", "opts", "rules", "diagnosis", "services",
      ...textTargets, ...optionalText, ...flags, ...numbered, ...lists], path);
    if (!isId(operation.id) || ["ext", "custom"].includes(operation.id)) fail(path);
    const base = originals.get(operation.base);
    if (operation.base !== null && !base) fail(path + ".base");
    if (originals.has(operation.id) && operation.id !== operation.base) fail(path + ".base");
    if (operation.base === "lipo" && operation.id !== "lipo") fail(path + ".base");
    if (!value.collections.OP_GROUPS.includes(operation.group)) fail(path + ".group");
    text(operation.label, path + ".label", true);
    number(operation.order, path + ".order");
    for (const target of [...textTargets, ...optionalText]) {
      if (operation[target] !== undefined || target === "name" && operation.id !== "lipo") {
        text(operation[target], path + "." + target, target === "name");
      }
    }
    for (const flag of flags) {
      if (operation[flag] !== undefined && typeof operation[flag] !== "boolean") fail(path + "." + flag);
    }
    for (const key of ["nord", "dur"]) {
      if (operation[key] !== undefined) number(operation[key], path + "." + key);
    }
    for (const list of [...lists, "services", "diagnosis"]) {
      if (operation[list] === undefined) continue;
      array(operation[list], 60, path + "." + list);
      if (list === "diagnosis" && operation[list].length !== 2) fail(path + ".diagnosis");
      operation[list].forEach(item => text(item, path + "." + list));
      if (list === "services" && operation[list].some(code => !/^[AB]\d{2}(?:\.\d{2,3}){2,4}$/.test(code))) fail(path + ".services");
    }
    const options = operation.opts ?? [];
    array(options, 60, path + ".opts");
    options.forEach(option => field(option, path + ".opts", true));
    unique(options, path + ".opts");
    for (const required of base?.opts || []) {
      const next = options.find(option => option.id === required.id);
      if (!next || next.type !== required.type) fail(path + ".opts." + required.id);
      if (next.type === "select" && !sameSet(next.choices.map(([id]) => id), required.choices.map(([id]) => id))) fail(path + ".opts." + required.id);
    }
    options.forEach(option => condition(option.showWhen, options.filter(other => other !== option), path + ".showWhen"));
    const rules = operation.rules ?? [];
    array(rules, 120, path + ".rules");
    for (const rule of rules) {
      keys(rule, ["when", "target", "find", "text"], path + ".rules");
      if (!textTargets.includes(rule.target)) fail(path + ".rules.target");
      text(rule.text, path + ".rules.text");
      if (rule.find !== undefined) text(rule.find, path + ".rules.find", true);
      condition(rule.when, options, path + ".rules.when");
    }
  }
  unique(value.operations, "operations");
  if (!value.operations.some(operation => operation.id === "lipo" && !operation.hidden)) fail("operations.lipo");
  value.fields.forEach(item => field(item, "fields", false));
  unique(value.fields, "fields");
  for (const block of value.blocks) {
    keys(block, ["id", "document", "operation", "position", "match", "hidden", "label", "text", "when"], "blocks");
    if (!isId(block.id) || typeof block.document !== "string" || !documents.test(block.document)) fail("blocks.id/document");
    if (block.operation !== undefined && !value.operations.some(operation => operation.id === block.operation)) fail("blocks.operation");
    for (const key of ["position", "match"]) {
      if (block[key] !== undefined && (!Number.isInteger(block[key]) || block[key] < 1 || block[key] > 10000)) fail("blocks." + key);
    }
    if (block.hidden !== undefined && (typeof block.hidden !== "boolean" || !block.match)) fail("blocks.hidden");
    if (!block.match && block.position === undefined) fail("blocks.position");
    if (!block.match || block.text !== undefined) {
      text(block.label, "blocks.label", true);
      text(block.text, "blocks.text");
    }
    condition(block.when, value.fields, "blocks.when");
  }
  unique(value.blocks, "blocks");
  return value;
}
