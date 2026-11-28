"""Actual Hermes stream assembly -> middleware -> native validation/dispatch."""
import json
from types import SimpleNamespace
from check_tool_surface_compat import NativeModelHarness


class BrokenEnvelopeHarness(NativeModelHarness):
    def __init__(self, session='broken-save-envelope'):
        super().__init__(session)
        self.broken_saves = 0

    def respond(self, request, **kwargs):
        response = super().respond(request, **kwargs)
        if self.target[0] not in ('kanban_save_draft', 'kanban_save_prompt_unit'):
            return response
        call = response.choices[0].message.tool_calls[0]
        assert call.function.name == 'tool_call', 'Regression must use native deferred wrapping'
        self.broken_saves += 1
        # Exact two closing-envelope mistakes from the incident, with synthetic
        # creative input. The JSON arguments object itself is already complete.
        raw = call.function.arguments[:-3] + (']}' if self.broken_saves % 2 else '}}}')
        # Alternate incident: shot_ids emitted as a string, or name outside the call object.
        if self.broken_saves % 3 == 0 and self.target[0] == 'kanban_save_prompt_unit':
            try:
                payload = json.loads(call.function.arguments)
                inner = payload['calls'][0]['arguments']
                # A scalar can be recovered only for a one-CUT unit. Dropping
                # later CUT ids from a multi-CUT unit would change the work.
                if isinstance(inner.get('shot_ids'), list) and len(inner['shot_ids']) == 1:
                    inner['shot_ids'] = inner['shot_ids'][0]
                raw = json.dumps({'calls': [{'arguments': inner}]}, ensure_ascii=False)[:-1] + ', \"name\": \"kanban_save_prompt_unit\"}'
            except Exception:
                pass
        from agent.chat_completion_helpers import _StreamingCall
        native = object.__new__(_StreamingCall)
        assembled = native._finish_chat_stream(SimpleNamespace(), 'assistant', [], [],
            {0: {'id': call.id, 'type': 'function', 'function': {'name': 'tool_call', 'arguments': raw}}},
            'tool_calls', 'local-test', None, flush_pending=lambda: None, response_id=response.id)
        # Older Hermes misclassified the malformed envelope as truncation;
        # newer builds preserve tool_calls. Exercise repair through either
        # native path instead of requiring the upstream bug to still exist.
        assert assembled.choices[0].finish_reason in ('length', 'tool_calls')
        return assembled
