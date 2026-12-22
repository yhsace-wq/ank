"""End-to-end test in WebKit (Safari's engine) with iPhone emulation.
Run: serves ../web on :8123, imports test decks, runs the gate, checks the unlock link."""
import sys, os, re, subprocess, time
from playwright.sync_api import sync_playwright

WEB = sys.argv[1]; DECKS = sys.argv[2]; SHOTS = sys.argv[3]
os.makedirs(SHOTS, exist_ok=True)
srv = subprocess.Popen([sys.executable, "-m", "http.server", "8123", "-d", WEB], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1)
BASE = "http://localhost:8123/index.html"
errors = []

def shot(page, name):
    page.screenshot(path=f"{SHOTS}/{name}.png", full_page=True)

with sync_playwright() as p:
    browser = p.webkit.launch()
    ctx = browser.new_context(**p.devices["iPhone 15"])
    page = ctx.new_page()
    page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
    page.on("console", lambda m: m.type == "error" and errors.append(f"console: {m.text}"))
    page.goto(BASE + "#/")
    page.wait_for_selector("h1")
    shot(page, "01-home-empty")

    # Gate with no decks falls back to mental math
    page.goto(BASE + "#/gate?app=instagram")
    page.wait_for_selector(".options button")
    shot(page, "02-gate-mental-math")
    page.goto(BASE + "#/")  # leave

    # Import new-format deck
    page.goto(BASE + "#/decks")
    page.set_input_files("#file", f"{DECKS}/pharm_new.apkg")
    page.wait_for_selector(".result", timeout=30000)
    msg = page.inner_text(".result")
    print("import new:", msg)
    assert "13 cards" in msg and "1 media" in msg, msg
    page.wait_for_selector("[data-deck]", state="attached", timeout=10000)
    shot(page, "03-decks")

    # Gate: answer with correct option (look up via IndexedDB all cards' answer keys)
    keys = page.evaluate("""async () => {
      const db = await new Promise(r => { const q = indexedDB.open('anki-gate'); q.onsuccess = () => r(q.result); });
      const all = await new Promise(r => { const q = db.transaction('cards').objectStore('cards').getAll(); q.onsuccess = () => r(q.result); });
      return all.map(c => c.answerKey).filter(Boolean);
    }""")
    assert len(keys) == 13, keys

    page.goto(BASE + "#/gate?app=instagram")
    page.wait_for_selector(".options button, form input[type=text], [data-act=show]")
    shot(page, "04-gate-question")
    # pick: wrong first, then correct
    unlocked = False
    wrong_done = False
    for i in range(15):
        page.wait_for_selector(".options button:not([disabled]), form input[type=text], [data-act=show], .unlocked", timeout=10000)
        if page.locator(".unlocked").count():
            unlocked = True; break
        if page.locator(".options button").count():
            opts = page.locator(".options button")
            texts = [opts.nth(k).inner_text() for k in range(opts.count())]
            correct = [k for k, t in enumerate(texts) if t in keys]
            # every option comes from the deck's answer keys; find the real one after a wrong attempt is shown
            if not wrong_done:
                opts.nth(0).click(); wrong_done = True
                shot(page, "05-gate-after-answer")
                page.click("[data-act=next]")
                continue
            # try each option in turn across questions until correct
            opts.nth(i % len(texts)).click()
            page.click("[data-act=next]")
        elif page.locator("form input[type=text]").count():
            # typed: grab the answer from the database by matching the visible question frame is hard; use the known type-in card
            page.fill("form input[type=text]", "Protamine sulfate")
            page.click("form button")
            shot(page, "05b-typed")
            page.click("[data-act=next]")
        else:
            page.click("[data-act=show]")
            page.click(".grades button.good")
    assert unlocked, "gate never unlocked"
    shot(page, "06-unlocked")
    href = page.get_attribute(".unlocked a.btn.primary", "href")
    print("unlock link:", href)
    assert href.startswith("shortcuts://run-shortcut?name=Study%20Gate&input=text&text=unlock%0A5%0Ainstagram%3A%2F%2F"), href

    # Reopening the gate while unlocked shows 'Still unlocked'
    page.goto(BASE + "#/")
    page.goto(BASE + "#/gate?app=tiktok")
    page.wait_for_selector(".unlocked")
    assert "Still unlocked" in page.inner_text(".unlocked")

    # Study mode: find the card with the image and check it rendered
    page.goto(BASE + "#/study")
    page.wait_for_selector("iframe.card")
    shot(page, "07-study")

    # The image card's answer should contain an inlined data: image
    has_img = page.evaluate("""async () => {
      const db = await new Promise(r => { const q = indexedDB.open('anki-gate'); q.onsuccess = () => r(q.result); });
      const m = await new Promise(r => { const q = db.transaction('media').objectStore('media').getAll(); q.onsuccess = () => r(q.result); });
      return m.map(x => [x.id, x.data.byteLength, x.type]);
    }""")
    print("media in db:", has_img)
    assert has_img and has_img[0][1] == 69 and has_img[0][2] == "image/png"

    # Stats on home
    page.goto(BASE + "#/")
    page.wait_for_selector(".stats")
    stats = page.inner_text(".stats")
    print("home stats:", stats.replace("\n", " "))
    shot(page, "08-home-stats")
    assert re.search(r"\b1\s*unlocks earned", stats), stats

    # Re-import legacy format of the same deck: progress kept
    page.goto(BASE + "#/decks")
    page.wait_for_selector("[data-deck]", state="attached")
    page.set_input_files("#file", f"{DECKS}/pharm_legacy.apkg")
    page.wait_for_selector(".result", timeout=30000)
    msg = page.inner_text(".result")
    print("re-import legacy:", msg)
    assert "progress kept on 13" in msg, msg

    for name in ["settings", "setup", "starred"]:
        page.goto(BASE + f"#/{name}")
        page.wait_for_selector("h1")
        page.wait_for_timeout(300)
        shot(page, f"09-{name}")

    # Flip mode + typed mode quick check
    page.goto(BASE + "#/settings"); page.wait_for_selector("[data-k=answerMode]")
    page.select_option("[data-k=answerMode]", "flip")
    page.goto(BASE + "#/study"); page.wait_for_selector("[data-act=show]"); page.click("[data-act=show]")
    page.wait_for_selector(".grades button"); page.wait_for_timeout(400); shot(page, "10-flip-mode")
    page.goto(BASE + "#/settings"); page.wait_for_selector("[data-k=answerMode]")
    page.select_option("[data-k=answerMode]", "typed")
    page.goto(BASE + "#/study"); page.wait_for_selector("form input[type=text]"); page.fill("form input[type=text]", "nope"); page.click("form button")
    page.wait_for_selector(".result"); page.wait_for_timeout(400); shot(page, "11-typed-wrong")
    browser.close()

srv.terminate()
print("errors:", errors)
assert not errors, errors
print("E2E PASSED")
