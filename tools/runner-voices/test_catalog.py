"""Run with python tools/runner-voices/test_catalog.py. No snapshots required."""
import runpy
import sys
import tempfile
import unittest
from pathlib import Path

TOOLS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(TOOLS))
module = runpy.run_path(str(TOOLS / 'export-runner-voices.py'))
classify = module['classify']


class CatalogueTest(unittest.TestCase):
    def test_equipment_and_consumables_are_not_ammunition(self):
        for speaker in module['RULES']['speakers']:
            for event, expected in (
                ('FFD2E662', ['03_标记', '弹药', '伏特电芯']),
                ('C8A470A6', ['03_标记', '消耗品', '护盾电池']),
                ('45E06800', ['03_标记', '装备', '弹药箱']),
                ('0E4D7F79', ['04_请求', '装备', '手雷']),
                ('4EA9C086', ['04_请求', '消耗品', '护盾电池']),
            ):
                self.assertEqual(classify(speaker, 'AFF626D6', event)[2:], expected)

    def test_role_specific_skills(self):
        self.assertEqual(classify('DC402D65', 'AFF626D6', '02F484C4')[2], '02_治疗与恢复')
        self.assertEqual(classify('AD68447A', 'AFF626D6', '02F484C4')[-1], '主要技能_烟雾屏障')
        with self.assertRaises(ValueError):
            classify('AD68447A', 'AFF626D6', 'FFFFFFFF')

    def test_reused_grenade_and_different_speakers(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            lines = []
            for speaker, event in [('BA06E13D', '939713E1'), ('BA06E13D', 'B64E12B3'),
                                   ('EC191415', 'B64E12B3')]:
                (folder / (event + '.bin')).write_bytes(b'RIFF fixture')
                lines.append(dict(speaker=speaker, clip=event, events=[event], banks=['00000001'],
                                  path=classify(speaker, 'AFF626D6', event), zh='</script>', en='Test'))
            result = module['unique'](lines, folder)
            self.assertEqual(len(result), 2)
            self.assertEqual(result[0]['path'][-1], '通用与破片手雷共用')
            self.assertEqual(result[1]['path'][-1], '破片手雷')
            module['write_index'](result, folder)
            html = (folder / 'index.html').read_text(encoding='utf8')
            self.assertIn(r'\u003c/script>', html)
            self.assertNotIn('__CATALOG__', html)


if __name__ == '__main__':
    unittest.main()
