"""Walk the built extension with keyboard, mouse and a narrow window. No live HSE session."""

import os

from extension_e2e import EXTENSION_ORIGIN, SCREENS, expect, inspection_copy, run


def scenario(page, service, settings):
    errors = []
    external = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("request", lambda r: external.append(r.url) if r.url.startswith("https:") else None)
    page.set_default_timeout(16000)
    title = "Зимние вывески у вокзала и в переулках старого города"
    project = service.create(
        "works",
        title,
        blocks=[{"type": "text", "anchor": f"Место {i}", "text": f"Здание {i}."} for i in range(1, 35)],
    )
    ref = ("works", project["project_id"])
    steps = page.locator(".step-list [aria-current=step]")

    def btn(label):
        return page.get_by_role("button", name=label, exact=True)

    def viewport(width, height=800):
        page.set_viewport_size(dict(width=width, height=height))
        page.evaluate("document.fonts.ready")
        page.evaluate("new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))")
        assert page.evaluate("""() => {
            const nodes = document.querySelectorAll('main button,header button,.flow-step,summary,.step-list,.viewbar')
            return document.documentElement.scrollWidth <= innerWidth+1 && [...nodes].every(node=>{
                if(!node.checkVisibility())return true
                const r=node.getBoundingClientRect()
                return r.left>=-1 && r.right<=innerWidth+1
            })
        }"""), f"Overflow at {width}px"
        assert page.evaluate("""() => [...document.querySelectorAll('.flow-step .segmented button')].every(b=>{
            const text = document.createRange()
            text.selectNodeContents(b)
            const rect = text.getBoundingClientRect()
            return rect.width <= b.clientWidth && rect.height < 1.6 * parseFloat(getComputedStyle(b).fontSize)
        })"""), f"Draft label wraps or overflows at {width}px"

    def shot(name):
        page.mouse.move(0, 0)
        page.screenshot(path=SCREENS / (name + ".png"), full_page=True, animations="disabled")
        if os.getenv("PEREPLET_INSPECT_UI"):
            inspection_copy(page, name, settings.api_key)

    try:
        page.goto(EXTENSION_ORIGIN + "/index.html")
        key = page.locator("input[name=key]")
        key.wait_for()
        viewport(320)
        page.locator(".start-help summary").click()
        expect(page.locator(".start-help code")).to_be_visible()
        expect(key).to_be_visible()
        page.locator(".start-help summary").click()
        viewport(320, 420)
        sample = page.get_by_role("button").filter(has_text="Открыть пример")
        sample.focus()
        page.keyboard.press("Enter")
        expect(page.locator(".doc-label h1")).to_contain_text("Поле")
        expect(page.locator(".sheet")).to_be_visible()
        expect(btn("Перенести")).to_have_count(0)
        expect(btn("Добавить блок")).to_have_count(0)
        expect(btn("Версии")).to_have_count(0)
        assert page.evaluate("window.scrollY") == 0
        btn("Вернуться к подключению").click()
        expect(key).to_be_visible()
        viewport(320)
        key.fill(settings.api_key)
        btn("Подключить").click()
        page.locator(".card img").first.wait_for()
        viewport(320)
        expect(page.get_by_role("searchbox", name="Поиск презентаций")).to_be_visible()
        # A control can fit on screen while the native field clips its text.
        assert page.evaluate("""() => {
            const ctx = document.createElement('canvas').getContext('2d')
            const fields = document.querySelectorAll('.tools select, .tools input[type=search]')
            return [...fields].every(field => {
                const css = getComputedStyle(field)
                ctx.font = css.fontWeight + ' ' + css.fontSize + ' ' + css.fontFamily
                ctx.letterSpacing = css.letterSpacing
                const width = field.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight)
                const text = field.placeholder || field.selectedOptions[0].textContent
                return ctx.measureText(text).width <= width
            })
        }""")
        viewport(1320, 840)

        btn("Новая презентация").click()
        page.locator("dialog input[name=title]").fill("Витрины и вывески")
        page.locator("dialog").get_by_role("button", name="Создать", exact=True).click()
        expect(btn("Добавить блок")).to_have_count(1)
        expect(btn("Перенести")).to_have_count(0)
        expect(page.locator(".project button.primary")).to_have_count(1)
        expect(page.locator(".sheet > button, .sheet .add-first")).to_have_count(0)
        shot("57-new-project")
        btn("Добавить блок").click()
        page.locator("dialog textarea[name=text]").fill("Витрина на Садовой")
        btn("Сохранить версию").click()
        expect(page.locator(".structure .line")).to_have_count(1)
        expect(btn("Перенести")).to_be_enabled()
        expect(page.locator(".project button.primary")).to_have_count(1)
        btn("Библиотека").click()
        page.locator(".card-body").filter(has_text=title).click()
        expect(page.locator(".structure .line")).to_have_count(34)
        page.evaluate("""() => {
          window.savedPreview = document.querySelector('pereplet-preview').shadowRoot.querySelector('section')
        }""")
        btn("Увеличить").click()
        expect(btn("110%")).to_be_visible()
        btn("Блоки").click()
        expect(btn("Блоки")).to_have_attribute("aria-expanded", "false")
        expect(btn("Перенести")).to_have_count(1)
        btn("Блоки").click()
        assert page.evaluate("savedPreview.isConnected")
        page.evaluate("""() => {
            document.querySelector('.structure nav').scrollTop=220
            document.querySelector('.paper-scroll').scrollLeft=50
            window.scrollTo(0,400)
        }""")
        btn("Перенести").click()
        expect(steps).to_contain_text("Черновик")
        expect(page.locator(".move h1")).to_be_focused()
        expect(page.locator(".tab-guide a")).to_have_attribute("href", "https://hsedesign.ru/")
        expect(page.locator(".tab-guide a")).to_have_attribute("rel", "noopener noreferrer")
        expect(page.locator(".tab-guide img")).to_be_visible()
        page.keyboard.press("Escape")
        expect(btn("Перенести")).to_be_focused()
        expect(btn("110%")).to_be_visible()
        page.wait_for_function("""() => scrollY===400 && document.querySelector('.structure nav').scrollTop===220
            && document.querySelector('.paper-scroll').scrollLeft===50""")

        # Switching the sidebar or crossing a breakpoint must keep the actual preview node.
        page.evaluate(
            "window.savedPreview = document.querySelector('pereplet-preview').shadowRoot.querySelector('section')"
        )
        for width in [1180, 1024, 811, 810, 601, 390, 320]:
            viewport(width)
            expect(btn("Перенести")).to_have_count(1)
        assert page.evaluate("savedPreview.isConnected")
        btn("Блоки").click()
        expect(btn("Скрыть список блоков")).to_be_focused()
        page.keyboard.press("Escape")
        expect(btn("Блоки")).to_be_focused()
        expect(btn("Блоки")).to_have_attribute("aria-expanded", "false")
        btn("Перенести").click()
        expect(steps).to_contain_text("Черновик")
        viewport(320)
        viewport(375)
        shot("58-transfer-narrow")
        btn("Пробный черновик").click()
        page.locator(".transfer-main .flow-details summary").click()
        typography = page.get_by_role("checkbox", name="Расставить кавычки, тире и неразрывные пробелы")
        typography.uncheck()
        btn("Проверить перенос").click()
        expect(steps).to_contain_text("Проверка")
        expect(btn("Создать пробный черновик")).to_be_enabled()
        viewport(320, 680)
        btn("Назад").click()
        expect(steps).to_contain_text("Черновик")
        page.locator(".transfer-main .flow-details summary").click()
        expect(typography).not_to_be_checked()
        expect(btn("Пробный черновик")).to_have_attribute("aria-pressed", "true")
        btn("Превью").click()
        expect(btn("Перенести")).to_be_focused()
        btn("Настройки").click()
        btn("English").click()
        page.keyboard.press("Escape")
        expect(btn("Transfer")).to_be_visible()
        btn("Transfer").click()
        expect(steps).to_contain_text("Draft")
        for width in [320, 375, 810, 1440, 1920]:
            viewport(width)
        assert not service.journal.jobs()
        assert len(service.versions(*ref)) == 1
        assert not external and not errors, (external, errors)
        print(
            "checked new project, focus, back, scroll, zoom, live preview, options, RU/EN and breakpoints",
            flush=True,
        )
    except Exception:
        print("errors", errors, page.locator("body").inner_text()[:620], flush=True)
        print("focus", page.evaluate("document.activeElement?.outerHTML.slice(0,120)"), flush=True)
        page.screenshot(path=SCREENS / "navigation-failure.png")
        raise


if __name__ == "__main__":
    run(scenario)
