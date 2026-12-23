import HTML from "./page.html";
import { DurableObject } from "cloudflare:workers";
const AN=365*864e5,enc=new TextEncoder(),hex=b=>[...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,"0")).join("");
const egal=(a,b)=>{if(typeof a!=="string"||typeof b!=="string"||a.length!==b.length)return false;let d=0;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^b.charCodeAt(i);return d===0};
const objet=o=>o&&typeof o==="object"&&!Array.isArray(o);
// Applique un changement vérifié à une grille ; lève une erreur si une valeur est invalide.
function patch(d,q){
  if(!objet(q))throw 0;
  const txt=(v,n)=>{if(typeof v!=="string")throw 0;return v.replace(/\s*\n\s*/g," ").slice(0,n)};
  if(q.title!==undefined)d.title=txt(q.title,60);
  if(q.noel!==undefined)d.noel=q.noel===true;
  if(q.order!==undefined){
    const o=q.order;
    if(!Array.isArray(o)||o.length!==25||new Set(o).size!==25||!o.every(x=>Number.isInteger(x)&&x>=0&&x<25))throw 0;
    d.order=[...o];
  }
  for(const [k,v] of Object.entries(q.cells||{})){
    const c=Object.hasOwn(d.cells,k)&&d.cells[k];
    if(!c||!objet(v))throw 0;
    if(v.t!==undefined)c.t=txt(v.t,90);
    if(v.s!==undefined){if(!["","on","no"].includes(v.s))throw 0;c.s=v.s}
    if(v.l!==undefined)c.l=v.l===true;
    if(!c.t.trim())c.s="";
  }
  return d;
}
const vide=()=>({title:"Mon bingo",noel:false,order:[...Array(25).keys()],cells:Object.fromEntries([...Array(25).keys()].map(i=>["c"+i,{t:"",s:"",l:false}]))});
export class Grille extends DurableObject{
  constructor(ctx,env){
    super(ctx,env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping","pong"));
    ctx.blockConcurrencyWhile(async()=>{const m=await ctx.storage.get(["doc","prive","mdp"]);this.doc=m.get("doc");this.prive=m.get("prive");const s=m.get("mdp"),f=env.MDP_DEFAUT&&JSON.parse(env.MDP_DEFAUT);this.mdp=s&&(!f||s.v>f.v)?s:f||undefined});
  }
  // Grille privée : son contenu ne vit que dans la base (Durable Object), jamais dans le code. Vide au premier accès.
  async famille(){
    if(this.prive)return;
    const d=this.doc||vide();d.noel=true;
    this.doc=d;this.prive=true;await this.ctx.storage.put({doc:d,prive:true});
  }
  ferme(){return Date.now()>=Date.parse(this.env.DATE_MDP)}
  async hash(m,sel){
    const k=await crypto.subtle.importKey("raw",enc.encode(m),"PBKDF2",false,["deriveBits"]);
    return hex(await crypto.subtle.deriveBits({name:"PBKDF2",hash:"SHA-256",salt:enc.encode(sel),iterations:100000},k,256));
  }
  async juste(m){return !!this.mdp&&typeof m==="string"&&m.length<=100&&egal(await this.hash(m,this.mdp.sel),this.mdp.h)}
  async entrer(m){
    await this.famille();
    const defini=!!this.mdp;
    if(!this.ferme())return{ok:true,v:0,defini};
    if(!defini)return{besoin:"creer",defini};
    if(!m)return{besoin:"mdp",defini};
    return await this.juste(m)?{ok:true,v:this.mdp.v,defini}:{besoin:"faux",defini};
  }
  async definir(ancien,nouveau){
    await this.famille();
    if(this.mdp&&!await this.juste(ancien))return{besoin:"faux"};
    if(typeof nouveau!=="string"||nouveau.length<6||nouveau.length>100)return{besoin:"court"};
    const sel=crypto.randomUUID();
    this.mdp={sel,h:await this.hash(nouveau,sel),v:(this.mdp?this.mdp.v:0)+1};
    await this.ctx.storage.put("mdp",this.mdp);
    return{ok:true,v:this.mdp.v};
  }
  async creer(q){
    if(this.doc)return false;
    let d;try{d=patch(vide(),{title:q.title,noel:q.noel,order:q.order,cells:q.cells})}catch{return false}
    this.doc=d;await this.ctx.storage.put("doc",d);await this.garder();return true;
  }
  existe(){return !!this.doc}
  async garder(){if(this.prive||Date.now()-(this.vu||0)<864e5)return;this.vu=Date.now();await this.ctx.storage.setAlarm(Date.now()+AN)}
  async alarm(){if(this.prive)return;await this.ctx.storage.deleteAll();this.doc=undefined}
  admis(v){return !this.prive||!this.ferme()||!!this.mdp&&v===this.mdp.v}
  async fetch(req){
    const v=Number(req.headers.get("x-v")||0),[a,b]=Object.values(new WebSocketPair());
    if(this.ctx.getWebSockets().length>=60)return new Response("Complet",{status:503});
    if(!this.doc)return new Response("Introuvable",{status:404});
    this.ctx.acceptWebSocket(b);b.serializeAttachment(v);
    if(!this.admis(v))b.close(4401,"mdp");else b.send(JSON.stringify({doc:this.doc}));
    return new Response(null,{status:101,webSocket:a});
  }
  async webSocketMessage(ws,raw){
    if(!this.admis(ws.deserializeAttachment()))return ws.close(4401,"mdp");
    let id=0;
    try{
      if(!this.doc||typeof raw!=="string"||raw.length>20000)throw 0;
      const m=JSON.parse(raw);
      if(!Number.isInteger(m.id)||m.id<1)throw 0;
      id=m.id;
      const d=patch(structuredClone(this.doc),m.q);
      this.doc=d;await this.ctx.storage.put("doc",d);await this.garder();
      const out=JSON.stringify({doc:d});
      for(const s of this.ctx.getWebSockets())try{this.admis(s.deserializeAttachment())?s.send(out):s.close(4401,"mdp")}catch{}
      ws.send(JSON.stringify({ack:id}));
    }catch{try{ws.send(JSON.stringify({ack:id,bad:true}))}catch{}}
  }
  async webSocketClose(ws){try{ws.close()}catch{}}
}
// Image de partage 1200 x 630, dessinée en pixels puis encodée en PNG.
async function image(){
  const W=1200,H=630,px=new Uint8Array(H*(W+1)),pal=[184,31,45, 255,255,255, 255,200,61, 196,240,211, 18,145,90, 143,20,32, 255,207,211, 211,40,58];
  const box=(x,y,w,h,c)=>{for(let j=y;j<y+h;j++)px.fill(c,j*(W+1)+1+x,j*(W+1)+1+x+w)};
  const dessin=(m,x,y,z,c)=>m.forEach((l,j)=>[...l].forEach((p,i)=>p==="#"&&box(x+i*z,y+j*z,z,z,c)));
  const losange=["...#...","..###..",".#####.","#######",".#####.","..###..","...#..."];
  for(const y of[0,546]){for(let x=0;x<W;x+=24){box(x,y,12,12,2);box(x,y+72,12,12,2)}for(let x=16;x<W-40;x+=74)dessin(losange,x,y+20,6,1)}
  const L={B:["####.","#...#","#...#","####.","#...#","#...#","####."],I:["###",".#.",".#.",".#.",".#.",".#.","###"],N:["#...#","##..#","#.#.#","#.#.#","#..##","#...#","#...#"],G:[".####","#....","#....","#.###","#...#","#...#",".####"],O:[".###.","#...#","#...#","#...#","#...#","#...#",".###."]};
  let x=70;for(const l of"BINGO"){dessin(L[l],x,252,18,1);x+=(L[l][0].length+1)*18}
  box(70,400,x-88,10,2);
  const V=["......#",".....##","#...##.","##.##..",".###...","..#...."],X=["#...#",".#.#.","..#..",".#.#.","#...#"];
  box(700,107,420,416,5);
  for(let j=0;j<5;j++)for(let i=0;i<5;i++){
    const a=708+i*82,b=113+j*82,on=i===j||[2,8,15].includes(j*5+i),no=[9,16].includes(j*5+i);
    if(i===j)box(a-3,b-3,82,82,2);
    box(a+2,b+2,72,72,on?3:no?6:1);
    if(on)dessin(V,a+10,b+14,8,4);else if(no)dessin(X,a+18,b+18,8,7);
  }
  const table=[...Array(256)].map((_,n)=>{for(let k=0;k<8;k++)n=n&1?0xedb88320^n>>>1:n>>>1;return n>>>0});
  const bloc=(t,b)=>{const o=new Uint8Array(b.length+12),v=new DataView(o.buffer);v.setUint32(0,b.length);o.set(enc.encode(t),4);o.set(b,8);let c=~0;for(const y of o.subarray(4,8+b.length))c=table[(c^y)&255]^c>>>8;v.setUint32(8+b.length,~c>>>0);return o};
  const z=new Uint8Array(await new Response(new Blob([px]).stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer());
  const h=new Uint8Array(13),v=new DataView(h.buffer);v.setUint32(0,W);v.setUint32(4,H);h.set([8,3,0,0,0],8);
  return new Blob([new Uint8Array([137,80,78,71,13,10,26,10]),bloc("IHDR",h),bloc("PLTE",new Uint8Array(pal)),bloc("IDAT",z),bloc("IEND",new Uint8Array())]);
}
const H={"Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff","Cache-Control":"no-store"},NOINDEX={"X-Robots-Tag":"noindex, nofollow"};
const json=(o,status=200,plus={})=>new Response(JSON.stringify(o),{status,headers:{...H,...NOINDEX,"Content-Type":"application/json",...plus}});
const page=(html,u,status=200,plus={})=>new Response(html,{status,headers:{...H,"Content-Type":"text/html; charset=utf-8","Content-Security-Policy":"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self' wss://"+u.host+"; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",...plus}});
const SALLE='<title>Bingo partagé</title><meta name="robots" content="noindex, nofollow"><meta property="og:title" content="Rejoins la grille de bingo"><meta property="og:description" content="Ouvre le lien pour cocher les cases avec le groupe, en direct."><meta property="og:image" content="https://ledoudi.com/bingo/og.png"><meta name="twitter:card" content="summary_large_image">';
const salleHtml=()=>HTML.replace(/<!--seo-->[\s\S]*?<!--\/seo-->/,SALLE).replace(/<!--pub-->[\s\S]*?<!--\/pub-->/g,"").replace('<html lang="fr">','<html lang="fr" class="prive">').replace("Générateur de bingo personnalisé","Bingo");
const signe=async(env,m)=>hex(await crypto.subtle.sign("HMAC",await crypto.subtle.importKey("raw",enc.encode(env.SEL),{name:"HMAC",hash:"SHA-256"},false,["sign"]),enc.encode(m)));
async function jeton(env,u,v){const m=v+"."+(Date.now()+30*864e5);return{"Set-Cookie":"bingo="+m+"."+await signe(env,m)+"; Path=/bingo/ws; Max-Age=2592000; HttpOnly; SameSite=Strict"+(u.protocol==="https:"?"; Secure":"")}}
async function version(env,req){
  const c=(req.headers.get("Cookie")||"").match(/(?:^|; )bingo=(\d+)\.(\d+)\.([0-9a-f]{64})/);
  return c&&Number(c[2])>Date.now()&&egal(c[3],await signe(env,c[1]+"."+c[2]))?Number(c[1]):-1;
}
export default{
  async fetch(req,env){
    const u=new URL(req.url),p=u.pathname,lire=req.method==="GET"||req.method==="HEAD",salle=id=>env.GRILLE.get(env.GRILLE.idFromName(id));
    if(p==="/bingo"&&lire)return new Response(null,{status:301,headers:{Location:"/bingo/"+u.search}});
    if(p==="/bingo/"&&lire)return page(HTML,u,200,{"Cache-Control":"no-cache"});
    if(p==="/bingo/og.png"&&lire)return new Response(await image(),{headers:{"Content-Type":"image/png","Cache-Control":"public, max-age=604800","X-Content-Type-Options":"nosniff"}});
    const memeSite=req.headers.get("Origin")===u.origin,ip=req.headers.get("CF-Connecting-IP")||"local";
    let m=p.match(/^\/bingo\/ws\/(prive|[a-z0-9]{14})$/);
    if(m){
      if(req.headers.get("Upgrade")!=="websocket"||!memeSite)return new Response("Refusé",{status:403,headers:H});
      const h=new Headers(req.headers);h.delete("x-v");
      if(m[1]!=="prive")return salle("g:"+m[1]).fetch(new Request(req,{headers:h}));
      const v=await version(env,req);if(v<0)return new Response("Refusé",{status:403,headers:H});
      h.set("x-v",String(v));return salle("noel").fetch(new Request(req,{headers:h}));
    }
    m=p.match(/^\/bingo\/api\/(new|prive|mdp)$/);
    if(m&&req.method==="POST"){
      if(!memeSite)return json({},403);
      const txt=await req.text();if(txt.length>20000)return json({},413);
      let b;try{b=JSON.parse(txt);if(!objet(b))throw 0}catch{return json({},400)}
      if(!(await env.LIMITE.limit({key:(m[1]==="new"?"n:":"p:")+ip})).success)return json({besoin:"stop"},429);
      if(m[1]==="new"){
        const id=[...crypto.getRandomValues(new Uint8Array(14))].map(x=>"abcdefghijkmnpqrstuvwxyz23456789"[x&31]).join("");
        return await salle("g:"+id).creer(b)?json({id}):json({},400);
      }
      if(!egal(b.cle,env.CLE))return json({besoin:"cle"},401);
      const r=m[1]==="prive"?await salle("noel").entrer(b.mdp):await salle("noel").definir(b.ancien,b.nouveau);
      return json(r,200,r.ok?await jeton(env,u,r.v):{});
    }
    m=p.match(/^\/bingo\/([a-z0-9]{14})\/?$/);
    if(m&&lire&&await salle("g:"+m[1]).existe())return p.endsWith("/")?new Response(null,{status:301,headers:{Location:"/bingo/"+m[1]}}):page(salleHtml(),u,200,NOINDEX);
    return new Response("Introuvable",{status:404,headers:{...H,...NOINDEX,"Content-Type":"text/plain; charset=utf-8"}});
  }
};