"""Repair only the outer envelope of ONE complete provisional draft save.

Never repair creative JSON, invent values, execute tools, or accept completion.
Hermes still validates/distributes the returned call through its native path.
"""
import copy
import importlib.util
import json
from pathlib import Path
import re

_camera_spec = importlib.util.spec_from_file_location('oxlyc_response_camera', Path(__file__).with_name('crew_camera.py'))
camera = importlib.util.module_from_spec(_camera_spec)
_camera_spec.loader.exec_module(camera)

# Long prompt units exceed the old 26k ceiling; keep a hard bound for safety only.
MAX_SAVE_ENVELOPE = 500_000
SAVE_NAMES = ('kanban_save_draft', 'kanban_save_prompt_unit', 'kanban_save_camera_section')


def field(value, key, default=None):
    return value.get(key, default) if isinstance(value, dict) else getattr(value, key, default)


def put(value, key, item):
    if isinstance(value, dict):
        value[key] = item
    else:
        setattr(value, key, item)


def unique_object(pairs):
    value = {}
    for key, item in pairs:
        if key in value:
            raise ValueError('duplicate JSON key')
        value[key] = item
    return value


def invalid_constant(value):
    raise ValueError('non-JSON constant')


DECODER = json.JSONDecoder(object_pairs_hook=unique_object, parse_constant=invalid_constant)


def strict_loads(raw):
    return DECODER.decode(raw)


def coerce_shot_ids(args):
    """Normalize shot_ids string -> [string]. Never touch prompt/creative fields."""
    if not isinstance(args, dict):
        return args, False
    ids = args.get('shot_ids')
    if isinstance(ids, str) and ids.strip():
        out = dict(args)
        out['shot_ids'] = [ids.strip()]
        return out, True
    return args, False


def infer_save_name(args):
    if not isinstance(args, dict):
        return None
    if isinstance(args.get('variant'), str) and re.fullmatch(r'[1-9]\d*s', args['variant']) and 'shot_ids' in args:
        return 'kanban_save_prompt_unit'
    if isinstance(args.get('changes'), list):
        return 'kanban_save_draft'
    try:
        camera.validate(args)
        return 'kanban_save_camera_section'
    except (ValueError, TypeError, KeyError, AttributeError):
        return None


def known_save(name, args):
    if not isinstance(args, dict) or not isinstance(args.get('draft_version'), str):
        return False
    args, _ = coerce_shot_ids(args)
    if name == 'kanban_save_draft':
        return (set(args) == {'draft_version', 'changes'} and isinstance(args['changes'], list)
                and 1 <= len(args['changes']) <= 32
                and all(isinstance(c, dict) and set(c) == {'path', 'value'} and isinstance(c['path'], str) for c in args['changes']))
    if name == 'kanban_save_camera_section':
        try:
            camera.validate(args)
            return 'board' not in args and 'task_id' not in args
        except (ValueError, TypeError, KeyError):
            return False
    if name != 'kanban_save_prompt_unit':
        return False
    variant = args.get('variant')
    if not isinstance(variant, str) or not re.fullmatch(r'[1-9]\d*s', variant):
        return False
    if args.get('assemble_from_handoffs') is True:
        return (set(args) == {'draft_version', 'variant', 'shot_ids', 'assemble_from_handoffs'}
                and isinstance(args.get('shot_ids'), list) and bool(args['shot_ids'])
                and all(isinstance(s, str) and s.strip() for s in args['shot_ids']))
    strings = {'prompt', 'reuse_prompt_from', 'start_state', 'end_state', 'end_reason', 'grouping_reason', 'extra_unit_reason'}
    return (set(args) <= strings | {'draft_version', 'variant', 'shot_ids'}
            and isinstance(args.get('shot_ids'), list) and bool(args['shot_ids'])
            and all(isinstance(s, str) and s.strip() for s in args['shot_ids'])
            and ('prompt' in args) != ('reuse_prompt_from' in args)
            and all(isinstance(args[k], str) and args[k].strip() for k in strings & args.keys()))


def rewrite_shot_ids_string(args_raw):
    """Replace the first "shot_ids": "<id>" with "shot_ids": ["<id>"]. Prompt bytes stay put."""
    match = re.search(r'("shot_ids"\s*:\s*)"((?:[^"\\]|\\.)*)"', args_raw)
    if not match:
        return None
    return args_raw[:match.start()] + match.group(1) + '["' + match.group(2) + '"]' + args_raw[match.end():]


