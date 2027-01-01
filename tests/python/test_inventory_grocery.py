"""Qualification of a fully crossed daily panel with a separate, undated lot sheet."""
import unittest
from packages.dataset_validation.inventory_grocery import normalize


class GroceryTests(unittest.TestCase):
    def test_exact_grid_preserves_zero_and_excludes_undated_terms_from_the_daily_rows(self):
        # Synthetic dates and SKU ids for schema qualification only.
        master = [("class", str(i)) for i in range(24)]
        terms = [(sku, "3", "7") for _, sku in master]
        cells = [(str(44805+d), sku, "0") for d in range(91) for _, sku in master]
        first, last = normalize(master, terms, cells)
        self.assertEqual(first[0][3:7], ("2022-09-01", 2, "class", 0))
        self.assertEqual(first[-1][3:5], ("2022-11-30", 2185))
        self.assertTrue(all(row[8] is None for row in first))
        self.assertEqual(last[0], ("0", 2, 3, 7))
        with self.assertRaisesRegex(ValueError, "sales key"):
            normalize(master, terms, cells[:-1] + cells[:1])
        with self.assertRaisesRegex(ValueError, "supply profile"):
            normalize(master, terms[:-1] + terms[:1], cells)
        with self.assertRaisesRegex(ValueError, "selling units"):
            normalize(master, terms, cells[:-1] + [("44895", "23", "")])
