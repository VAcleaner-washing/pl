"""Exercise the actual admin modal with a simulated keyboard visual viewport."""
import argparse
import json
import re
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

import admin_idle_qa as idle
import e2e_smoke as smoke


KEYBOARD_FIXTURE = """Object.defineProperty(navigator,'standalone',{get:()=>true});
          const viewport = new EventTarget();
          let reduced = 0, offset = 0;
          Object.defineProperties(viewport, {height:{get:()=>innerHeight-reduced},
            offsetTop:{get:()=>offset}, scale:{get:()=>1}});
          Object.defineProperty(window,'visualViewport',{get:()=>viewport});
          window.resizeKeyboard = (cut, top, event) => {
            reduced=cut; offset=top; viewport.dispatchEvent(new Event(event));
          };"""


def expense_keyboard(page, artifacts):
    artifacts.mkdir(parents=True, exist_ok=True)
    idle.navigate(page, 'finances')
    page.locator('#dashboardAddExpense').click(timeout=10000)
    form = page.locator('#expenseForm')
    expect(form).to_be_visible()
    expect(form.locator('header .admin-screen-back:visible')).to_have_count(1)
    expect(form.locator('header button.close:visible')).to_have_count(0)
    amount = form.locator('[name=amount]')
    amount.fill('125')
    # On iOS the inner input's clipped outline looks like a second caret
    # beside the currency. The visible focus indicator belongs to the shell.
    focus_state = """input => {
      const shell=input.closest('.expense-money'), inside=getComputedStyle(input);
      const outer=getComputedStyle(shell), unit=shell.querySelector('em');
      return {
        inputFocused: input === document.activeElement && input.matches(':focus-visible'),
        inputOutline: inside.outlineStyle,
        shellOutline: outer.outlineStyle,
        shellOutlineWidth: outer.outlineWidth,
        unitInside: unit.textContent.trim().toLowerCase()==='грн' &&
          unit.getBoundingClientRect().right <= shell.getBoundingClientRect().right
      };
    }"""
    page.screenshot(path=artifacts / 'expense-full.png')
    state = amount.evaluate(focus_state)
    assert state == {'inputFocused': True, 'inputOutline': 'none',
                     'shellOutline': 'solid', 'shellOutlineWidth': '2px',
                     'unitInside': True}, state
    background_scroll = page.locator('.main').evaluate('el=>el.scrollTop')
    note = form.locator('[name=note]')
    landscape = page.viewport_size['height'] < page.viewport_size['width']
    scenarios = [(222, 0, 'resize', note, 'note')] if landscape else [(330, 0, 'resize', amount, 'amount'), (405, 18, 'resize', form.locator('[name=note]'), 'note'),
                 (405, 40, 'scroll', note, 'note-panned'), (405, 100, 'scroll', note, 'note-panned-far')]
    for cut, top, event, field, label in scenarios:
        field.focus()
        page.evaluate('([cut,top,event])=>resizeKeyboard(cut,top,event)', [cut, top, event])
        expect(page.locator('html')).to_have_class(re.compile('keyboard-open'))
        geometry = '''target => {
          const form=target.form, footer=form.querySelector('footer').getBoundingClientRect();
          const bounds=target.getBoundingClientRect(), viewport=visualViewport;
          const frame=form.closest(".modal").getBoundingClientRect(), header=form.querySelector("header").getBoundingClientRect();
          const inside = el => el.top>=viewport.offsetTop-1 && el.bottom<=viewport.offsetTop+viewport.height+1;
          const hit=document.elementFromPoint(bounds.x+bounds.width/2,bounds.y+bounds.height/2);
          const save=form.querySelector('[type=submit]'), button=save.getBoundingClientRect();
          const hitSave=document.elementFromPoint(button.x+button.width/2,button.y+button.height/2);
          return Math.abs(frame.top-viewport.offsetTop)<=1 && inside(header) && inside(footer) && save.contains(hitSave) && inside(bounds) && bounds.bottom<=footer.top+1 && hit===target;
        }'''
        try:
            page.wait_for_function(geometry, arg=field.element_handle(), timeout=3000)
        except Exception:
            print(label, field.evaluate("""t=>[visualViewport.offsetTop,visualViewport.height,...[t,t.form.querySelector('footer'),t.closest('.modal')].map(n=>[n.getBoundingClientRect().y,n.getBoundingClientRect().height]),document.documentElement.style.cssText,t.closest('.modal').style.cssText]"""),flush=True)
            raise
        finally:
            page.screenshot(path=artifacts / f'expense-{label}.png')

        assert page.evaluate('window.scrollY') == 0
        assert page.locator('.main').evaluate('el=>el.scrollTop') == background_scroll
        expect(amount).to_have_value('125')
        if label == 'amount':
            assert amount.evaluate(focus_state) == state
        else:
            expect(amount.locator('..')).to_have_css('outline-style', 'none')
        if label == 'note':
            field.fill('Тестова примітка')
    # Safari can blur before its viewport has recovered.
    form.locator('[name=note]').blur()
    expect(page.locator('html')).to_have_class(re.compile('keyboard-open'))
    page.evaluate("resizeKeyboard(0,0,'resize')")
    expect(page.locator('html')).not_to_have_class(re.compile('keyboard-open'))
    expect(amount).to_have_value('125')
    expect(form.locator('[name=note]')).to_have_value('Тестова примітка')


def main():
    from mobile_forms_qa import pages_server, readonly_api
    parser = argparse.ArgumentParser()
    parser.add_argument('--root', default='dist')
    parser.add_argument('--artifacts', required=True)
    parser.add_argument('--browser', choices=['webkit', 'chromium'], default='webkit')
    parser.add_argument('--executable')
    parser.add_argument('--landscape', action='store_true')
    args = parser.parse_args()
    artifacts = Path(args.artifacts)
    artifacts.mkdir(parents=True, exist_ok=True)
    forbidden = []
    config = json.loads((smoke.PROJECT_ROOT / 'config/vacleaner.json').read_text())
    with pages_server(Path(args.root).resolve()) as base, sync_playwright() as p:
        browser = getattr(p, args.browser).launch(executable_path=args.executable)
        context = browser.new_context(**{**{k:v for k,v in p.devices['iPhone 13'].items()
                                             if k != 'default_browser_type'},
                                         'device_scale_factor': 1, 'service_workers': 'block',
                                         'viewport': {'width':844,'height':390} if args.landscape else {'width':390,'height':664}})
        context.add_init_script(smoke.session_script())
        context.add_init_script(KEYBOARD_FIXTURE)
        smoke.install_routes(context, base, readonly_api(config, forbidden))
        page = context.new_page()
        page.goto(base + '/admin/bronuvannia/#bookings', wait_until='networkidle')
        expense_keyboard(page, artifacts)
        browser.close()
    assert not forbidden, forbidden
    print(f'{args.browser}: expense keyboard geometry, panning, blur and values PASS (emulated).')


if __name__ == '__main__':
    main()
