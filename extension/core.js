(() => {
  'use strict';
  const path = url => { const u = new URL(url); return u.origin + u.pathname; };
  function tenantOrigin(url) {
    let u;
    try { u = new URL(url); } catch { return null; }
    if (u.protocol !== 'https:' || u.port || u.username || u.password ||
        u.hostname.length > 253 ||
        !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*servehub\.aiconn\.com$/.test(u.hostname)) return null;
    return u.origin;
  }
  function workspace(url) {
    if (!url) return null;
    let address;
    try { address = new URL(url); } catch { return null; }
    if (address.username || address.password) return null;
    // 本地文件使用完整地址核对，避免不同浏览器对 file: 的 origin 处理有差异。
    const file = address.protocol === 'file:';
    if (file || address.href === 'http://127.0.0.1:18769/qiyu-staff-offline.html') {
      if (file && (address.host || address.pathname.startsWith('//') ||
          !address.pathname.endsWith('/qiyu-staff-offline.html') || /[?#]/.test(address.href))) return null;
      return {page:address.href, url:address.href, readOnly:true, offline:true, demo:false};
    }
    if (tenantOrigin(address.href) && /^\/chat\/?$/.test(address.pathname)) {
      if (address.hash) return null;
      return {page:path(url), url:path(url), readOnly:true, demo:false};
    }
    return null;
  }
  globalThis.FSCore = {workspace,tenantOrigin};
})();
