from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'scripts'))
from report_web_candidate import EXECUTIONS, SCENARIOS, UX_CASES, flight_results, runtime_id, ux_results


def replay():
    cases = {}
    for name in UX_CASES:
        scenario = name.rsplit('-', 1)[0]
        cases[name] = dict(scenario=scenario, profileRemoved=True, runnerExit=0, networkProfile='fast',
                           harnessPassed=True, gatesPassed=True,
                           gates=[dict(id=str(i), passed=True) for i in range(SCENARIOS[scenario[3:]])])
    return dict(mode='offline', networkProfile='fast', harnessPassed=True, fixtureServerClosed=True,
                prefixClosed=True, localGateway=True, gatewayConcurrency=32, gatewayExit=0, cases=cases,
                gatesPassed=True)


class CandidateChecks(unittest.TestCase):
    def test_identity(self):
        for field in ('protocol', 'workerProtocol'):
            self.assertEqual(runtime_id({'release': {'id': 'r', 'abi': 55, field: 9}}), 'r')
        with self.assertRaises(ValueError):
            runtime_id({'release': {'id': 'r', 'abi': 55, 'protocol': 8}})

    def test_one_failure_cannot_be_hidden_by_a_passing_summary(self):
        report = replay()
        self.assertEqual(ux_results(report, 'fast')['gatesPassed'], 116)
        case = report['cases']['ux-zoom-deep-worker']
        case['gates'][0]['passed'] = False
        with self.assertRaises(ValueError):
            ux_results(report, 'fast')
        report['gatesPassed'] = case['gatesPassed'] = False
        checked = ux_results(report, 'fast')
        self.assertEqual((checked['casesPassed'], checked['gatesPassed']), (7, 115))
        self.assertFalse(checked['passed'])

    def test_incomplete_or_unclosed(self):
        for field, value in [('cases', {}), ('gatewayExit', 1), ('fixtureServerClosed', False)]:
            with self.assertRaises(ValueError):
                ux_results({**replay(), field: value}, 'fast')
        report = replay()
        report['cases']['ux-startup-cold-direct']['gates'].pop()
        with self.assertRaises(ValueError):
            ux_results(report, 'fast')

    def test_flight(self):
        report = dict(hardware=True, rendererTraceRequested=True, acquisition=False, group='J',
                      postFlightLimitMs=1500, atomicLimitMs=2.5, cleanup=True, runnerExitCode=0,
                      processCleanup=dict(browserStopped=True, profileRemoved=True, fixtureServerStopped=True),
                      status='passed', rendererFrameBudgetStatus='passed',
                      cases=[dict(execution=mode, accepted=True, atomic=dict(maximumAtomicMs=2.5),
                                  phases=[dict(name='after-flight', stableFromMs=1500)]) for mode in EXECUTIONS])
        self.assertTrue(flight_results(report)['passed'])
        with self.assertRaisesRegex(ValueError, 'diagnostic'):
            flight_results({**report, 'allocationProfile': True})
        report['cases'][1]['atomic']['lifetimeMaximumAtomicMs'] = 2.6
        self.assertFalse(flight_results(report)['passed'])
        report['cases'].pop()
        with self.assertRaises(ValueError):
            flight_results(report)


if __name__ == '__main__':
    unittest.main()
