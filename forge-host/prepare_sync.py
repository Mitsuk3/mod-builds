"""Build an immutable client package from a deliberately approved mods directory.
Usage: python prepare_sync.py --mods /path/to/approved-client-mods --forge 31.2.57 --out /new/directory
No automatic copying of server-only mods, credentials, worlds or configs.
"""
import argparse, hashlib, json, pathlib, re, zipfile, shutil
def digest(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f,'sha256').hexdigest()
def prepare(mods,forge,out):
    if not re.fullmatch(r'31\.\d+\.\d+',forge): raise ValueError('Forge 1.15.2 required')
    if not mods.is_dir(): raise ValueError('missing mods directory')
    files=sorted(p for p in mods.iterdir() if p.suffix.lower()=='.jar')
    if len(files)>500 or any(not p.is_file() or p.is_symlink() or not re.fullmatch(r'[A-Za-z0-9._ +()-]{1,200}',p.name) for p in files):
        raise ValueError('unsupported files')
    if sum(p.stat().st_size for p in files)>900*1024*1024: raise ValueError('pack too large')
    out.mkdir(parents=True,exist_ok=False)
    try:
        manifest={'manifestType':'minecraftModpack','manifestVersion':1,'name':'Fold Craft Host','version':'1.0','author':'Host','minecraft':{'version':'1.15.2','modLoaders':[{'id':'forge-'+forge,'primary':True}]},'files':[],'overrides':'overrides'}
        mods_info=[{'name':p.name,'sha256':digest(p),'bytes':p.stat().st_size} for p in files]
        z=out/'pack.zip'
        with zipfile.ZipFile(z,'w',compression=zipfile.ZIP_STORED) as f:
            f.writestr('manifest.json',json.dumps(manifest))
            for p in files: f.write(p,'overrides/mods/'+p.name)
        with zipfile.ZipFile(z) as f:
            for m in mods_info:
                with f.open('overrides/mods/'+m['name']) as stream:
                    if hashlib.file_digest(stream,'sha256').hexdigest()!=m['sha256']:raise ValueError('mod changed during export')
        (out/'sync.json').write_text(json.dumps({'minecraft':'1.15.2','forge':forge,'mods':mods_info,'bytes':z.stat().st_size,'sha256':digest(z)},indent=2),encoding='utf-8')
    except Exception:
        shutil.rmtree(out)
        raise
if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--mods',type=pathlib.Path,required=True);p.add_argument('--forge',required=True);p.add_argument('--out',type=pathlib.Path,required=True)
    a=p.parse_args();prepare(a.mods,a.forge,a.out)
