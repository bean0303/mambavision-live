import { Buffer } from "node:buffer";
import { handleData } from "./notes";
import login from "./login";
import sealed from "./sealed";

type Bindings = {DB: D1Database; MV_UNLOCK: string; MV_DECK_KEY: string};
const utf = new TextEncoder();
const ttl = 43200;
const random = (n:number) => Buffer.from(crypto.getRandomValues(new Uint8Array(n))).toString("hex");
const hash = async (s:string) => Buffer.from(await crypto.subtle.digest("SHA-256",utf.encode(s))).toString("hex");
const fail = (status:number) => Response.json({ok:false},{status});
const ok = (cookie:string) => Response.json({ok:true},{headers:{"Set-Cookie":cookie}});

async function validPassword(input:string, expected:string) {
  const [salt,digest] = expected.split(".");
  if(!/^[a-f\d]{64}$/.test(digest) || !salt || !input || input.length>128) return false;
  const secret = await crypto.subtle.importKey("raw",utf.encode(input),"PBKDF2",false,["deriveBits"]);
  const raw = await crypto.subtle.deriveBits({name:"PBKDF2",salt:utf.encode(salt),iterations:100000,hash:"SHA-256"},secret,256);
  const result = Buffer.from(raw).toString("hex");
  let diff=0;
  for(let i=0;i<64;++i) diff |= result.charCodeAt(i)^digest.charCodeAt(i);
  return diff===0;
}

async function slides(secret:string) {
  const bytes = Buffer.from(sealed,"base64");
  const key = await crypto.subtle.importKey("raw",Buffer.from(secret,"base64"),"AES-GCM",false,["decrypt"]);
  const plain = await crypto.subtle.decrypt({name:"AES-GCM",iv:bytes.subarray(0,12)},key,bytes.subarray(12));
  const stream = new Response(plain).body!.pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).text();
}
function html(source:string) {
  const nonce=random(18);
  return new Response(source.replaceAll("__NONCE__",nonce),{headers:{
    "Content-Type":"text/html; charset=utf-8",
    "Content-Security-Policy":"default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; connect-src 'self'; img-src data: blob: 'self'; style-src 'unsafe-inline'; script-src 'nonce-"+nonce+"'"
  }});
}
async function serve(req:Request,env:Bindings) {
  const url = new URL(req.url), path=url.pathname;
  const db=env.DB;
  if(!db || !env.MV_UNLOCK || !env.MV_DECK_KEY) return fail(503);
  const post=req.method==="POST";
  if(!post && req.method!=="GET" && req.method!=="HEAD") return fail(405);
  if(post){
    if(req.headers.get("Origin")!==url.origin || !/^application\/json(?:;|$)/i.test(req.headers.get("Content-Type")||"")) return fail(403);
    const max=path==="/api/login"?1024:65536;
    if(Number(req.headers.get("Content-Length"))>max) return fail(413);
    const reader=req.body?.getReader();
    if(!reader) return fail(400);
    const chunks=[]; let len=0;
    while(true){
      const part=await reader.read();
      if(part.done) break;
      len+=part.value.byteLength;
      if(len>max){void reader.cancel().catch(()=>{});return fail(413)}
      chunks.push(part.value);
    }
    req=new Request(req.url,{method:"POST",headers:{"Content-Type":"application/json","Cookie":req.headers.get("Cookie")||"","CF-Connecting-IP":req.headers.get("CF-Connecting-IP")||""},body:Buffer.concat(chunks)});
  }
  const dev=url.protocol==="http:" && ["localhost","127.0.0.1"].includes(url.hostname);
  const name=dev?"mv_local":"__Host-mv_session";
  const cookie=(s:string,t:number)=>name+"="+s+"; Path=/; HttpOnly; SameSite=Lax; Max-Age="+t+(dev?"":"; Secure");
  const id=(token:string)=>hash(token+"."+env.MV_UNLOCK);
  const now=Date.now();
  if(path==="/api/login" && post){
    const bucket=await hash((req.headers.get("CF-Connecting-IP")||"shared")+"."+env.MV_UNLOCK);
    const throttle=await db.prepare("SELECT tries FROM mv_throttle WHERE bucket=? AND until>?").bind(bucket,now).first<{tries:number}>();
    if(throttle && throttle.tries>=12) return fail(429);
    const data=await req.json<{password?:string}>().catch(()=>null);
    if(typeof data?.password!=="string" || !(await validPassword(data.password,env.MV_UNLOCK))){
      await db.prepare("INSERT INTO mv_throttle (bucket,tries,until) VALUES (?,1,?) ON CONFLICT(bucket) DO UPDATE SET tries=CASE WHEN until<=? THEN 1 ELSE tries+1 END, until=CASE WHEN until<=? THEN excluded.until ELSE until END").bind(bucket,now+300000,now,now).run();
      return fail(401);
    }
    const token=random(32);
    await db.batch([
      db.prepare("DELETE FROM mv_access WHERE expires<=?").bind(now),
      db.prepare("DELETE FROM mv_throttle WHERE bucket=? OR until<=?").bind(bucket,now),
      db.prepare("INSERT INTO mv_access (id,expires) VALUES (?,?)").bind(await id(token),now+ttl*1000)
    ]);
    return ok(cookie(token,ttl));
  }
  const token=req.headers.get("Cookie")?.split(/;\s*/).find(v=>v.startsWith(name+"="))?.slice(name.length+1);
  const sid=token && /^[a-f0-9]{64}$/.test(token)?await id(token):null;
  if(path==="/api/logout" && post){
    if(sid) await db.prepare("DELETE FROM mv_access WHERE id=?").bind(sid).run();
    return ok(cookie("",0));
  }
  const authorized=sid && await db.prepare("SELECT 1 FROM mv_access WHERE id=? AND expires>?").bind(sid,now).first();
  if(path==="/" && !post) return html(authorized?await slides(env.MV_DECK_KEY):login);
  if(!authorized) return fail(401);
  if(path==="/api/check") return Response.json({ok:true});
  return handleData(req,db);
}
export default {
  async fetch(req:Request,env:Bindings) {
    const response=await serve(req,env).catch(()=>fail(503));
    response.headers.set("Cache-Control","private, no-store, max-age=0");
    response.headers.set("Referrer-Policy","same-origin");
    response.headers.set("X-Robots-Tag","noindex, nofollow, noarchive");
    response.headers.set("X-Content-Type-Options","nosniff");
    response.headers.set("X-Frame-Options","DENY");
    return response;
  }
};
