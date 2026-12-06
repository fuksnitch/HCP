"""Browser acceptance checks. Pass LEGACY_HTML to compare with the private attachment locally."""
import json
import os
from pathlib import Path
import subprocess
import tempfile
import xml.etree.ElementTree as ET
from zipfile import ZipFile

from playwright.sync_api import sync_playwright, expect

PASSWORD = "synthetic-browser-test-password"
HEADERS = {"X-History-Request": "1", "Content-Type": "application/json"}
CHROMIUM = os.environ.get("CHROMIUM_PATH", "/usr/bin/chromium")
NS = {"w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main"}


def start(directory):
    secret = subprocess.check_output(["node", "tools/hash-password.js"], input=PASSWORD, text=True).strip()
    env = {**os.environ, "PORT": "0", "HOST": "127.0.0.1", "HISTORY_OWNER_HASH": secret,
           "HISTORY_DATA_DIR": directory, "HISTORY_SECURE_COOKIE": "0"}
    server = subprocess.Popen(["node", "server.js"], env=env, stdout=subprocess.PIPE, text=True)
    line = server.stdout.readline().strip()
    assert line.startswith("HCP"), line
    return server, "http://127.0.0.1:" + line.split()[-1]


def open_builder(page, base, expected="Версия 1"):
    page.goto(base + "/builder")
    expect(page.locator("#libraryVersion")).to_have_text(expected)
    expect(page.locator("#loadError")).to_be_hidden()


def operations(page, keys, zones=(), changes=None):
    return page.evaluate("""({keys,zones,changes})=>{
      const update=(field,value)=>{
        if(!field) throw Error("Missing form control");
        if(field.type==="checkbox") field.checked=value;
        else field.value=value;
        field.dispatchEvent(new Event("change",{bubbles:true}));
      };
      for(const key of keys) update(document.querySelector('#ops label.op input[value="'+key+'"]'),true);
      for(const key of zones) update(document.querySelector('#lipoZones input[value="'+key+'"]'),true);
      for(const [id,value] of Object.entries(changes||{})) update(document.getElementById(id), value);
      document.querySelector("#gen").click();
      return {
        local: document.querySelector("#local1").value,
        protocol: document.querySelector("#proto").value,
        diagnosis: document.querySelector("#opDiagnosisText").textContent.replace(/^Вариант по шаблону · /,""),
        prescriptions: [...document.querySelectorAll("#recMed .rt")].map(row=>row.textContent),
        documents: [...document.querySelectorAll(".sheet")].map(sheet=>sheet.dataset.key)
      };
    }""", {"keys": keys, "zones": zones, "changes": changes})


def verify_docx(path):
    with ZipFile(path) as archive:
        assert archive.testzip() is None
        for name in archive.namelist():
            ET.fromstring(archive.read(name))
        root = ET.fromstring(archive.read("word/document.xml"))
        runs = root.findall(".//w:r", NS)
        surgical = next(run for run in runs if "Синтетический <текст>" in "".join(run.itertext()))
        assert surgical.find("w:rPr/w:b", NS) is not None
        assert surgical.find("w:rPr/w:u", NS) is not None
        assert surgical.find("w:rPr/w:rFonts", NS) is not None
        assert len(surgical.findall("w:tab", NS)) == 1
        assert len(surgical.findall("w:br", NS)) == 2
        assert "".join(surgical.itertext()) == 'Синтетический <текст> & "Данные"ПереносКириллицаЕщё'
        assert root.find(".//w:pageBreakBefore", NS) is not None
        assert root.find(".//w:tbl", NS) is not None
        assert "Синтетическая заметка команды" not in "".join(root.itertext())


