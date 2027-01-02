#!/usr/bin/env python3
"""Compact official CC Attribution label-only data; no coordinates or election metadata."""
from pathlib import Path
import argparse, datetime as dt, hashlib, json, re, unicodedata
p=argparse.ArgumentParser();p.add_argument("source",type=Path);p.add_argument("out",type=Path)
a=p.parse_args()
raw=a.source.read_bytes();source=json.loads(raw)
assert source["dataset"]=="https://data.gov.ua/dataset/0c2e49b0-5420-4ae0-9c6a-b633108cdfab"
assert len(source["receipts"])==13 and len(source["streets"])==sum(r["geonyms"] for r in source["receipts"])
assert sum(len(x["buildings"]) for x in source["streets"])==sum(r["buildings"] for r in source["receipts"])
prefix=dict(вул="вулиця",пров="провулок",бульв="бульвар",просп="проспект",пл="площа")
full={"вулиця","провулок","бульвар","проспект","площа","майдан","узвіз","шосе","набережна","алея"}
name_rx=re.compile(r"^[\w .’'ʼ`«»\"()-]{2,100}$",re.UNICODE)
def street(x):
 m=re.match(r"^([а-яіїєґ]+)\.\s*(.+)$",x, re.I)
 if m and m[1].lower() in prefix: x=prefix[m[1].lower()]+" "+m[2]
 parts=x.strip().split()
 if len(parts)<2:return None
 if parts[0].lower() in full: kind=parts[0].lower();name=" ".join(parts[1:])
 elif parts[-1].lower() in full: kind=parts[-1].lower();name=" ".join(parts[:-1])
 else:return None
 if not name_rx.fullmatch(name):return None
 # The application cannot safely distinguish "вулиця Київське Шосе"
 # from an address whose actual street type is шосе; keep unsupported labels manual.
 tokens=re.sub(r"[^\w]+"," ",unicodedata.normalize("NFKC",name).casefold()).split()
 if any(t in full|set(prefix)|{"улица","ул","переулок","пер","бул"} for t in tokens):return None
 return kind+" "+name
outrows=[];seen=set()
for r in source["streets"]:
 current=street(r["street_raw"])
 if not current:continue
 assert r["street_id"].isdigit() and r["street_id"] not in seen
 seen.add(r["street_id"])
 # Preserve corpus as distinction; unsupported/ambiguous corpus never becomes plain address.
 houses=[]
 for h in r["buildings"]:
  n,c=h["number"],h["corpus"]
  # Unsupported registration strings retained only when short and address-like, never emitted.
  if not re.fullmatch(r"\d{1,5}(?:[\w]|-[\w]|[/-]\d{1,5}[\w]?)?",n,re.UNICODE):continue
  if len(c)>20 or not re.fullmatch(r"[\w /-]*",c,re.UNICODE):continue
  houses.append([n,c])
 aliases=sorted(set(filter(None,(street(x.strip()) for x in r["old_names_raw"].split(";")))))
 outrows.append([r["settlement"],current,r["street_id"],aliases,houses])
stamp=dt.datetime.fromisoformat(source["fetched_at"])
out={"schema":1,"dataset":source["dataset"],"endpoint":source["source"],"attribution":"Центральна виборча комісія / Державний реєстр виборців · Адресний реєстр (CC Attribution)","sourceSha256":hashlib.sha256(raw).hexdigest(),"fetchedAt":source["fetched_at"],"expiresAt":(stamp+dt.timedelta(days=30)).isoformat(),"scope":"address labels only; no coordinates; no election metadata; no personal records","receipts":source["receipts"],"rows":outrows}
a.out.write_text(json.dumps(out,ensure_ascii=False,separators=(",",":"))+"\n")
print("streets",len(outrows),"house records",sum(len(x[4]) for x in outrows),"sha256",hashlib.sha256(a.out.read_bytes()).hexdigest())
