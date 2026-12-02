"""
 Build the offline, ten-minute station grid using only standard-library Python.
"""

#!/usr/bin/env python3


import csv
import gzip
import json
from bisect import bisect_right
from collections import defaultdict
from datetime import date, timedelta
from pathlib import Path


PROJECT = Path(__file__).resolve().parents[1]
WEB = PROJECT / 'dist' if (PROJECT / 'dist').is_dir() else PROJECT
SOURCE = Path(__file__).resolve().parent / 'source'
GRID_START = 6 * 60 + 30
GRID_END = 10 * 60 + 30
STEP = 10
MAX_AGE = 15  # Minutes, inclusive; never use a future update.


def calendar():
    first, last = date(2025, 3, 3), date(2025, 3, 28)
    days = [first + timedelta(days=i) for i in range((last - first).days + 1)]
    return [day.isoformat() for day in days if day.weekday() < 5]


def to_seconds(clock):
    h, m, s = map(int, clock.split(':'))
    return h * 3600 + m * 60 + s


def align(updates, grid, max_age=MAX_AGE):
    observations = sorted(updates)
    timestamps = [item[0] for item in observations]
    values = []
    for minute in grid:
        index = bisect_right(timestamps, minute * 60) - 1
        if index >= 0 and minute * 60 - timestamps[index] <= max_age * 60:
            values.append(observations[index][1])
        else:
            values.append(None)
    return values


def read_source():
    with (SOURCE / 'stations.csv').open(encoding='utf-8', newline='') as stream:
        stations = list(csv.DictReader(stream))

    by_dock_day = defaultdict(list)
    with gzip.open(SOURCE / 'observations.csv.gz', 'rt', encoding='utf-8', newline='') as stream:
        for row in csv.DictReader(stream):
            count, capacity = int(row['bikes']), int(row['capacity'])
            if capacity <= 0 or not 0 <= count <= capacity:
                raise ValueError(f'Unexpected availability in station {row["sno"]}')
            by_dock_day[(row['sno'], row['date'])].append((to_seconds(row['info_time']), count))

    return stations, by_dock_day


def prepare():
    dates = calendar()
    grid = list(range(GRID_START, GRID_END + 1, STEP))
    stations, by_dock_day = read_source()
    groups = defaultdict(list)
    for station in stations:
        dock_id = station['sno']
        name = station['name']
        group = station['mrt'] + '站'
        dock = {
            'id': dock_id, 'name': name, 'district': station['district'],
            'values': [align(by_dock_day[(dock_id, day)], grid) for day in dates],
        }
        groups[group].append(dock)
    payload = {
        'dates': dates, 'grid': grid, 'step': STEP, 'maxAge': MAX_AGE,
        'groups': [{'name': name, 'docks': docks} for name, docks in sorted(groups.items())],
    }
    output = WEB / 'data' / 'observations.js'
    output.parent.mkdir(exist_ok=True, parents=True)
    serialized = json.dumps(payload, ensure_ascii=False, separators=(',', ':'))
    output.write_text('globalThis.MORNING_DATA=' + serialized + ';\n', encoding='utf-8')
    print(f'{len(dates)} days, {len(groups)} MRT groups, {len(stations)} docks; {output.stat().st_size:,} bytes')


if __name__ == '__main__':
    prepare()
