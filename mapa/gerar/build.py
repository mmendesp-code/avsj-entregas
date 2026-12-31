import pickle,json,collections,re,shapely.wkb as w
from shapely.geometry import box,MultiLineString,Point
from shapely.ops import linemerge,unary_union
B=box(-46.25,-23.97,-43.98,-22.12)
def enc(co):
    o=[];px=py=0
    for x,y in co:
        X,Y=round(x*1e5),round(y*1e5)
        if o and X==px and Y==py: continue
        o+=[X-px,Y-py];px,py=X,Y
    return o
def lines(g):
    if g.is_empty:return []
    return [g] if g.geom_type=='LineString' else [x for x in getattr(g,'geoms',[]) if x.geom_type=='LineString']
v=pickle.load(open('vias.pkl','rb'));K={'motorway':'a','trunk':'a','primary':'b','secondary':'b','tertiary':'c'}
grp=collections.defaultdict(list);refs=collections.defaultdict(list)
for x in v:
    g=w.loads(x['g'])
    if not g.intersects(B):continue
    # a Grande São Paulo só entra com as vias principais
    if x['cls'] in('tertiary','secondary') and g.centroid.x<-46.12:continue
    grp[K[x['cls']]].append(g)
    if K[x['cls']] in 'ab':
        for r in x['routes'] or []:
            m=re.match(r'(BR|SP|RJ|MG)[- ]?(\d{3})$',r.get('ref') or '')
            if m: refs[m[1]+'-'+m[2]].append(g)
out={'fonte':'© OpenStreetMap contributors · Overture Maps 2026-12-16 (ODbL)','vias':{}}
for k,tol in(('a',.00012),('b',.00018),('c',.00025)):
    m=linemerge(MultiLineString([l for g in grp[k] for l in lines(g)])).intersection(B)
    ls=[enc(l.simplify(tol).coords) for l in lines(m) if l.length>(.0015 if k=='c' else .0004)]
    out['vias'][k]=[l for l in ls if len(l)>=4];print(k,len(ls),sum(map(len,ls))//2)
lab=[]
for r,gs in sorted(refs.items(),key=lambda t:(0 if t[0] in('BR-116','BR-101','BR-381','BR-459','BR-354') else 1 if t[0][:2]!='BR' else 2,t[0])):
    pts=[]
    for g in gs:
        p=g.interpolate(.5,normalized=True)
        if B.contains(p) and all(p.distance(q)>.2 for q in pts) and all(p.distance(Point(l[1]/1e5,l[2]/1e5))>.03 for l in lab): pts.append(p);lab.append([r,round(p.x*1e5),round(p.y*1e5)])
out['rodovias']=lab
est={x['nome']:w.loads(x['g']) for x in pickle.load(open('areas.pkl','rb')) if x['cls']=='land'}
terra=unary_union([g.buffer(.0003) for g in est.values()]).intersection(B).simplify(.0004)
ps=[p for p in(terra.geoms if terra.geom_type=='MultiPolygon' else [terra]) if p.area>2e-6]
out['terra']=[enc(p.exterior.coords) for p in ps]
div=[]
n=list(est.values())
for i in range(3):
    for j in range(i): div+=lines(linemerge([l for l in lines(n[i].buffer(.0003).intersection(n[j].boundary))] or [[(0,0),(1,1)]]).intersection(B).simplify(.0008))
out['divisas']=[enc(l.coords) for l in div if l.length>.01]
c=[]
for x in pickle.load(open('cid.pkl','rb')):
    p=w.loads(x['g'])
    if x['subtype']=='locality' and x['cls'] in('city','town') and B.contains(p): c.append([x['nome'],round(p.x*1e5),round(p.y*1e5),x['pop'] or 0])
out['cidades']=sorted(c,key=lambda t:-t[3])
s=json.dumps(out,ensure_ascii=False,separators=(',',':'));open('mapa-base.json','w').write(s)
import gzip;print(len(s),len(gzip.compress(s.encode())),len(ps),len(div),len(lab),[(a[0],a[3]) for a in c])