def build_envelope(name, args_raw):
    return '{"calls":[{"name":' + json.dumps(name, ensure_ascii=False) + ',"arguments":' + args_raw + '}]}'


def _find_name_outside(raw, args_start, args_end):
    """Prefer an explicit save tool name outside the arguments object bytes."""
    for match in re.finditer(r'"name"\s*:\s*"(kanban_save_(?:draft|prompt_unit|camera_section))"', raw):
        if match.start() < args_start or match.start() >= args_end:
            return match.group(1)
    return None


def _arguments_span(raw):
    """Return (args_object, start, end) for the first complete arguments value, else None."""
    marker = re.search(r'"arguments"\s*:\s*', raw)
    if not marker:
        return None
    start = marker.end()
    try:
        args, end = DECODER.raw_decode(raw, start)
    except (ValueError, TypeError, RecursionError):
        return None
    if not isinstance(args, dict):
        return None
    return args, start, end


def _finalize_args_bytes(args, args_raw):
    coerced_args, coerced = coerce_shot_ids(args)
    if not coerced:
        return coerced_args, args_raw
    rewritten = rewrite_shot_ids_string(args_raw)
    if rewritten is None:
        return None, None
    return coerced_args, rewritten


def repair_save_envelope(raw):
    """Consume a complete arguments object before touching outer closers.

    Also recovers: missing/out-of-object name, shot_ids string->array, and
    envelopes longer than the old 26k limit. Creative prompt bytes stay intact.
    """
    if not isinstance(raw, str) or not raw.strip() or len(raw) > MAX_SAVE_ENVELOPE:
        return None

    # Path A: classic member parse inside {"calls":[{ ... }]} with broken closers.
    opening = re.match(r'\s*\{\s*"calls"\s*:\s*\[\s*\{\s*', raw)
    if opening:
        pos, members = opening.end(), {}
        try:
            got_both = True
            for index in range(2):
                key, pos = DECODER.raw_decode(raw, pos)
                if key not in ('name', 'arguments') or key in members:
                    got_both = False
                    break
                colon = re.match(r'\s*:\s*', raw[pos:])
                if not colon:
                    got_both = False
                    break
                pos += colon.end()
                value_start = pos
                members[key], pos = DECODER.raw_decode(raw, pos)
                if key == 'arguments':
                    members['_arguments_raw'] = raw[value_start:pos]
                if index == 0:
                    comma = re.match(r'\s*,\s*', raw[pos:])
                    if not comma:
                        got_both = False
                        break
                    pos += comma.end()
            if got_both:
                name = members.get('name')
                args = members.get('arguments')
                args_raw = members.get('_arguments_raw')
                if isinstance(name, str) and isinstance(args, dict) and isinstance(args_raw, str):
                    original_args_raw = args_raw
                    args, args_raw = _finalize_args_bytes(args, args_raw)
                    if args is not None and known_save(name, args) and re.fullmatch(r'[\s}\]]{1,32}', raw[pos:]):
                        if args_raw == original_args_raw:
                            corrected = raw[:pos] + '}]}'
                            assert strict_loads(corrected)['calls'][0]['name'] == name
                            assert known_save(name, strict_loads(corrected)['calls'][0]['arguments'])
                        else:
                            corrected = build_envelope(name, args_raw)
                            assert known_save(name, strict_loads(corrected)['calls'][0]['arguments'])
                        return corrected if corrected != raw else None
        except (ValueError, TypeError, RecursionError, AssertionError):
            pass

    # Path B: complete arguments object exists; name missing, after the call, or closers junk.
    span = _arguments_span(raw)
    if span is None:
        return None
    args, args_start, args_end = span
    args_raw = raw[args_start:args_end]
    args, args_raw = _finalize_args_bytes(args, args_raw)
    if args is None:
        return None
    # An explicit non-save tool name must never be rewritten into a save.
    explicit_name = None
    for match in re.finditer(r'"name"\s*:\s*"([^"]+)"', raw):
        if match.start() < args_start or match.start() >= args_end:
            explicit_name = match.group(1)
            break
    if explicit_name is not None and explicit_name not in SAVE_NAMES:
        return None
    name = explicit_name if explicit_name in SAVE_NAMES else infer_save_name(args)
    if not known_save(name, args):
        return None
    # After the complete arguments object, only closers / optional trailing name remain.
    remainder = raw[args_end:]
    remainder = re.sub(
        r'^\s*\}(?:\s*\])?\s*,\s*"name"\s*:\s*"(?:kanban_save_(?:draft|prompt_unit|camera_section))"\s*',
        '', remainder, count=1)
    if not re.fullmatch(r'[\s}\]]{0,32}', remainder or ''):
        return None
    corrected = build_envelope(name, args_raw)
    try:
        loaded = strict_loads(corrected)
        assert loaded['calls'][0]['name'] == name
        assert known_save(name, loaded['calls'][0]['arguments'])
    except (ValueError, TypeError, AssertionError, KeyError, IndexError):
        return None
    return corrected if corrected != raw else None


