"""Actual fleet UI against isolated API fixtures; no production reads or writes."""
import argparse
import copy
import json
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
import e2e_smoke as smoke
import admin_idle_qa as idle
from admin_entrypoint_finance_qa import pages_server


EQUIPMENT_TAB_GEOMETRY = '''({tab,width})=>{
  const el=document.querySelector('.equipment-section-tabs');
  if(innerWidth!==width||!el?.isConnected||!el.getClientRects().length||
     getComputedStyle(el).visibility==='hidden'||
     el.querySelector('[aria-selected="true"]')?.dataset.eqTab!==tab)return false;
  return {y:el.getBoundingClientRect().top,scroll:el.scrollWidth,client:el.clientWidth,
    root:document.documentElement.scrollWidth,width:innerWidth,
    buttons:[...el.querySelectorAll('button')].map(b=>({height:b.getBoundingClientRect().height,left:b.getBoundingClientRect().left,right:b.getBoundingClientRect().right}))};
}'''


def equipment_tab_geometry(page, tab, width):
    # Query and snapshot the currently connected, visible tab bar atomically.
    # Locator.evaluate can otherwise hold a detached node across a re-render.
    snapshot = page.wait_for_function(EQUIPMENT_TAB_GEOMETRY, arg={'tab': tab, 'width': width})
    try:
        return snapshot.json_value()
    finally:
        snapshot.dispose()


def assert_tab_alignment(positions):
    delta = max(positions.values()) - min(positions.values())
    assert delta <= 1, f'equipment tabs moved by {delta:.2f}px: {positions}'


def verify_equipment_tabs(page, widths, out=None, prefix='equipment'):
    """Same real controls on C and N; no pricing/inventory/settings write."""
    viewport = dict(page.viewport_size)
    cache_before = page.evaluate("[localStorage.getItem('vacleaner_catalog'),localStorage.getItem('vacleaner_equipment_baselines')]")
    results = []
    try:
        for width in widths:
            page.set_viewport_size({'width': width, 'height': viewport['height']})
            positions = {}
            for tab, host in [('overview', '#equipmentOverviewHost'), ('fleet', '#equipmentFleetHost'), ('pricing', '#equipmentPricingHost'), ('analytics', '#equipmentAnalyticsHost')]:
                page.locator(f'[data-eq-tab={tab}]').click()
                expect(page.locator(host)).to_be_visible()
                expect(page.locator(f'[data-eq-tab={tab}]')).to_have_attribute('aria-selected', 'true')
                for other in ['overview', 'fleet', 'pricing', 'analytics']:
                    if other != tab:
                        expect(page.locator(f'[data-eq-tab={other}]')).to_have_attribute('aria-selected', 'false')
                if tab == 'pricing':
                    expect(page.locator('#editPrices')).to_be_visible()
                else:
                    expect(page.locator('#editPrices')).to_be_hidden()
                page.evaluate('''async()=>{
                  await document.fonts.ready;
                  await Promise.all(document.getAnimations().filter(a=>Number.isFinite(a.effect.getComputedTiming().endTime)).map(a=>a.finished.catch(()=>{})));
                  window.scrollTo(0,0);document.querySelector('.main').scrollTop=0;
                }''')
                geometry = equipment_tab_geometry(page, tab, width)
                assert geometry['root'] <= width + 1 and geometry['scroll'] <= geometry['client'] + 1, geometry
                assert all(b['height'] >= 44 and b['left'] >= -1 and b['right'] <= width + 1 for b in geometry['buttons']), geometry
                positions[tab] = geometry['y']
                if out:
                    page.screenshot(path=str(Path(out) / f'{prefix}-{width}-{tab}.png'))
            assert_tab_alignment(positions)
            # A real displaced DOM tab bar must fail the very same geometry
            # assertion. Restore the element before exercising real controls.
            probe = page.wait_for_function('''state=>{
              const measure=(''' + EQUIPMENT_TAB_GEOMETRY + ''');
              if(!measure(state))return false;
              const tabs=document.querySelector('.equipment-section-tabs'),style=tabs.getAttribute('style');
              try{
                tabs.style.transform='translateY(12px)';const displaced=measure(state);
                tabs.style.display='none';const hidden=measure(state);
                return {displaced,hidden};
              }finally{style===null?tabs.removeAttribute('style'):tabs.setAttribute('style',style)}
            }''', arg={'tab': 'analytics', 'width': width})
            try:
                mutation = probe.json_value()
            finally:
                probe.dispose()
            wrong = {**positions, 'analytics': mutation['displaced']['y']}
            rejected = False
            try:
                assert_tab_alignment(wrong)
            except AssertionError:
                rejected = True
            assert rejected, 'tab geometry assertion accepted a displaced tab bar'
            assert mutation['hidden'] is False, 'hidden zero-size tab bar accepted as a live measurement'
            assert_tab_alignment({**positions, 'analytics': equipment_tab_geometry(page, 'analytics', width)['y']})
            results.append({'width': width, 'positions': positions, 'delta': max(positions.values()) - min(positions.values()), 'displacedTabsRejected': True, 'hiddenTabsRejected': True})
        page.set_viewport_size(viewport)
        page.locator('[data-eq-tab=pricing]').click()
        page.locator('#editPrices').click()
        expect(page.locator('#catalogForm')).to_be_visible()
        page.locator('#catalogForm header [data-close]').click()
        expect(page.locator('#catalogForm')).to_have_count(0)
        page.locator('[data-eq-tab=fleet]').click()
        assert page.evaluate("[localStorage.getItem('vacleaner_catalog'),localStorage.getItem('vacleaner_equipment_baselines')]") == cache_before
        print(f'PASS {prefix}: stable tabs, displaced-DOM negative control, contextual pricing open/close, unchanged acknowledged caches', flush=True)
        return results
    finally:
        page.set_viewport_size(viewport)


