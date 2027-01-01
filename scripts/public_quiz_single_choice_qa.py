#!/usr/bin/env python3
"""Actual Pages quiz: all single-choice branches require explicit confirmation."""
import argparse,json,os,re
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
from e2e_smoke import install_routes,make_api_handler
from mobile_forms_qa import pages_server

def exercise(browser,base,config,width,out,engine):
    context=browser.new_context(viewport={'width':width,'height':{320:740,402:874,440:956,1440:930}.get(width,844)},is_mobile=width<621,has_touch=width<621,service_workers='block')
    errors=[];forbidden=[];fallback=make_api_handler(config)
    def api(route):
        if route.request.method=='POST':
            try: body=route.request.post_data_json or {}
            except Exception: body={}
            if body.get('action') in ('create','update','delete','save'):
                forbidden.append(body.get('action'));return route.abort()
        return fallback(route)
    install_routes(context,base,api)
    page=context.new_page();page.on('pageerror',lambda e:errors.append(str(e)))
    page.goto(base+'/pidbir/',wait_until='networkidle')
    dialog=page.locator('.vq-layer.is-open .vq-dialog');expect(dialog).to_be_visible()
    next_button=dialog.locator('.vq-next');back=dialog.locator('.vq-back')
    def question(id):
        q=dialog.locator('.vq-question--'+id);expect(q).to_be_visible();return q
    def multi(id,choices):
        q=question(id);expect(next_button).to_be_disabled()
        for val in choices:
            b=q.locator('[data-value="'+val+'"]');b.click();expect(b).to_have_attribute('aria-pressed','true');expect(b.locator('.vq-option__check')).to_have_text('✓')
        expect(q.locator('.vq-option[aria-pressed="true"]')).to_have_count(len(choices));expect(next_button).to_be_enabled();next_button.click()
    def single(id,first,last,next_id):
        q=question(id);expect(next_button).to_be_visible();expect(next_button).to_be_disabled()
        expect(q.locator('.vq-option[aria-pressed="true"]')).to_have_count(0)
        expect(q.locator('.vq-multi-hint')).to_have_text('Оберіть один варіант.')
        assert all(x=='' for x in q.locator('.vq-option__check').all_text_contents())
        old=dialog.locator('.vq-progress__meta').text_content()
        for val in (first,last,last):
            b=q.locator('[data-value="'+val+'"]');b.focus()
            if width>=621:b.press('Space')
            else:b.tap()
            page.wait_for_timeout(200)  # catches old 80ms auto progression, not readiness
            expect(q).to_be_visible();expect(dialog.locator('.vq-progress__meta')).to_have_text(old)
            expect(b).to_have_attribute('aria-pressed','true');expect(b.locator('.vq-option__check')).to_have_text('✓')
            expect(q.locator('.vq-option[aria-pressed="true"]')).to_have_count(1)
            assert q.locator('.vq-option__check').all_text_contents().count('✓')==1
            expect(next_button).to_be_enabled()
        page.screenshot(path=out/f'{engine}-{width}-{id}.png')
        assert next_button.evaluate("el=>{const r=el.getBoundingClientRect();return r.height>=44&&r.width>=44&&el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}")
        next_button.click()
        if next_id:question(next_id)
        else:expect(dialog.locator('.vq-result')).to_be_visible()
        back.click();q=question(id);expect(q.locator('[data-value="'+last+'"]')).to_have_attribute('aria-pressed','true')
        expect(q.locator('[data-value="'+last+'"] .vq-option__check')).to_have_text('✓');expect(next_button).to_be_enabled();next_button.click()
        if next_id:question(next_id)
        else:expect(dialog.locator('.vq-result')).to_be_visible()
    multi('zones',['textile','kitchen','bathroom','windows'])
    multi('textileProblems',['odor'])
    single('textileOdor','musty','urine','kitchenProblems')
    multi('kitchenProblems',['carbon','heavy_scale_rust'])
    single('kitchenGrillSurface','safe','sensitive','kitchenScaleSurface')
    single('kitchenScaleSurface','acid_safe','stone','bathProblems')
    multi('bathProblems',['rust'])
    single('bathSurface','acid_safe','aluminum','windowsMode')
    single('windowsMode','glass','frames',None)
    expect(dialog.locator('.vq-result__product h3')).to_have_text('PREMIUM CLEAN')
    expect(dialog.locator('[data-result-extra="neutralix"]')).to_have_count(1)
    expect(dialog.locator('[data-result-extra="odour_zero"]')).to_have_count(0)
    for code in ('grill_force','scalex_pro'):
        expect(dialog.locator('[data-result-extra="'+code+'"]')).to_have_count(0)
    expect(dialog.locator('.vq-result__warnings')).to_be_visible()
    expect(dialog.locator('.vq-book')).to_have_attribute('href',re.compile(r'product=puzzi_sc2_abir'))
    assert page.evaluate('()=>document.documentElement.scrollWidth<=innerWidth+1')
    assert not errors and not forbidden,(errors,forbidden)
    page.screenshot(path=out/f'{engine}-{width}-result.png')
    print('PASS',engine,width,'5 single branches, explicit next, reselect, back, keyboard/touch, multi-select, chemistry safety, result',flush=True)
    context.close()

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--root',type=Path,required=True);parser.add_argument('--browser',choices=['chromium','webkit'],required=True);parser.add_argument('--artifacts',type=Path,required=True);parser.add_argument('--widths',type=int,nargs='+',default=[320,402,440,1440]);args=parser.parse_args()
    args.artifacts.mkdir(parents=True,exist_ok=True)
    config=json.loads((Path(__file__).resolve().parents[1]/'config/vacleaner.json').read_text())
    with pages_server(args.root.resolve()) as base,sync_playwright() as p:
        opts={'headless':True}
        if args.browser=='chromium':
            opts['args']=['--no-sandbox']
            if os.environ.get('PLAYWRIGHT_CHROMIUM_EXECUTABLE'):opts['executable_path']=os.environ['PLAYWRIGHT_CHROMIUM_EXECUTABLE']
        browser=getattr(p,args.browser).launch(**opts)
        for width in args.widths:exercise(browser,base,config,width,args.artifacts,args.browser)
        browser.close()
