// Names kept in French because live data and settings depend on them:
//   Grille (Durable Object class), prive / mdp (storage and API), CLE / SEL / MDP_DEFAUT / DATE_MDP (secrets and variables).
import HTML from "./page.html";
import en from "./lang/en.js";
import fr from "./lang/fr.js";
import { DurableObject } from "cloudflare:workers";
const AN=365*864e5,enc=new TextEncoder(),hex=b=>[...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,"0")).join("");
const safeEqual=(a,b)=>{if(typeof a!=="string"||typeof b!=="string"||a.length!==b.length)return false;let d=0;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^b.charCodeAt(i);return d===0};
const isObject=o=>o&&typeof o==="object"&&!Array.isArray(o);
// Applies a checked change to a card; throws if a value is invalid.
function patch(d,q){
  if(!isObject(q))throw 0;
  const text=(v,n)=>{if(typeof v!=="string")throw 0;return v.replace(/\s*\n\s*/g," ").slice(0,n)};
  if(q.title!==undefined)d.title=text(q.title,60);
  if(q.noel!==undefined)d.noel=q.noel===true;
  if(q.order!==undefined){
    const o=q.order;
    if(!Array.isArray(o)||o.length!==25||new Set(o).size!==25||!o.every(x=>Number.isInteger(x)&&x>=0&&x<25))throw 0;
    d.order=[...o];
  }
  for(const [k,v] of Object.entries(q.cells||{})){
    const c=Object.hasOwn(d.cells,k)&&d.cells[k];
    if(!c||!isObject(v))throw 0;
    if(v.t!==undefined)c.t=text(v.t,90);
    if(v.s!==undefined){if(!["","on","no"].includes(v.s))throw 0;c.s=v.s}
    if(v.l!==undefined)c.l=v.l===true;
    if(!c.t.trim())c.s="";
  }
  return d;
}
const blank=()=>({title:"Bingo",noel:false,order:[...Array(25).keys()],cells:Object.fromEntries([...Array(25).keys()].map(i=>["c"+i,{t:"",s:"",l:false}]))});
export class Grille extends DurableObject{
  constructor(ctx,env){
    super(ctx,env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping","pong"));
    ctx.blockConcurrencyWhile(async()=>{const m=await ctx.storage.get(["doc","prive","mdp"]);this.doc=m.get("doc");this.prive=m.get("prive");const s=m.get("mdp"),f=env.MDP_DEFAUT&&JSON.parse(env.MDP_DEFAUT);this.mdp=s&&(!f||s.v>f.v)?s:f||undefined});
  }
  // Private card: its content only lives in storage (Durable Object), never in the code. Blank on first access.
  async openPrivate(){
    if(this.prive)return;
    const d=this.doc||blank();d.noel=true;
    this.doc=d;this.prive=true;await this.ctx.storage.put({doc:d,prive:true});
  }
  passwordOn(){return Date.now()>=Date.parse(this.env.DATE_MDP)}
  async hash(m,sel){
    const k=await crypto.subtle.importKey("raw",enc.encode(m),"PBKDF2",false,["deriveBits"]);
    return hex(await crypto.subtle.deriveBits({name:"PBKDF2",hash:"SHA-256",salt:enc.encode(sel),iterations:100000},k,256));
  }
  async isPassword(m){return !!this.mdp&&typeof m==="string"&&m.length<=100&&safeEqual(await this.hash(m,this.mdp.sel),this.mdp.h)}
  async enter(m){
    await this.openPrivate();
    const hasPassword=!!this.mdp;
    if(!this.passwordOn())return{ok:true,v:0,defini:hasPassword};
    if(!hasPassword)return{besoin:"creer",defini:hasPassword};
    if(!m)return{besoin:"mdp",defini:hasPassword};
    return await this.isPassword(m)?{ok:true,v:this.mdp.v,defini:hasPassword}:{besoin:"faux",defini:hasPassword};
  }
  async setPassword(oldPassword,newPassword){
    await this.openPrivate();
    if(this.mdp&&!await this.isPassword(oldPassword))return{besoin:"faux"};
    if(typeof newPassword!=="string"||newPassword.length<6||newPassword.length>100)return{besoin:"court"};
    const sel=crypto.randomUUID();
    this.mdp={sel,h:await this.hash(newPassword,sel),v:(this.mdp?this.mdp.v:0)+1};
    await this.ctx.storage.put("mdp",this.mdp);
    return{ok:true,v:this.mdp.v};
  }
  async create(q){
    if(this.doc)return false;
    let d;try{d=patch(blank(),{title:q.title,noel:q.noel,order:q.order,cells:q.cells})}catch{return false}
    this.doc=d;await this.ctx.storage.put("doc",d);await this.extend();return true;
  }
  exists(){return !!this.doc}
  async extend(){if(this.prive||Date.now()-(this.extendedAt||0)<864e5)return;this.extendedAt=Date.now();await this.ctx.storage.setAlarm(Date.now()+AN)}
  async alarm(){if(this.prive)return;await this.ctx.storage.deleteAll();this.doc=undefined}
  allowed(v){return !this.prive||!this.passwordOn()||!!this.mdp&&v===this.mdp.v}
  async fetch(req){
    const v=Number(req.headers.get("x-v")||0),[a,b]=Object.values(new WebSocketPair());
    if(this.ctx.getWebSockets().length>=60)return new Response("Full",{status:503});
    if(!this.doc)return new Response("Not found",{status:404});
    this.ctx.acceptWebSocket(b);b.serializeAttachment(v);
    if(!this.allowed(v))b.close(4401,"mdp");else b.send(JSON.stringify({doc:this.doc}));
    return new Response(null,{status:101,webSocket:a});
  }
  async webSocketMessage(ws,raw){
    if(!this.allowed(ws.deserializeAttachment()))return ws.close(4401,"mdp");
    let id=0;
    try{
      if(!this.doc||typeof raw!=="string"||raw.length>20000)throw 0;
      const m=JSON.parse(raw);
      if(!Number.isInteger(m.id)||m.id<1)throw 0;
      id=m.id;
      const d=patch(structuredClone(this.doc),m.q);
      this.doc=d;await this.ctx.storage.put("doc",d);await this.extend();
      const out=JSON.stringify({doc:d});
      for(const s of this.ctx.getWebSockets())try{this.allowed(s.deserializeAttachment())?s.send(out):s.close(4401,"mdp")}catch{}
      ws.send(JSON.stringify({ack:id}));
    }catch{try{ws.send(JSON.stringify({ack:id,bad:true}))}catch{}}
  }
  async webSocketClose(ws){try{ws.close()}catch{}}
}
// Share shareImage, 1200 x 630, drawn as pixels then encoded as PNG.
async function shareImage(){
  const W=1200,H=630,px=new Uint8Array(H*(W+1)),pal=[184,31,45, 255,255,255, 255,200,61, 196,240,211, 18,145,90, 143,20,32, 255,207,211, 211,40,58];
  const box=(x,y,w,h,c)=>{for(let j=y;j<y+h;j++)px.fill(c,j*(W+1)+1+x,j*(W+1)+1+x+w)};
  const drawing=(m,x,y,z,c)=>m.forEach((l,j)=>[...l].forEach((p,i)=>p==="#"&&box(x+i*z,y+j*z,z,z,c)));
  const diamond=["...#...","..###..",".#####.","#######",".#####.","..###..","...#..."];
  for(const y of[0,546]){for(let x=0;x<W;x+=24){box(x,y,12,12,2);box(x,y+72,12,12,2)}for(let x=16;x<W-40;x+=74)drawing(diamond,x,y+20,6,1)}
  const L={B:["####.","#...#","#...#","####.","#...#","#...#","####."],I:["###",".#.",".#.",".#.",".#.",".#.","###"],N:["#...#","##..#","#.#.#","#.#.#","#..##","#...#","#...#"],G:[".####","#....","#....","#.###","#...#","#...#",".####"],O:[".###.","#...#","#...#","#...#","#...#","#...#",".###."]};
  let x=70;for(const l of"BINGO"){drawing(L[l],x,252,18,1);x+=(L[l][0].length+1)*18}
  box(70,400,x-88,10,2);
  const V=["......#",".....##","#...##.","##.##..",".###...","..#...."],X=["#...#",".#.#.","..#..",".#.#.","#...#"];
  box(700,107,420,416,5);
  for(let j=0;j<5;j++)for(let i=0;i<5;i++){
    const a=708+i*82,b=113+j*82,on=i===j||[2,8,15].includes(j*5+i),no=[9,16].includes(j*5+i);
    if(i===j)box(a-3,b-3,82,82,2);
    box(a+2,b+2,72,72,on?3:no?6:1);
    if(on)drawing(V,a+10,b+14,8,4);else if(no)drawing(X,a+18,b+18,8,7);
  }
  const table=[...Array(256)].map((_,n)=>{for(let k=0;k<8;k++)n=n&1?0xedb88320^n>>>1:n>>>1;return n>>>0});
  const chunk=(t,b)=>{const o=new Uint8Array(b.length+12),v=new DataView(o.buffer);v.setUint32(0,b.length);o.set(enc.encode(t),4);o.set(b,8);let c=~0;for(const y of o.subarray(4,8+b.length))c=table[(c^y)&255]^c>>>8;v.setUint32(8+b.length,~c>>>0);return o};
  const z=new Uint8Array(await new Response(new Blob([px]).stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer());
  const h=new Uint8Array(13),v=new DataView(h.buffer);v.setUint32(0,W);v.setUint32(4,H);h.set([8,3,0,0,0],8);
  return new Blob([new Uint8Array([137,80,78,71,13,10,26,10]),chunk("IHDR",h),chunk("PLTE",new Uint8Array(pal)),chunk("IDAT",z),chunk("IEND",new Uint8Array())]);
}
const H={"Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff","Cache-Control":"no-store"},NOINDEX={"X-Robots-Tag":"noindex, nofollow"};
const json=(o,status=200,plus={})=>new Response(JSON.stringify(o),{status,headers:{...H,...NOINDEX,"Content-Type":"application/json",...plus}});
const page=(html,u,status=200,plus={})=>new Response(html,{status,headers:{...H,"Content-Type":"text/html; charset=utf-8","Content-Security-Policy":"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self' wss://"+u.host+"; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",...plus}});
// Fills the page template with the texts of one language. room: id of a shared card, empty for the home page.
const render=(t,room="")=>{
  const v={...t.ui,lang:t.lang,seo:room?t.roomSeo:t.seo,h1:room?"Bingo":t.h1,intro:room?"":t.intro,guide:room?"":t.guide,htmlClass:room?' class="private"':"",
    strings:JSON.stringify(t.strings).replace(/</g,"\\u003c"),frUrl:fr.base+room,enUrl:en.base+room,frOn:t===fr?' aria-current="true"':"",enOn:t===en?' aria-current="true"':""};
  return HTML.replace(/\{\{(\w+)\}\}/g,(_,k)=>v[k]);
};
const sign=async(env,m)=>hex(await crypto.subtle.sign("HMAC",await crypto.subtle.importKey("raw",enc.encode(env.SEL),{name:"HMAC",hash:"SHA-256"},false,["sign"]),enc.encode(m)));
async function cookie(env,u,v){const m=v+"."+(Date.now()+30*864e5);return{"Set-Cookie":"bingo="+m+"."+await sign(env,m)+"; Path=/bingo/ws; Max-Age=2592000; HttpOnly; SameSite=Strict"+(u.protocol==="https:"?"; Secure":"")}}
async function version(env,req){
  const c=(req.headers.get("Cookie")||"").match(/(?:^|; )bingo=(\d+)\.(\d+)\.([0-9a-f]{64})/);
  return c&&Number(c[2])>Date.now()&&safeEqual(c[3],await sign(env,c[1]+"."+c[2]))?Number(c[1]):-1;
}
export default{
  async fetch(req,env){
    const u=new URL(req.url),p=u.pathname,isRead=req.method==="GET"||req.method==="HEAD",room=id=>env.GRILLE.get(env.GRILLE.idFromName(id));
    if((p==="/bingo"||p==="/bingo/en")&&isRead)return new Response(null,{status:301,headers:{Location:p+"/"+u.search}});
    for(const t of[fr,en])if(p===t.base&&isRead)return page(render(t),u,200,{"Cache-Control":"no-cache"});
    if(p==="/bingo/og.png"&&isRead)return new Response(await shareImage(),{headers:{"Content-Type":"image/png","Cache-Control":"public, max-age=604800","X-Content-Type-Options":"nosniff"}});
    const sameOrigin=req.headers.get("Origin")===u.origin,ip=req.headers.get("CF-Connecting-IP")||"local";
    let m=p.match(/^\/bingo\/ws\/(prive|[a-z0-9]{14})$/);
    if(m){
      if(req.headers.get("Upgrade")!=="websocket"||!sameOrigin)return new Response("Forbidden",{status:403,headers:H});
      const h=new Headers(req.headers);h.delete("x-v");
      if(m[1]!=="prive")return room("g:"+m[1]).fetch(new Request(req,{headers:h}));
      const v=await version(env,req);if(v<0)return new Response("Forbidden",{status:403,headers:H});
      h.set("x-v",String(v));return room("noel").fetch(new Request(req,{headers:h}));
    }
    m=p.match(/^\/bingo\/api\/(new|prive|mdp)$/);
    if(m&&req.method==="POST"){
      if(!sameOrigin)return json({},403);
      const text=await req.text();if(text.length>20000)return json({},413);
      let b;try{b=JSON.parse(text);if(!isObject(b))throw 0}catch{return json({},400)}
      if(!(await env.LIMITE.limit({key:(m[1]==="new"?"n:":"p:")+ip})).success)return json({besoin:"stop"},429);
      if(m[1]==="new"){
        const id=[...crypto.getRandomValues(new Uint8Array(14))].map(x=>"abcdefghijkmnpqrstuvwxyz23456789"[x&31]).join("");
        return await room("g:"+id).create(b)?json({id}):json({},400);
      }
      if(!safeEqual(b.cle,env.CLE))return json({besoin:"cle"},401);
      const r=m[1]==="prive"?await room("noel").enter(b.mdp):await room("noel").setPassword(b.ancien,b.nouveau);
      return json(r,200,r.ok?await cookie(env,u,r.v):{});
    }
    m=p.match(/^\/bingo\/(en\/)?([a-z0-9]{14})\/?$/);
    if(m&&isRead&&await room("g:"+m[2]).exists()){const t=m[1]?en:fr;return p.endsWith("/")?new Response(null,{status:301,headers:{Location:t.base+m[2]}}):page(render(t,m[2]),u,200,NOINDEX)}
    return new Response("Not found",{status:404,headers:{...H,...NOINDEX,"Content-Type":"text/plain; charset=utf-8"}});
  }
};