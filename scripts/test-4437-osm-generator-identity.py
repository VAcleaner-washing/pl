#!/usr/bin/env python3
"""Synthetic offline regression of actual OSM generator key/merge functions."""
import ast, collections, re, unicodedata
from pathlib import Path

path=Path(__file__).with_name('generate-osm-address-index.py')
source=ast.parse(path.read_text(encoding='utf-8'))
functions={'clean','norm','address_key','merge_secondary'}
nodes=[node for node in source.body if isinstance(node,ast.FunctionDef) and node.name in functions]
assert {node.name for node in nodes}==functions
ns={'re':re,'unicodedata':unicodedata}
exec(compile(ast.Module(body=nodes,type_ignores=[]),str(path),'exec'),ns)
key=ns['address_key']; merge=ns['merge_secondary']

def point(street,house='9123-А',tag='fixture',town='Тестове',lat=49.0):
    return [town,street,house,lat,34.0,tag]

street=point('вулиця Вигадана',tag='primary-street')
lane=point('провулок Вигадана',tag='secondary-lane',lat=49.001)
same_street=point('Вигадана вул.',house='9123A',tag='secondary-same-street',lat=49.002)
same_lane=point('пров. Вигадана',tag='secondary-same-lane',lat=49.003)
unknown=point('Вигадана',tag='secondary-untyped',lat=49.004)
unknown_again=point('Вигадана',tag='secondary-untyped-2',lat=49.005)
assert key(street)!=key(lane)
assert key(street)==key(same_street)
assert key(lane)==key(same_lane)
assert key(unknown) not in {key(street),key(lane)}
assert key(street)!=key(point('вулиця Вигадана',house='9123'))
assert key(street)!=key(point('вулиця Вигадана',town='Інше'))
rows=[street];stats=collections.Counter();merge(rows,[lane,same_street,unknown,unknown_again],stats)
assert rows==[street,lane,unknown,unknown_again],rows
assert stats=={'covered_secondary':1,'new_address_point':3},stats
# Explicit type of the primary is decisive. Secondary same type is dropped;
# secondary typed address is not dropped because its primary twin is untyped.
rows=[street,lane,unknown];stats=collections.Counter();merge(rows,[same_street,same_lane,unknown_again],stats)
assert rows==[street,lane,unknown] and stats=={'covered_secondary':3},(rows,stats)
rows=[unknown];stats=collections.Counter();merge(rows,[street,lane,unknown_again],stats)
assert rows==[unknown,street,lane] and stats=={'covered_secondary':1,'new_address_point':2},(rows,stats)
print('PASS typed street/lane identity, canonical aliases/suffix, house and settlement isolation, untyped ambiguity, primary preservation, secondary point retention')
