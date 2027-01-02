#!/usr/bin/env python3
"""Bind an unchanged route certificate to an additive old-name index.

No OSRM recomputation is needed because all original OSM object IDs, address
identity fields, coordinates, certificate rows, provenance and expiry remain
byte-for-byte or structurally identical. Refuse any other source data change.
Rebinding does NOT extend freshness or authorize activation.
"""
import argparse, hashlib, json, re
from pathlib import Path
p=argparse.ArgumentParser();p.add_argument('baseline',type=Path);p.add_argument('candidate',type=Path);a=p.parse_args()
rel=Path('supabase/functions/vacleaner-address-v1')
old=a.baseline/rel;new=a.candidate/rel
sha=lambda b:hashlib.sha256(b).hexdigest()
oldraw=(old/'osm-address-index.json').read_bytes()
newraw=(new/'osm-address-index.json').read_bytes()
oldindex=json.loads(oldraw);newindex=json.loads(newraw)
oldcachebytes=(old/'osm-route-certificates.json').read_bytes();cert=json.loads(oldcachebytes)
pinfile=new/'own-road-provider.ts'
oldpin=(old/'own-road-provider.ts').read_text()
assert f'cacheSha256: "{sha(oldcachebytes)}"' in oldpin
assert cert['manifest']['addressIndexSha256']==sha(oldraw)
assert cert['manifest']['addressResolverSha256']==sha((old/'index.ts').read_bytes())
evidence=newindex.pop('oldStreetAliasEvidence')
assert newindex==oldindex
assert newraw.endswith(b'\n')
assert evidence['pbfSha256']==oldindex['pbfSha256'] and evidence['schema']==1
assert evidence['generatorSha256']==sha((a.candidate/'scripts/generate-osm-street-aliases.py').read_bytes())
assert len(cert['rows'])==len(oldindex['rows'])==cert['manifest']['rowCount']
before=json.dumps(cert['rows'],ensure_ascii=False,separators=(',',':')).encode()
cert['manifest']['addressIndexSha256']=sha(newraw)
cert['manifest']['addressResolverSha256']=sha((new/'index.ts').read_bytes())
payload=json.dumps(cert,ensure_ascii=False,separators=(',',':')).encode()
assert json.dumps(json.loads(payload)['rows'],ensure_ascii=False,separators=(',',':')).encode()==before
(new/'osm-route-certificates.json').write_bytes(payload)
pin=pinfile.read_text()
for k,v in [('addressIndexSha256',sha(newraw)),('addressResolverSha256',cert['manifest']['addressResolverSha256']),('cacheSha256',sha(payload))]:
    pin,n=re.subn(fr'({k}: ")[a-f0-9]{{64}}(")',lambda m:m[1]+v+m[2],pin,count=1)
    assert n==1
pinfile.write_text(pin)
print(json.dumps({'oldCacheSha256':sha(oldcachebytes),'newCacheSha256':sha(payload),'certificateRowsSha256':sha(before),'newAddressIndexSha256':sha(newraw),'newAddressResolverSha256':cert['manifest']['addressResolverSha256'],'expiresAt':cert['manifest']['expiresAt'],'aliases':len(evidence['rows'])},indent=2))
