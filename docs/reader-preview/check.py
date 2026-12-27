"""Offline interaction checks. Run with uv run --with playwright python docs/reader-preview/check.py."""

import sys
from pathlib import Path
from playwright.sync_api import sync_playwright


def exercise(browser, path):
    context = browser.new_context(
        offline=True, viewport={"width": 1024, "height": 1100}, locale="ru-RU"
    )
    page = context.new_page()
    page.set_default_timeout(2500)
    errors, requests = [], []
    page.on("pageerror", lambda e: errors.append(type(e).__name__))
    page.on(
        "request",
        lambda r: (
            requests.append(r.resource_type)
            if r.url.startswith(("http:", "https:"))
            else None
        ),
    )
    page.goto(path.as_uri())
    frame = page.frames[-1]
    loc = frame.locator
    root = loc("#px-reading")
    root.wait_for()
    button = lambda name: frame.get_by_role("button", name=name, exact=True)
    word = lambda i, j: loc(f'[data-word="{i}-{j}"]')

    def assert_result(text):
        assert loc("#px-answer .meaning").first.text_content() == text

    def select(i, j, k):
        a, b = word(i, j).bounding_box(), word(i, k).bounding_box()
        page.mouse.move(a["x"] + 1, a["y"] + a["height"] / 2)
        page.mouse.down()
        page.mouse.move(b["x"] + b["width"] - 1, b["y"] + b["height"] / 2, steps=14)
        page.mouse.up()

    def fits():
        assert root.evaluate(
            "e=> e.scrollWidth<=e.clientWidth+1 && e.querySelector('aside').scrollWidth<=e.querySelector('aside').clientWidth+1"
        )

    def capture(name):
        if len(sys.argv) > 1:
            root.screenshot(path=str(path.parent / (name + ".png")))

    assert_result("кофейный брокер")
    word(0, 4).click()
    assert_result("кофе")
    select(0, 2, 4)
    assert_result("кофейный брокер")
    button("makelaar").click()
    assert_result("посредник")
    button("К фразе").click()
    assert_result("кофейный брокер")
    button("Уточнить").click()
    button("Всё предложение").click()
    assert loc("#px-detail .sense").count() == 1
    word(0, 2).click()
    button("Сохранить").click()
    word(1, 3).click()
    assert button("Сохранено").is_visible()
    word(2, 2).click()
    assert_result("с")
    word(3, 1).click()
    assert_result("встретил")
    assert loc("#px-answer .meaning").last.text_content() == "Saw someone in person."
    button("Сохранить").click()
    button("Из Pontix · EN").click()
    assert loc(".item").count() == 1
    loc("select").select_option("")
    button("Сегодня").click()
    assert loc(".item").count() == 2
    loc("input[type=date]").fill("2001-01-01")
    assert loc(".item").count() == 0
    button("За всё время").click()
    assert loc(".item").count() == 2
    button("К чтению").click()
    word(4, 1).click()
    assert_result("встретил")
    loc("#px-menu").click()
    button("Вставить текст").click()
    loc("textarea").fill("met")
    button("Показать смысл").click()
    assert loc("#px-answer .item").count() == 2
    loc("#px-answer .item").first.click()
    assert_result("с")
    loc("#px-menu").click()
    button("Вставить текст").click()
    loc("textarea").fill("makelaar")
    button("Показать смысл").click()
    assert loc("#px-answer .item").count() == 2
    loc("#px-answer .item").last.click()
    assert_result("риелтор")
    button("Сохранить").click()
    button("Из Pontix · NL").click()
    assert loc(".item").count() == 2
    button("К чтению").click()
    word(0, 2).click()
    assert button("Сохранено").is_visible()
    button("Вся фраза").click()
    assert_result("кофейный брокер")
    word(2, 2).click()
    loc("#px-lang").click()
    loc('[value="fr"]').check()
    button("Показать первым — Французский").click()
    assert_result("avec")
    loc('[value="own"]').check()
    assert loc("#px-answer .meaning").count() == 4
    loc('[value="fr"]').uncheck()
    loc('[value="own"]').uncheck()
    loc("#px-lang").click()
    assert_result("с")
    loc("#px-menu").click()
    button("Перевод на этом сайте").click()
    button("Разрешить до закрытия панели").click()
    button("Отключить перевод онлайн").click()
    button("Только на устройстве").click()
    assert_result("с")
    for s in loc("article [data-word]").all():
        s.click()
        assert loc("#px-answer .result").count() == 2
    for width in [1024, 768, 713, 390, 320]:
        page.set_viewport_size({"width": width, "height": 1200})
        for mode in ["light", "dark"]:
            positions = []
            for i, j in [(0, 2), (0, 4), (2, 2), (3, 1), (4, 1)]:
                word(i, j).click()
                fits()
                positions.append(
                    [
                        round(loc(id).bounding_box()["y"])
                        for id in ["#px-lang", "#px-answer h2", ".lead", "#px-actions"]
                    ]
                )
            assert len(set(tuple(p) for p in positions)) == 1, positions
            print(width, mode, "action y", [p[3] for p in positions])
            select(0, 2, 4)
            assert_result("кофейный брокер")
            fits()
            assert round(loc("#px-actions").bounding_box()["y"]) == positions[0][3]
            capture(f"phrase-{width}-{mode}")
            loc("#px-lang").click()
            fits()
            capture(f"languages-{width}-{mode}")
            loc("#px-menu").click()
            button("Ночная тема" if mode == "light" else "Дневная тема").click()
    assert not errors and not requests, (errors, requests)
    context.close()


with sync_playwright() as pw:
    chrome = pw.chromium.launch(channel="chrome", headless=True)
    try:
        exercise(
            chrome,
            Path(sys.argv[1]).resolve()
            if len(sys.argv) > 1
            else Path(__file__).with_name("pontix-reader.html").resolve(),
        )
    finally:
        chrome.close()
    print(
        "PASS offline Chrome • selection, context, languages, consent, themes, unique meanings, dates"
    )
