use axum::{body::Body,extract::State,http::{HeaderMap,StatusCode,header},response::{IntoResponse,Response},Json};
use serde_json::Value;
use std::{env,path::PathBuf};
use subtle::ConstantTimeEq;
use tokio_util::io::ReaderStream;
use sha2::{Sha256,Digest};
use std::io::Read;
use crate::Shared;

#[derive(Clone)]
pub struct Pack {
    pub code:String,
    pub address:String,
    public_ip:bool,
    manifest:Value,
    zip:PathBuf,
}
impl Pack {
    pub fn load()->Option<Self>{
        let path=env::var("FORGE_SYNC_DIR").ok()?;
        let base=PathBuf::from(path).canonicalize().expect("sync directory");
        let code=env::var("FORGE_INVITE").expect("invite");
        assert!(code.starts_with("FCH-") && code.len()>=28 && code.len()<=100 &&
            code.bytes().all(|b| b.is_ascii_alphanumeric()||b==b'-'),"random invite required");
        let address=env::var("FORGE_GAME_ADDRESS").expect("game address");
        assert!(!address.is_empty() && address.len()<=255 && address.bytes().all(|b|b.is_ascii_alphanumeric()||b".-:[]".contains(&b)),"invalid address");
        let mut manifest:Value=serde_json::from_slice(&std::fs::read(base.join("sync.json")).expect("sync.json")).expect("manifest");
        let zip=base.join("pack.zip").canonicalize().expect("pack.zip");
        assert!(zip.starts_with(&base),"pack outside sync directory");
        let mut file=std::fs::File::open(&zip).expect("pack");
        let size=file.metadata().expect("pack size").len();
        assert!(size>0 && size<=1024*1024*1024 && manifest["bytes"].as_u64()==Some(size),"pack size mismatch");
        let mut h=Sha256::new(); let mut buf=[0u8;65536];
        loop {let n=file.read(&mut buf).expect("read pack");if n==0{break;}h.update(&buf[..n]);}
        assert_eq!(manifest["sha256"].as_str(),Some(format!("{:x}",h.finalize()).as_str()),"pack hash mismatch");
        manifest["address"]=Value::String(address.clone());
        Some(Self{code,address,public_ip:env::var("FORGE_PUBLIC_IP_SYNC").as_deref()==Ok("true"),manifest,zip})
    }
    fn authorized(&self,headers:&HeaderMap)->bool {
        let v=headers.get("x-foldcraft-invite").and_then(|x|x.to_str().ok()).unwrap_or("");
        bool::from(v.as_bytes().ct_eq(self.code.as_bytes())) ||
            (self.public_ip && v.eq_ignore_ascii_case(&self.address))
    }
}
fn get_pack(state:&Shared, headers:&HeaderMap)->Result<Pack,StatusCode>{
    let h=state.lock().map_err(|_|StatusCode::INTERNAL_SERVER_ERROR)?;
    let p=h.sync.as_ref().ok_or(StatusCode::NOT_FOUND)?;
    if !p.authorized(headers){return Err(StatusCode::NOT_FOUND);}
    Ok(p.clone())
}
pub async fn manifest(State(s):State<Shared>,headers:HeaderMap)->Response{
    match get_pack(&s,&headers) {Ok(p)=> ([(header::CACHE_CONTROL,"no-store")],Json(p.manifest)).into_response(),Err(e)=>e.into_response()}
}
pub async fn package(State(s):State<Shared>,headers:HeaderMap)->Response{
    let p=match get_pack(&s,&headers){Ok(p)=>p,Err(e)=>return e.into_response()};
    // The administrator publishes an immutable pack directory; restart to replace it.
    let file=match tokio::fs::File::open(&p.zip).await {Ok(f)=>f,Err(_)=>return StatusCode::SERVICE_UNAVAILABLE.into_response()};
    let size=match file.metadata().await {Ok(m)=>m.len(),Err(_)=>return StatusCode::SERVICE_UNAVAILABLE.into_response()};
    if Some(size)!=p.manifest["bytes"].as_u64(){return StatusCode::CONFLICT.into_response();}
    Response::builder().header(header::CONTENT_TYPE,"application/zip")
        .header(header::CONTENT_LENGTH,size.to_string()).header(header::CACHE_CONTROL,"no-store")
        .body(Body::from_stream(ReaderStream::new(file))).unwrap()
}
#[cfg(test)]
mod tests{
    use super::*;
    fn pack(public_ip:bool)->Pack{Pack{code:"FCH-test-example-very-long-code".into(),address:"example.org:25565".into(),public_ip,manifest:Value::Null,zip:PathBuf::new()}}
    #[test]fn access(){
        let mut h=HeaderMap::new();assert!(!pack(false).authorized(&h));
        h.insert("x-foldcraft-invite","FCH-wrong".parse().unwrap());assert!(!pack(true).authorized(&h));
        h.insert("x-foldcraft-invite","FCH-test-example-very-long-code".parse().unwrap());assert!(pack(false).authorized(&h));
        h.insert("x-foldcraft-invite","example.org:25565".parse().unwrap());assert!(!pack(false).authorized(&h));assert!(pack(true).authorized(&h));
    }
}