def parity(browser, base, source):
    legacy = browser.new_context()
    current = browser.new_context()
    old, new = legacy.new_page(), current.new_page()
    original_html = Path(source).read_text(encoding="utf-8")
    legacy.route(base + "/legacy-attachment", lambda route: route.fulfill(content_type="text/html", body=original_html))
    seed = new.request.get(base + "/api/library").json()["library"]
    all_operations = [[op["id"]] for op in seed["operations"] if op["id"] != "lipo"]
    lipo_zones = [group[1][0]["id"] for group in seed["collections"]["LIPO_ZONES"]][:2]
    cases = [(keys, (), {}) for keys in all_operations] + [
        (["lipo", "lipofill_face"], lipo_zones, {"lipoInf": "345", "lipoAsp": "123", "sex": "m"}),
        (["blef_up", "smas", "rhino"], (), {"opt_blef_up_pads": "none", "opt_smas_tech": "plic",
                                          "opt_smas_drain": False, "opt_rhino_fix": "splint",
                                          "opt_rhino_rev": True, "opt_rhino_tool": "chisel",
                                          "opt_rhino_hump": False}),
        (["aug", "abdomino"], (), {"opt_aug_acc": "submam", "opt_aug_plane": "retro", "opt_aug_drain": False}),
        (["teeth", "hardware_rem"], (), {"opt_teeth_t": "1.8, 2.8", "opt_hardware_rem_device": "splint",
                                          "opt_hardware_rem_jaws": "both"}),
        (["co2", "lipofill_eye"], (), {"opt_co2_zone": "vag", "opt_lipofill_eye_lids": "both"}),
        (["impl_removal", "earlobe"], (), {"opt_impl_removal_caps": False, "opt_impl_removal_drain": False,
                                            "opt_earlobe_side": "r"}),
    ]
    for keys, zones, changes in cases:
        old.goto(base + "/legacy-attachment")
        open_builder(new, base)
        # Set identical real input values. Former defaults are deliberately blank in the new UI.
        changes = {"implBrand": "Тест", **changes}
        expected = operations(old, keys, zones, changes)
        actual = operations(new, keys, zones, changes)
        assert actual == expected, (keys, zones, changes, {key for key in actual if actual[key] != expected[key]})
    legacy.close()
    current.close()
    print(f"Сверка с HTML: {len(cases)} комбинаций, совпали подсказки диагноза, локальный статус, протокол, назначения и состав документов.")


