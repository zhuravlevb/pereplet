"""Create, reopen and edit all toolbar posts in the installed MV3 extension."""

import os

from asset_samples import example
from extension_e2e import EXTENSION_ORIGIN, SCREENS, expect, inspection_copy, run


def scenario(page, service, settings):
    sample, assets = example()
    doc = service.create("works", "Собираем блоки")
    pid = doc["project_id"]
    errors, requests = [], []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("request", lambda r: requests.append(r.url) if r.url.startswith("https:") else None)
    page.set_default_timeout(12000)
    page.set_viewport_size(dict(width=1440, height=1000))
    modal = page.locator("dialog[open]")
    sheet = page.locator(".sheet pereplet-preview")

    def get():
        return service.get("works", pid)

    def btn(label):
        return page.get_by_role("button", name=label, exact=True)

    def field(name):
        return modal.locator(f'[name="{name}"]')

    def shot(name):
        page.evaluate("document.fonts.ready")
        page.wait_for_timeout(120)
        page.screenshot(path=SCREENS / (name + ".png"))
        if os.getenv("PEREPLET_INSPECT_UI"):
            inspection_copy(page, name, settings.api_key)
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth+1")
        assert modal.evaluate("e=>e.scrollWidth<=e.clientWidth+1")
        print("checked", name, flush=True)

    def save():
        assert modal.locator("form").evaluate("f=>f.checkValidity()")
        modal.get_by_role("button", name="Сохранить версию", exact=True).click()
        modal.wait_for(state="hidden", timeout=35000)
        assert not errors and not requests, (errors, requests)

    def add(kind):
        btn("Добавить блок").last.click()
        choice = modal.get_by_role("combobox", name="Тип блока")
        expect(choice.locator("option")).to_have_count(18)
        choice.select_option(kind)
        expect(choice).to_have_value(kind)

    def attach(names, index=0):
        mime = {"png": "image/png", "glb": "model/gltf-binary", "mp3": "audio/mpeg", "wav": "audio/wav"}
        field = modal.locator(".media-field").nth(index).locator(".pick-more input")
        field.set_input_files(
            [dict(name=n, mimeType=mime[n.split(".")[-1]], buffer=assets[n]) for n in names]
        )

    try:
        page.goto(EXTENSION_ORIGIN + "/index.html")
        page.locator("input[name=key]").fill(settings.api_key)
        btn("Подключить").click()
        page.locator(".card-body").filter(has_text=doc["meta"]["title"]).first.click()
        add("quote")
        preview = modal.locator("pereplet-preview")
        expect(field("marks").last).to_be_checked()
        expect(preview.locator("blockquote svg")).to_have_count(0)
        field("text").fill("Что останется от ярмарки, когда мы разберём стенды?")
        field("author").fill("Анна Левина")
        field("source").fill("Из дневника проекта")
        field("url").fill("https://example.org/diary")
        for value in ("type1", "type2", "type3", "type2"):
            modal.locator(f'input[value="{value}"]').check()
            expect(preview.locator("blockquote svg")).to_have_count(0 if value == "type3" else 2)
            if value != "type3":
                expect(preview.locator("blockquote." + value)).to_have_count(1)
        expect(preview.locator("blockquote footer strong")).to_have_text("Анна Левина")
        modal.evaluate("e=>e.scrollTo(0,0)")
        shot("48-quote-settings")
        page.set_viewport_size(dict(width=375, height=812))
        shot("49-quote-narrow")
        page.set_viewport_size(dict(width=1440, height=1000))
        save()
        first = get()["blocks"][0]
        assert first["marks"] == "type2" and first["color"] == "#000000"
        expect(sheet.locator("blockquote.type2 a")).to_have_attribute("href", first["url"])
        for value in ("type1", "type3", "type2"):
            btn("Изменить · 1").click()
            expect(field("url")).to_have_value(first["url"])
            expect(field("source")).to_have_value(first["source"])
            modal.locator(f'input[value="{value}"]').check()
            await_count = 0 if value == "type3" else 2
            save()
            expect(sheet.locator("blockquote svg")).to_have_count(await_count)
            assert get()["blocks"][0] == {**first, "marks": value}
        print("verified all quote variants", flush=True)

        for b in sample["blocks"]:
            kind = b["type"]
            if kind == "quote":
                continue
            add(kind)
            for key in ("text", "caption", "color", "url", "questionnaire_id", "anchor"):
                if key in b:
                    value = b[key]
                    if key == "color":
                        value = value.lower()
                    if kind == "video" and key == "url":
                        value = (
                            '<iframe width="560" src="https://www.youtube.com/embed/Example0000"></iframe>'
                        )
                    field(key).fill(value)
            if "files" in b:
                if kind == "model":
                    attach(b["files"][:1])
                    attach(b["files"][1:], 1)
                else:
                    attach(b["files"])
                if kind in {"slider", "pair", "audio"}:
                    order = modal.locator(".file-row select")
                    order.first.select_option(index=1)
                    expect(modal.locator(".file-row").first).to_contain_text(b["files"][1])
                    order.first.select_option(index=1)
                    expect(modal.locator(".file-row").first).to_contain_text(b["files"][0])
                if kind == "dual_greeting":
                    modal.locator(".fields select").last.select_option("compact")
                if kind == "model":
                    expect(modal.locator('.media-field abbr[title=".jpg, .jpeg"]')).to_have_text("JPEG")
                    expect(modal.locator('.media-field abbr[title=".png"]')).to_have_text("PNG")
                    shot("50-new-model")
            if kind == "projects":
                field("project_ids").fill(
                    "\n".join("https://hsedesign.ru/project/den-" + v for v in b["project_ids"])
                )
            if kind in ("products", "card"):
                field("card_ids").fill("\n".join(b["card_ids"]))
            if kind == "socials":
                field("linkUrl").first.fill(b["links"][0]["url"])
                btn("Добавить ссылку").click()
                field("linkUrl").last.fill(b["links"][1]["url"])
                field("linkText").last.fill(b["links"][1]["text"])
                btn("Добавить ссылку").click()
                btn("Убрать ссылку 3").click()
            if kind == "infographic":
                modal.locator(".paste-table summary").click()
                field("paste").fill("Сезон,Дни\nЛето,5")
                btn("Заполнить ячейки").click()
                expect(modal.locator(".paste-table [role=alert]")).to_be_visible()
                field("paste").fill("\n".join("\t".join(row) for row in [b["columns"], *b["rows"]]))
                btn("Заполнить ячейки").click()
                expect(modal.locator('input[aria-label="C4"]')).to_have_value("48")
                btn("Столбец").click()
                btn("Удалить столбец D").click()
                btn("Строка").click()
                btn("Удалить строку 4").click()
                expect(modal.locator(".table-editor thead th:empty")).to_have_count(0)
                expect(modal.get_by_role("rowheader", name="Строка 1", exact=True)).to_be_visible()
                btn("Убрать последний цвет").click()
                for i, color in enumerate(b["colors"]):
                    modal.locator(".palette input").nth(i).fill(color.lower())
                modal.evaluate("e=>e.scrollTo(0,0)")
                shot("51-chart-settings")
                page.set_viewport_size(dict(width=375, height=812))
                modal.locator(".table-editor").scroll_into_view_if_needed()
                shot("52-chart-narrow")
                page.set_viewport_size(dict(width=1440, height=1000))
            save()
            written = get()
            last = written["blocks"][-1]
            assert last["type"] == kind and written["validation"]["valid"], written["validation"]["issues"]
            if "files" in b:
                assert len(last["files"]) == len(b["files"])
            for key, val in b.items():
                if key == "color":
                    assert last[key].lower() == val.lower()
                elif key == "colors":
                    assert [s.lower() for s in last[key]] == [s.lower() for s in val]
                elif key not in ("files", "legend"):
                    assert last[key] == val, (key, last, val)
            n = len(written["blocks"])
            btn(f"Изменить · {n}").click()
            anchor = f"Часть {n}"
            field("anchor").fill(anchor)
            save()
            assert get()["blocks"][-1] == {**last, "anchor": anchor}, (kind, last, get()["blocks"][-1])
            print("added, reopened and saved", kind, n, flush=True)
        expect(sheet.locator("section")).to_have_count(18)
        add("audio")
        for key in ("model", "socials"):
            expect(modal.locator(f'option[value="{key}"]')).to_be_disabled()
        modal.get_by_role("combobox", name="Источник аудио").select_option("url")
        field("url").fill(sample["more"][0]["url"])
        save()
        assert get()["blocks"][-1]["url"] == sample["more"][0]["url"]
        btn("Изменить · 19").click()
        btn("Убрать блок").click()
        btn("Отмена").click()
        assert len(get()["blocks"]) == 19
        btn("Изменить · 19").click()
        btn("Убрать блок").click()
        btn("Убрать блок").click()
        modal.wait_for(state="hidden", timeout=30000)
        result = get()
        assert len(result["blocks"]) == 18 and result["validation"]["valid"]
        assert len(service.versions("works", pid)) == 41
        assert not requests and not errors, (requests, errors)
        print("All 18 post editors passed", flush=True)
    except Exception:
        print("errors", errors, requests, flush=True)
        print(page.locator("body").inner_text()[-830:], flush=True)
        page.screenshot(path=SCREENS / "fields-failure.png")
        raise


if __name__ == "__main__":
    run(scenario)
