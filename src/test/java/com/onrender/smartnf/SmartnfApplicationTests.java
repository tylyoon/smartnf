package com.onrender.smartnf;

import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;
import tools.jackson.databind.json.JsonMapper;

import static org.hamcrest.Matchers.containsString;
import static org.junit.jupiter.api.Assumptions.assumeTrue;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.*;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;
import org.springframework.boot.test.context.SpringBootTest;

@SpringBootTest(properties = {
    "spring.datasource.url=jdbc:h2:mem:smartnf-app-tests;MODE=MySQL;DB_CLOSE_DELAY=-1",
    "spring.datasource.username=sa", "spring.datasource.password=",
    "spring.datasource.driver-class-name=org.h2.Driver",
    "spring.flyway.enabled=false", "spring.sql.init.mode=always",
    "spring.sql.init.schema-locations=classpath:auth-test-schema.sql",
    "spring.jpa.hibernate.ddl-auto=none", "GOOGLE_LOGIN_ENABLED=false", "KAKAO_LOGIN_ENABLED=false", "NAVER_LOGIN_ENABLED=false"
})
class SmartnfApplicationTests {
    @TempDir static Path nutritionDirectory;
    @Autowired WebApplicationContext context;

    @DynamicPropertySource
    static void catalogDirectory(DynamicPropertyRegistry registry) {
        registry.add("SMARTNF_NUTRITION_CATALOG_DIR", () -> nutritionDirectory.toString());
    }

	@Test
	void contextLoads() {
	}

    @Test
    void publishedCatalogIsServedThroughPublicAssetRoutesAndAdminReviewPage() throws Exception {
        String fixture = System.getenv("SMARTNF_VERIFY_NUTRITION_ZIP");
        assumeTrue(fixture != null && !fixture.isBlank());
        var mvc = MockMvcBuilders.webAppContextSetup(context).apply(springSecurity()).build();
        String assets="/js/data/food-nutrition/", admin="/admin/health/reference-data";
        var json=JsonMapper.builder().build();
        var initial=mvc.perform(get(assets+"manifest.json")).andExpect(status().isOk()).andReturn();
        var bundled=json.readTree(initial.getResponse().getContentAsByteArray()).path("version").asText();
        var upload=new MockMultipartFile("package","catalog.zip","application/zip",Files.readAllBytes(Path.of(fixture)));
        mvc.perform(multipart(admin+"/register").file(upload).with(user("operator").roles("ADMIN")).with(csrf()))
                .andExpect(status().is3xxRedirection()).andExpect(flash().attributeExists("nutritionMessage"));
        var review=mvc.perform(get(admin).with(user("operator").roles("ADMIN")))
                .andExpect(status().isOk()).andExpect(content().string(containsString("승인하고 서비스에 반영")))
                .andReturn().getResponse().getContentAsString();
        var matches=java.util.regex.Pattern.compile("name=\"version\" value=\"(v-[a-f0-9]{20})\"").matcher(review);
        org.junit.jupiter.api.Assertions.assertTrue(matches.find());
        var candidate=matches.group(1);
        mvc.perform(get(assets+candidate+"/rda_10_4-index.json")).andExpect(status().isNotFound());
        mvc.perform(get(assets+"manifest.json")).andExpect(content().string(containsString(bundled)));
        mvc.perform(post(admin+"/publish").param("version",candidate).with(user("operator").roles("ADMIN")).with(csrf()))
                .andExpect(status().is3xxRedirection()).andExpect(flash().attributeExists("nutritionMessage"));
        mvc.perform(get(assets+"manifest.json")).andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", containsString("no-cache")))
                .andExpect(content().string(containsString(candidate)));
        mvc.perform(get(assets+candidate+"/rda_10_4-index.json")).andExpect(status().isOk());
        mvc.perform(get(assets+"meal-references.tsv")).andExpect(status().isOk())
                .andExpect(content().string(containsString(candidate)));
        mvc.perform(get(assets+"guide-manifest.json")).andExpect(status().isOk())
                .andExpect(content().string(containsString(bundled)));
    }
}
