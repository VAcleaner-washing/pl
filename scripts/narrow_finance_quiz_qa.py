"""Real synthetic LAB and Pages browser regression for narrow quote/QUIZ layout."""
import argparse
import os
from datetime import date, timedelta
from pathlib import Path

from playwright.sync_api import sync_playwright, expect
from admin_lab_qa import lab_server
from admin_idle_qa import navigate
from admin_entrypoint_finance_qa import pages_server
import e2e_smoke as smoke


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--browser',choices=['chromium','webkit'],required=True)
    parser.add_argument('--artifacts',required=True,type=Path)
    args=parser.parse_args()
    args.artifacts.mkdir(parents=True,exist_ok=True)
    with lab_server(smoke.PROJECT_ROOT/'lab-test-results/dist') as (lab,_),pages_server(smoke.PROJECT_ROOT/'dist') as public,sync_playwright() as pw:
        opts={'headless':True}
        if args.browser=='chromium':opts['args']=['--no-sandbox']
        if exe:=os.environ.get('PLAYWRIGHT_'+args.browser.upper()+'_EXECUTABLE'):
            opts['executable_path']=exe
        browser=getattr(pw,args.browser).launch(**opts)
        for width,height in [(320,760),(390,844),(440,894),(1440,1000)]:
            context=browser.new_context(viewport={'width':width,'height':height},service_workers='block',is_mobile=width<600,has_touch=width<600)
            context.add_init_script("Object.defineProperty(navigator,'standalone',{value:true})")
            context.route('**/*',lambda route:route.continue_() if route.request.url.startswith((lab+'/',public+'/')) else route.abort())
            page=context.new_page()
            page.goto(lab+'/admin/bronuvannia/')
            page.wait_for_selector('.upcoming-row,.booking-card')
            expect(page.locator('html')).to_have_attribute('data-admin-lab','synthetic')
            navigate(page,'bookings')
            card=page.locator('.booking-card[data-id="00000000-0000-4000-8000-000000000007"]')
            card.locator('[data-action="extend"]').click()
            form=page.locator('#extendRentalForm')
            expect(form).to_be_visible()
            button=form.locator('[type=submit]')
            preview=form.locator('#extendPreview')
            def check_quote():
                expect(button).to_be_enabled()
                assert preview.evaluate("""el=>{
                    const footer=el.closest('footer'), bounds=footer.getBoundingClientRect(),button=footer.querySelector('[type=submit]').getBoundingClientRect();
                    return ['Оренда після продовження','Додано до оренди','Отриманий залог'].every(label=>{
                        const text=[...el.querySelectorAll('span')].find(n=>n.textContent===label);
                        if(!text)return false;
                        const amount=text.parentElement.querySelector('strong'),r=amount.getBoundingClientRect(),s=text.getBoundingClientRect();
                        return amount.textContent.trim()&&[r,s].every(x=>x.width>0&&x.height>0&&x.top>=Math.max(0,bounds.top)&&x.left>=0&&x.right<=innerWidth+1&&x.bottom<=Math.min(button.top,innerHeight)&&x.left>=bounds.left&&x.right<=bounds.right+1);
                    })&&button.height>=44&&button.bottom<=innerHeight+1&&el.scrollWidth<=el.clientWidth+1;
                }"""),f'{width}: quote clipped before confirmation'
                values=preview.locator('strong').all_text_contents()
                quote=page.evaluate("""()=>{const b=VA_LAB.getState().bookings.find(x=>x.id.endsWith('000000000007')),f=document.querySelector('#extendRentalForm');return VACLEANER_CORE.rentalExtensionQuote(b,VA_LAB.getState().settings.catalog.products[b.product_code],f.returnDate.value,f.returnWindow.value)}""")
                assert int(''.join(c for c in values[0] if c.isdigit()))==quote['newBase']
                assert (int(''.join(c for c in values[1] if c.isdigit()) or 0))==quote['added']
            check_quote()
            form.locator('.extend-rental-scroll').evaluate('el=>el.scrollTop=el.scrollHeight')
            check_quote()
            form.locator('.extend-rental-scroll').evaluate('el=>el.scrollTop=0')
            page.screenshot(path=str(args.artifacts/f'extension-{width}.png'))
            field=form.locator('[name=returnDate]')
            valid=field.input_value()
            field.fill((date.fromisoformat(valid)-timedelta(days=2)).isoformat())
            field.dispatch_event('change')
            expect(button).to_be_disabled()
            expect(preview.locator('.extend-preview-error')).to_be_visible()
            field.fill((date.fromisoformat(valid)+timedelta(days=1)).isoformat())
            field.dispatch_event('change')
            check_quote()
            print(f'PASS {width}: fixed quote is visible before action, invalid quote disables action')
            page.goto(public+'/pidbir/')
            page.wait_for_selector('.vq-layer.is-open .vq-question--zones .vq-option')
            page.wait_for_timeout(300)
            tiles=page.locator('.vq-question--zones .vq-option')
            assert tiles.count()>0
            assert tiles.evaluate_all("""tiles=>tiles.every(tile=>{
                const b=tile.getBoundingClientRect(),check=tile.querySelector('.vq-option__check').getBoundingClientRect(),copy=tile.querySelector('.vq-option__copy');
                const range=document.createRange();range.selectNodeContents(copy);
                return [...range.getClientRects()].every(r=>r.right<=check.left-1&&r.left>=b.left-1&&r.bottom<=b.bottom+1)&&b.height>=44;
            })"""),f'{width}: text overlaps a checkbox'
            page.screenshot(path=str(args.artifacts/f'quiz-{width}.png'))
            # A single column may scroll; ensure last option remains reachable and its selection works.
            tiles.last.scroll_into_view_if_needed()
            tiles.last.click()
            assert tiles.last.get_attribute('aria-pressed')=='true'
            print(f'PASS {width}: all QUIZ text bounds clear checkbox; last tile selectable')
            context.close()
        browser.close()

if __name__=='__main__':
    main()
