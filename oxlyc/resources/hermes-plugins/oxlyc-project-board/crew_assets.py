"""Canvas-ready art contracts. Validate storage shape, never judge creative prose."""
import json
import unicodedata

SCHEMAS = ('production-design-canvas/v1', 'production-design-handoff/v2')
NAME_PUNCTUATION = '_\\/·・｜（）()-'


def valid_reference_tag(value):
    """Same grammar as src/shared/assetReferenceName.ts, without renaming assets."""
    if not isinstance(value, str) or not value.startswith('@') or len(value) < 2:
        return False
    name = value[1:]
    letter_number = lambda char: unicodedata.category(char)[0] in ('L', 'N')
    if not letter_number(name[0]) and name[0] not in '（）()':
        return False
    for index, char in enumerate(name):
        if letter_number(char) or char in NAME_PUNCTUATION:
            continue
        if char == '.' and index + 1 < len(name) and (letter_number(name[index + 1]) or name[index + 1] in NAME_PUNCTUATION):
            continue
        return False
    return True


def fail(path, message):
    raise ValueError(path + ': ' + message)


def text(row, key, path):
    value = row.get(key) if isinstance(row, dict) else None
    if not isinstance(value, str) or not value.strip():
        fail(path + '.' + key, '须提供非空字符串')
    return value.strip()


def source_bindings(row, path):
    """Retain explicit source IDs; asset names/group keys never imply a binding."""
    result = {}
    for key in ('source_context_ids', 'source_cut_ids'):
        if key not in row:
            continue
        values = row[key]
        if (not isinstance(values, list) or any(not isinstance(value, str) or not value.strip()
                or value != value.strip() for value in values) or len(set(values)) != len(values)):
            fail(path + '.' + key, '须为唯一、非空白的来源 ID 字符串列表')
        result[key] = list(values)
    return result


def delivery_payload(raw):
    """Accept the payload or its real task/draft result envelope; never infer content."""
    for _ in range(3):
        if isinstance(raw, str):
            try:
                raw = json.loads(raw)
            except (json.JSONDecodeError, ValueError) as exc:
                fail('result', '美术资产结果须为完整 JSON 对象：' + str(exc))
        if not isinstance(raw, dict):
            fail('result', '美术资产结果须为对象')
        if 'schema' in raw or 'asset_groups' in raw or 'assets' in raw:
            return raw
        if 'result' in raw:
            raw = raw['result']
            continue
        break
    fail('result.schema', '须提交 production-design-canvas/v1 美术资产合同')


def validate_asset_delivery(raw):
    """Return a canvas-compatible view or raise a field-specific ValueError."""
    value = delivery_payload(raw)
    schema = value.get('schema')
    if schema not in SCHEMAS:
        fail('schema', '美术资产合同须为 production-design-canvas/v1 或 production-design-handoff/v2')
    if schema == 'production-design-handoff/v2' and value.get('status') != 'complete':
        fail('status', '美术交接须完成后才能落画布')
    raw_groups = value.get('asset_groups') if isinstance(value.get('asset_groups'), list) else value.get('assets')
    if not isinstance(raw_groups, list) or not raw_groups:
        fail('asset_groups', '须提供非空资产组，完成摘要不能替代图片节点')
    groups = []
    group_keys, asset_ids, tags = set(), set(), set()
    for group_index, group in enumerate(raw_groups):
        path = 'asset_groups[' + str(group_index) + ']'
        if not isinstance(group, dict):
            fail(path, '资产组须为对象')
        asset_type = group.get('assetType')
        if asset_type not in ('character', 'scene', 'prop'):
            fail(path + '.assetType', '须为 character、scene 或 prop')
        name, group_key = text(group, 'name', path), text(group, 'groupKey', path)
        if group_key in group_keys:
            fail(path + '.groupKey', '资产分组标识重复：' + group_key)
        group_keys.add(group_key)
        parent = group.get('parentGroup')
        if not isinstance(parent, dict):
            # Match the established legacy scene-prefix recovery on the canvas.
            marker = ':' + asset_type + ':'
            at = group_key.rfind(marker)
            inferred = group_key[:at] if at > 0 else ''
            parent = {'key': inferred, 'name': '场次 ' + inferred.split(':')[-1] if inferred else ''}
        parent = {'key': text(parent, 'key', path + '.parentGroup'), 'name': text(parent, 'name', path + '.parentGroup')}
        raw_nodes = group.get('nodes')
        if not isinstance(raw_nodes, list) or not raw_nodes:
            fail(path + '.nodes', '须包含至少一个图片提示词节点')
        nodes = []
        for node_index, node in enumerate(raw_nodes):
            node_path = path + '.nodes[' + str(node_index) + ']'
            if not isinstance(node, dict):
                fail(node_path, '资产节点须为对象')
            asset_id = text(node, 'assetId', node_path)
            title = text(node, 'title', node_path)
            tag = text(node, 'referenceTag', node_path)
            prompt = text(node, 'prompt', node_path)
            if schema == 'production-design-handoff/v2' and any('\u4e00' <= char <= '\u9fff' for char in tag):
                title = tag[1:] if tag.startswith('@') else title
            if not valid_reference_tag(tag):
                fail(node_path + '.referenceTag', '引用名无效：' + tag + '；使用 @真实资产名，不含空白、冒号或额外 @')
            if tag != '@' + title:
                fail(node_path + '.referenceTag', '引用须与标题一致：应为 @' + title + '，实际为 ' + tag)
            if asset_id in asset_ids:
                fail(node_path + '.assetId', '资产标识重复：' + asset_id)
            if tag in tags:
                fail(node_path + '.referenceTag', '资产引用名重复：' + tag)
            asset_ids.add(asset_id); tags.add(tag)
            normalized = {'assetId': asset_id, 'referenceTag': tag, 'title': title, 'prompt': prompt,
                          **source_bindings(node, node_path)}
            if isinstance(node.get('modelKey'), str) and node['modelKey'].strip():
                normalized['modelKey'] = node['modelKey'].strip()
            if isinstance(node.get('params'), dict):
                normalized['params'] = dict(node['params'])
            nodes.append(normalized)
        groups.append({'name': name, 'groupKey': group_key, 'assetType': asset_type, 'parentGroup': parent,
                       'nodes': nodes, **source_bindings(group, path)})
    return {'schema': schema, 'asset_groups': groups}
