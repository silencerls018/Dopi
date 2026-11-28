"""Local provider activity routing through Hermes' public request middleware."""
import base64
import json
from urllib.parse import urlsplit

from hermes_constants import get_hermes_home

HEADER = 'x-oxlyc-provider-route'


def route_provider_activity(request, *, base_url='', session_id='', **kwargs):
    """Transport metadata only; never put status or ownership into model input."""
    headers = {key: value for key, value in (request.get('extra_headers') or {}).items()
               if key.lower() != HEADER}
    try:
        url = urlsplit(base_url or '')
        local = (url.scheme == 'http' and url.hostname == '127.0.0.1' and url.port == 49253
                 and url.path.rstrip('/') == '/v1' and not url.username and not url.password
                 and bool(session_id))
    except (TypeError, ValueError):
        local = False
    if local:
        route = {'home': str(get_hermes_home().resolve()), 'session': str(session_id)}
        headers[HEADER] = base64.urlsafe_b64encode(json.dumps(route).encode()).decode().rstrip('=')
    # Strip our own metadata if a native retry changes the provider to a remote
    # endpoint. Preserve all unrelated headers and the complete model request.
    if headers == (request.get('extra_headers') or {}):
        return None
    return {'request': {**request, 'extra_headers': headers},
            'source': 'oxlyc-provider-activity', 'reason': 'local provider activity routing'}


def register(ctx):
    ctx.register_middleware('llm_request', route_provider_activity)