def main():
    with tempfile.TemporaryDirectory() as directory, sync_playwright() as playwright:
        server, base = start(directory)
        try:
            browser = playwright.chromium.launch(executable_path=CHROMIUM, args=["--no-sandbox"])
            if os.environ.get("LEGACY_HTML"):
                parity(browser, base, os.environ["LEGACY_HTML"])
            desktop = browser.new_context()
            owner = desktop.new_page()
            owner.on("dialog", lambda dialog: dialog.accept())
            colleague = browser.new_context(**playwright.devices["iPhone 13"])
            public = colleague.new_page()
            old = colleague.new_page()
            open_builder(old, base)
            # Developer tools and direct endpoints get published templates only.
            api = colleague.request
            original = api.get(base + "/api/library").json()
            assert api.get(base + "/api/admin/library").status == 401
            assert api.get(base + "/api/admin/preview").status == 401
            for method, endpoint in [("PUT", "draft"), ("POST", "import"), ("POST", "publish"), ("POST", "rollback")]:
                response = api.fetch(base + "/api/admin/" + endpoint, method=method, headers=HEADERS,
                                     data={"revision": 1, "library": original["library"]})
                assert response.status == 401
            assert api.get(base + "/api/library").json() == original
            operations(old, ["mastopexy"])
            assert old.locator("#opComplications").input_value() == ""
            assert old.locator("#bloodLoss").input_value() == ""
            assert old.locator("#hrAdm").input_value() == ""
            assert old.locator("#docs [data-modified]").count() == 0
            assert "повязки сухие" not in " ".join(old.locator("#docs [data-block]").all_text_contents()).lower()

            owner.goto(base + "/admin")
            owner.locator("#password").fill(PASSWORD)
            owner.get_by_role("button", name="Войти").click()
            expect(owner.locator("#editor")).to_be_visible()
            # This fixture represents a rule that was imported before the visual editor existed.
            existing = owner.request.get(base + "/api/admin/library").json()
            legacy_rules = [{"target":"tail","text":"Синтетическое старое правило"},
                            {"target":"protocol","find":"Неприменимая фраза","text":"Другое старое правило"}]
            original_mastopexy = next(op for op in existing["library"]["operations"] if op["id"] == "mastopexy")
            original_mastopexy["rules"] = legacy_rules
            assert owner.request.put(base + "/api/admin/draft", headers=HEADERS,
                                     data={"revision":existing["revision"],"library":existing["library"]}).ok
            owner.reload()
            owner.locator("#operations").select_option("mastopexy")
            owner.locator("#duplicate").click()
            visual_id = owner.locator("#op-id").input_value()
            owner.locator("#op-label").fill("Синтетическая мастопексия с визуальным вариантом")
            variants = owner.locator("#operation-variants")
            variants.locator("summary").click()
            assert variants.get_by_text("Правило 1 из JSON сохранено на своём месте.").is_visible()
            assert variants.get_by_text("Правило 2 из JSON сохранено на своём месте.").is_visible()
            variants.get_by_role("button", name="Добавить поле").click()
            variants.get_by_label("Название поля").fill("Синтетический вариант")
            variants.get_by_label("Вариант 2", exact=True).fill("Добавить абзац")
            variants.get_by_role("button", name="Добавить условие").click()
            variants.get_by_role("combobox", name="равно", exact=True).select_option("variant_2")
            variants.get_by_label("Абзац для варианта").fill("Синтетический условный абзац.")
            assert owner.locator("#op-rules").is_hidden()
            with owner.expect_popup() as popup:
                owner.locator("#preview").click()
            working = popup.value
            expect(working.locator("#libraryVersion")).to_have_text("Предпросмотр несохранённых правок")
            inactive = operations(working, [visual_id])["protocol"]
            assert "Синтетический условный абзац." not in inactive
            active = working.locator(f'[id^="opt_{visual_id}_field_"]').evaluate("""field=>{
              field.value="variant_2";
              field.dispatchEvent(new Event("change",{bubbles:true}));
              document.querySelector("#gen").click();
              return document.querySelector("#proto").value;
            }""")
            assert "Синтетический условный абзац." in active
            assert all(line.lower() in active.lower() for line in inactive.splitlines())
            working.close()
            before_save = owner.request.get(base + "/api/admin/library").json()
            assert all(op["id"] != visual_id for op in before_save["library"]["operations"])
            owner.locator("#save").click()
            expect(owner.locator("#notice")).to_have_text("Черновик сохранён.")
            visual = owner.request.get(base + "/api/admin/library").json()["library"]
            assert next(op for op in visual["operations"] if op["id"] == "mastopexy") == original_mastopexy
            visual_rules = next(op for op in visual["operations"] if op["id"] == visual_id)["rules"]
            assert visual_rules[:2] == legacy_rules and len(visual_rules) == 3

            owner.locator("#operations").select_option("mastopexy")
            expect(owner.locator("#op-opts")).to_be_hidden()
            expect(owner.locator("#import")).to_be_hidden()
            expect(owner.locator("#op-diagnosis")).not_to_have_value("")
            owner.locator("#op-protocol").fill("Синтетическая правка протокола действующей операции.")
            owner.locator("#create").click()
            new_id = owner.locator("#op-id").input_value()
            expect(owner.locator("#op-label")).to_have_value("")
            owner.locator("#op-label").fill("Синтетическая новая операция")
            owner.locator("#op-diagnosis").fill("Синтетический диагноз")
            owner.locator("#op-diagnosis-code").fill("Q99.9")
            owner.locator("#op-local").fill("Синтетический локальный статус")
            owner.locator("#op-protocol").fill("Синтетический протокол новой операции.")
            owner.locator("#operations").select_option("hardware_rem")
            owner.locator("#op-protocol").fill("Синтетический единый протокол.")
            owner.locator("#operation-settings > summary").click()
            owner.locator("#op-fixedProtocol").check()
            owner.locator("#operations").select_option("mastopexy_aug")
            owner.locator("#duplicate").click()
            operation_id = owner.locator("#op-id").input_value()
            owner.locator("#op-label").fill("Синтетическая мастопексия с имплантами")
            owner.locator("#op-protocol").fill("Синтетический протокол базового варианта.")
            owner.locator("#operation-settings > summary").click()
            owner.locator("#op-name").fill("синтетическая мастопексия с имплантами")
            owner.locator("#operation-json summary").click()
            owner.locator("#op-opts").fill(json.dumps([
                {"id":"test_flag","type":"check","label":"Вариант синтетического примера","def":False},
                {"id":"test_text","type":"text","label":"Параметр примера","def":"","showWhen":{"field":"test_flag","equals":True}},
            ], ensure_ascii=False))
            owner.locator("#op-rules").fill(json.dumps([
                {"when":{"field":"test_flag","equals":True},"target":"protocol","text":"Синтетический протокол варианта: {field:test_text}."},
            ], ensure_ascii=False))
            owner.locator("#advanced summary").click()
            owner.locator("#fields").fill(json.dumps(
                [{"id":"comment","type":"text","label":"Примечание к примеру"}], ensure_ascii=False))
            owner.locator("#blocks").fill(json.dumps(
                [{"id":"remark","document":"operation","operation":operation_id,"position":1,
                  "label":"Примечание","text":"{field:comment}"}], ensure_ascii=False))
            owner.locator("#save").click()
            expect(owner.locator("#notice")).to_have_text("Черновик сохранён.")
            assert api.get(base + "/api/library").json() == original
            owner_api = desktop.request
            draft = owner_api.get(base + "/api/admin/library").json()
            assert draft["hasDraft"] and api.get(base + "/preview").status == 401
            assert owner_api.post(base + "/api/admin/publish", data={"revision":draft["revision"]}).status == 403
            assert owner_api.post(base + "/api/admin/import", headers=HEADERS,
                                  data={"revision":draft["revision"],"library":{"schema":1}}).status == 422
            with owner.expect_popup() as popup:
                owner.locator("#preview").click()
            expect(popup.value.locator("#libraryVersion")).to_have_text("Предпросмотр черновика")
            popup.value.close()
            owner.locator("#publish").click()
            expect(owner.locator("#notice")).to_have_text("Опубликована версия 2.")
            expect(old.locator("#libraryVersion")).to_have_text("Версия 1")
            assert old.locator(f'#ops label.op input[value="{operation_id}"]').count() == 0
            assert api.get(base + "/api/library").json()["version"] == 2
            saved_templates = {op["id"]: op for op in api.get(base + "/api/library").json()["library"]["operations"]}
            assert saved_templates["mastopexy"]["protocol"] == "Синтетическая правка протокола действующей операции."
            assert "diagnosis" not in saved_templates["mastopexy"]
            assert saved_templates[new_id]["name"] == "Синтетическая новая операция"
            new_case = desktop.new_page()
            open_builder(new_case, base, "Версия 2")
            new_data = operations(new_case, [new_id])
            assert new_data["diagnosis"] == "Q99.9 · Синтетический диагноз"
            assert new_data["local"] == "Синтетический локальный статус"
            assert new_data["protocol"] == "Синтетический протокол новой операции."
            open_builder(new_case, base, "Версия 2")
            fixed_data = operations(new_case, ["hardware_rem"], changes={"opt_hardware_rem_device": "splint"})
            assert fixed_data["protocol"] == "Синтетический единый протокол."
            new_case.close()

            requests = []
            public.on("request", lambda request: requests.append((request.method, request.url, request.post_data)))
            open_builder(public, base, "Версия 2")
            expect(public.locator(".mobile-view")).to_be_visible()
            assert public.evaluate("document.documentElement.scrollWidth <= innerWidth")
            public.locator("#opFilter").fill("Синтетическая мастопексия")
            public.locator(f'.op:has(input[value="{operation_id}"])').click()
            option = public.locator("#opt_" + operation_id + "_test_text")
            expect(option).to_be_hidden()
            public.locator(f'label[for="opt_{operation_id}_test_flag"]').click()
            expect(option).to_be_visible()
            option.fill("синтетическое значение")
            public.get_by_text("Примечание к примеру", exact=True).locator("input").fill("Синтетическая заметка команды")
            public.locator("#reviewCase").click()
            expect(public.locator("#proto")).to_have_value("Под общей анестезией после трехкратной обработки операционного поля растворами антисептиков синтетический протокол варианта: синтетическое значение.")
            public.locator('.mobile-view [data-view="docs"]').click()
            protocol = public.locator('.sheet[data-key="operation"]')
            note = protocol.locator(".candidate").first
            assert "Синтетическая заметка команды" in note.text_content()
            protocol.locator(".reveal-template").click()
            protocol.locator(".candidate").filter(has_text="синтетический протокол варианта").locator("button").click()
            # Insert the literal characters into the document model, as a paste can do.
            protocol.locator("[data-block][data-modified]").evaluate(r"""element=>{
              const bold=document.createElement("b"), underline=document.createElement("u");
              underline.textContent='Синтетический <текст> & "Данные"\tПеренос\x0bКириллица\x00\x0c\uffffЕщё';
              underline.textContent=underline.textContent.replace("Ещё","\nЕщё");
              bold.append(underline);
              element.replaceChildren(bold);
              element.dispatchEvent(new Event("input",{bubbles:true}));
            }""")
            caprini = public.locator('.sheet[data-key="caprini"] .candidate').last
            caprini.locator("summary").click()
            caprini.locator("button").click()
            with public.expect_download() as info:
                public.locator("#docxBtn").click()
            verify_docx(info.value.path())
            colleague.grant_permissions(["clipboard-read", "clipboard-write"], origin=base)
            public.locator("#copyAll").click()
            expect(public.locator("#toast")).to_have_text("Документы скопированы")
            copied = public.evaluate("navigator.clipboard.readText()")
            assert "Синтетический <текст>" in copied
            assert "Синтетическая заметка команды" not in copied and "Вариант из шаблона" not in copied
            copied_html = public.evaluate("""async () => {
              const items = await navigator.clipboard.read();
              const item = items.find(item=>item.types.includes("text/html"));
              return (await item.getType("text/html")).text();
            }""")
            assert "data-base" not in copied_html and "Синтетическая заметка команды" not in copied_html
            public.emulate_media(media="print")
            assert protocol.locator(".candidate").first.is_hidden()
            assert protocol.locator("[data-block][data-modified]").is_visible()
            public.emulate_media(media="screen")
            assert all(method == "GET" and body is None for method, _, body in requests)
            assert all("параметр" not in url and "синтетическое" not in url for _, url, _ in requests)
            assert public.evaluate("({local:localStorage.length, session:sessionStorage.length})") == {"local": 0, "session": 0}
            assert "Синтетический <текст>" not in Path(directory, "templates.json").read_text()
            assert old.locator("#docs [data-modified]").count() == 0

            published = api.get(base + "/api/library").json()
            owner_api_state = owner_api.get(base + "/api/admin/library").json()
            with owner.expect_download() as info:
                owner.locator("#export").click()
            imported = json.loads(info.value.path().read_text())
            assert imported == published["library"]
            assert next(op for op in imported["operations"] if op["id"] == visual_id)["rules"] == visual_rules
            imported["operations"][0]["label"] += " (импорт)"
            owner.locator("#import").set_input_files({
                "name": "test.json", "mimeType": "application/json",
                "buffer": json.dumps(imported, ensure_ascii=False).encode(),
            })
            expect(owner.locator("#notice")).to_have_text("Файл проверен и сохранён как черновик.")
            assert api.get(base + "/api/library").json() == published
            after_import = owner_api.get(base + "/api/admin/library").json()["library"]
            assert next(op for op in after_import["operations"] if op["id"] == visual_id)["rules"] == visual_rules
            stale = owner_api.post(base + "/api/admin/publish", headers=HEADERS,
                                   data={"revision":owner_api_state["revision"]})
            assert stale.status == 409
            owner.locator("#rollback").click()
            expect(owner.locator("#notice")).to_have_text("Библиотека восстановлена в версии 3.")
            assert api.get(base + "/api/library").json()["library"] == original["library"]
            expect(public.locator("#libraryVersion")).to_have_text("Версия 2")

            other_case = desktop.new_page()
            open_builder(other_case, base, "Версия 3")
            other_case.locator("#extAdd").evaluate("(button)=>button.click()")
            other_case.locator("#extTpl").select_option("gyn_perineo", force=True)
            other_case.locator("#gen").evaluate("(button)=>button.click()")
            expect(other_case.locator('.sheet[data-key="operation"]')).to_have_count(1)
            assert "Ректоцеле" in other_case.locator("#opDiagnosisText").text_content()
            other_case.locator("#modeSeg [data-m='exam']").click()
            expect(other_case.locator('.sheet[data-key="followup:1"]')).to_have_count(1)
            other_case.locator("#exAdd").click()
            expect(other_case.locator('.sheet[data-key="followup:2"]')).to_have_count(1)
            browser.close()
        finally:
            server.terminate()
            server.wait(timeout=5)
        server, base = start(directory)
        try:
            from urllib.request import urlopen
            with urlopen(base + "/api/library") as response:
                assert json.load(response)["version"] == 3
        finally:
            server.terminate()
            server.wait(timeout=5)
        print("Пройдены браузерный сценарий, авторизация, импорт, откат, перезапуск и проверка XML в DOCX.")


if __name__ == "__main__":
    main()
