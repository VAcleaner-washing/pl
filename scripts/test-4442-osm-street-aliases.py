#!/usr/bin/env python3
"""Synthetic geometry/tag controls for the offline OSM old_name generator."""
import hashlib, json, subprocess, sys, tempfile
from pathlib import Path
from xml.sax.saxutils import quoteattr
ROOT=Path(__file__).resolve().parent
with tempfile.TemporaryDirectory() as d:
    root=Path(d);source=root/'synthetic.osm';base=root/'index.json';out=root/'output.json'
    nodes=[];ways=[];n=0;w=0
    def way(points,tags,closed=False):
        global n,w
        refs=[]
        for x,y in points:
            n+=1;refs.append(n);nodes.append(f'<node id="{n}" lat="{y}" lon="{x}" version="1"/>')
        if closed:refs.append(refs[0])
        w+=1
        attrs=''.join('<tag k='+quoteattr(k)+' v='+quoteattr(v)+'/>' for k,v in tags.items())
        ways.append(f'<way id="{w}" version="1">'+''.join(f'<nd ref="{i}"/>' for i in refs)+attrs+'</way>')
        return w
    # Named, disjoint synthetic polygons inside the service area.
    city='Синтетичне Місто';sub='Синтетичне Село'
    way([(34.50,49.55),(34.54,49.55),(34.54,49.57),(34.50,49.57)],{'place':'city','name':city,'area':'yes'},True)
    way([(34.55,49.55),(34.58,49.55),(34.58,49.57),(34.55,49.57)],{'place':'village','name':sub,'area':'yes'},True)
    rows=[]
    def road(town,street,old,x,y,*,indexed=True,end=None,tag='old_name'):
        tags={'highway':'residential','name':street}
        if old:tags[tag]=old
        ident=way([(x,y),end or (x+.001,y+.001)],tags)
        if indexed:rows.append([town,street,'1',y,x,'n'+str(ident)])
    road(city,'вулиця Нова Перша','Стара Перша вулиця',34.51,49.551)
    road(sub,'вулиця Інша Нова','Стара Перша вулиця',34.56,49.551)
    # An unindexed competing target must still make the old name ambiguous.
    road(city,'вулиця Нова Друга','Стара Друга вулиця',34.51,49.552)
    road(city,'вулиця Конкурентна','Стара Друга вулиця',34.52,49.552,indexed=False)
    # An old name which is also a current road (even unindexed) is not a rename.
    road(city,'вулиця Нова Третя','Стара Третя вулиця',34.51,49.553)
    road(city,'вулиця Стара Третя',None,34.52,49.553,indexed=False)
    # A crossing road cannot establish a name and is a competing alias claim.
    road(city,'вулиця Нова Четверта','Стара Четверта вулиця',34.51,49.554)
    road(city,'вулиця Перетинає Межу','Стара Четверта вулиця',34.53,49.554,indexed=False,end=(34.545,49.556))
    road(city,'вулиця Нова Пята','Старий Пятий провулок',34.51,49.555)
    road(city,'НеТипізована','Стара Шоста вулиця',34.51,49.556)
    road(city,'вулиця НеІндексована','Стара Сьома вулиця',34.51,49.557,indexed=False)
    road(city,'вулиця Нова Восьма','Стара Восьма вулиця',34.51,49.558,tag='old_name:uk')
    source.write_text('<osm version="0.6" generator="synthetic">'+''.join(nodes+ways)+'</osm>')
    base.write_text(json.dumps({'pbfSha256':hashlib.sha256(source.read_bytes()).hexdigest(),'rows':rows,'attribution':'Synthetic test'},ensure_ascii=False))
    subprocess.run([sys.executable,str(ROOT/'generate-osm-street-aliases.py'),str(source),str(base),str(out)],check=True,text=True,capture_output=True)
    result=json.loads(out.read_text());evidence=result.pop('oldStreetAliasEvidence')
    assert result==json.loads(base.read_text())
    actual={(r[0],r[1],r[2]) for r in evidence['rows']}
    expected={(city,'Стара Перша вулиця','вулиця Нова Перша'),(sub,'Стара Перша вулиця','вулиця Інша Нова'),(city,'Стара Восьма вулиця','вулиця Нова Восьма')}
    assert actual==expected,(actual,expected)
    assert all(r[3] and r[4] and r[5] for r in evidence['rows'])
print('PASS synthetic scoped alias, unindexed/current/cross-boundary/type ambiguity and old_name:uk controls')
