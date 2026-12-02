// Runs the actual single userscript in Chromium page context via addInitScript.
// Turnstile and HTTP responses are fixtures. This does not install Tampermonkey
// or verify its metadata/realm/CSP injection, solve a real CAPTCHA, or download an APK.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const ROOT = path.resolve(__dirname, '..');
const SCRIPT = path.join(ROOT, 'uptodown-download.user.js');
const ARTIFACTS = process.env.UD_QA_ARTIFACTS || path.join(ROOT, 'work', 'userscript-qa');
const ORIGIN = 'https://pokemon-go.en.uptodown.com';
const PAGE = ORIGIN + '/android/download';
const TARGET = 'https://dw.uptodown.com/dwn/fixture-token/pokemon-go-0-435-1.xapk';
const fixture = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Pokemon GO — fixture</title>
<style>body{font:16px system-ui;max-width:720px;margin:50px auto;padding:24px;background:#f5f7fa}button{padding:14px}#button-group-download{margin-top:30px}h1{margin-bottom:8px}</style></head><body>
<h1 id="detail-app-name" data-code="236623">Pokemon GO</h1><p>0.435.1 · arm64-v8a · XAPK · 160.99 MB</p>
<div id="button-group-download"><div class="main-group-buttons"><button id="detail-download-button" class="button download xapk" data-app-id="236623" data-file-id="1233008537" data-only-xapk="0" onclick="window.__test.originalClicks++"><strong>Download</strong><p>with UPTODOWN app store</p></button><div id="download-turnstile-widget" data-sitekey="fixture-sitekey"></div></div></div>
<script>
window.__test={mode:'auto',originalClicks:0,renders:0,removes:0,executes:0,widgets:{},next:0,responses:[]};
window.turnstile={
 render:function(container,options){ const id='fixture-'+(++__test.next); __test.widgets[id]={container,options}; __test.renders++; const child=document.createElement('div');child.textContent='Fixture human verification';container.appendChild(child); return id; },
 execute:function(id){ __test.executes++;const item=__test.widgets[id];if(__test.mode==='auto')setTimeout(()=>item.options.callback('fixture-token'),15);if(__test.mode==='error')setTimeout(()=>item.options['error-callback']('fixture-error'),15); },
 remove:function(id){const item=__test.widgets[id];if(item)item.container.replaceChildren();if(item)__test.lastRemoved=item;delete __test.widgets[id];__test.removes++;},
 reset:function(){}
};

</script></body></html>`;

async function main() {
  await fs.mkdir(ARTIFACTS, { recursive: true });
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1100, height: 1000 } });
  await context.addInitScript({ path: SCRIPT });
  const page = await context.newPage();
  const errors = []; const posts = []; const downloads = [];
  let apiMode = 'ok';
  page.on('pageerror',e=>errors.push(e.message));
  page.on('download',d=>downloads.push(d.suggestedFilename()));
  await context.route('**/*', async route=>{
    const url=new URL(route.request().url());
    if(url.origin===ORIGIN && url.pathname==='/android/download') return route.fulfill({status:200,contentType:'text/html',body:fixture});
    if(url.origin===ORIGIN && /^\/ajax\/app\/236623\/file\/1233008537\/download-url$/.test(url.pathname)){
      posts.push({headers:route.request().headers(),body:route.request().postDataJSON()});
      if(apiMode==='http')return route.fulfill({status:403,contentType:'application/json',body:'{"success":0}'});
      if(apiMode==='invalid-json')return route.fulfill({status:200,contentType:'text/html',body:'<h1>Blocked</h1>'});
      const raw=apiMode==='malicious'?'https://evil.example/installer.apk':apiMode==='installer'?'https://dw.uptodown.com/dwn/fixture-token/uptodown-android.apk':TARGET;
      return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({success:1,data:{downloadURL:raw}})});
    }
    if(route.request().url()===TARGET) return route.fulfill({status:200,contentType:'application/octet-stream',headers:{'content-disposition':'attachment; filename=fixture.xapk'},body:'Fixture only; not an Android package.'});
    return route.abort('blockedbyclient');
  });
  try {
    await page.goto(PAGE);
    await page.locator('#ud-direct-panel-host').waitFor({timeout:12000});
    console.log('Userscript mounted. Buttons:',await page.getByRole('button').allTextContents());
    await page.screenshot({path:path.join(ARTIFACTS,'initial.png')});
    const ui=page.locator('#ud-direct-panel-host');
    const resolve=()=>ui.locator('#resolve').click();
    const status=()=>ui.locator('#status');
    const result=()=>ui.locator('#result');
    const urlField=()=>ui.locator('#url');
    const settle=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    const waitDone=()=>ui.locator('#resolve:not([disabled])').waitFor();
    const checkError=async(label)=>{await waitDone();assert.equal(await status().getAttribute('data-error'),'true',label);assert.equal(await result().isVisible(),false,label);};
    const passed=[];
    await resolve(); await result().waitFor();
    assert.equal(await urlField().inputValue(),TARGET);
    assert.equal(posts.length,1);
    assert.equal(posts[0].body.onlyXapk,'1');assert.equal(typeof posts[0].body.token,'string');assert.ok(posts[0].body.token.length > 0);
    assert.equal(posts[0].headers['x-requested-with'],'XMLHttpRequest');
    assert.equal(await page.evaluate(()=>__test.originalClicks),0);
    assert.equal(downloads.length,0);
    passed.push('Single-file userscript success in page realm; onlyXapk=1 and AJAX header; original download untouched');
    await page.screenshot({path:path.join(ARTIFACTS,'success.png')});

    await page.evaluate(()=>__test.mode='hold');
    await resolve(); await ui.locator('#cancel').waitFor();
    await page.waitForFunction(()=>Object.keys(__test.widgets).length===1);
    assert.equal(await ui.locator('#resolve').isDisabled(),true);
    await ui.locator('#cancel').click();
    assert.match(await status().innerText(),/已取消/);
    assert.equal(posts.length,1);
    await page.evaluate(()=>__test.lastRemoved.options.callback('late-token'));
    await settle();
    assert.match(await status().innerText(),/已取消/);
    assert.equal(posts.length,1);
    assert.equal(await page.evaluate(()=>Object.keys(__test.widgets).length),0);
    passed.push('Cancel cleans widget and ignores late callback');
    await page.evaluate(()=>__test.mode='auto');
    await resolve();await result().waitFor();assert.equal(posts.length,2);
    passed.push('Retry after cancel succeeds');

    for(const mode of ['http','invalid-json','malicious','installer']){
      apiMode=mode;await resolve();await checkError(mode);passed.push(mode+' response is reported without exposing download');
    }
    apiMode='ok';await resolve();await result().waitFor();
    passed.push('Retry after API failures succeeds');
    const previousPosts=posts.length;
    await page.evaluate(()=>__test.mode='error');
    await resolve();await checkError('challenge error');assert.equal(posts.length,previousPosts);
    passed.push('Challenge failure does not call download API');

    await page.evaluate(()=>__test.mode='hold');
    await resolve();await page.waitForFunction(()=>Object.keys(__test.widgets).length===1);
    await page.evaluate(()=>{const old=document.getElementById('detail-download-button');const fresh=old.cloneNode(true);old.replaceWith(fresh);});
    await settle();
    await ui.locator('#resolve:not([disabled])').waitFor();
    assert.equal(await page.evaluate(()=>Object.keys(__test.widgets).length),0);
    await page.evaluate(()=>__test.lastRemoved.options.callback('stale-page-token'));
    await settle();assert.equal(posts.length,previousPosts);
    await page.evaluate(()=>__test.mode='auto');await resolve();await result().waitFor();
    assert.equal(await page.locator('#ud-direct-panel-host').count(),1);
    passed.push('Download-button replacement cancels old operation and remounts once');

    assert.equal(await page.evaluate(()=>__test.originalClicks),0);
    assert.equal(downloads.length,0);
    assert.deepEqual(errors,[]);
    await page.setViewportSize({width:390,height:844});await settle();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),true);
    await page.screenshot({path:path.join(ARTIFACTS,'mobile.png')});
    passed.push('390px layout has no page overflow');
    await page.setViewportSize({width:1100,height:1000});
    const received=page.waitForEvent('download');await ui.locator('#download').click();
    const download=await received;assert.equal(download.suggestedFilename(),'fixture.xapk');
    await download.cancel();
    assert.equal(downloads.length,1);
    passed.push('Explicit direct-download click downloads only the tiny routed fixture attachment');

    const beforeLegacy=posts.length;
    await page.evaluate(()=>{const button=document.getElementById('detail-download-button');button.removeAttribute('data-app-id');button.removeAttribute('data-file-id');button.dataset.onlyXapk='1';button.dataset.url='fixture-token/pokemon-go-0-435-1.xapk';});
    await resolve();await result().waitFor();assert.equal(await urlField().inputValue(),TARGET);assert.equal(posts.length,beforeLegacy);
    passed.push('Explicit legacy XAPK link needs no API request');
    await page.evaluate(()=>document.getElementById('detail-download-button').dataset.onlyXapk='0');
    await resolve();await checkError('legacy store button');assert.equal(posts.length,beforeLegacy);
    passed.push('Ambiguous legacy XAPK store button is rejected');
    console.log(JSON.stringify({passed,requests:posts.length,downloads:downloads.length,pageErrors:errors},null,2));
    await fs.writeFile(path.join(ARTIFACTS,'report.json'),JSON.stringify({passed,requests:posts.length,downloads:downloads.length,pageErrors:errors},null,2));

  } catch (error) { console.error('Browser fixture errors:', errors); throw error; } finally { await context.close(); await browser.close(); }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
