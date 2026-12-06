"""Full history through Playwright WebKit with the iPhone 13 viewport and touch settings."""

import tempfile
import xml.etree.ElementTree as ET
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright

from browser import NS, open_builder, operations, start, verify_docx

# Recorded against feature/history-builder at 9690da0 before changing the interface.
DAY = ["admission", "preop", "operation", "ward:day", "discharge:1", "discharge:2", "caprini"]
COMBINED = ["consult:one", "consult:two", "admission", "preop", "operation", "ward:evening",
            "ward:morning:1", "discharge:1", "discharge:2", "caprini"]


def choose(page, op, query):
    page.locator("#opFilter").fill(query)
    page.locator(f'.op:has(input[value="{op}"])').click()


def view(page, screen):
    page.locator(f'.mobile-view [data-view="{screen}"]').click()


def check_window(page, action):
    expect(action).to_be_in_viewport()
    assert action.evaluate("(button)=>Math.abs(button.getBoundingClientRect().bottom-innerHeight) <= 24")


def review_and_resolve(page):
    review = page.locator("#reviewSummary")
    missing = review.locator('[data-kind="missing"]')
    name = missing.get_by_role("button", name="ФИО пациента", exact=True)
    expect(name).to_have_count(1)
    assert "Протокол операции" in name.locator("..").inner_text()
    name.click()
    expect(page.locator("#fio")).to_be_focused()

    # Real hardware keyboard animation is outside headless WebKit. Simulate the
    # reduced visual viewport while a native input has focus.
    page.evaluate("""() => {
      Object.defineProperty(visualViewport,"height",{configurable:true,value:innerHeight-270});
      visualViewport.dispatchEvent(new Event("resize"));
    }""")
    expect(page.locator("#reviewCase")).to_be_hidden()
    page.locator("#fio").fill("Синтетический Тест Истории")
    page.evaluate("""() => {
      delete visualViewport.height;
      visualViewport.dispatchEvent(new Event("resize"));
    }""")
    view(page, "docs")
    expect(name).to_have_count(0)
    page.locator('#docnav [data-doc="operation"]').click()
    expect(page.locator('#docnav [data-doc="operation"]')).to_have_attribute("aria-current", "location")
    view(page, "data")
    expect(page.locator("#fio")).to_have_value("Синтетический Тест Истории")
    view(page, "docs")
    expect(page.locator('#docnav [data-doc="operation"]')).to_have_attribute("aria-current", "location")

    manual = page.locator('.sheet[data-key="operation"] [data-block^="Дата и время окончания"]')
    manual.fill("Синтетическая сохранённая правка")
    view(page, "data")
    operations(page, [], changes={"labs": "Не относящаяся к протоколу синтетическая правка"})
    view(page, "docs")
    expect(manual).to_have_text("Синтетическая сохранённая правка")
    assert page.locator("#reviewGroups").locator('[data-kind="conflict"]').count() == 0

    view(page, "data")
    operations(page, [], changes={"tOpEnd": "13:23"})
    page.locator("#reviewCase").click()
    expect(manual).to_have_text("Синтетическая сохранённая правка")
    page.locator("#docxBtn").click()
    problem = review.locator("#exportProblem")
    expect(problem).to_contain_text("пока не разрешены конфликты")
    problem.get_by_role("button", name="К конфликту").click()
    row = manual.locator("..")
    manual.fill("Синтетическая уточнённая правка")
    row.get_by_role("button", name="Оставить мою правку").click()
    expect(manual).to_have_text("Синтетическая уточнённая правка")
    expect(problem).to_be_hidden()

    view(page, "data")
    operations(page, [], changes={"tOpEnd": "13:24"})
    page.locator("#reviewCase").click()
    row.get_by_role("button", name="Взять новый вариант").click()
    expect(manual).to_contain_text("13 час. 24 мин.")
    expect(row.locator(".comparison-conflict")).to_have_count(0)


