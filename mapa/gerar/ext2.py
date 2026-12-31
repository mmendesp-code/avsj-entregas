exec(open('ext.py').read().split("q('terra'")[0])
q('cid','theme=divisions/type=division',{'subtype':f('subtype'),'cls':f('class'),'nome':nm,'region':f('region'),'pop':f('population'),'g':f('geometry')},(f('country')=='BR')&f('subtype').isin(['locality','county']))
