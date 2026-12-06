const types = {text: "Текстовое поле", check: "Чекбокс", select: "Список вариантов"};

function select(options, current) {
  const input = document.createElement("select");
  for (const [value, label] of options) input.add(new Option(label, value));
  input.value = current;
  return input;
}

function control(parent, label, input, event, change) {
  const wrapper = document.createElement("label");
  wrapper.append(label, input);
  input.setAttribute("aria-label", label);
  parent.append(wrapper);
  input.addEventListener(event, change);
  return input;
}

function textInput(text, rows) {
  const input = document.createElement(rows ? "textarea" : "input");
  if (rows) input.rows = rows;
  input.value = text ?? "";
  return input;
}

function button(parent, label, click) {
  const item = document.createElement("button");
  item.type = "button";
  item.textContent = label;
  item.addEventListener("click", click);
  parent.append(item);
  return item;
}

function box(parent, heading) {
  const item = document.createElement("fieldset");
  const legend = document.createElement("legend");
  legend.textContent = heading;
  item.append(legend);
  parent.append(item);
  return item;
}

function paragraph(parent, text) {
  const note = document.createElement("p");
  note.className = "field-hint";
  note.textContent = text;
  parent.append(note);
}

const newId = prefix => prefix + crypto.getRandomValues(new Uint32Array(2)).join("_");
const conditionValues = option => option.type === "check" ? [["true", "Отмечено"], ["false", "Снято"]] : option.choices;
const defaultCondition = option => option.type === "check" ? true : option.type === "select" ? option.choices[0][0] : "";
const comparable = (option, value) =>
  option.type === "check" ? typeof value === "boolean" :
    option.type === "text" ? typeof value === "string" :
      option.choices.some(([key]) => key === value);

function readList(input) {
  const value = input.value.trim() ? JSON.parse(input.value) : [];
  if (!Array.isArray(value)) throw new Error("expected list");
  return value;
}

function writeList(input, value) {
  input.value = JSON.stringify(value, null, 2);
  input.dispatchEvent(new Event("input", {bubbles: true}));
}

function ruleMode(rule) {
  if (rule.find === undefined) return "replace";
  return rule.find && rule.text.startsWith(rule.find + "\n") ? "append" : null;
}

function lastLine(protocol) {
  return protocol.split("\n").findLast(line => line.trim()) || "";
}

function supportsOption(field) {
  return field && typeof field.id === "string" && typeof field.label === "string" &&
    Object.hasOwn(types, field.type) && (field.type !== "select" ||
      Array.isArray(field.choices) && field.choices.length && field.choices.every(choice => Array.isArray(choice) && choice.length === 2));
}

