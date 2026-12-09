// Account-free, invitation-only lobby. This service carries no game traffic.
const json=(v,s=200)=>Response.json(v,{status:s,headers:{"Cache-Control":"no-store"}});
const token=()=>Array.from(crypto.getRandomValues(new Uint8Array(24)),b=>b.toString(16).padStart(2,"0")).join("");
const validCode=x=>typeof x==="string"&&/^[0-9]{5}$/.test(x);
const validToken=x=>typeof x==="string"&&/^[0-9a-f]{48}$/.test(x);
function skin(s){
 if(s===""||s==null)return "";
 if(typeof s!=="string"||s.length>24000||!/^[A-Za-z0-9+/]+={0,2}$/.test(s))throw Error("skin");
 const b=atob(s);
 if(b.length<33||b.slice(0,8)!=="\x89PNG\r\n\x1a\n"||b.slice(12,16)!=="IHDR")throw Error("png");
 const n=i=>((b.charCodeAt(i)<<24)>>>0)+(b.charCodeAt(i+1)<<16)+(b.charCodeAt(i+2)<<8)+b.charCodeAt(i+3);
 if(n(16)!==64||![32,64].includes(n(20)))throw Error("dimensions");
 return s;
}
function player(b,owner){
 if(typeof b.nick!=="string"||!/^[A-Za-z0-9_]{1,16}$/.test(b.nick))throw Error("nick");
 return {id:token(),key:token(),nick:b.nick,skin:skin(b.skin),slim:b.slim===true,owner,approved:owner,ready:false,last:Date.now()};
}
const publicPlayer=p=>({id:p.id,nick:p.nick,skin:p.skin,slim:p.slim,owner:p.owner,approved:p.approved,ready:p.ready,online:Date.now()-p.last<90000});
export class LobbyDirectory {
 constructor(ctx){this.ctx=ctx;this.sql=ctx.storage.sql;this.sql.exec("CREATE TABLE IF NOT EXISTS rooms(code TEXT PRIMARY KEY, expires INTEGER, data TEXT)");this.sql.exec("CREATE TABLE IF NOT EXISTS limits(k TEXT PRIMARY KEY, expires INTEGER, count INTEGER)");}
 async fetch(req){
  if(req.method!=="POST")return json({error:"method"},405);
  let b;try{b=await req.json()}catch{return json({error:"json"},400)}
  const now=Date.now(),op=new URL(req.url).pathname.split("/").pop();
  this.sql.exec("DELETE FROM rooms WHERE expires<?",now);this.sql.exec("DELETE FROM limits WHERE expires<?",now);
  if(op==="create"||op==="join"){
   const k=req.headers.get("x-lobby-rate")+"-"+op;
   let v=this.sql.exec("SELECT count,expires FROM limits WHERE k=?",k).toArray()[0];
   if(v&&v.count>=(op==="join"?8:3))return json({error:"rate"},429);
   this.sql.exec("INSERT OR REPLACE INTO limits VALUES(?,?,?)",k,v?.expires||now+60000,(v?.count||0)+1);
  }
  try{
   if(op==="create"){
    if(!["p2p","cloud"].includes(b.mode)||typeof b.name!=="string"||b.name.length<1||b.name.length>48)return json({error:"room"},400);
    if(this.sql.exec("SELECT COUNT(*) AS n FROM rooms").one().n>=200)return json({error:"capacity"},503);
    const p=player(b,true);let code;
    for(let i=0;i<30;i++){const c=String(crypto.getRandomValues(new Uint32Array(1))[0]%100000).padStart(5,"0");if(!this.sql.exec("SELECT code FROM rooms WHERE code=?",c).toArray().length){code=c;break}}
    if(!code)return json({error:"capacity"},503);
    const r={code,name:b.name,mode:b.mode,players:[p],target:"",phase:"lobby"};
    this.save(r,now);return json({code,member:p.key,id:p.id});
   }
   if(!validCode(b.code))return json({error:"code"},400);
   const row=this.sql.exec("SELECT data FROM rooms WHERE code=?",b.code).toArray()[0];
   if(!row)return json({error:"unavailable"},404);
   const r=JSON.parse(row.data);
   if(op==="join"){
    // The code grants only a pending request; never access to player list, skins or game address.
    if(r.players.length>=8||r.players.some(p=>p.nick.toLowerCase()===String(b.nick).toLowerCase()))return json({error:"unavailable"},409);
    const p=player(b,false);r.players.push(p);this.save(r,now);return json({code:r.code,member:p.key,id:p.id});
   }
   if(!validToken(b.member))return json({error:"auth"},401);
   const p=r.players.find(p=>p.key===b.member);if(!p)return json({error:"auth"},401);
   p.last=now;
   r.players=r.players.filter(q=>q.owner||q.id===p.id||now-q.last<300000);
   if(op==="approve"){
    if(!p.owner)return json({error:"auth"},403);
    const q=r.players.find(q=>q.id===b.id&&!q.owner);
    if(!q)return json({error:"player"},404);
    if(b.allow===true)q.approved=true;else r.players=r.players.filter(x=>x.id!==q.id);
   }else if(op==="publish"){
    if(!p.owner)return json({error:"auth"},403);
    if(typeof b.target!=="string"||b.target.length<1||b.target.length>1024||/[\x00-\x20\x7f]/.test(b.target))return json({error:"target"},400);
    r.target=b.target;r.phase="world";
   }else if(op==="ready"){
    if(!p.approved)return json({error:"pending"},403);p.ready=b.ready===true;
   }else if(op==="leave"){
    if(p.owner&&r.mode==="cloud"){p.last=0;this.save(r,now);return json({ok:true});}
    if(p.owner){this.sql.exec("DELETE FROM rooms WHERE code=?",r.code);return json({ok:true});}
    r.players=r.players.filter(q=>q.id!==p.id);this.save(r,now);return json({ok:true});
   }else if(op!=="state")return json({error:"route"},404);
   this.save(r,now);
   if(!p.approved)return json({approved:false,phase:"pending"});
   return json({approved:true,owner:p.owner,code:r.code,name:r.name,mode:r.mode,phase:r.phase,target:r.target,
     players:r.players.filter(q=>q.approved||p.owner).map(publicPlayer)});
  }catch{return json({error:"invalid"},400)}
 }
 save(r,now){this.sql.exec("INSERT OR REPLACE INTO rooms VALUES(?,?,?)",r.code,now+(r.mode==="cloud"?86400000:3600000),JSON.stringify(r));}
}
export default {async fetch(req,env){
 const u=new URL(req.url);
 if(u.pathname==="/health")return json({service:"foldcraft-lobby",protocol:1});
 if(req.method!=="POST"||!/^\/v1\/lobby\/(create|join|state|approve|publish|ready|leave)$/.test(u.pathname))return json({error:"route"},404);
 const length=Number(req.headers.get("content-length")||0);if(length>28000)return json({error:"size"},413);
 const reader=req.body?.getReader();if(!reader)return json({error:"body"},400);
 let size=0,parts=[];while(true){let {done,value}=await reader.read();if(done)break;size+=value.length;if(size>28000){await reader.cancel();return json({error:"size"},413)}parts.push(value)}
 let bytes=new Uint8Array(size),at=0;for(const p of parts){bytes.set(p,at);at+=p.length}
 const ip=req.headers.get("CF-Connecting-IP")||"unknown";
 const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(ip+"|"+Math.floor(Date.now()/86400000)));
 const rate=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");
 return env.LOBBIES.get(env.LOBBIES.idFromName("directory-v1")).fetch(new Request(req.url,{method:"POST",headers:{"content-type":"application/json","x-lobby-rate":rate},body:bytes}));
}};
