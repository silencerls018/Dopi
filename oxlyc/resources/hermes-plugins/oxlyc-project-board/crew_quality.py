"""Duration preferences and advisory creative checks shared by dynamic plugin loads."""
from contextlib import contextmanager
from contextvars import ContextVar
import re
import importlib.util
from pathlib import Path

_warnings = ContextVar('oxlyc_creative_warnings', default=None)
DEFAULT_TARGET_SECONDS = 30


def target_seconds(brief):
    value = brief.get('target_duration_seconds') if isinstance(brief, dict) else None
    if value is None:
        return DEFAULT_TARGET_SECONDS
    if isinstance(value, bool) or not isinstance(value, int) or value <= 0:
        raise ValueError('target_duration_seconds 须为用户要求的正整数秒数')
    return value


def variant_key(package):
    variants = package.get('variants', {})
    explicit = package.get('target_duration_seconds')
    if explicit is not None:
        key = str(target_seconds(package)) + 's'
        if key not in variants:
            raise ValueError('提示词版本须对应 target_duration_seconds')
        return key
    keys = [key for key in variants if isinstance(key, str) and re.fullmatch(r'[1-9]\d*s', key)]
    if len(keys) == 1:
        return keys[0]
    if '30s' in keys:
        return '30s'
    raise ValueError('提示词缺少可选择的时长版本')


def asset_reference_tag(value):
    spec = importlib.util.spec_from_file_location('oxlyc_reference_names', Path(__file__).with_name('crew_assets.py'))
    assets = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(assets)
    return assets.valid_reference_tag(value)


def creative_difference(message, code='creative_difference'):
    warnings = _warnings.get()
    if warnings is None:
        raise ValueError(message)
    item = {'code': code, 'severity': 'warning', 'autoRework': False, 'message': message}
    if item not in warnings:
        warnings.append(item)


def duration_notice(actual, target):
    if actual != target:
        # The target is a user preference, never a truncation or padding rule.
        warnings = _warnings.get()
        if warnings is not None:
            creative_difference(f'实际交付 {actual} 秒，目标 {target} 秒；保留完整内容并继续交付', 'duration_target_difference')


@contextmanager
def soft_validation():
    existing = _warnings.get()
    if existing is not None:
        yield existing
        return
    warnings = []
    token = _warnings.set(warnings)
    try:
        yield warnings
    finally:
        _warnings.reset(token)
