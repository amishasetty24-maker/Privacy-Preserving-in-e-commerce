import unittest

from ml.train_email_model import (
    TRANSACTIONAL_EXAMPLES,
    calibrated_probability,
    clean_email_text,
    select_threshold,
)


class EmailModelTrainingTests(unittest.TestCase):
    def test_transactional_terms_have_both_labels(self):
        examples_by_label = {
            label: " ".join(
                clean_email_text(f"{subject} {body}")
                for subject, body, example_label in TRANSACTIONAL_EXAMPLES
                if example_label == label
            )
            for label in (0, 1)
        }
        for term in ("your", "order", "payment", "confirmed", "delivery"):
            self.assertIn(term, examples_by_label[0])
            self.assertIn(term, examples_by_label[1])

    def test_validation_threshold_is_selected_from_observed_probabilities(self):
        probabilities = [0.05, 0.2, 0.61, 0.75, 0.91]
        threshold = select_threshold([0, 0, 1, 0, 1], probabilities)
        self.assertIn(threshold, [0.0, 1.0, *probabilities])

    def test_platt_probability_is_monotonic_for_positive_slope(self):
        low = calibrated_probability(-1.0, 1.2, -0.3)
        high = calibrated_probability(1.0, 1.2, -0.3)
        self.assertGreater(high, low)
        self.assertGreaterEqual(low, 0.0)
        self.assertLessEqual(high, 1.0)


if __name__ == "__main__":
    unittest.main()