def normalize(response, allow_save_repair=False):
    """Chat shape only; unknown transports/streams pass through untouched.
    Diagnostics contain control metadata only, never argument/creative text.
    """
    choices = field(response, 'choices')
    if not isinstance(choices, (list, tuple)) or len(choices) != 1:
        return response, {}
    choice = choices[0]
    calls = field(field(choice, 'message'), 'tool_calls')
    if not isinstance(calls, (list, tuple)) or not calls:
        return response, {}
    invalid, errors = [], []
    for index, call in enumerate(calls):
        raw = field(field(call, 'function'), 'arguments')
        if not isinstance(raw, str):
            continue  # Not a known JSON-string tool transport.
        try:
            strict_loads(raw)
        except (ValueError, TypeError, RecursionError) as exc:
            invalid.append((index, raw))
            errors.append({'argument_chars': len(raw), 'error_type': type(exc).__name__,
                           'error_position': exc.pos if isinstance(exc, json.JSONDecodeError) else None})
    diagnostic = {}
    if invalid:
        diagnostic = {'tool_arguments_status': 'invalid_or_incomplete', 'invalid_tool_count': len(invalid), 'parse_errors': errors[:3]}
    if not (allow_save_repair and len(calls) == 1 and field(choice, 'finish_reason') in ('length', 'tool_calls', 'stop')
            and field(field(calls[0], 'function'), 'name') == 'tool_call'
            and not field(response, '_partial_stream_stub') and not field(response, '_overflow_terminal')):
        return response, diagnostic
    raw = field(field(calls[0], 'function'), 'arguments')
    if not isinstance(raw, str):
        return response, diagnostic
    # Invalid JSON: repair envelope. Valid JSON: still soft-fix shot_ids / missing name.
    fixed = repair_save_envelope(raw)
    if fixed is None:
        return response, diagnostic
    normalized = copy.deepcopy(response)
    new_choice = field(normalized, 'choices')[0]
    function = field(field(field(new_choice, 'message'), 'tool_calls')[0], 'function')
    put(function, 'arguments', fixed)
    put(new_choice, 'finish_reason', 'tool_calls')
    return normalized, {'tool_arguments_status': 'save_envelope_repaired', 'invalid_tool_count': 0}


def install_hermes_empty_wipe_guard():
    """Prefer oxlyc envelope repair before Hermes replaces unrepairable args with {}.

    Lives in the plugin so Hermes upgrades keep working; no Hermes source edit.
    """
    try:
        from agent import message_sanitization as ms
    except Exception:
        return False
    current = getattr(ms, '_repair_tool_call_arguments', None)
    if current is None or getattr(current, '_oxlyc_save_guard', False):
        return bool(current and getattr(current, '_oxlyc_save_guard', False))
    original = current

    def guarded(raw_args, tool_name='?'):
        if isinstance(raw_args, str) and '"calls"' in raw_args:
            fixed = repair_save_envelope(raw_args)
            if fixed is not None:
                return fixed
        result = original(raw_args, tool_name)
        if result == '{}' and isinstance(raw_args, str) and '"calls"' in raw_args:
            fixed = repair_save_envelope(raw_args)
            if fixed is not None:
                return fixed
        return result

    guarded._oxlyc_save_guard = True
    ms._repair_tool_call_arguments = guarded
    # chat_completion_helpers / conversation_loop may have imported the symbol already
    for mod_name in ('agent.chat_completion_helpers', 'agent.conversation_loop'):
        try:
            mod = importlib.import_module(mod_name)
            if getattr(mod, '_repair_tool_call_arguments', None) is original:
                mod._repair_tool_call_arguments = guarded
        except Exception:
            pass
    return True
