"""
 Recalculate the 07:00–09:00 ranking with three maximum ages for station reports.
"""

#!/usr/bin/env python3


from collections import defaultdict
from prepare_grid import align, calendar, read_source


def compare():
    stations, readings = read_source()
    dates = calendar()
    time_points = list(range(420, 540, 10))
    expected = len(time_points) * len(dates)
    by_mrt = defaultdict(list)
    for station in stations:
        by_mrt[station['mrt'] + '站'].append(station['sno'])

    for max_age in (10, 15, 20):
        results = []
        for name, dock_ids in by_mrt.items():
            valid = empty = 0
            for day in dates:
                dock_values = [align(readings[(dock, day)], time_points, max_age) for dock in dock_ids]
                for point in zip(*dock_values):
                    if None not in point:
                        valid += 1
                        empty += sum(point) == 0
            if valid >= 0.8 * expected:
                results.append((empty / valid, name, empty, valid))
        results.sort(reverse=True)
        leaders = ', '.join(f'{name} {empty}/{valid} ({rate:.3%})' for rate, name, empty, valid in results[:2])
        print(f'{max_age} min | {len(results)} eligible | {leaders}')


if __name__ == '__main__':
    compare()
