"""Check camera deadlines when a draw and a subsequent camera call share a timestamp."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from analyze import heading_response


def verify():
    phase = 'measure-reverse-0'
    def request(tick, yaw, time, raf, first):
        return dict(phase=phase, tick=tick, yaw=yaw, at=time, frameNumber=raf, firstFrameIndex=first)
    def frame(yaw, time, raf):
        return dict(phase=phase, yaw=yaw, begin=time, end=time, frameNumber=raf)
    calls = [request(0, .1, 10, 1, 1), request(1, .2, 20, 2, 2), request(2, .1, 30, 3, 3)]
    submissions = [frame(.1, 10, 1), frame(.1, 20, 2), frame(.2, 24, 2), frame(.1, 42, 4)]
    def score(calls, submissions):
        return heading_response({'requestedHeadings': calls, 'frames': submissions}, phase, 2)
    good = score(calls, submissions)
    assert good['passed'] and good['callToSubmitMs']['p95'] == 12
    assert not score(calls[1:], submissions)['complete']
    assert not score([], submissions)['passed']
    stale = score(calls, [submissions[0], frame(.2, 20, 2), *submissions[2:]])
    assert not stale['complete'] and stale['submitted'] == 2
    late = score(calls, [*submissions[:3], frame(.1, 42, 5)])
    assert not late['passed'] and late['missedNextFrame'] == 1
    slow = score(calls, [*submissions[:3], frame(.1, 49, 4)])
    assert not slow['passed'] and slow['complete'] and slow['missedNextFrame'] == 0


if __name__ == '__main__':
    verify()
