"""Pointer, keyboard and touch-friendly reordering in the built extension."""

from extension_e2e import EXTENSION_ORIGIN, SCREENS, expect, run


def scenario(page, service, settings):
    result = service.create(
        "works",
        "Фотографии города",
        blocks=[{"type": "text", "anchor": f"Улица {i}", "text": f"Дом {i}"} for i in range(1, 33)],
    )
    ref = ("works", result["project_id"])
    blocks = result["blocks"]
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.set_default_timeout(25000)

    def btn(label):
        return page.get_by_role("button", name=label, exact=True).first

    def grip(i):
        return page.locator(".line .grip").nth(i)

    def centre(el):
        box = el.bounding_box()
        assert box
        return box["x"] + box["width"] / 2, box["y"] + box["height"] / 2

    def check(count):
        expect(page.locator("body")).not_to_have_attribute("aria-busy", "true", timeout=20000)
        expect(page.locator("dialog[open]")).to_have_count(0)
        assert len(service.versions(*ref)) == count
        assert service.get(*ref)["blocks"] == blocks
        assert page.locator("pereplet-preview section").all_text_contents() == [b["text"] for b in blocks]
        assert page.locator(".line-label span:last-child").all_text_contents() == [
            b["anchor"] for b in blocks
        ]
        assert not errors, errors

    try:
        page.goto(EXTENSION_ORIGIN + "/index.html")
        page.locator("input[name=key]").fill(settings.api_key)
        btn("Подключить").click()
        page.locator(".card-body").filter(has_text=result["meta"]["title"]).click()
        expect(page.locator(".line .grip")).to_have_count(len(blocks))
        check(1)
        # Cancel and release outside the outline. Neither may write a version.
        for cancel in [True, False]:
            page.mouse.move(*centre(grip(0)))
            page.mouse.down()
            page.mouse.move(*centre(grip(3)), steps=5)
            page.locator(".sorting .dragging").wait_for()
            if cancel:
                page.keyboard.press("Escape")
            else:
                page.mouse.move(640, 350)
            page.mouse.up()
            check(1)
        grip(0).drag_to(grip(3))
        blocks.insert(3, blocks.pop(0))
        check(2)
        expect(grip(3)).to_be_focused()
        page.keyboard.press("ArrowUp")
        blocks.insert(2, blocks.pop(3))
        check(3)
        expect(grip(2)).to_be_focused()
        grip(2).click()
        page.get_by_role("combobox", name="Позиция блока").select_option("0")
        btn("Переместить").click()
        page.locator("dialog[open]").wait_for(state="hidden")
        blocks.insert(0, blocks.pop(2))
        check(4)
        # Hold near the edge until the last row is reachable, then drop once.
        page.mouse.move(*centre(grip(0)))
        page.mouse.down()
        nav = page.locator(".structure nav")
        box = nav.bounding_box()
        page.mouse.move(box["x"] + 20, box["y"] + box["height"] - 4, steps=6)
        page.wait_for_function(
            "()=>{const el=document.querySelector('.structure nav'); return el.scrollTop+el.clientHeight>=el.scrollHeight-2}"
        )
        page.mouse.up()
        blocks.append(blocks.pop(0))
        check(5)
        expect(grip(31)).to_be_focused()
        page.set_viewport_size({"width": 375, "height": 812})
        grip(31).press("Home")
        blocks.insert(0, blocks.pop(31))
        check(6)
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth+1")
        assert not service.journal.jobs()
        print(
            "checked pointer drag, Escape, outside release, keyboard, picker, autoscroll, narrow outline",
            flush=True,
        )
    except Exception:
        print("errors", errors, page.locator("body").inner_text()[:620], flush=True)
        page.screenshot(path=SCREENS / "outline-failure.png")
        raise


if __name__ == "__main__":
    run(scenario)
