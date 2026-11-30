"""Seal a completed acquisition into a read-only replay database and inventory."""
import argparse
import json
from pathlib import Path
import sqlite3
import subprocess
from replay_store import ReplayStore

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source',type=Path)
    parser.add_argument('destination',type=Path)
    args=parser.parse_args()
    mount=Path(__file__).resolve().parents[3]/'viewer_verify_output'
    subprocess.run(['mountpoint','-q',mount],check=True)
    if not all(p.resolve().is_relative_to(mount.resolve()) for p in (args.source,args.destination)):
        parser.error('Both databases must be on verified test storage')
    if not args.source.is_file() or args.destination.exists(): parser.error('Need an existing recording and a new destination')
    # SQLite backup takes a consistent snapshot, including any committed journal pages.
    with sqlite3.connect(args.source.resolve().as_uri()+'?mode=ro',uri=True) as source, sqlite3.connect(args.destination) as dest:
        source.backup(dest)
    source.close();dest.close()
    frozen=ReplayStore(args.destination,False)
    try: inventory=frozen.inventory()
    finally: frozen.close()
    args.destination.with_suffix('.inventory.json').write_text(json.dumps(inventory)+'\n')
    args.destination.chmod(0o444)
    print(inventory['sha256'],len(inventory['rows']))
