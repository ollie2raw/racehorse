import { test } from '@playwright/test';
test('probe', async ({ page }) => {
  await page.setViewportSize({ width: 667, height: 375 });
  await page.addInitScript(() => { localStorage.setItem('hasSeenWelcome','1'); const a=()=>{const r=document.documentElement; if(!r) return false; r.classList.add('rh-native'); r.style.setProperty('--rh-safe-left','47px'); r.style.setProperty('--rh-safe-right','47px'); return true;}; if(!a()) new MutationObserver((_m,o)=>{if(a())o.disconnect();}).observe(document,{childList:true}); });
  await page.goto('/e2e/harness/private-lobby.html?seat=host&players=1');
  await page.getByRole('button',{name:/Leave Room/i}).waitFor();
  console.log(await page.evaluate(() => {
    const out: string[] = []; const el = document.querySelector('.mp-hub-shell')!;
    const walk=(rules: CSSRuleList, ctx: string)=>{ for (const r of Array.from(rules)) { if ((r as CSSGroupingRule).cssRules && !(r as CSSStyleRule).selectorText) walk((r as CSSGroupingRule).cssRules, ctx+' '+(r as CSSMediaRule).conditionText); else { const s=r as CSSStyleRule; try { if (s.selectorText && el.matches(s.selectorText) && /padding/.test(s.cssText)) out.push(ctx+' | '+s.cssText.slice(0,200)); } catch {} } } };
    for (const sh of Array.from(document.styleSheets)) { try { walk(sh.cssRules,''); } catch {} }
    return out.join('\n') + '\nrootclass ' + document.documentElement.className + '\nmatches native rule: ' + !!document.querySelector('.rh-native .rh-presentation .mp-hub-shell');
  }));
});
