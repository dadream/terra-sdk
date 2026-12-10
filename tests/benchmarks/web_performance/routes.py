"""Route identities for desktop Web timing, reference captures and reports."""

PRIMARY_FLIGHT_ROUTE = 'W2G'
ATTAINABLE_BLUE_MARBLE_ROUTE = 'W2GB'
FLIGHT_ROUTES = ('W2', PRIMARY_FLIGHT_ROUTE, ATTAINABLE_BLUE_MARBLE_ROUTE)
ROUTES = {
    'W1': 'beijing-wheel-v1',
    'W1X': 'beijing-native-wheel-v1',
    'W2': 'beijing-paris-return-v1',
    PRIMARY_FLIGHT_ROUTE: 'beijing-guangzhou-return-v1',
    ATTAINABLE_BLUE_MARBLE_ROUTE: 'beijing-guangzhou-blue-marble-return-v1',
    'W3': 'beijing-oblique-reverse-v1',
    'taian': 'taian-rapid-zoom-v1',
}

PRIMARY_ISOLATED_ROUTES = ('W1X', PRIMARY_FLIGHT_ROUTE, 'W3')
ISOLATED_ROUTES = (*PRIMARY_ISOLATED_ROUTES, ATTAINABLE_BLUE_MARBLE_ROUTE)
ISOLATED_SCENARIOS = tuple(
    (route, (group, source))
    for route in PRIMARY_ISOLATED_ROUTES
    for group, source in (('T', 'tianditu-img-c'), ('I', 'tianditu-img-c'), ('I', 'blue-marble'))
) + ((ATTAINABLE_BLUE_MARBLE_ROUTE, ('I', 'blue-marble')),)


def replay_motions(trace, variant):
    motions = trace.get('motions') or [trace['motion']]
    if variant != 'reverse-flight':
        return motions
    target = trace['view']['target']
    home = [target['longitudeDegrees'], target['latitudeDegrees'], target['heightMeters']]
    returning = [motion for motion in motions[1:] if motion['coordinate'] == home]
    if len(returning) != 1:
        raise ValueError('Expected one frozen reference at the start view')
    # The outbound parameters drive the reversal. Its result uses the
    # reference for the endpoint to which the camera actually returns.
    return [{**motions[0], 'name': returning[0]['name']}]
