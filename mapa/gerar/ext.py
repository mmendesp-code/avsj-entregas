import pyarrow.dataset as ds,pyarrow.compute as pc,s3fs,time,pickle,sys
fs=s3fs.S3FileSystem(anon=True,client_kwargs={'region_name':'us-west-2'},config_kwargs={'max_pool_connections':32})
R="overturemaps-us-west-2/release/2026-12-16.0"
f=pc.field
box=(f('bbox','xmin')<-43.9)&(f('bbox','xmax')>-46.4)&(f('bbox','ymin')<-21.9)&(f('bbox','ymax')>-24.1)
def q(n,p,cols,flt):
    t=time.time();d=ds.dataset(f"{R}/{p}/",filesystem=fs,format='parquet')

    r=d.to_table(columns=cols,filter=box&flt).to_pylist();pickle.dump(r,open(n+'.pkl','wb'));print(n,len(r),round(time.time()-t),flush=True)
nm=f('names','primary')
q('terra','theme=base/type=land',{'subtype':f('subtype'),'cls':f('class'),'nome':nm,'g':f('geometry')},f('subtype')=='land')
q('areas','theme=divisions/type=division_area',{'subtype':f('subtype'),'cls':f('class'),'nome':nm,'region':f('region'),'g':f('geometry')},(f('country')=='BR')&f('subtype').isin(['county','region']))
q('vias','theme=transportation/type=segment',{'cls':f('class'),'nome':nm,'routes':f('routes'),'g':f('geometry')},(f('subtype')=='road')&f('class').isin(['motorway','trunk','primary','secondary','tertiary']))
