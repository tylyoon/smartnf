package com.onrender.smartnf.health;

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class TomatoPricePolicyTests {
    @org.junit.jupiter.api.io.TempDir java.nio.file.Path temp;

    @Test void previouslyValidatedKetchupIsExcludedFromSauceCost() throws Exception {
        String[] data={"토마토 소스","HOMEPLUS","오뚜기 토마토 케찹(500g)","홈플러스","4000",
                "https://mfront.homeplus.co.kr/item?itemNo=1&storeType=HYPER","","",
                java.time.Instant.now().toString(),"VALIDATED","500",""};
        String row=java.util.Arrays.stream(data)
                .map(s->java.net.URLEncoder.encode(s,java.nio.charset.StandardCharsets.UTF_8))
                .collect(java.util.stream.Collectors.joining("\t"));
        java.nio.file.Files.writeString(temp.resolve("scheduled.tsv"),"#SmartNF-ScheduledPrices-v1\nheader\n"+row+"\n");
        var quote=new ScheduledPriceCatalog(temp).search("토마토 소스",new java.math.BigDecimal("900")).getFirst();
        assertEquals("REVIEW",quote.verificationStatus());
        assertNull(quote.estimated());
        assertNull(quote.packs());
    }

    @Test void sauceAndKetchupAreDifferentPurchaseFamilies() {
        String ketchup = "오뚜기 토마토 케찹(500g)";
        String sauce = "토마토 파스타 소스(500g)";
        assertFalse(PriceReferenceService.matches(ketchup,"토마토 소스"));
        assertTrue(PriceReferenceService.matches(sauce,"토마토 소스"));
        assertTrue(PriceReferenceService.matches(ketchup,"토마토 케찹"));
        assertFalse(PriceReferenceService.matches(sauce,"토마토"));
        assertFalse(PriceReferenceService.matches(ketchup,"토마토"));
        assertEquals("토마토 소스",IngredientPricePolicy.searchName("토마토소스"));
    }
}
