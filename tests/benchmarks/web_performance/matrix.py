"""Qualify a desktop Web release, optionally alternating it with a comparison release."""
import argparse
import hashlib
import itertools
import json
from pathlib import Path
import signal
import subprocess
import sys

from analyze import analyze
from routes import PRIMARY_FLIGHT_ROUTE, ROUTES
from run import OUTPUT, HERE, ROOT, harness_digest
from working_set import release_desktop_budget


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--inputs',required=True,type=Path)
    parser.add_argument('--geometry-root',required=True,type=Path)
    parser.add_argument('--output',required=True,type=Path)
    parser.add_argument('--baseline',required=True,type=Path)
    parser.add_argument('--candidate',type=Path,help='Optional second release for paired trials')
    parser.add_argument('--browser',required=True)
    parser.add_argument('--routes',nargs='+',choices=ROUTES,default=['W1X',PRIMARY_FLIGHT_ROUTE,'W3'])
    parser.add_argument('--groups',nargs='+',choices=['T','I','J'],default=['T','I','J'])
    parser.add_argument('--sources',nargs='+',choices=['blue-marble','tianditu-img-c'],default=['blue-marble','tianditu-img-c'])
    parser.add_argument('--executions',nargs='+',choices=['direct','worker'],default=['direct','worker'])
    parser.add_argument('--caches',nargs='+',choices=['cold','warm'],default=['cold','warm'])
    parser.add_argument('--wheel-default',nargs=2,metavar=('BASELINE','CANDIDATE'),choices=['prevent','allow'],
                        help='Use a full-screen host and these respective wheel policies for W1X')
    args=parser.parse_args()
    if args.wheel_default and not args.candidate: parser.error('Two host policies require two package entries')
    if args.wheel_default and args.routes!=['W1X']:
        parser.error('Explicit wheel policies require the W1X route')
    subprocess.run(['mountpoint','-q',OUTPUT],check=True)
    next(OUTPUT.iterdir())
    if not args.output.resolve().is_relative_to(OUTPUT.resolve()): parser.error('Store the matrix ledger on the test disk')
    args.output.mkdir(parents=True,exist_ok=True)
    inventory=json.loads(args.inputs.with_suffix('.inventory.json').read_text())
    paths={'A':args.baseline.resolve()}
    if args.candidate:
        paths['B']=args.candidate.resolve()
    manifests = {key: json.loads((directory / 'manifest.json').read_text()) for key, directory in paths.items()}
    releases = {key: doc['id'] for key, doc in manifests.items()}
    budgets = {key: release_desktop_budget(directory, manifests[key]) for key, directory in paths.items()}
    harness=harness_digest()
    traces={route:hashlib.sha256((ROOT/'testdata/benchmarks'/(ROUTES[route]+'.json')).read_bytes()).hexdigest()
            for route in args.routes}
    cells=list(itertools.product(args.routes,args.groups,args.sources,args.executions,args.caches))
    spec={'inputs':inventory['sha256'],'packages':releases,'cells':[list(x) for x in cells],
          'warmups':2,'trials':10,'harnessSha256':harness,'browser':args.browser,'display':'headed-gpu-compositing',
          'traceSha256':traces,'desktopBudgetBytes':budgets}
    if args.wheel_default:
        spec['wheelDefault']=dict(zip('AB',args.wheel_default))
    manifest=args.output/'matrix.json'
    if manifest.exists() and json.loads(manifest.read_text())!=spec: parser.error('Ledger belongs to a different matrix')
    manifest.write_text(json.dumps(spec,indent=2)+'\n')
    path=args.output/'runs.jsonl'
    done={tuple(d['key']) for d in (json.loads(s) for s in path.read_text().splitlines()) if d['integrity']} if path.exists() else set()
    for cell in cells:
        route,group,source,execution,cache=cell
        for index in range(-2,10):
            for version in (paths if index%2==0 else reversed(paths)):
                key=(*cell,index,version)
                if key in done: continue
                cmd=[sys.executable,'-B',HERE/'run.py','--inputs',args.inputs,'--release',paths[version],
                     '--browser',args.browser,'--route',route,'--group',group,'--source',source,'--execution',execution,'--cache',cache]
                if args.wheel_default: cmd.extend(['--wheel-default',spec['wheelDefault'][version]])
                cmd.append('--headed')
                if route=='W1X': cmd.append('--native-wheel')
                cmd.extend(['--geometry-dir',args.geometry_root/f'geometry-{route}-{source}'])
                with subprocess.Popen(cmd,stdout=subprocess.PIPE,text=True) as child:
                    try:
                        out=Path(child.stdout.readline().strip())
                        print(key,out,flush=True)
                        child.wait()
                    finally:
                        if child.poll() is None: child.terminate();child.wait()
                result={'key':key,'directory':str(out),'warmup':index<0,'integrity':False}
                if child.returncode==0 and (out/'run.json').is_file():
                    run=analyze(out)
                    result.update(integrity=run['inputs']==inventory['sha256'] and run['release']==releases[version]
                                  and run['harness']==harness and run['hardwareComposited']
                                  and run['traceSha256']==traces[route] and run['desktopBudgetBytes']==budgets[version],
                                  measurement=run)
                with path.open('a') as ledger: ledger.write(json.dumps(result)+'\n')
                if not result['integrity']: raise SystemExit('Trial integrity failure; inspect '+str(out))


if __name__=='__main__':
    signal.signal(signal.SIGTERM,lambda *_: (_ for _ in ()).throw(KeyboardInterrupt()))
    main()
