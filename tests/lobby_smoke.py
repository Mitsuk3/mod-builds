import base64, json, struct, urllib.request, zlib
BASE='https://mitsuk3-foldcraft-lobby.mitsuk3-starling.workers.dev'
def call(op,body):
    r=urllib.request.Request(BASE+'/v1/lobby/'+op,json.dumps(body).encode(),{'Content-Type':'application/json'})
    with urllib.request.urlopen(r,timeout=20) as f: return json.load(f)
def auth(r):return {k:r[k] for k in ('code','member')}
def chunk(tag,data):return struct.pack('>I',len(data))+tag+data+struct.pack('>I',zlib.crc32(tag+data)&0xffffffff)
png=b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',64,64,8,6,0,0,0))+chunk(b'IDAT',zlib.compress((b'\0'+bytes([80,120,200,255])*64)*64))+chunk(b'IEND',b'')
skin=base64.b64encode(png).decode()
host=None
checks=0
def check(v):
    global checks
    assert v
    checks+=1
try:
    with urllib.request.urlopen(BASE+'/health',timeout=20) as f:check(json.load(f)['service']=='foldcraft-lobby')
    host=call('create',{'name':'CI smoke test','mode':'p2p','nick':'TestHost','skin':skin})
    check(len(host['code'])==5 and host['code'].isdigit())
    guest=call('join',{'code':host['code'],'nick':'TestGuest','skin':skin})
    waiting=call('state',auth(guest))
    check(waiting=={'approved':False,'phase':'pending'})
    state=call('state',auth(host))
    check(len(state['players'])==2 and state['phase']=='lobby')
    state=call('approve',auth(host)|{'id':guest['id'],'allow':True})
    check(all(p['approved'] for p in state['players']))
    g=call('state',auth(guest))
    check(g['approved'] and len(g['players'])==2)
    check(next(p for p in g['players'] if p['owner'])['skin']==skin)
    check(all('key' not in p for p in g['players']))
    g=call('ready',auth(guest)|{'ready':True})
    check(next(p for p in g['players'] if not p['owner'])['ready'])
    state=call('publish',auth(host)|{'target':'test-native-code'})
    check(state['phase']=='world')
    g=call('state',auth(guest))
    check(g['target']=='test-native-code')
    check(call('leave',auth(guest))['ok'])
    check(len(call('state',auth(host))['players'])==1)
finally:
    if host:call('leave',auth(host))
print(f'{checks} live lobby checks passed; temporary P2P room removed.')
