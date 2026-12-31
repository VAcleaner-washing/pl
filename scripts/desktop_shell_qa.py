"""D1 contract for an authenticated, synthetic normal-entry Operations page."""
from playwright.sync_api import expect

from admin_idle_qa import navigate


def shell_geometry(page):
    return page.evaluate("""() => {
      const rect = selector => document.querySelector(selector).getBoundingClientRect();
      const top = rect('.topbar'), main = rect('.main'), brand = rect('.sidebar .brand');
      const nav = [...document.querySelectorAll('.nav button[data-view]')];
      const selectors = ['#globalSearch', '.top-profile-copy strong', '.top-logout', '#adminQuickDelivery', '#newBooking'];
      const hits = selectors.map(selector => {
        const el = document.querySelector(selector), r = el.getBoundingClientRect();
        const target = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        return r.width > 0 && el.contains(target) && r.top >= 0 && r.bottom <= top.bottom
          && r.left >= top.left && r.right <= top.right;
      });
      return {sidebar: rect('.sidebar').width, header: top.height, mainTop: main.top,
        mainLeft: main.left, logoHeight: brand.height, nav: nav.map(b => b.getBoundingClientRect().height),
        hits, search: rect('.search').height, action: rect('#newBooking').height,
        logout: rect('.top-logout').height, quickDelivery: rect('#adminQuickDelivery').height, docWidth: document.documentElement.scrollWidth,
        overflow: document.querySelector('.main').scrollWidth - document.querySelector('.main').clientWidth};
    }""")


def verify_desktop_shell(page):
    original = page.viewport_size
    navigate(page, 'bookings')
    nav = page.locator('.nav [data-view=settings]')
    search = page.locator('#globalSearch')
    touch = page.evaluate("matchMedia('(pointer: coarse)').matches")
    for width, height in [(1280, 640), (1366, 600), (901, 600), (1280, 700),
                          (1280, 701), (1440, 900)]:
        page.set_viewport_size({'width': width, 'height': height})
        # Hit-test after layout and the compositor have observed the resize.
        page.evaluate('() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))')
        low = height <= 700
        g = shell_geometry(page)
        assert g['sidebar'] == g['mainLeft'] == (208 if low else 216), g
        assert g['header'] == g['mainTop'] == g['logoHeight'] == (60 if low else 64), g
        assert len(g['nav']) == 10 and min(g['nav']) == (44 if touch else 40 if low else 42), g
        assert g['search'] == (44 if touch else 40) and min(g['action'], g['logout'], g['quickDelivery']) >= 44, g
        assert all(g['hits']) and g['docWidth'] <= width and g['overflow'] <= 1, g

    # Exercise both keyboard scrolling in a constrained rail and actual focus order.
    page.set_viewport_size({'width': 901, 'height': 360})
    name = page.locator('.top-profile-copy strong')
    saved = name.text_content()
    try:
        name.evaluate("(el) => el.textContent = 'Дуже довге ім’я адміністратора '.repeat(5)")
        assert all(shell_geometry(page)['hits'])
    finally:
        name.evaluate('(el, text) => el.textContent = text', saved)
    page.locator('.nav [data-view=chemistry]').focus()
    page.keyboard.press('Tab')
    expect(nav).to_be_focused()
    page.wait_for_function("""() => {const el = document.activeElement, r = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
        && getComputedStyle(el).outlineStyle !== 'none' && document.querySelector('.nav').scrollTop > 0}""")
    page.keyboard.press('Enter')
    expect(page.locator('html')).to_have_attribute('data-admin-view', 'settings')
    page.keyboard.press('/')
    expect(search).to_be_focused()
    page.keyboard.press('Tab')
    expect(page.locator('.top-logout')).to_be_focused()
    dialogs = []
    def dismiss_logout(dialog):
        dialogs.append(dialog.message)
        dialog.dismiss()
    page.once('dialog', dismiss_logout)
    page.keyboard.press('Enter')
    assert len(dialogs) == 1 and 'Вийти' in dialogs[0]
    # The user-approved inline manager calculator is a real keyboard action,
    # not a tab-order shortcut around the existing new-booking control.
    page.keyboard.press('Tab')
    quick = page.locator('#adminQuickDelivery')
    expect(quick).to_be_focused()
    page.keyboard.press('Enter')
    quote = page.locator('#delivery-check.admin-delivery-quick-form')
    expect(quote).to_be_visible()
    page.keyboard.press('Escape')
    expect(quote).to_be_hidden()
    expect(quick).to_be_focused()
    page.keyboard.press('Tab')
    expect(page.locator('#newBooking')).to_be_focused()
    page.keyboard.press('Enter')
    expect(page.locator('#bookingForm')).to_be_visible()
    page.keyboard.press('Escape')
    expect(page.locator('#bookingForm')).to_be_hidden()
    navigate(page, 'bookings')
    main = page.locator('.main')
    # Focusing the last real control scrolls its native container into view.
    # A trusted click marks a new interaction after the route's delayed scroll reset.
    page.locator('#pageTitle').click()
    last_action = main.locator('.booking-card').last.get_by_role('button').last
    last_action.scroll_into_view_if_needed()
    last_action.focus()
    expect(last_action).to_be_in_viewport()
    assert main.evaluate('el => el.scrollTop > 0 && window.scrollY === 0')
    toolbar = page.locator('.booking-toolbar')
    assert toolbar.evaluate('el => el.getBoundingClientRect().top >= document.querySelector(".topbar").getBoundingClientRect().bottom')
    main.evaluate('el => el.scrollTop = 0')
    app = page.locator('.app')
    try:
        app.evaluate("el => el.classList.add('no-global-search')")
        expect(search).to_be_hidden()
        assert all(shell_geometry(page)['hits'][1:])
    finally:
        app.evaluate("el => el.classList.remove('no-global-search')")
    expect(search).to_be_visible()
    # Negative control: an invisible action must fail hit-testing even with the right dimensions.
    action = page.locator('#newBooking')
    try:
        action.evaluate("el => el.style.visibility = 'hidden'")
        assert not all(shell_geometry(page)['hits'])
    finally:
        action.evaluate("el => el.style.removeProperty('visibility')")
    page.set_viewport_size({'width': 900, 'height': 600})
    expect(page.locator('.sidebar')).to_be_hidden()
    expect(page.locator('.mobile-nav')).to_be_visible()
    expect(page.locator('.native-search-row #globalSearch')).to_have_count(1)
    expect(page.locator('.c3-bar')).to_be_visible()
    page.set_viewport_size(original)
    expect(nav).to_be_visible()
    expect(page.locator('.mobile-nav')).to_be_hidden()
    expect(page.locator('.topbar #globalSearch')).to_be_visible()
    expect(page.locator('.native-search-row')).to_be_hidden()
    assert all(shell_geometry(page)['hits'])