export function editVariants(container, inputs, hasBase) {
  const {opts, rules, protocol} = inputs;
  const messages = document.createElement("p");
  messages.className = "field-hint";
  messages.setAttribute("role", "status");
  const body = document.createElement("div");
  container.append(messages, body);

  function render() {
    body.replaceChildren();
    messages.textContent = "";
    let fields, list;
    try {
      fields = readList(opts);
      list = readList(rules);
    } catch {
      messages.textContent = "Проверьте синтаксис в «Дополнительно / JSON», чтобы продолжить визуальную правку.";
      return;
    }
    const supported = fields.filter(supportsOption);
    const storeFields = () => writeList(opts, fields);
    const storeRules = () => writeList(rules, list);
    const refresh = (store, focusId) => {
      store();
      render();
      if (focusId) document.getElementById(focusId)?.focus();
    };

    for (const option of fields) {
      if (!supportsOption(option)) {
        paragraph(body, "Поле из JSON сохранено. Его можно изменить в дополнительных настройках.");
        continue;
      }
      const advanced = hasBase && !option.id.startsWith("field_");
      const card = box(body, types[option.type]);
      const name = textInput(option.label);
      name.id = "variant-" + option.id;
      control(card, "Название поля", name, "input", () => {
        option.label = name.value;
        storeFields();
        for (const pick of body.querySelectorAll("select[data-rule-field]")) {
          const item = [...pick.options].find(entry => entry.value === option.id);
          if (item) item.textContent = option.label;
        }
      });
      if (option.type === "select") {
        for (const [index, choice] of option.choices.entries()) {
          const label = textInput(choice[1]);
          label.id = name.id + "-choice-" + index;
          control(card, "Вариант " + (index + 1), label, "input", () => {
            choice[1] = label.value;
            storeFields();
            for (const pick of body.querySelectorAll("select[data-field-value]")) {
              if (pick.dataset.fieldValue !== option.id) continue;
              const item = [...pick.options].find(entry => entry.value === choice[0]);
              if (item) item.textContent = choice[1];
            }
          });
        }
        const fallback = select(option.choices, option.def);
        fallback.dataset.fieldValue = option.id;
        control(card, "Предлагаемый вариант", fallback, "change", () => {
          option.def = fallback.value;
          storeFields();
        });
        if (!advanced) button(card, "Добавить вариант", () => {
          option.choices.push([newId("choice_"), "Новый вариант"]);
          refresh(storeFields, name.id + "-choice-" + (option.choices.length - 1));
        });
      } else if (option.type === "check") {
        const fallback = document.createElement("input");
        fallback.type = "checkbox";
        fallback.checked = option.def;
        control(card, "Предлагать отмеченным", fallback, "change", () => {
          option.def = fallback.checked;
          storeFields();
        });
      } else {
        const fallback = textInput(option.def);
        control(card, "Предлагаемое значение", fallback, "input", () => {
          option.def = fallback.value;
          storeFields();
        });
      }
      if (!advanced) button(card, "Удалить поле", () => {
        const token = "{field:" + option.id + "}";
        const referenced = list.some(rule => rule?.when?.field === option.id ||
            typeof rule?.text === "string" && rule.text.includes(token)) ||
          fields.some(field => field?.showWhen?.field === option.id) || protocol.value.includes(token);
        if (referenced) {
          messages.textContent = "Поле используется в условиях или тексте. Сначала уберите ссылку на него.";
          return;
        }
        fields.splice(fields.indexOf(option), 1);
        refresh(storeFields, "variant-add-field");
      });
    }

    const add = document.createElement("div");
    add.className = "toolbar";
    body.append(add);
    const kind = select(Object.entries(types), "select");
    kind.id = "variant-type";
    control(add, "Тип нового поля", kind, "change", () => {});
    button(add, "Добавить поле", () => {
      const field = {id:newId("field_"),label:"Новое поле",type:kind.value,def:kind.value === "check" ? false : ""};
      if (field.type === "select") {
        field.choices = [["variant_1","Вариант 1"],["variant_2","Вариант 2"]];
        field.def = field.choices[0][0];
      }
      fields.push(field);
      refresh(storeFields, "variant-" + field.id);
    }).id = "variant-add-field";

    const heading = document.createElement("h3");
    heading.textContent = "Условия для протокола";
    body.append(heading);
    for (const [index, rule] of list.entries()) {
      const source = supported.find(field => field.id === rule?.when?.field);
      const mode = typeof rule?.text === "string" ? ruleMode(rule) : null;
      if (rule?.target !== "protocol" || !source || !comparable(source, rule.when.equals) || !mode ||
          Object.keys(rule).some(key => !["target", "text", "when", "find"].includes(key)) ||
          Object.keys(rule.when).some(key => !["field","equals"].includes(key))) {
        paragraph(body, "Правило " + (index + 1) + " из JSON сохранено на своём месте.");
        continue;
      }
      const card = box(body, "Условие " + (index + 1));
      const fieldInput = select(supported.map(field => [field.id,field.label]), source.id);
      fieldInput.id = "variant-rule-" + index;
      fieldInput.dataset.ruleField = "";
      control(card, "Если поле", fieldInput, "change", () => {
        const chosen = supported.find(field => field.id === fieldInput.value);
        rule.when = {field:chosen.id, equals:defaultCondition(chosen)};
        refresh(storeRules, fieldInput.id);
      });
      const value = source.type === "text" ? textInput(rule.when.equals) :
        select(conditionValues(source), String(rule.when.equals));
      value.dataset.fieldValue = source.id;
      control(card, "равно", value, source.type === "text" ? "input" : "change", () => {
        rule.when.equals = source.type === "check" ? value.value === "true" : value.value;
        storeRules();
      });
      const action = select([["append","Добавить абзац после фразы"],["replace","Заменить протокол"]], mode);
      action.id = "variant-rule-action-" + index;
      const content = mode === "append" ? rule.text.slice(rule.find.length + 1) : rule.text;
      control(card, "Тогда", action, "change", () => {
        const anchor = lastLine(protocol.value);
        const currentText = mode === "append" ? rule.text.slice(rule.find.length + 1) : rule.text;
        if (action.value === "append" && !anchor) {
          action.value = mode;
          messages.textContent = "Добавьте основной текст протокола, чтобы выбрать место для абзаца.";
          return;
        }
        if (action.value === "append") {
          rule.find = anchor;
          rule.text = anchor + "\n" + currentText;
        } else {
          delete rule.find;
          rule.text = currentText;
        }
        refresh(storeRules, action.id);
      });
      if (mode === "append") {
        const anchor = textInput(rule.find,2);
        control(card, "После фразы из протокола", anchor, "change", () => {
          if (!anchor.value.trim()) {
            anchor.value = rule.find;
            messages.textContent = "Укажите фразу из протокола, после которой появится абзац.";
            return;
          }
          rule.text = anchor.value + "\n" + rule.text.slice(rule.find.length + 1);
          rule.find = anchor.value;
          storeRules();
        });
      }
      const copy = textInput(content,3);
      control(card, mode === "append" ? "Абзац для варианта" : "Текст для варианта", copy, "input", () => {
        rule.text = mode === "append" ? rule.find + "\n" + copy.value : copy.value;
        storeRules();
      });
      button(card, "Удалить условие", () => {
        list.splice(index, 1);
        refresh(storeRules, "variant-add-rule");
      });
    }

    const addRule = button(body, "Добавить условие", () => {
      const field = supported[0];
      const anchor = lastLine(protocol.value);
      list.push({target:"protocol", when:{field:field.id,equals:defaultCondition(field)},
        ...(anchor ? {find:anchor,text:anchor+"\n"} : {text:""})});
      refresh(storeRules, "variant-rule-" + (list.length - 1));
    });
    addRule.id = "variant-add-rule";
    addRule.disabled = !supported.length;
    if (!supported.length) paragraph(body, "Чтобы настроить условие, сначала добавьте поле.");
  }

  for (const input of [opts, rules]) input.addEventListener("change", render);
  render();
}
