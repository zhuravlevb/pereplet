"""Edit marked-up presentation text in the installed MV3 build, with no external requests."""

import os

from extension_e2e import EXTENSION_ORIGIN, SCREENS, expect, inspection_copy, run


def scenario(page, service, settings):
    requests, errors = [], []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("request", lambda r: requests.append(r.url) if r.url.startswith("https:") else None)
    page.set_default_timeout(20000)

    def btn(name):
        return page.get_by_role("button", name=name, exact=True).first

    def shot(name):
        page.mouse.move(0, 0)
        page.evaluate("document.fonts.ready")
        page.screenshot(path=SCREENS / (name + ".png"))
        if os.getenv("PEREPLET_INSPECT_UI"):
            inspection_copy(page, name, settings.api_key)
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth+1")

    modal = page.locator("dialog[open]")
    area = modal.locator("textarea[name=text]")

    def select(word):
        area.evaluate(
            "(el,word)=>{const index=el.value.indexOf(word);if(index<0)throw Error(word);el.focus();el.setSelectionRange(index,index+word.length)}",
            word,
        )

    def save():
        modal.get_by_role("button", name="Сохранить версию", exact=True).click()

    try:
        page.goto(EXTENSION_ORIGIN + "/index.html")
        page.locator("input[name=key]").fill(settings.api_key)
        btn("Подключить").click()
        page.locator(".card-body").filter(has_text="Карта звука").first.click()
        btn("Тёмная").click()
        badge = page.locator(".validation .badge.clean")
        expect(page.locator("#validation-hint")).not_to_be_visible()
        badge.hover()
        expect(page.locator("#validation-hint")).to_be_visible()
        expect(page.locator("#validation-hint")).to_contain_text("локальной версии")
        page.keyboard.press("Escape")
        expect(page.locator("#validation-hint")).not_to_be_visible()
        btn("Добавить блок").click()
        modal.locator("label[for=block-anchor]").hover()
        expect(modal.locator("#anchor-hint")).to_be_visible()
        expect(modal.locator("#anchor-hint")).to_contain_text("60")
        expect(modal.locator(".version-field input")).to_be_visible()
        area.hover()
        expect(modal.locator("#anchor-hint")).not_to_be_visible()
        area.fill('<span style="display:none">Неверный стиль</span>')
        save()
        expect(modal.locator("#modal-error")).to_contain_text("span")
        area.fill(
            'Печать в два цвета\nВ мастерской мы печатали афиши для ярмарки "Поле". Первый слой - синий, второй - жёлтый.\nКак устроена печать'
        )
        for word, button in [
            ("Печать в два цвета", "Подзаголовок"),
            ("афиши", "Жирный"),
            ("синий", "Курсив"),
            ("жёлтый", "Выделить цветом"),
        ]:
            select(word)
            btn(button).click()
        select("жёлтый")
        picker = modal.get_by_label("Цвет выделения", exact=True)
        hex_code = modal.get_by_label("Цвет выделения (HEX)")
        picker.fill("#3399bb")
        expect(hex_code).to_have_value("#3399BB")
        hex_code.fill("ff820d")
        expect(picker).to_have_value("#ff820d")
        hex_code.press("Enter")
        assert 'style="background: #FF820D">жёлтый</span>' in area.input_value()
        assert "#EADF00" not in area.input_value()
        select("Как устроена печать")
        btn("Добавить ссылку").click()
        link = modal.get_by_label("Адрес ссылки")
        link.fill("javascript:alert(1)")
        btn("Вставить").click()
        assert "javascript" not in area.input_value()
        link.fill("https://example.org/print?x=3&y=b#notes")
        link.press("Enter")
        expect(modal.locator("#modal-error")).to_be_empty()
        raw = area.input_value()
        assert 'target="_blank" rel="noopener noreferrer"' in raw
        assert 'style="font-weight: 800"' in raw and 'style="background: #FF820D"' in raw
        assert "<em>синий</em>" in raw and "<h3>Печать в два цвета</h3>" in raw
        page.set_viewport_size(dict(width=390, height=844))
        shot("39-format-narrow")
        save()
        modal.wait_for(state="hidden")
        page.set_viewport_size(dict(width=1440, height=1000))
        rich = page.locator(".sheet pereplet-preview .rich").last
        rich.scroll_into_view_if_needed()
        expect(rich.locator("h3")).to_have_text("Печать в два цвета")
        expect(rich.locator("span").first).to_have_css("font-weight", "800")
        expect(rich.locator("em")).to_have_css("font-style", "italic")
        expect(rich.locator("span").last).to_have_css("background-color", "rgb(255, 130, 13)")
        expect(rich.locator("a")).to_have_attribute("target", "_blank")
        expect(rich.locator("a")).to_have_attribute("rel", "noopener noreferrer")
        assert rich.locator("a").get_attribute("href") == "https://example.org/print?x=3&y=b#notes"
        assert not requests and not errors
        project = next(p for p in service.projects("works") if p["title"] == "Карта звука")
        doc = service.get("works", project["project_id"])
        assert doc["blocks"][-1]["text"] == raw and doc["blocks"][-1]["format"] == "html"
        shot("40-format-preview")
        rendered = rich.text_content()
        assert "в\u00a0два" in rendered and "«Поле»" in rendered and "слой\u00a0— синий" in rendered
        btn("Типограф").click()
        expect(modal.locator(".type-changes li").last).to_contain_text("«Поле»")
        assert modal.locator(".type-changes u").count() > 0
        shot("41-typography")
        btn("Отмена").click()
        assert service.get("works", project["project_id"])["head"] == doc["head"]
        btn("Типограф").click()
        save()
        modal.wait_for(state="hidden")
        edited = service.get("works", project["project_id"])
        assert edited["head"] != doc["head"]
        assert "«Поле»" in edited["blocks"][-1]["text"]
        assert "слой\u00a0— <em>синий</em>" in edited["blocks"][-1]["text"]
        assert "https://example.org/print?x=3&y=b#notes" in edited["blocks"][-1]["text"]
        assert service.get("works", project["project_id"], doc["head"])["blocks"][-1]["text"] == raw
        btn("Типограф").click()
        expect(modal.get_by_text("Текст уже набран правильно.")).to_be_visible()
        btn("Готово").click()
        btn("Перенести").click()
        page.get_by_text("Параметры переноса", exact=False).first.click()
        checkbox = page.get_by_role("checkbox", name="Расставить кавычки, тире и неразрывные пробелы")
        expect(checkbox).to_be_checked()
        checkbox.uncheck()
        expect(checkbox).not_to_be_checked()
        assert not requests and not errors
        print(
            "checked formatting, selection, safe link, no remote fetch, preview and saved markup",
            flush=True,
        )
    except Exception:
        print("page errors", errors, flush=True)
        page.screenshot(path=SCREENS / "markup-failure.png")
        raise


if __name__ == "__main__":
    run(scenario)
