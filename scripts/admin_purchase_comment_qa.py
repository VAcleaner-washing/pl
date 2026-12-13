"""Finance journal, search and linked-comment contract on a normal candidate."""
from playwright.sync_api import expect
from admin_idle_qa import navigate


def verify_purchase_comment(page, bookings, day, capture):
    expense = dict(id='00000000-0000-4000-8000-000000004404', spent_on=day, amount=3210,
                   category='equipment', cost_type='investment', vendor='QA постачальник', note='Первинна примітка QA',
                   equipment_resource_code='jimmy', equipment_model='Jimmy JV35', equipment_unit_number=7,
                   equipment_unit_id='00000000-0000-4000-8000-000000004405', comment_revision=0, manager_comment='')
    requests = []
    pattern = '**/functions/v1/vacleaner-admin-data-v1'

    def fixture(route):
        req = route.request
        body = req.post_data_json if req.method == 'POST' else {}
        headers = {'Access-Control-Allow-Origin':'*', 'Cache-Control':'no-store'}
        if body.get('action') == 'list':
            return route.fulfill(json={'bookings':bookings, 'expenses':[expense]}, headers=headers)
        if body.get('action') != 'save_acquisition_comment':
            return route.fallback()
        assert set(body) == {'action','expenseId','unitId','comment','revision','requestId'}
        assert body['expenseId'] == expense['id'] and body['unitId'] == expense['equipment_unit_id']
        requests.append(body)
        if len(requests) == 1:
            # Mutation committed, but the browser never received the reply.
            expense.update(manager_comment=body['comment'], comment_revision=1)
            return route.fulfill(json={'error':'service_error'}, status=503, headers=headers)
        if len(requests) == 2:
            assert body == requests[0]
        elif body['revision'] != expense['comment_revision']:
            return route.fulfill(json={'error':'stale_comment'}, status=409, headers=headers)
        else:
            expense.update(manager_comment=body['comment'], comment_revision=body['revision']+1)
        return route.fulfill(json={'expenseId':expense['id'],'revision':expense['comment_revision'],
                                   'comment':expense['manager_comment']}, headers=headers)

    form = page.locator('#purchaseCommentForm')
    row = page.locator(f'.expense-row[data-expense-id="{expense["id"]}"]')

    def open_journal():
        navigate(page, 'finances')
        ledger = page.locator('.ux01-detail:has(.finance-ledger)')
        if ledger.get_attribute('open') is None:
            ledger.locator(':scope>summary').click()
        row.click()
        expect(form).to_be_visible()

    page.route(pattern, fixture)
    try:
        page.reload(wait_until='networkidle')
        open_journal()
        expect(form).to_contain_text(expense['note'])
        expect(form).to_contain_text('Jimmy JV35')
        expect(form.locator('input,select,#archiveExpense')).to_have_count(0)
        field, submit = form.locator('textarea'), form.locator('[type=submit]')
        field.fill('Опис QA')
        field.evaluate("e=>e.scrollIntoView({block:'center'})")
        capture(page, 'linked-purchase-comment')
        assert form.evaluate('f=>f.scrollWidth<=f.clientWidth+1')
        submit.click()
        expect(form.locator('[data-comment-status]')).to_contain_text('Збереження не підтверджено')
        expect(field).to_have_value('Опис QA')
        submit.click()
        expect(form).not_to_be_attached()
        page.reload(wait_until='networkidle')
        open_journal()
        expect(field).to_have_value('Опис QA')
        field.fill('Уточнення QA')
        submit.click()
        expect(form).not_to_be_attached()
        page.locator('#globalSearch').fill('Уточнення QA')
        result = page.locator(f'[data-search-expense="{expense["id"]}"]')
        expect(result).to_contain_text('Уточнення QA')
        result.click()
        expect(field).to_have_value('Уточнення QA')
        expense.update(manager_comment='Паралельне уточнення', comment_revision=3)
        field.fill('Застаріла чернетка')
        submit.click()
        expect(form.locator('[data-comment-status]')).to_contain_text('Коментар уже змінено')
        expect(field).to_have_value('Застаріла чернетка')
        form.get_by_role('button', name='Відкрити актуальний запис').click()
        expect(field).to_have_value('Паралельне уточнення')
        field.fill('')
        submit.click()
        expect(form).not_to_be_attached()
        page.reload(wait_until='networkidle')
        open_journal()
        expect(field).to_have_value('')
        expect(form).to_contain_text(expense['note'])
        assert expense['comment_revision']==4 and len(requests)==5
    finally:
        page.unroute(pattern,fixture)
        page.reload(wait_until='networkidle')
