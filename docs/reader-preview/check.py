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
    # The outer offline review harness injects its own icon library. Keep the
    # actual product fragment network-free and reject all other attempts.
    wrapper_icon = (
        "https://unpkg.com/lucide@1.17.0/dist/umd/lucide.js"
        if len(sys.argv) > 1
        else None
    )
    page.on(
        "request",
        lambda r: (
            requests.append(r.resource_type)
            if r.url.startswith(("http:", "https:")) and r.url != wrapper_icon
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

    def translated():
        return loc("#px-answer .meaning").all_text_contents()

    def probe_hun():
        hun = button("hun")
        before = loc("#px-actions").bounding_box()["y"]
        hun.hover()
        tip = loc("#px-gloss")
        assert tip.is_visible()
        assert "их" in tip.inner_text() and "their" in tip.inner_text()
        assert loc(".meaning .linked").all_text_contents() == ["их", "their"]
        assert before == loc("#px-actions").bounding_box()["y"]
        assert tip.bounding_box()["x"] >= root.bounding_box()["x"]
        assert (
            tip.bounding_box()["x"] + tip.bounding_box()["width"]
            <= root.bounding_box()["x"] + root.bounding_box()["width"] + 1
        )
        hun.click()
        assert translated() == ["их", "their"]
        button("К фразе").click()

    auto_switch = frame.get_by_role("switch", name="Автоперевод")
    assert auto_switch.get_attribute("aria-checked") == "false"
    assert "30 дней" not in loc("#px-read").inner_text()
    button("Как работает перевод").click()
    assert "30 дней" in loc("#px-read").inner_text()
    button("Как работает перевод").click()
    capture("review-ready")
    word(0, 4).click()
    assert not translated()
    capture("review-manual")
    button("Всё предложение").click()
    assert len(translated()) == 2
    button("К выделению").click()
    assert not translated()
    button("Перевести").click()
    assert_result("кофе")
    auto_switch.click()
    select(1, 6, 13)
    assert translated() == [
        "но их адрес вам знать незачем",
        "but you need not know their address",
    ]
    probe_hun()
    select(1, 6, 9)
    assert translated() == ["но их адрес нужно…", "but … need … their address"]
    assert "niet" in loc("#px-answer .sense").inner_text()
    probe_hun()
    capture("fragment")
    button("Всё предложение").click()
    assert len(translated()) == 2
    assert loc("#px-lines .on").count() == 14
    capture("context")
    button("К выделению").click()
    assert translated() == ["но их адрес нужно…", "but … need … their address"]
    assert loc("#px-lines .on").count() == 4
    select(1, 7, 8)
    assert translated() == ["их адрес", "their address"]
    loc(".translated-word").last.hover()
    assert loc("#px-answer h2 .linked").inner_text() == "adres"
    select(1, 9, 13)
    assert translated() == ["вам знать незачем", "you need not know"]
    button("niet").hover()
    assert loc(".meaning .linked").all_text_contents() == ["незачем", "not"]
    button("незачем").hover()
    assert loc("#px-answer h2 .linked").all_text_contents() == ["behoeft", "niet"]
    assert "need not" in loc("#px-gloss").inner_text()
    word(0, 4).click()
    assert_result("кофе")
    select(0, 2, 4)
    assert_result("кофейный брокер")
    button("makelaar").click()
    assert_result("посредник")
    button("К фразе").click()
    assert_result("кофейный брокер")
    button("Всё предложение").click()
    assert len(translated()) == 2
    button("К выделению").click()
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
    button("Мои слова и фразы").click()
    assert loc(".item").count() == 2
    assert not loc("input[type=date]").is_visible()
    loc("select").select_option("today")
    assert loc(".item").count() == 2
    loc("select").select_option("day")
    loc("input[type=date]").fill("2001-01-01")
    assert loc(".item").count() == 0
    loc("select").select_option("all")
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
    button("Мои слова и фразы").click()
    assert loc(".item").count() == 3
    button("К чтению").click()
    word(0, 2).click()
    assert button("Сохранено").is_visible()
    select(0, 2, 4)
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
    auto_switch.click()
    word(2, 2).click()
    assert not translated()
    auto_switch.click()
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
            select(1, 6, 13)
            assert translated() == [
                "но их адрес вам знать незачем",
                "but you need not know their address",
            ]
            fits()
            capture(f"clause-{width}-{mode}")
            button("hun").hover()
            capture(f"gloss-{width}-{mode}")
            probe_hun()
            loc("#px-lang").click()
            fits()
            capture(f"languages-{width}-{mode}")
            loc("#px-menu").click()
            button("Ночная тема" if mode == "light" else "Дневная тема").click()
    # Every contiguous multiword range returns all distinct requested outputs.
    for code in ["de", "fr", "nl", "own"]:
        if not frame.locator("#px-popup").is_visible():
            frame.locator("#px-lang").click()
        frame.locator(f'input[value="{code}"]').check()
    frame.locator("#px-lang").click()
    coverage = frame.evaluate("""()=>{
    const fails=[];let count=0;
    for(const row of document.querySelectorAll('.passage p')){
    const nodes=row.querySelectorAll('span');
    for(let i=0;i<nodes.length-1;i++)for(let j=i+1;j<nodes.length;j++){
    const range=new Range();
    range.setStart(nodes[i].firstChild,0);range.setEnd(nodes[j].firstChild,nodes[j].textContent.length);
    getSelection().removeAllRanges();getSelection().addRange(range);
    row.dispatchEvent(new PointerEvent('pointerup',{bubbles:true}));
    const answers=document.querySelectorAll('#px-answer .meaning');
    if(answers.length!==5||[...answers].some(e=>!e.innerText.trim()||e.innerText==='…'))fails.push([count,i,j,answers.length]);count++
    }
    }return {count,fails}
    }""")
    assert coverage == {"count": 203, "fails": []}, coverage
    loc("#px-menu").click()
    button("Выйти из 2000nl").click()
    button("Выйти").click()
    assert not translated()
    assert auto_switch.get_attribute("aria-checked") == "false"
    button("Как работает перевод").click()
    assert "Google" in loc("#px-read").inner_text()
    button("Как работает перевод").click()
    button("Перевести").click()
    assert len(translated()) == 5 and not loc("#px-answer .token").count()
    button("Сохранить").click()
    assert button("Попробовать с 2000nl").is_visible()
    button("К чтению").click()
    word(2, 2).click()
    assert not translated()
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