def download_set(page, expected):
    sheets = page.locator("#docs .sheet")
    assert sheets.evaluate_all("(sheets)=>sheets.map(sheet=>sheet.dataset.key)") == expected
    # Fill one identifiable synthetic line per document and keep other template
    # suggestions unaccepted. For Caprini transfer the actual table as well.
    markers = page.evaluate(r"""() => [...document.querySelectorAll("#docs .sheet")].map(sheet=>{
      const id=sheet.dataset.key, marker="Комплект: "+id;
      if(id==="caprini")sheet.querySelector(".candidate .caprini-layout").closest(".candidate").querySelector("button").click();
      const target=sheet.querySelector("[data-block][contenteditable]");
      target.textContent=marker;
      target.dispatchEvent(new Event("input",{bubbles:true}));
      if(id==="operation"){
        const bold=document.createElement("b"), underline=document.createElement("u");
        underline.textContent='Синтетический <текст> & "Данные"\tПеренос\x0bКириллица\x00\x0c\uffff\nЕщё';
        bold.append(underline);
        const block=[...sheet.querySelectorAll("[data-block][contenteditable]")].find(node=>node!==target);
        block.replaceChildren(bold);
        block.dispatchEvent(new Event("input",{bubbles:true}));
      }
      return marker;
    })""")
    check_window(page, page.locator("#docxBtn"))
    with page.expect_download() as download:
        page.locator("#docxBtn").click()
    path = download.value.path()
    verify_docx(path)
    with ZipFile(path) as archive:
        root = ET.fromstring(archive.read("word/document.xml"))
        xml_text = "".join(root.itertext())
        offsets = [xml_text.index(marker) for marker in markers]
        assert offsets == sorted(offsets) and len(set(offsets)) == len(markers)
        assert len(root.findall(".//w:pageBreakBefore", NS)) == len(expected) - 2
        assert "Вариант из шаблона" not in xml_text and "Пустой черновик" not in xml_text
        assert "растворами антисептиков" not in xml_text


def main():
    with tempfile.TemporaryDirectory() as directory, sync_playwright() as playwright:
        server, base = start(directory)
        try:
            browser = playwright.webkit.launch()
            with browser.new_context(**playwright.devices["iPhone 13"]) as context:
                page = context.new_page()
                open_builder(page, base)
                choose(page, "blef_up", "верхних век")
                check_window(page, page.locator("#reviewCase"))
                page.locator("#reviewCase").click()
                page.locator("#docxBtn").click()
                expect(page.locator("#exportProblem")).to_contain_text("Черновик пуст")
                review_and_resolve(page)
                download_set(page, DAY)

                combo = context.new_page()
                open_builder(combo, base)
                choose(combo, "aug", "периареолярный доступ")
                choose(combo, "temporal", "височный лифтинг")
                expect(combo.locator("#implBox")).to_be_visible()
                assert combo.evaluate("document.documentElement.scrollWidth <= innerWidth")
                long_name = combo.locator('#selOps [data-k="aug"] .t')
                assert long_name.evaluate("(node)=>node.scrollWidth <= node.clientWidth+1")
                expect(combo.locator("#doc2Box")).to_be_hidden()
                operations(combo, [], changes={
                    "consult": True, "doc2On": True, "implVol": "321", "implSnR": "SYN-R", "implSnL": "SYN-L",
                })
                combo.locator("#secTeam").evaluate("(section)=>section.open=true")
                expect(combo.locator("#doc2Box")).to_be_visible()
                combo.locator('#ops2List input[value="aug"]').check()
                combo.locator("#reviewCase").click()
                download_set(combo, COMBINED)
            browser.close()
        finally:
            server.terminate()
            server.wait(timeout=5)
    print("WebKit / iPhone 13: два комплекта DOCX, порядок документов, навигация, конфликты и XML проверены.")


if __name__ == "__main__":
    main()
