import pickle,json,math,networkx as nx,shapely.wkb as w
from shapely.geometry import LineString
V={'motorway':95,'trunk':80,'primary':60,'secondary':50,'tertiary':32}
G=nx.Graph()
km=lambda a,b:math.hypot((a[0]-b[0])*102.6,(a[1]-b[1])*110.8)
for x in pickle.load(open('vias.pkl','rb')):
    g=w.loads(x['g'])
    if g.bounds[0]<-46.15:continue
    c=[(round(p[0],6),round(p[1],6)) for p in g.coords]
    for a,b in zip(c,c[1:]):
        if a!=b:G.add_edge(a,b,t=km(a,b)/V[x['cls']])
G=G.subgraph(max(nx.connected_components(G),key=len));N=list(G)
C={r['nome']:w.loads(r['g']) for r in pickle.load(open('cid.pkl','rb')) if r['subtype']=='locality' and r['cls'] in('city','town')}
def no(n):
    p=C[n];return min(N,key=lambda q:km(q,(p.x,p.y)))
S='São José dos Campos'
R={'Cruzeiro':['Caçapava','Lorena','Cachoeira Paulista','Cruzeiro'],
'Campos do Jordão':['Campos do Jordão','São Bento do Sapucaí'],
'Taubaté / Pinda':['Taubaté','Tremembé','Pindamonhangaba','Roseira'],
'São José':['Jacareí','Santa Branca','Paraibuna','Caçapava']}
out={}
for r,ps in R.items():
    seq=[no(S)]+[no(p) for p in ps]+[no(S)];pts=[];pt=[];T=0 # pt = [x,y,segundos]
    for a,b in zip(seq,seq[1:]):
        path=nx.shortest_path(G,a,b,weight='t');s=[T]
        for u,v in zip(path,path[1:]):s.append(s[-1]+G[u][v]['t']*3600)
        ln=LineString(path).simplify(.0002);keep=set(ln.coords)
        for q,t in zip(path,s):
            if q in keep:pt.append([round(q[0]*1e5),round(q[1]*1e5),round(t)])
        T=s[-1]+600;pt.append([*pt[-1][:2],round(T)]) # 10 min parado em cada cidade
    out[r]=pt;print(r,len(pt),round(T/3600,1),'h')
json.dump(out,open('mapa-simulado.json','w'),separators=(',',':'),ensure_ascii=False)