def main():
    p=argparse.ArgumentParser()
    p.add_argument('--root',required=True)
    p.add_argument('--browser',choices=['chromium','webkit'],required=True)
    p.add_argument('--artifacts',required=True)
    args=p.parse_args();out=Path(args.artifacts);out.mkdir(parents=True,exist_ok=True)
    results=[];config=json.loads((smoke.PROJECT_ROOT/'config/vacleaner.json').read_text())
    with pages_server(Path(args.root).resolve()) as base,sync_playwright() as pw:
        browser=getattr(pw,args.browser).launch(headless=True,**({'args':['--no-sandbox']} if args.browser=='chromium' else {}))
        for width in [320,390,440,1440]:
            forbidden=[];errors=[];calls=[];fail_next=[False];lost_add=[True];fail_read=[False]
            model={'inventory':[{'resource_code':'jimmy','label':'Jimmy','capacity':1,'active':True}],
                   'units':[{'id':'11111111-1111-4111-8111-111111111111','resource_code':'jimmy','unit_number':1,'status':'ready','note':'','physical_model':'BX 7 Pro','purchase_cost':3750,'purchased_on':'2026-06-17'},
                            {'id':'22222222-2222-4222-8222-222222222222','resource_code':'jimmy','unit_number':2,'status':'repair','note':'Synthetic repair','physical_model':'Jimmy JV35','purchase_cost':2900}, {'id':'33333333-3333-4333-8333-333333333333','resource_code':'jimmy','unit_number':3,'status':'retired','physical_model':'Jimmy JV35','purchase_cost':4500,'purchased_on':'2024-04-02','purchase_source':'recorded_purchase'}],
                   'issued':{'jimmy':1}}
            for unit in model['units']:
                unit['updated_at']='2026-06-17T10:00:00+00:00'
            history={}
            check_loading=[False]
            fallback=idle.fixtures(config,21,7,forbidden)
            linked_expense={'id':'44444444-4444-4444-8444-444444444444','equipment_unit_id':model['units'][2]['id'],'category':'equipment','cost_type':'investment','amount':4500,'spent_on':'2024-04-02','archived':False}
            def route(r):
                if '/vacleaner-admin-data-v1' in r.request.url and r.request.method=='POST' and (r.request.post_data_json or {}).get('action')=='list':
                    return r.fulfill(status=200,content_type='application/json',body=json.dumps({'bookings':fallback.bookings,'expenses':[linked_expense]}),headers={'Access-Control-Allow-Origin':'*','Cache-Control':'no-store'})
                if '/vacleaner-equipment-admin-v1' not in r.request.url:return fallback(r)
                body=r.request.post_data_json or {};calls.append(body)
                data=copy.deepcopy(model);status=200
                if body.get('action')=='list' and fail_read[0]:
                    fail_read[0]=False;data={'error':'equipment_read_failed'};status=503
                elif body.get('action')=='unit_history':
                    if check_loading[0]:
                        check_loading[0]=False
                        expect(page.locator('#equipmentUnitHistory > [role=status]')).to_have_text('Завантажуємо…')
                        expect(page.locator('#equipmentUnitHistory .equipment-history-empty')).to_have_count(0)
                    data={'events':history.get(body['unitId'],[]),'nextOffset':None}
                elif body.get('action')=='update_metadata':
                    unit=next(u for u in model['units'] if u['id']==body['unitId'])
                    assert body['expectedUpdatedAt']==unit['updated_at']
                    old={'oldModel':unit['physical_model'],'oldCost':unit['purchase_cost'],'oldDate':unit.get('purchased_on'),'oldNote':unit.get('note')}
                    unit.update(physical_model=body['physicalModel'],purchase_cost=body['purchaseCost'],purchased_on=body['purchasedOn'],note=body['note'],purchase_source='legacy_baseline',updated_at='2026-06-17T10:01:00+00:00')
                    history[unit['id']]=[{'action':'metadata_updated','created_at':unit['updated_at'],'note':json.dumps({**old,'newCost':unit['purchase_cost'],'newDate':unit['purchased_on'],'model':unit['physical_model'],'newNote':unit['note']})}]
                    data={'result':{'changed':True}}
                elif body.get('action')=='propose_metadata':
                    unit=next(u for u in model['units'] if u['id']==body['unitId'])
                    assert unit['purchase_source']=='recorded_purchase' and body['expectedUpdatedAt']==unit['updated_at']
                    unit['purchase_metadata_proposal']={'model':body['physicalModel'],'cost':body['purchaseCost'],'date':body['purchasedOn'],'reason':body['note']}
                    unit['updated_at']='2026-06-17T10:02:00+00:00'
                    history[unit['id']]=[{'action':'metadata_updated','created_at':unit['updated_at'],'note':json.dumps({'kind':'linked_purchase_proposal','proposal':unit['purchase_metadata_proposal']})}]
                    data={'result':{'changed':True}}
                elif body.get('action')=='update_note':
                    unit=next(u for u in model['units'] if u['id']==body['unitId'])
                    assert unit['purchase_source']=='recorded_purchase'
                    unit.update(note=body['note'],updated_at='2026-06-17T10:04:00+00:00')
                    history.setdefault(unit['id'],[]).insert(0,{'action':'note_updated','created_at':unit['updated_at'],'note':json.dumps({'newNote':unit['note']})})
                    data={'result':{'changed':True}}
                elif body.get('action')=='confirm_metadata':
                    unit=next(u for u in model['units'] if u['id']==body['unitId'])
                    p=unit['purchase_metadata_proposal']
                    assert body['confirmed'] is True and body['expectedUpdatedAt']==unit['updated_at']
                    assert p=={'model':body['physicalModel'],'cost':body['purchaseCost'],'date':body['purchasedOn'],'reason':body['note']}
                    previous={'kind':'linked_purchase_confirmed','oldCost':unit['purchase_cost'],'oldDate':unit['purchased_on'],'newCost':p['cost'],'newDate':p['date'],'reason':p['reason']}
                    unit.update(physical_model=p['model'],purchase_cost=p['cost'],purchased_on=p['date'],purchase_metadata_proposal=None,updated_at='2026-06-17T10:03:00+00:00')
                    linked_expense.update(amount=p['cost'],spent_on=p['date'])
                    history[unit['id']].insert(0,{'action':'metadata_updated','created_at':unit['updated_at'],'note':json.dumps(previous)})
                    data={'result':{'changed':True,'expenseId':linked_expense['id']}}
                elif body.get('action')=='record_acquisition_batch':
                    assert body['resourceCode']=='jimmy' and body['physicalModel']=='BX 7 Pro'
                    assert body['purchaseCost']==3750 and len(body['unitIds'])==2
                    for uid in body['unitIds']:
                        if not any(u['id']==uid for u in model['units']):
                            model['units'].append({'id':uid,'resource_code':'jimmy','unit_number':len(model['units'])+1,'status':'ready','physical_model':body['physicalModel'],'purchase_cost':body['purchaseCost'],'purchased_on':body['purchasedOn']})
                            model['inventory'][0]['capacity']+=1
                    data={'result':{'changed':True}}
                    if lost_add[0]:
                        lost_add[0]=False;fail_read[0]=True
                        return r.abort('failed')
                elif body.get('action')=='start_repair':
                    if fail_next[0]:data={'error':'equipment_reserved_overlap'};status=409;fail_next[0]=False
                    else:
                        unit=next(u for u in model['units'] if u['id']==body['unitId'])
                        unit['status']='repair';model['inventory'][0]['capacity']=sum(u['status']=='ready' for u in model['units']);data={'result':{'changed':True}}
                elif body.get('action')=='set_status':
                    if fail_next[0]:data={'error':'equipment_reserved_overlap'};status=409;fail_next[0]=False
                    else:
                        unit=next(u for u in model['units'] if u['id']==body['unitId'])
                        unit['status']=body['status'];model['inventory'][0]['capacity']=sum(u['status']=='ready' for u in model['units']);data={'result':{'changed':True}}
                elif body.get('action')!='list':forbidden.append(body);status=409;data={'error':'qa_write_forbidden'}
                r.fulfill(status=status,content_type='application/json',body=json.dumps(data),headers={'Access-Control-Allow-Origin':'*'})
            context=browser.new_context(viewport={'width':width,'height':956},service_workers='block',timezone_id='Europe/Kyiv')
            context.add_init_script(smoke.session_script())
            smoke.install_routes(context,base,route)
            page=context.new_page();page.on('pageerror',lambda e:errors.append(str(e)));page.on('dialog',lambda d:d.accept('Synthetic repair') if d.type=='prompt' else d.accept())
            try:
                page.goto(base+'/admin/bronuvannia/');page.wait_for_selector('.booking-card,.upcoming-row')
                idle.navigate(page,'equipment')
                tab_geometry = verify_equipment_tabs(page, [320,375,390,430,440,768,1024,1440,1648] if width == 440 else [width], out, args.browser)
                page.locator('[data-eq-tab=overview]').click()
                expect(page.locator('.equipment-fleet-availability')).to_have_text('Немає вільних')
                page.locator('[data-eq-tab=fleet]').click()
                page.locator('[data-eq-tab=overview]').click()
                expect(page.locator('.equipment-overview-models > details')).to_have_count(2)
                expect(page.locator('.equipment-overview-models')).to_contain_text('BX 7 Pro')
                expect(page.locator('.equipment-overview-models')).to_contain_text('Jimmy JV35')
                expect(page.locator('.equipment-overview-archive')).to_be_visible()
                overview_bx=page.locator('.equipment-overview-models > details').filter(has_text='BX 7 Pro')
                overview_bx.locator('summary').click()
                overview_bx.locator('[data-eq-details]').click()
                expect(page.locator('#equipmentEditMetadata')).to_be_visible()
                page.locator('.modal-form footer [data-close]').click()
                page.locator('[data-eq-tab=fleet]').click()
                expect(page.locator('#equipmentFleetHost')).to_be_visible()
                expect(page.locator('.equipment-fleet-unit:visible')).to_have_count(2)
                expect(page.locator('.equipment-fleet-intro strong')).to_have_text('У парку: 2 од.')
                expect(page.locator('.equipment-fleet-intro p')).to_have_text('У ремонті: 1 · справні: 1')
                page.locator('[data-eq-tab=analytics]').click()
                expect(page.locator('.equipment-capital-models')).to_contain_text('Чинні: 1')
                page.locator('[data-eq-tab=overview]').click()
                page.locator('.equipment-overview-resources summary').click()
                expect(page.locator('.equipment-overview-resources .equipment-resource-row')).to_contain_text('Чинні: 2 · у ремонті: 1 · спільний ресурс')
                page.locator('.equipment-overview-resources summary').click()
                page.locator('[data-eq-tab=fleet]').click()
                expect(page.locator('#equipmentPricingHost')).to_be_hidden();expect(page.locator('#editPrices')).to_be_hidden()
                geometry=page.locator('[data-eq-details]').evaluate_all("""els=>els.filter(e=>e.getClientRects().length).map(e=>({height:e.getBoundingClientRect().height,scroll:e.scrollWidth,client:e.clientWidth}))""")
                assert all(x['height']>=44 and x['scroll']<=x['client']+1 for x in geometry),geometry
                assert not page.locator('#equipmentArchive').evaluate('el=>el.open')
                page.locator('#equipmentArchive summary').click()
                expect(page.locator('.equipment-fleet-unit:visible')).to_have_count(3)
                retired=page.locator('[data-eq-details="33333333-3333-4333-8333-333333333333"]')
                check_loading[0]=True
                retired.click();expect(page.locator('#equipmentRetire')).to_have_count(0)
                expect(page.locator('.equipment-unit-detail header .close')).to_have_count(0)
                expect(page.locator('.equipment-unit-detail header .admin-screen-back')).to_have_count(1)
                expect(page.locator('#equipmentUnitHistory .equipment-history-empty')).to_be_visible()
                expect(page.locator('#equipmentUnitHistory > [role=status]')).to_have_count(0)
                assert not check_loading[0], 'controlled history loading assertion did not execute'
                page.screenshot(path=str(out / f'{args.browser}-{width}-archived-unit.png'))
                page.locator('#equipmentEditMetadata').click()
                correction=page.locator('#equipmentMetadataForm')
                expect(correction.locator('input[name=cost]')).to_be_editable()
                expect(correction.locator('select[name=model]')).to_be_visible()
                page.screenshot(path=str(out / f'{args.browser}-{width}-metadata.png'))
                correction.locator('input[name=cost]').fill('4600')
                correction.locator('input[name=date]').fill('2024-04-03')
                correction.locator('textarea[name=note]').fill('QA corrected historical document')
                correction.locator('button[type=submit]').click()
                expect(page.locator('.equipment-metadata-proposal')).to_be_visible()
                expect(page.locator('.equipment-detail-facts')).to_contain_text('02.04.2024')
                expect(page.locator('.equipment-metadata-proposal')).to_contain_text('03.04.2024')
                expect(page.locator('#equipmentUnitHistory')).to_contain_text('Запропоновано (без зміни фінансів)')
                assert model['units'][2]['purchase_cost']==4500 and model['units'][2]['status']=='retired'
                assert linked_expense['amount']==4500
                page.locator('#equipmentConfirmCorrection').click()
                confirmation=page.locator('#equipmentCorrectionForm')
                expect(confirmation).to_be_visible()
                expect(confirmation).to_contain_text('02.04.2024')
                expect(confirmation).to_contain_text('03.04.2024')
                page.screenshot(path=str(out / f'{args.browser}-{width}-correction.png'))
                confirmation.locator('button[type=submit]').click()
                assert not any(x['action']=='confirm_metadata' for x in calls)
                confirmation.locator('footer [data-close]').click()
                expect(page.locator('.equipment-metadata-proposal')).to_be_visible()
                page.locator('#equipmentConfirmCorrection').click()
                confirmation.locator('input[name=confirmed]').check()
                confirmation.locator('button[type=submit]').click()
                expect(page.locator('#equipmentUnitHistory')).to_contain_text('Фінансове коригування підтверджено')
                expect(page.locator('.equipment-detail-facts')).to_contain_text('03.04.2024')
                expect(page.locator('.equipment-metadata-proposal')).to_have_count(0)
                assert linked_expense['amount']==4600 and linked_expense['spent_on']=='2024-04-03'
                assert model['units'][2]['purchase_cost']==4600 and model['units'][2]['status']=='retired'
                assert model['inventory'][0]['capacity']==1
                assert [x['action'] for x in calls].count('confirm_metadata')==1
                page.locator('#equipmentEditNote').click()
                note_form=page.locator('#equipmentNoteForm')
                page.screenshot(path=str(out / f'{args.browser}-{width}-note.png'))
                note_form.locator('textarea[name=note]').fill('QA archive note')
                note_form.locator('[type=submit]').click()
                expect(page.locator('.equipment-detail-facts')).to_contain_text('QA archive note')
                expect(page.locator('#equipmentUnitHistory')).to_contain_text('Оновлено примітку')
                assert model['units'][2]['status']=='retired' and linked_expense['amount']==4600 and model['inventory'][0]['capacity']==1
                page.locator('.modal-form footer [data-close]').click()
                expect(page.locator('#equipmentUnitHistory')).to_have_count(0)
                if page.locator('#equipmentArchive').evaluate('el=>el.open'):
                    page.locator('#equipmentArchive summary').click()
                ready=page.locator('[data-eq-details="11111111-1111-4111-8111-111111111111"]')
                repair=page.locator('[data-eq-details="22222222-2222-4222-8222-222222222222"]')
                # Edit a physical unit through the real form without generating an expense or changing capacity.
                ready.click()
                expect(page.locator('.equipment-detail-resource')).to_contain_text('Jimmy / BX')
                page.screenshot(path=str(out / f'{args.browser}-{width}-active-unit.png'))
                page.locator('#equipmentEditMetadata').click()
                metadata=page.locator('#equipmentMetadataForm')
                expect(metadata.locator('.expense-date-display')).to_have_text('17.06.2026')
                metadata.locator('.equipment-date-clear').click()
                expect(metadata.locator('input[name=date]')).to_have_value('')
                expect(metadata.locator('.expense-date-display')).to_have_text('Дата невідома')
                expect(metadata.locator('input[name=cost]')).to_have_value('3750')
                metadata.locator('input[name=cost]').fill('3850')
                metadata.locator('input[name=date]').fill('2026-06-18')
                metadata.locator('textarea[name=note]').fill('QA corrected purchase data')
                metadata.locator('button[type=submit]').click()
                expect(page.locator('#equipmentUnitHistory')).to_contain_text('Змінено дані одиниці')
                event=page.locator('#equipmentUnitHistory .equipment-history-event').first
                expect(event).to_contain_text('→')
                expect(event).to_contain_text('17.06.2026 → 18.06.2026')
                expect(event).not_to_contain_text('BX 7 Pro')
                page.screenshot(path=str(out / f'{args.browser}-{width}-history.png'))
                expect(page.locator('.equipment-detail-facts')).to_contain_text('18.06.2026')
                page.locator('.modal-form footer [data-close]').click()
                expect(page.locator('#equipmentUnitHistory')).to_have_count(0)
                assert model['inventory'][0]['capacity']==1
                fail_next[0]=True
                ready.click();page.locator('#equipmentRepair').click()
                page.locator('#equipmentRepairForm textarea[name=note]').fill('Synthetic repair')
                page.locator('#equipmentRepairForm button[type=submit]').click()
                expect(ready).to_be_enabled()
                assert model['inventory'][0]['capacity']==1
                repair.click();page.locator('#equipmentReturn').click()
                expect(repair).to_be_enabled()
                page.locator('[data-eq-tab=overview]').click()
                expect(page.locator('.equipment-fleet-availability')).to_have_text('Вільно 1')
                page.locator('#equipmentAcquire').click()
                form=page.locator('#equipmentAcquisitionForm')
                form.locator('select[name=model]').select_option('BX 7 Pro')
                form.locator('input[name=quantity]').fill('2')
                form.locator('input[name=cost]').fill('3750')
                form.locator('input[name=date]').fill('2026-06-17')
                expect(form.locator('#equipmentPurchaseTotal')).to_contain_text('7')
                form.locator('button[type=submit]').click()
                expect(page.locator('#fleetRetry')).to_be_visible()
                page.locator('#fleetRetry').click()
                expect(page.locator('#equipmentAcquire')).to_be_enabled()
                page.locator('#equipmentAcquire').click()
                page.locator('#equipmentRetryPending').click()
                page.wait_for_function("()=>localStorage.getItem('vac_equipment_4375_purchase_new')===null")
                page.locator('[data-eq-tab=fleet]').click()
                expect(page.locator('.equipment-fleet-unit:visible')).to_have_count(4)
                adds=[x for x in calls if x['action']=='record_acquisition_batch']
                assert len(adds)==2 and adds[0]['unitIds']==adds[1]['unitIds'],adds
                assert model['inventory'][0]['capacity']==4
                idle.navigate(page,'bookings')
                model['issued']['jimmy']=2
                idle.navigate(page,'equipment')
                page.locator('[data-eq-tab=overview]').click()
                expect(page.locator('.equipment-fleet-availability')).to_have_text('Вільно 2')
                page.reload();page.wait_for_selector('.booking-card,.upcoming-row')
                idle.navigate(page,'equipment')
                page.locator('[data-eq-tab=fleet]').click();expect(repair).to_be_enabled()
                ready.click();page.locator('#equipmentEditMetadata').click()
                expect(page.locator('#equipmentMetadataForm input[name=cost]')).to_have_value('3850')
                expect(page.locator('#equipmentMetadataForm input[name=date]')).to_have_value('2026-06-18')
                expect(page.locator('#equipmentMetadataForm .expense-date-display')).to_have_text('18.06.2026')
                page.locator('#equipmentMetadataForm footer [data-close]').click()
                expect(page.locator('#equipmentUnitHistory')).to_be_visible()
                page.locator('.modal-form footer [data-close]').click()
                expect(page.locator('#equipmentUnitHistory')).to_have_count(0)
                assert [x['action'] for x in calls].count('update_metadata')==1
                if not page.locator('#equipmentArchive').evaluate('el=>el.open'):
                    page.locator('#equipmentArchive summary').click()
                retired.click()
                expect(page.locator('.equipment-detail-facts')).to_contain_text('QA archive note')
                assert [x['action'] for x in calls].count('update_note')==1
                page.locator('#equipmentEditMetadata').click()
                expect(page.locator('#equipmentMetadataForm input[name=cost]')).to_have_value('4600')
                expect(page.locator('#equipmentMetadataForm input[name=date]')).to_have_value('2024-04-03')
                page.locator('#equipmentMetadataForm footer [data-close]').click()
                expect(page.locator('#equipmentUnitHistory')).to_be_visible()
                page.locator('.modal-form footer [data-close]').click()
                expect(page.locator('#equipmentUnitHistory')).to_have_count(0)
                assert [x['action'] for x in calls].count('propose_metadata')==1
                assert [x['action'] for x in calls].count('confirm_metadata')==1
                assert model['units'][2]['purchase_metadata_proposal'] is None and linked_expense['amount']==4600
                assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'), 'horizontal overflow'
                assert not forbidden,forbidden
                assert not errors,errors
                assert [x['action'] for x in calls].count('set_status')==1 and [x['action'] for x in calls].count('start_repair')==1,calls
                page.screenshot(path=str(out/f'{args.browser}-{width}-fleet.png'))
                results.append({'width':width,'passed':True,'requests':len(calls),'productionWrites':0,'tabGeometry':tab_geometry})
                print(f'PASS {args.browser}/{width}: tabs, conflicts, save/reload, lost add response plus failed refresh and idempotent retry',flush=True)
            except Exception as error:
                page.screenshot(path=str(out/f'{args.browser}-{width}-failure.png'))
                results.append({'width':width,'passed':False,'error':str(error)})
                raise
            finally:
                (out/'result.json').write_text(json.dumps(results,ensure_ascii=False,indent=2))
                context.close()
        browser.close()


if __name__=='__main__':main()
