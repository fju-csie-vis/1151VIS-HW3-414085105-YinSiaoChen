"""
 Extract stable MRT-named Taipei YouBike docks and their inventory reports.
 The script uses the standard library and verifies each original CSV's Git blob
 checksum against the fixed revision before writing the two derived datasets.
"""

#!/usr/bin/env python3


import argparse
import csv
import gzip
import hashlib
import io
import json
import re
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from pathlib import Path
from urllib.request import Request, urlopen


REPOSITORY = 'tses89214/youbike-historical-data'
COMMIT = '9d4d6376204aad2b6e5c77bc10dcfb6d8903d6fb'
FIRST_DAY = date(2025, 3, 3)
LAST_DAY = date(2025, 3, 28)
MRT_NAME = re.compile(r'^YouBike2\.0_捷運(.+?)站(?=$|[（(])')


def fetch(url):
    for attempt in range(4):
        try:
            request = Request(url, headers={'User-Agent': 'YouBike-course-analysis/1.0'})
            with urlopen(request, timeout=90) as response:
                return response.read()
        except OSError:
            if attempt == 3:
                raise
            time.sleep(1 + 2 * attempt)


def read_manifest(folder):
    manifest_file = folder / 'source_manifest.json'
    if manifest_file.exists():
        manifest = json.loads(manifest_file.read_text(encoding='utf-8'))
        if manifest['revision'] != COMMIT or manifest['repository'] != REPOSITORY:
            raise ValueError('Cache references another archive or revision.')
        return manifest

    endpoint = f'https://api.github.com/repos/{REPOSITORY}/git/trees/{COMMIT}?recursive=1'
    tree = json.loads(fetch(endpoint))
    if tree.get('truncated'):
        raise ValueError('Incomplete source tree.')
    day_file = re.compile(r'data/(sites|slots)/\d{4}-\d\d-\d\d\.csv')
    sources = [item for item in tree['tree'] if day_file.fullmatch(item['path'])]
    site_paths = [item['path'] for item in sources if '/sites/' in item['path']]
    baseline = max(path for path in site_paths if Path(path).stem < FIRST_DAY.isoformat())
    files = []
    for item in sources:
        path = item['path']
        day = date.fromisoformat(Path(path).stem)
        in_period = FIRST_DAY <= day <= LAST_DAY
        needed = in_period and ('/sites/' in path or day.weekday() < 5)
        if needed or path == baseline:
            files.append({key: item[key] for key in ('path', 'sha', 'size')})
    manifest = {'repository': REPOSITORY, 'revision': COMMIT, 'files': files}
    manifest_file.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    return manifest


def acquire(folder):
    manifest = read_manifest(folder)
    base = f'https://raw.githubusercontent.com/{REPOSITORY}/{COMMIT}'

    def download(item):
        path = item['path']
        destination = folder / 'raw' / path.removeprefix('data/')
        if destination.exists():
            data = destination.read_bytes()
        else:
            data = fetch(f'{base}/{path}')
        actual = hashlib.sha1(f'blob {len(data)}\0'.encode() + data).hexdigest()
        if actual != item['sha'] or len(data) != item['size']:
            raise ValueError(f'File integrity failure for {path} ({len(data)} bytes).')
        if not destination.exists():
            destination.parent.mkdir(parents=True, exist_ok=True)
            destination.write_bytes(data)
        return destination

    with ThreadPoolExecutor(max_workers=6) as executor:
        return sorted(executor.map(download, manifest['files']))


def station_cohort(paths):
    versions = []
    for path in paths:
        entries = {}
        with path.open(encoding='utf-8-sig', newline='') as source:
            for row in csv.DictReader(source):
                name = row['sna']
                match = MRT_NAME.match(name)
                if match and row['act'] == '1':
                    entries[row['sno']] = (
                        name.removeprefix('YouBike2.0_'), match[1], row['sarea'],
                        row['latitude'], row['longitude'],
                    )
        versions.append(entries)
    return {
        sno: info for sno, info in versions[0].items()
        if all(snapshot.get(sno) == info for snapshot in versions[1:])
    }


def read_inventory(path, stations):
    readings = {}
    with path.open(encoding='utf-8-sig', newline='') as source:
        for row in csv.DictReader(source):
            stamp = row['infoTime']
            sno = row['sno']
            if sno not in stations or stamp[:10] != path.stem:
                continue
            if not '06:00:00' <= stamp[11:19] < '11:00:00':
                continue
            bikes = int(row['available_rent_bikes'])
            capacity = int(row['total'])
            if capacity <= 0 or not 0 <= bikes <= capacity:
                continue
            key = (sno, stamp)
            value = (bikes, capacity)
            if key in readings and readings[key] != value:
                readings[key] = None
            else:
                readings[key] = value
    return readings


def extract(folder, paths):
    stations = station_cohort([path for path in paths if path.parent.name == 'sites'])
    with (folder / 'stations.csv').open('w', encoding='utf-8', newline='') as output:
        writer = csv.writer(output, lineterminator='\n')
        writer.writerow(['sno', 'name', 'mrt', 'district', 'latitude', 'longitude'])
        for sno, info in sorted(stations.items()):
            writer.writerow((sno,) + info)

    conflicts = 0
    written = 0
    inventory_paths = [path for path in paths if path.parent.name == 'slots']
    with (folder / 'observations.csv.gz').open('wb') as compressed:
        with gzip.GzipFile(filename='', fileobj=compressed, mode='wb', mtime=0) as zipped:
            with io.TextIOWrapper(zipped, encoding='utf-8', newline='') as output:
                writer = csv.writer(output, lineterminator='\n')
                writer.writerow(['sno', 'date', 'info_time', 'bikes', 'capacity'])
                for path in inventory_paths:
                    readings = read_inventory(path, stations)
                    for (sno, stamp), value in sorted(readings.items()):
                        if value is None:
                            conflicts += 1
                            continue
                        writer.writerow((sno, stamp[:10], stamp[11:19], *value))
                        written += 1
    groups = {row[1] for row in stations.values()}
    return len(stations), len(groups), written, conflicts


def main():
    """Run with Python 3.9 or newer: python extract_youbike.py --output PATH."""
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--output', type=Path, default=Path('youbike_source'))
    folder = cli.parse_args().output
    folder.mkdir(parents=True, exist_ok=True)
    counts = extract(folder, acquire(folder))
    print('Eligible docks, MRT stations, observations, discarded conflicts:', *counts)


if __name__ == '__main__':
    main()
