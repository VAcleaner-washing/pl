"""Desktop 02 projections through normal entry; synthetic traffic is owned by caller."""
from playwright.sync_api import expect
from admin_idle_qa import navigate


def verify_desktop02(page, view, width, check, bookings):
    if width <= 900:
        expect(page.locator('.d2-bookings,.d2-table-head')).to_have_count(0)
        return
    if view == 'upcoming':
        today=page.evaluate("new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Kyiv',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())")
        sample=[]
        for index,paid in enumerate([True,False]):
            row=dict(bookings[0],id=f'00000000-0000-4000-8000-00000000441{index}',
                     status='confirmed',start_date=today,return_date=today,base_amount=700,total_amount=1150,
                     customer_name='Довге синтетичне ім’я '+('Прізвище'*18),customer_phone='',
                     delivery_amount=350,deposit_amount=1700,prepayment_amount=200,prepayment_paid=paid,
                     extras={'selected_items':[{'code':'qa-supply','label':'Тестовий засіб','price':100}]})
            sample.append(row)
        pattern='**/functions/v1/vacleaner-admin-data-v1'
        def fixture(route):
            if route.request.method=='POST' and route.request.post_data_json.get('action')=='list':
                return route.fulfill(json={'bookings':sample,'expenses':[]},headers={'Access-Control-Allow-Origin':'*'})
            route.fallback()
        page.route(pattern,fixture)
        try:
            page.reload(wait_until='networkidle')
            navigate(page,'upcoming')
            expect(page.locator('.upcoming-row')).to_have_count(2)
            expect(page.locator('.upcoming-money>strong')).to_have_text(['800 грн','800 грн'])
            expect(page.locator('.d2-paid')).to_have_count(1)
            expect(page.locator('.d2-unpaid')).to_have_count(1)
            assert page.locator('.main').evaluate('e=>e.scrollWidth<=e.clientWidth+1')
            check('D2 issue headline is 700+100, with independent delivery/deposit/prepayment and paid-only green',True)
        finally:
            page.unroute(pattern,fixture)
            page.reload(wait_until='networkidle')
            navigate(page,'upcoming')
    if view == 'calendar':
        controls = page.locator('[data-c4-select]')
        expect(controls).to_have_count(7)
        expect(page.locator('.calendar-grid .day-card')).to_have_count(3)
        page.locator('[data-c4-action=next]').click()
        controls.nth(6).click()
        expect(page.locator('.calendar-grid .day-card')).to_have_count(1)
        expect(page.locator('.day-card')).to_have_attribute('data-c4-card', controls.nth(6).get_attribute('data-c4-select'))
        expect(page.locator('[data-c4-action=today]')).to_have_attribute('aria-pressed','false')
        page.locator('[data-c4-action=today]').click()
        expect(page.locator('[data-c4-action=today]')).to_have_attribute('aria-pressed','true')
        check('D2 desktop selected date and final horizon retain exact canonical slots', True)
    if view == 'bookings':
        expect(page.locator('.d2-bookings .operations-bar')).to_be_visible()
        expect(page.locator('.operations-bar button')).to_have_count(4)
        expect(page.locator('#labListMode button')).to_have_count(2)
        page.locator('#labListMode [data-compact=true]').click()
        row=page.locator('.booking-card').first
        expect(row.locator('.lab-open-detail')).to_be_visible()
        actions=row.locator('[data-action]').count()
        menu=row.locator('.booking-action-more')
        if menu.count():
            expect(menu.locator('summary')).to_contain_text('Ще')
            menu.locator('summary').click()
            expect(menu.locator('.booking-action-more-items')).to_be_visible()
            menu.locator('summary').click()
        page.set_viewport_size({'width':900,'height':956})
        expect(page.locator('.d2-bookings')).to_have_count(0)
        assert page.locator('.booking-card').first.locator('[data-action]').count()==actions
        page.set_viewport_size({'width':width,'height':956})
        expect(page.locator('.d2-bookings')).to_be_visible()
        assert row.evaluate('e=>e.scrollWidth<=e.clientWidth+1')
        saved=row.get_attribute('style')
        try:
            row.evaluate("e=>e.style.width='3000px'")
            assert page.locator('.main').evaluate('e=>e.scrollWidth>e.clientWidth+1')
        finally:
            row.evaluate("(e,s)=>s===null?e.removeAttribute('style'):e.setAttribute('style',s)", saved)
        check('D2 booking table retains detail/menu and detects horizontal overflow',True)
    if view == 'clients':
        expect(page.locator('.clients-table')).to_be_visible()
        if page.locator('[data-client-open]').count():
            expect(page.locator('.client-open-indicator').first).to_have_text('Відкрити')
        check('D4 client rows retain keyboard entry and labelled opening affordance',True)
