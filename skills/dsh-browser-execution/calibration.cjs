'use strict';
const http = require('node:http');
const { randomBytes } = require('node:crypto');

// The launcher has no target URL, browser credentials, or command endpoints.
function documentFor(targets,index,nonce) {
  const data = JSON.stringify(targets.map(({width,height}) => [width,height]));
  return [
    '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>DevFlow · 视口校准</title>',
    '<style>body{font:16px/1.6 system-ui;background:#f3f7f9;color:#173444;margin:6vw}main{max-width:840px;background:white;padding:24px;border:1px solid #d1e0e6;border-radius:16px}button{background:#067e71;color:white;padding:12px 18px;margin:6px;border:0;border-radius:8px;cursor:pointer;font-size:16px}button:disabled{opacity:.5}output{display:block;overflow-wrap:anywhere}h1{font-size:21px}</style>',
    '<main><h1>DevFlow · 独立验收窗口</h1><output></output><div></div></main>',
    `<script nonce="${nonce}">`,
    `const sizes=${data}, index=${index};`,
    "const statusBox=document.querySelector('output'), label=document.querySelector('h1');",
    "const info=()=>({width:innerWidth,height:innerHeight,outerWidth,outerHeight,dpr:devicePixelRatio,scale:visualViewport?.scale??null});",
    "if(index<0){",
    "  statusBox.textContent='当前入口：'+innerWidth+' × '+innerHeight+'。仅新建校准窗口，原窗口不变。';",
    "  sizes.forEach(([w,h],i)=>{const b=document.createElement('button');b.textContent='新建验收窗口 '+w+' × '+h;",
    "    b.onclick=()=>{ b.disabled=true; const child=window.open(location.pathname+'/'+i,'_blank','popup=yes,resizable=yes,width='+w+',height='+h);",
    "      if(!child){statusBox.textContent='新窗口被阻止，未生效。';return} statusBox.textContent='请在新窗口核实实际视口，不要在入口页验收。'; };",
    "    document.querySelector('div').appendChild(b);});",
    "} else {",
    "  const [w,h]=sizes[index];document.title=label.textContent='DevFlow · 校准 '+w+' × '+h;",
    "  statusBox.textContent='测量中，请等待最终读数…';",
    "  let owned=false; try {owned=top===self && !!opener && opener.location.origin===location.origin && opener.location.pathname+'/'+index===location.pathname;}catch{}",
    "  window.opener=null;",
    "  function show(){const m=info();const ok=owned && m.width===w && m.height===h;statusBox.textContent=(ok?'校准通过':'未达标，不可按目标尺寸验收')+' · 目标 '+w+' × '+h+' · 实际 '+JSON.stringify(m);}",
    "  if(owned) setTimeout(()=>{const m=info();const dx=m.outerWidth-m.width,dy=m.outerHeight-m.height;",
    "    if(dx>=0 && dy>=0 && dx<600 && dy<600 && (m.width!==w || m.height!==h))window.resizeTo(w+dx,h+dy);},350);",
    "  setTimeout(()=>{show();addEventListener('resize',show);},1350);",
    "}",
    "</script></html>"
  ].join('\n');
}
function serve(selection,port=0) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw Error('端口无效');
  const key = '/' + randomBytes(18).toString('hex');
  const server = http.createServer((req,res) => {
    const addr = server.address();
    const index = req.url === key ? -1 : selection.targets.findIndex((_,i) => req.url === key + '/' + i);
    if (!addr || req.headers.host !== '127.0.0.1:' + addr.port || req.method !== 'GET' || (req.url !== key && index < 0)) {
      res.writeHead(404); res.end(); return;
    }
    const nonce = randomBytes(16).toString('hex');
    res.writeHead(200, { 'Content-Type':'text/html; charset=utf-8', 'Cache-Control':'no-store', 'Referrer-Policy':'no-referrer',
      'Content-Security-Policy':`default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'` });
    res.end(documentFor(selection.targets,index,nonce));
  });
  return new Promise((resolve,reject) => {
    server.once('error',reject);
    server.listen(port,'127.0.0.1',() => {
      const ttl = 300;
      const timer = setTimeout(()=>server.close(),ttl*1000); timer.unref();
      server.once('close',()=>clearTimeout(timer));
      const value = { ...selection, launcher:'http://127.0.0.1:'+server.address().port+key, expires_seconds:ttl };
      Object.defineProperty(value,'server',{ value:server });
      resolve(value);
    });
  });
}
module.exports = {serve};
