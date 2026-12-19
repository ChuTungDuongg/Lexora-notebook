"""Versioned synthetic transport fixture; a contract test, never a quality score."""
from __future__ import annotations

import json
from typing import Any

from songngu.translation.openai_luna import _parse, _translations

FIXTURE_ID = 'translation-contract-v1'
FIXTURE_VERSION = '2026-12-23.1'
PROMPT_VERSION = 'lexora-general-v1'
INPUT = [
    {'id': 'page1-block1', 'page': 1, 'context': 'general', 'text': 'Do not exceed 20 mg.'},
    {'id': 'page2-block1', 'page': 2, 'context': 'general', 'text': 'Do not exceed 20 mg.'},
    {'id': 'page2-block2', 'page': 2, 'context': 'machine_learning', 'text': 'Recall is 90%.'},
    {'id': 'page3-block1', 'page': 3, 'context': 'manufacturing', 'text': 'The product recall affects 12 units.'},
]
EXPECTED = {
    'page1-block1': 'Không vượt quá 20 mg.',
    'page2-block1': 'Không vượt quá 20 mg.',
    'page2-block2': 'Độ thu hồi là 90%.',
    'page3-block1': 'Việc thu hồi sản phẩm ảnh hưởng đến 12 đơn vị.',
}


def fixture_metadata() -> dict[str, Any]:
    return {'id': FIXTURE_ID, 'version': FIXTURE_VERSION, 'input': INPUT, 'expected': EXPECTED,
            'provider_mode': 'mock', 'checks': ['exact_ids', 'separate_repeated_blocks', 'numbers_units_negation',
                                             'context_expected', 'missing_id_rejected', 'duplicate_id_rejected'],
            'description': 'Fixture transport tổng hợp; xác minh ánh xạ và parser, không đo chất lượng mô hình.'}


def evaluate_fixture() -> tuple[dict[str, str], dict[str, bool]]:
    ids = [item['id'] for item in INPUT]
    response = {'status': 'completed', 'output': [{
        'type': 'message', 'content': [{'type': 'output_text',
                                       'text': json.dumps({'translations': EXPECTED}, ensure_ascii=False)}]}]}
    actual = _translations(response, ids)
    checks = {
        'exact_ids': list(actual) == ids,
        'separate_repeated_blocks': actual['page1-block1'] == actual['page2-block1'] and len(actual) == 4,
        'numbers_units_negation': actual['page1-block1'] == EXPECTED['page1-block1'],
        'context_expected': all(actual[key] == EXPECTED[key] for key in ('page2-block2', 'page3-block1')),
    }
    from songngu.translation.openai_luna import LunaError
    try:
        _translations(response, ids + ['missing'])
    except LunaError:
        checks['missing_id_rejected'] = True
    else:
        checks['missing_id_rejected'] = False
    try:
        _parse('{"translations":{"same":"a","same":"b"}}')
    except LunaError:
        checks['duplicate_id_rejected'] = True
    else:
        checks['duplicate_id_rejected'] = False
    return actual, checks
