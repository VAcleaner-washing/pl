#!/usr/bin/env python3
"""Synthetic offline tests of actual public OSM relation verifier/merge helpers."""
import ast,collections,re,unicodedata
from pathlib import Path
source=ast.parse(Path(__file__).with_name('generate-osm-address-index.py').read_text())
names={'clean','norm','street_identity','strict_relation_identity','relation_house_allowed','address_key','merge_relation_rows'}
nodes=[n for n in source.body if isinstance(n,ast.FunctionDef) and n.name in names or isinstance(n,ast.Assign) and any(isinstance(x,ast.Name) and x.id=='STREET_TYPES' for x in n.targets)]
ns={'collections':collections,'re':re,'unicodedata':unicodedata};exec(compile(ast.Module(body=nodes,type_ignores=[]),'<generator>','exec'),ns)
identity=ns['strict_relation_identity'];house=ns['relation_house_allowed'];merge=ns['merge_relation_rows']
st='вулиця Синтетична';same={'name':st,'highway':'secondary'};link={'name':'','highway':'secondary_link'}
assert identity(st,[same])
assert identity(st,[same,link])
for roads in [[],[link],[{'name':st,'highway':'secondary_link'}],[same,{'name':'','highway':'secondary'}],[same,{'name':'провулок Синтетична','highway':'secondary'}],[same,{'name':'вулиця Інша','highway':'secondary'}],[same,None],[{'name':st,'highway':''}]]:
 assert not identity(st,roads),roads
assert not identity('Синтетична',[same])
assert not identity('вулиця провулок Синтетична',[same])
assert house({1},1,'9001','','','Тестове','',st)
assert house({1},1,'9001-А','Синтетична вул.','Тестове','Тестове','Тестове',st)
for args in [({1,2},1,'9001','','','Тестове','',st),({1},2,'9001','','','Тестове','',st),({1},1,'9001','','','', '',st),({1},1,'0','','','Тестове','',st),({1},1,'9001','провулок Синтетична','','Тестове','',st),({1},1,'9001','','Інше','Тестове','',st),({1},1,'9001','','','Тестове','Інше',st)]:
 assert not house(*args),args
row=['Тестове',st,'9001',49.,34.,'w123']
other=['Тестове',st,'9001',49.1,34.,'w124']
different=['Тестове',st,'9002',49.2,34.,'w125']
d=[];s=collections.Counter();assert merge(d,[],[(row,10),(row,10)],s)=={'w123':10} and d==[row]
d=[];s=collections.Counter();assert merge(d,[],[(row,10),(other,10),(different,11)],s)=={'w125':11} and d==[different] and s['relation_ambiguous']==2
d=[row];s=collections.Counter();assert merge(d,[],[(other,10)],s)=={} and d==[row]
d=[];s=collections.Counter();assert merge(d,[row],[(other,10)],s)=={} and d==[]
print('PASS strict relation street/type, named non-link, unnamed link, locality/house, duplicate/ambiguity and direct precedence')
