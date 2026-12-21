// dist/cm/bench.html: time the unpackers on a phone. Each run gets a new
// worker, so it includes compiling the unpacker as a page load does.
const base64 = bytes => Buffer.from(bytes).toString('base64');
export function checksum(bytes) {
  let h = 0;
  for (const b of bytes) h = Math.imul(h ^ b, 16777619) + 1 | 0;
  return h;
}

export function benchPage({variants, parts, current, payload, unpacker}) {
  const data = {
    current, sum: [checksum(parts.js), checksum(parts.wasm)], n: [parts.js.length, parts.wasm.length],
    deflate: base64(payload),
    variants: variants.map(v => ({count: v.count, size: v.size, settings: [v.settings.js, v.settings.wasm], streams: [base64(v.js), base64(v.wasm)]})),
  };
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Unpacker speed test</title>
<meta name="claude:search" content="A phone speed test for a game page's custom unpacker. Press Run to time how long several versions take to unpack, next to the browser's own decompression, and copy the results. Aluminium grey page with one bar per version. Also known as a decompression benchmark.">
<meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500&display=swap">
<style>
:root{color-scheme:light dark;--bg:light-dark(#e9eaec,#141517);--ink:light-dark(#111,#f0f0f0);--soft:light-dark(#55585e,#a5a8ae);--line:light-dark(#c3c5ca,#34363b);--hot:#ff4f00}
:root[data-theme=light]{color-scheme:light}:root[data-theme=dark]{color-scheme:dark}
*{box-sizing:border-box;min-width:0}
body{margin:0;background:var(--bg);color:var(--ink);font:17px/1.5 Geist,system-ui,sans-serif}
main{max-width:900px;margin:auto;padding:clamp(24px,6vw,64px) max(5vw,16px)}
h1{font-size:clamp(32px,7vw,48px);line-height:1.05;font-weight:500;margin:0 0 12px}
p{max-width:62ch;margin:0 0 20px}small,.soft{color:var(--soft);font-size:15px}
button{font:500 17px Geist,system-ui,sans-serif;min-height:48px;padding:0 24px;border-radius:6px;border:1px solid var(--ink);background:var(--ink);color:var(--bg);margin:0 8px 8px 0}
#copy{background:none;color:var(--ink)}button:disabled{opacity:.45}button:focus-visible{outline:3px solid var(--hot);outline-offset:2px}
ul{list-style:none;padding:0;margin:28px 0}li{padding:16px 0;border-top:1px solid var(--line)}
.row{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap}.row b{font-weight:500}.row output{font-size:24px;font-weight:500;line-height:1.2;font-variant-numeric:tabular-nums}
.track{height:10px;margin:10px 0 6px;background:var(--line)}.track i{display:block;height:100%;width:0;background:var(--ink)}li:not(:first-child) .track i{background:var(--hot)}
</style></head><body><main>
<h1>Unpacker speed test</h1>
<p>How long each packer adds to the game's loading time on this device. Press Run and keep the page in front; it takes a few seconds.</p>
<button id="run">Run</button><button id="copy" disabled>Copy results</button>
<div id="status" class="soft" role="status">Not run yet.</div>
<ul id="list"></ul>
<small>Median of five runs, each in a new worker. Every run checks that the unpacked game is exact.</small>
</main><script>{
const D=${JSON.stringify(data)};
const $=i=>document.getElementById(i),bytes=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
const checksum=${checksum.toString()};
const work=${JSON.stringify(`const unpack=${unpacker};const checksum=${checksum.toString()};
onmessage=async({data:d})=>{const t=performance.now();let parts;
if(d.deflate){const r=new Uint8Array(await new Response(new Blob([d.deflate]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());parts=[r.subarray(3,3+d.n[0]),r.subarray(3+d.n[0])]}
else parts=d.streams.map((s,i)=>unpack(s,0,d.n[i],...d.settings[i]));
const ms=performance.now()-t;postMessage({ms,ok:parts.every((p,i)=>checksum(p)==d.sum[i])})}`)};
const rows=[{name:'Browser deflate (now)',size:D.current,job:{deflate:bytes(D.deflate)}},...D.variants.map(v=>({name:'Context mixing, '+v.count+' models',size:v.size,job:{settings:v.settings,streams:v.streams.map(bytes)}}))];
$('list').innerHTML=rows.map((r,i)=>'<li><div class="row"><b>'+r.name+'</b><output id="t'+i+'">–</output></div><div class="track"><i id="b'+i+'"></i></div><span class="soft">Page '+r.size.toLocaleString('en')+' bytes'+(i?', '+(D.current-r.size).toLocaleString('en')+' smaller':'')+'</span></li>').join('');
const url=URL.createObjectURL(new Blob([work],{type:'text/javascript'}));
const once=job=>new Promise((yes,no)=>{const w=new Worker(url);w.onmessage=e=>{w.terminate();yes(e.data)};w.onerror=e=>{w.terminate();no(Error(e.message||'Worker failed'))};w.postMessage({...job,n:D.n,sum:D.sum})});
let text='';
$('run').onclick=async()=>{$('run').disabled=$('copy').disabled=true;const all=rows.map(()=>[]);
try{for(let k=0;k<5;k++)for(let i=0;i<rows.length;i++){$('status').textContent='Run '+(k+1)+' of 5: '+rows[i].name;const r=await once(rows[i].job);if(!r.ok)throw Error(rows[i].name+' unpacked wrong bytes');all[i].push(r.ms)}
const mid=all.map(a=>[...a].sort((x,y)=>x-y)[2]),top=Math.max(...mid);
mid.forEach((m,i)=>{$('t'+i).textContent=Math.round(m)+' ms';$('b'+i).style.width=100*m/top+'%'});
text=rows.map((r,i)=>r.name+': '+Math.round(mid[i])+' ms (runs '+all[i].map(Math.round).join(', ')+'), page '+r.size+' bytes').join('\\n')+'\\n'+navigator.userAgent;
$('status').textContent='Done. All unpacked games are exact.';$('copy').disabled=false}
catch(e){$('status').textContent='Failed: '+e.message}
$('run').disabled=false};
$('copy').onclick=()=>navigator.clipboard.writeText(text).then(()=>$('status').textContent='Results copied.',()=>$('status').textContent=text);
}</script></body></html>
`;
}
