// Separate HTTPS gateway. Java game traffic is not handled by this Worker.
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/health" && request.method === "GET")
      return Response.json({service:"foldcraft-host",protocol:2,configured:!!env.FORGE_ORIGIN});
    const allowed = {"/v1/host/status":"GET","/v1/host/start":"POST","/v1/host/stop":"POST",
      "/v1/sync/manifest":"GET","/v1/sync/package":"GET"};
    if (!Object.hasOwn(allowed,url.pathname)) return Response.json({error:"not_found"},{status:404});
    if (allowed[url.pathname] !== request.method) return Response.json({error:"method_not_allowed"},{status:405});
    const sync=url.pathname.startsWith("/v1/sync/");
    const auth=request.headers.get("Authorization");
    const invite=request.headers.get("X-FoldCraft-Invite");
    if(sync ? (!invite || invite.length>255 || !/^[A-Za-z0-9.:\[\]-]+$/.test(invite)) :
      (!auth || !auth.startsWith("Bearer "))) return Response.json({error:"unauthorized"},{status:401});
    if (!env.FORGE_ORIGIN) return Response.json({error:"origin_not_configured"},{status:503});
    try {
      const origin=new URL(env.FORGE_ORIGIN);
      if(origin.protocol!=="https:"||origin.username||origin.password) throw Error("invalid origin");
      const headers=new Headers();
      if(sync) headers.set("X-FoldCraft-Invite",invite);
      else headers.set("Authorization",auth);
      if(env.CF_ACCESS_CLIENT_ID && env.CF_ACCESS_CLIENT_SECRET){
        headers.set("CF-Access-Client-Id",env.CF_ACCESS_CLIENT_ID);
        headers.set("CF-Access-Client-Secret",env.CF_ACCESS_CLIENT_SECRET);
      }
      const response=await fetch(new URL(url.pathname,origin),{method:request.method,headers,redirect:"manual"});
      if(response.status>=300&&response.status<400) return Response.json({error:"unexpected_redirect"},{status:502});
      const out=new Headers({"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"});
      out.set("Content-Type",response.headers.get("Content-Type")||"application/json");
      if(response.headers.has("Content-Length"))out.set("Content-Length",response.headers.get("Content-Length"));
      return new Response(response.body,{status:response.status,headers:out});
    }catch{return Response.json({error:"origin_unreachable"},{status:502});}
  }
};
