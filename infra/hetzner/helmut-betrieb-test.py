"""Offline-Tests fuer den begrenzten Betriebszugang."""
import importlib.util
import json
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location("betrieb", Path(__file__).with_name("helmut-betrieb.py"))
b = importlib.util.module_from_spec(spec)
spec.loader.exec_module(b)

H = "e" * 64
ENV = "A=1\n" + b.KEY + "=" + json.dumps({"version": 1, "budgetContractHash": H, "profileIds": ["a"]}) + "\nB=2\n"


def val(ids, h=H, **extra):
    return json.dumps({"version": 1, "budgetContractHash": h, "profileIds": ids, **extra})


class Test(unittest.TestCase):
    def test_ersetzt_nur_die_zeile(self):
        text, _ = b.set_zulassung(val(["a", "b"]), ENV, None)
        self.assertIn("A=1\n", text)
        self.assertIn("B=2\n", text)
        self.assertEqual(text.count(b.KEY + "="), 1)
        self.assertIn('"profileIds":["a","b"]', text)

    def test_fremder_hash_abgelehnt(self):
        with self.assertRaises(ValueError):
            b.set_zulassung(val(["a"], h="f" * 64), ENV, None)

    def test_unsortiert_doppelt_ungueltig(self):
        for ids in (["b", "a"], ["a", "a"], [], ["A"], ["a b"]):
            with self.assertRaises(ValueError):
                b.set_zulassung(val(ids), ENV, None)

    def test_zusatzschluessel_abgelehnt(self):
        with self.assertRaises(ValueError):
            b.set_zulassung(val(["a"], extra=1), ENV, None)

    def test_ohne_bestehende_zeile_abgelehnt(self):
        with self.assertRaises(ValueError):
            b.set_zulassung(val(["a"]), "A=1\n", None)


if __name__ == "__main__":
    unittest.main()
