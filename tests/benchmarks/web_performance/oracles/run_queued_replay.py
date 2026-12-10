"""Run a sealed hardware replay with separate queue and execution deadlines."""
import argparse
from contextlib import contextmanager
import fcntl
from pathlib import Path
import signal
import subprocess
import sys


@contextmanager
def hardware_replay_slot(lock_path, queue_seconds, replay_seconds):
    if min(queue_seconds, replay_seconds) <= 0:
        raise ValueError('Queue and replay deadlines must be positive')
    if signal.getitimer(signal.ITIMER_REAL) != (0.0, 0.0):
        raise RuntimeError('Cannot arm a replay watchdog while another alarm is active')

    def queue_timeout(_number, _frame):
        raise TimeoutError('Hardware queue deadline exceeded before replay started')

    def replay_timeout(_number, _frame):
        raise TimeoutError('Hardware replay exceeded its execution deadline')

    previous = signal.signal(signal.SIGALRM, queue_timeout)
    try:
        with lock_path.open('a') as lock:
            signal.setitimer(signal.ITIMER_REAL, queue_seconds)
            fcntl.flock(lock, fcntl.LOCK_EX)
            signal.setitimer(signal.ITIMER_REAL, 0)
            signal.signal(signal.SIGALRM, replay_timeout)
            signal.setitimer(signal.ITIMER_REAL, replay_seconds)
            yield
    finally:
        signal.setitimer(signal.ITIMER_REAL, 0)
        signal.signal(signal.SIGALRM, previous)


def main():
    parser = argparse.ArgumentParser(description=__doc__, add_help=False, allow_abbrev=False)
    parser.add_argument('--queue-seconds', type=int, default=3600)
    parser.add_argument('--replay-seconds', type=int, default=180)
    deadlines, remaining = parser.parse_known_args()
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    import run as benchmark

    sys.argv[1:] = remaining
    run_parser, args = benchmark.arguments()
    if not args.headed or args.acquire or args.record_geometry or args.record_colors:
        run_parser.error('Use a headed offline replay and sealed inputs')
    signal.signal(signal.SIGTERM, signal.default_int_handler)
    subprocess.run(['mountpoint', '-q', benchmark.OUTPUT], check=True)
    next(benchmark.OUTPUT.iterdir())
    with hardware_replay_slot(benchmark.OUTPUT / '.web-performance.lock',
                              deadlines.queue_seconds, deadlines.replay_seconds):
        benchmark.run(run_parser, args)


if __name__ == '__main__':
    main()
