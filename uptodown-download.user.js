// ==UserScript==
// @name         Uptodown 原始 APK / XAPK 直链
// @namespace    local.uptodown-download
// @version      1.0.0
// @description  在 Uptodown 下载页完成正常验证，获取当前版本原始 APK / XAPK 的下载直链。
// @match        https://*.uptodown.com/android/download*
// @run-at       document-idle
// @grant        none
// @sandbox      raw
// @noframes
// ==/UserScript==

(() => {
  'use strict';
  if (window.top !== window.self || !/^\/android\/download(?:\/\d+)?\/?$/.test(location.pathname)) return;
  // This script needs page context to use the website's existing Turnstile API.
  // All requests stay on this page's origin; no GM APIs or remote code are used.
  const core = (() => {
    const DOWNLOAD_HOSTS = new Set(["dw.uptodown.com", "download.uptodown.com"]);

    function normalizeDownloadURL(raw) {
      if (typeof raw !== "string" || !raw || raw.length > 16384) {
        throw new Error("下载接口没有返回有效的文件链接。");
      }
      if (/[\s\\\u0000-\u001f\u007f]/.test(raw) || /%(?:00|0a|0d)/i.test(raw)) {
        throw new Error("下载链接包含不允许的字符。");
      }
      let candidate;
      if (/^https:\/\//i.test(raw)) {
        candidate = raw;
      } else if (raw.startsWith("/dwn/")) {
        candidate = "https://dw.uptodown.com" + raw;
      } else {
        if (raw.startsWith("/") || /[:?#]/.test(raw)) {
          throw new Error("下载链接的格式不受支持。");
        }
        candidate = "https://dw.uptodown.com/dwn/" + raw;
      }
      let url;
      try {
        url = new URL(candidate);
      } catch (_) {
        throw new Error("无法识别下载链接。");
      }
      if (url.protocol !== "https:" || !DOWNLOAD_HOSTS.has(url.hostname) ||
          url.username || url.password || url.port || url.hash ||
          !url.pathname.startsWith("/dwn/") || url.pathname.length <= 5) {
        throw new Error("下载链接不是受支持的 Uptodown 文件地址。");
      }
      let decodedPath;
      try { decodedPath = decodeURIComponent(url.pathname); } catch (_) {
        throw new Error("下载链接的编码无效。");
      }
      if (decodedPath.includes("\\") || /[\u0000-\u001f\u007f]/.test(decodedPath) ||
          decodedPath.split("/").some(part => part === "." || part === "..")) {
        throw new Error("下载链接的路径无效。");
      }
      return url.href;
    }

    function readDownloadTarget(doc) {
      const button = doc && doc.querySelector("#detail-download-button");
      if (!button) throw new Error("没有找到当前应用的下载按钮，请打开应用的下载页面。");
      const appId = button.getAttribute("data-app-id");
      const fileId = button.getAttribute("data-file-id");
      if (/^\d{1,20}$/.test(appId || "") && /^\d{1,20}$/.test(fileId || "")) {
        return { appId, fileId, legacyUrl: null };
      }
      const raw = button.getAttribute("data-url");
      const isXapk = button.classList.contains("xapk");
      const explicitlyDirect = button.getAttribute("data-only-xapk") === "1";
      if (raw && (explicitlyDirect || !isXapk)) {
        return { appId: null, fileId: null, legacyUrl: normalizeDownloadURL(raw) };
      }
      if (raw && isXapk) {
        throw new Error("这个旧版按钮可能指向应用商店，无法确认它是当前应用的文件。");
      }
      throw new Error("页面没有提供可识别的应用和文件编号，请刷新页面后重试。");
    }

    return Object.freeze({ normalizeDownloadURL, readDownloadTarget });
  })();

  function createDownloadController(onUpdate) {
    let active = null;

    function emit(id, type, extra = {}) {
      onUpdate({ id, type, ...extra });
    }

    function timer(ctx, fn, delay) {
      const handle = setTimeout(() => { ctx.timers.delete(handle); fn(); }, delay);
      ctx.timers.add(handle);
      return handle;
    }

    function clearTimer(ctx, handle) {
      clearTimeout(handle);
      ctx.timers.delete(handle);
    }

    function finish(ctx, type, extra) {
      if (ctx.done || active !== ctx) return;
      ctx.done = true;
      for (const handle of ctx.timers) clearTimeout(handle);
      ctx.timers.clear();
      ctx.controller.abort();
      if (ctx.widgetId !== null) {
        try { window.turnstile?.remove(ctx.widgetId); } catch (_) { /* already removed */ }
      }
      ctx.challenge.replaceChildren();
      active = null;
      emit(ctx.id, type, extra);
    }

    function delay(ctx, duration) {
      return new Promise((resolve, reject) => {
        if (ctx.controller.signal.aborted) { reject(new Error("已取消。")); return; }
        const abort = () => {
          clearTimer(ctx, handle);
          reject(new Error("已取消。"));
        };
        const handle = timer(ctx, () => {
          ctx.controller.signal.removeEventListener("abort", abort);
          resolve();
        }, duration);
        ctx.controller.signal.addEventListener("abort", abort, { once: true });
      });
    }

    async function waitForTurnstile(ctx) {
      const deadline = Date.now() + 12000;
      while (Date.now() < deadline) {
        const api = window.turnstile;
        if (api && typeof api.render === "function" &&
            typeof api.execute === "function" && typeof api.remove === "function") return api;
        await delay(ctx, 150);
      }
      throw new Error("网页的验证组件未加载，请关闭拦截该组件的设置并刷新页面后重试。");
    }

    function getToken(ctx, api, sitekey) {
      return new Promise((resolve, reject) => {
        let settled = false;
        const abort = () => settle(false, "已取消。");
        function settle(ok, value) {
          if (settled) return;
          settled = true;
          ctx.controller.signal.removeEventListener("abort", abort);
          if (ok) resolve(value); else reject(new Error(value));
        }
        if (ctx.controller.signal.aborted) { settle(false, "已取消。"); return; }
        ctx.controller.signal.addEventListener("abort", abort, { once: true });
        try {
          ctx.challenge.replaceChildren();
          ctx.widgetId = api.render(ctx.challenge, {
            sitekey,
            execution: "execute",
            appearance: "always",
            action: "download",
            language: "auto",
            retry: "never",
            callback: token => {
              if (typeof token !== "string" || !token || token.length > 16384) {
                settle(false, "验证组件没有返回有效结果，请重试。");
              } else settle(true, token);
            },
            "error-callback": code => {
              const suffix = /^\d{1,8}$/.test(String(code)) ? `（${code}）` : "";
              settle(false, `验证失败${suffix}，请刷新页面后重试。`);
              return true;
            },
            "expired-callback": () => settle(false, "验证已过期，请重试。"),
            "timeout-callback": () => settle(false, "验证超时，请重试。"),
            "unsupported-callback": () => settle(false, "当前浏览器不支持网页验证，请使用最新版 Chrome 或 Edge。")
          });
          if (ctx.widgetId === undefined || ctx.widgetId === null) {
            throw new Error("无法创建网页验证组件，请刷新页面后重试。");
          }
          api.execute(ctx.widgetId);
        } catch (error) {
          settle(false, error.message || "无法启动网页验证，请重试。");
        }
      });
    }

    function rejectStoreInstaller(url) {
      const path = decodeURIComponent(new URL(url).pathname);
      if (/\.apk$/i.test(path) && /uptodown[-_]android|com[._-]uptodown|uptodown[-_]app[-_]store/i.test(path)) {
        throw new Error("接口返回的是 Uptodown 应用商店安装包，已停止提取；请刷新页面后重试。");
      }
    }

    async function resolve(ctx) {
      try {
        if (!core) throw new Error("脚本解析组件没有加载，请刷新页面后重试。");
        const target = core.readDownloadTarget(document);
        if (target.legacyUrl) {
          rejectStoreInstaller(target.legacyUrl);
          finish(ctx, "success", { url: target.legacyUrl });
          return;
        }
        emit(ctx.id, "status", { message: "正在加载网站验证，请在下方完成验证。" });
        const api = await waitForTurnstile(ctx);
        const sitekey = document.querySelector("#download-turnstile-widget")?.dataset.sitekey;
        if (typeof sitekey !== "string" || !sitekey.trim() || sitekey.length > 256) {
          throw new Error("页面没有提供下载验证配置，请刷新下载页面后重试。");
        }
        const token = await getToken(ctx, api, sitekey);
        if (ctx.done) return;
        emit(ctx.id, "status", { message: "验证完成，正在获取当前应用的文件链接…" });
        const fetchTimeout = timer(ctx, () => finish(ctx, "error", {
          message: "下载接口响应超时，请重试。"
        }), 20000);
        const response = await fetch(`/ajax/app/${target.appId}/file/${target.fileId}/download-url`, {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest" },
          body: JSON.stringify({ token, onlyXapk: "1" }),
          signal: ctx.controller.signal
        });
        if (!response.ok) throw new Error(`下载接口拒绝了请求（HTTP ${response.status}），请刷新页面后重试。`);
        let payload;
        try { payload = await response.json(); } catch (_) {
          throw new Error("下载接口返回了无法识别的数据，请刷新页面后重试。");
        }
        clearTimer(ctx, fetchTimeout);
        const url = core.normalizeDownloadURL(payload?.data?.downloadURL);
        rejectStoreInstaller(url);
        finish(ctx, "success", { url });
      } catch (error) {
        if (!ctx.done) finish(ctx, "error", { message: error.message || "无法获取下载链接，请重试。" });
      }
    }

    return Object.freeze({
      start(id) {
        if (active) {
          emit(id, "error", { message: "已有一次提取正在进行，请先完成或取消。" });
          return;
        }
        const host = document.getElementById("ud-direct-panel-host");
        const challenge = document.getElementById("ud-direct-challenge");
        if (!host || !challenge) {
          emit(id, "error", { message: "脚本界面尚未准备好，请刷新页面后重试。" });
          return;
        }
        const ctx = {
          id, challenge, controller: new AbortController(),
          timers: new Set(), widgetId: null, done: false
        };
        active = ctx;
        timer(ctx, () => finish(ctx, "error", { message: "验证或提取已超时，请重试。" }), 90000);
        void resolve(ctx);
      },
      cancel(id) {
        if (active?.id === id) finish(active, "error", { message: "已取消。" });
      }
    });
  }

  const HOST_ID = 'ud-direct-panel-host';
  let active = null;
  let watchdog = null;
  let mountedButton = null;
  let panel = null;

  const downloadController = createDownloadController(handleResponse);

  function send(id, action) {
    if (action === 'resolve') downloadController.start(id);
    else if (action === 'cancel') downloadController.cancel(id);
  }

  function mount() {
    const downloadButton = document.querySelector('#detail-download-button');
    if (!downloadButton) return;
    if (document.getElementById(HOST_ID) && mountedButton === downloadButton) return;
    if (active) send(active, 'cancel');
    active = null;
    clearTimeout(watchdog);
    document.getElementById(HOST_ID)?.remove();
    mountedButton = downloadButton;

    const host = document.createElement('div');
    host.id = HOST_ID;
    host.style.cssText = 'all:initial;display:block!important;width:100%;box-sizing:border-box;margin:16px 0;flex-basis:100%;';
    const shadow = host.attachShadow({ mode: 'open' });
    // All markup here is static. Page content and server responses use textContent.
    shadow.innerHTML = `
      <style>
        :host { color-scheme: light; }
        * { box-sizing: border-box; }
        .panel { border: 1px solid #c8e2d7; border-radius: 14px; padding: 18px; background: #f3faf6; color: #173c30; font: 14px/1.6 system-ui, -apple-system, "Segoe UI", sans-serif; text-align: left; }
        .heading { display: flex; align-items: center; gap: 9px; margin-bottom: 5px; }
        .badge { padding: 2px 7px; border-radius: 5px; background: #dceee4; color: #256548; font-size: 10px; font-weight: 700; letter-spacing: .6px; }
        h2 { font-size: 16px; font-weight: 700; margin: 0; }
        p { margin: 0 0 12px; }
        .muted { color: #547267; font-size: 12px; }
        .buttons { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
        button, a.download { font: 600 13px/1.5 system-ui, sans-serif; border-radius: 8px; padding: 10px 14px; cursor: pointer; text-decoration: none; border: 1px solid #bbd7c9; color: #205c43; background: white; }
        button.primary, a.download { background: #18734e; border-color: #18734e; color: white; }
        button:hover, a.download:hover { filter: brightness(.95); }
        button:disabled { opacity: .6; cursor: wait; }
        button:focus-visible, a:focus-visible, textarea:focus-visible { outline: 3px solid #dfb154; outline-offset: 3px; }
        #status { margin: 12px 0 0; overflow-wrap: anywhere; }
        #status[data-error="true"] { color: #a12d2d; }
        #result { margin-top: 14px; }
        label { display: block; margin-bottom: 6px; font-size: 12px; color: #547267; }
        textarea { display: block; resize: vertical; width: 100%; min-height: 72px; max-height: 180px; border: 1px solid #bfd8cc; border-radius: 8px; background: white; color: #214b37; font: 12px/1.5 ui-monospace, monospace; padding: 10px; margin-bottom: 10px; overflow-wrap: anywhere; }
        .note { margin: 10px 0 0; }
        [hidden] { display: none !important; }
        ::slotted(#ud-direct-challenge) { display: block; margin-top: 12px; }
      </style>
      <section class="panel" aria-label="Uptodown 原始文件直链">
        <div class="heading"><span class="badge">DIRECT</span><h2>原始文件直链</h2></div>
        <p class="muted">获取当前版本的 APK / XAPK。网站验证将在这里显示。</p>
        <div class="buttons">
          <button id="resolve" class="primary" type="button">获取原始文件直链</button>
          <button id="cancel" type="button" hidden>取消</button>
        </div>
        <slot name="challenge"></slot>
        <p id="status" role="status" aria-live="polite">点击获取，仅请求当前页面的文件。</p>
        <div id="result" hidden>
          <label for="url">下载直链（可选中后手动复制）</label>
          <textarea id="url" readonly spellcheck="false"></textarea>
          <div class="buttons">
            <a id="download" class="download" rel="nofollow">直接下载文件</a>
            <button id="copy" type="button">复制链接</button>
          </div>
          <p class="muted note">链接可能有时效，失效后重新获取。XAPK 需使用支持分包的安装工具。</p>
        </div>
      </section>`;

    const challenge = document.createElement('div');
    challenge.id = 'ud-direct-challenge';
    challenge.slot = 'challenge';
    challenge.style.cssText = 'all:initial;display:block;max-width:100%;overflow:auto;';
    host.append(challenge);
    const group = document.querySelector('#button-group-download') || downloadButton.parentElement;
    group.insertAdjacentElement('afterend', host);
    const $ = (id) => shadow.getElementById(id);
    panel = { host, $, challenge };

    $('resolve').addEventListener('click', () => {
      if (active) return;
      $('result').hidden = true;
      $('url').value = '';
      $('download').removeAttribute('href');
      active = crypto.randomUUID();
      setBusy(true);
      setStatus('正在准备网站验证…');
      // A fallback timer releases the UI if a request stops responding.
      const requestId = active;
      watchdog = setTimeout(() => {
        if (active !== requestId) return;
        send(requestId, 'cancel');
        finish();
        setStatus('等待超时。请刷新页面后重试，并确认网站验证脚本可以加载。', true);
      }, 125000);
      send(requestId, 'resolve');
    });

    $('cancel').addEventListener('click', () => {
      if (active) send(active, 'cancel');
      finish();
      setStatus('已取消，可以重新获取。');
    });

    $('copy').addEventListener('click', async () => {
      const url = $('url').value;
      if (!url) return;
      try {
        await navigator.clipboard.writeText(url);
        setStatus('链接已复制。');
      } catch {
        $('url').focus();
        $('url').select();
        let copied = false;
        try { copied = document.execCommand('copy'); } catch { /* Manual selection remains. */ }
        setStatus(copied ? '链接已复制。' : '链接已选中，请按 Ctrl+C（Mac 为 ⌘C）复制。');
      }
    });
    $('url').addEventListener('click', () => $('url').select());
  }

  function setStatus(message, error = false) {
    if (!panel) return;
    panel.$('status').textContent = message;
    panel.$('status').dataset.error = String(error);
  }

  function setBusy(busy) {
    if (!panel) return;
    panel.$('resolve').disabled = busy;
    panel.$('resolve').textContent = busy ? '正在获取…' : '获取原始文件直链';
    panel.$('cancel').hidden = !busy;
    panel.host.setAttribute('aria-busy', String(busy));
  }

  function finish() {
    active = null;
    clearTimeout(watchdog);
    setBusy(false);
  }

  function handleResponse(response) {
    if (!response || typeof response !== 'object') return;
    if (!active || response.id !== active || !panel) return;
    if (response.type === 'status') {
      if (typeof response.message === 'string') setStatus(response.message);
    } else if (response.type === 'error') {
      finish();
      setStatus(typeof response.message === 'string' ? response.message : '获取失败，请重试。', true);
    } else if (response.type === 'success') {
      try {
        const url = core.normalizeDownloadURL(response.url);
        panel.$('url').value = url;
        panel.$('download').href = url;
        panel.$('result').hidden = false;
        finish();
        setStatus('已获取原始文件直链。');
      } catch {
        finish();
        setStatus('网站返回了不支持的下载地址，请通过「All variants」选择文件。', true);
      }
    }
  }

  function initialize() {
    if (document.getElementById(HOST_ID)) return;
    let scheduled = false;
    new MutationObserver(() => {
      if (scheduled) return;
      scheduled = true;
      queueMicrotask(() => { scheduled = false; mount(); });
    }).observe(document.body, { childList: true, subtree: true });
    mount();
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initialize, { once: true });
  } else {
    initialize();
  }
})();
