package com.onrender.smartnf.health;

import static com.onrender.smartnf.health.DietClinicalPolicy.*;
import static org.junit.jupiter.api.Assertions.*;
import java.math.BigDecimal;
import org.junit.jupiter.api.Test;

class DietClinicalPolicyTests {
    @Test void contraindicationsAndUnknownFieldsHoldSyntheticEvaluation() {
        for (Condition dialysis : new Condition[]{Condition.YES, Condition.UNKNOWN}) {
            var review = renal(new RenalExample(Stage.G4, dialysis, Condition.YES, Condition.NO,
                    Condition.NO, new BigDecimal("70")));
            assertTrue(review.syntheticReferences().isEmpty());
            assertFalse(review.recommendationEnabled());
        }
    }

    @Test void referenceUsesActualProvidedWeightAndDoesNotInventAnUnknownSodiumLimit() {
        var review = renal(new RenalExample(Stage.G3A, Condition.NO, Condition.YES, Condition.NO,
                Condition.UNKNOWN, new BigDecimal("70")));
        assertEquals(1, review.syntheticReferences().size());
        assertEquals(new BigDecimal("56.0"), review.syntheticReferences().getFirst().value());
        assertFalse(review.recommendationEnabled());
        assertTrue(renal(new RenalExample(Stage.G3A, Condition.NO, Condition.YES, Condition.NO,
                Condition.UNKNOWN, null)).syntheticReferences().isEmpty());
    }
}
