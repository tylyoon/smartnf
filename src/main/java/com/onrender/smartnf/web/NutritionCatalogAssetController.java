package com.onrender.smartnf.web;

import com.onrender.smartnf.nutrition.NutritionCatalogVersions;
import java.time.Duration;
import org.springframework.core.io.Resource;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;

@RestController
final class NutritionCatalogAssetController {
    private final NutritionCatalogVersions catalog;

    NutritionCatalogAssetController(NutritionCatalogVersions catalog) { this.catalog = catalog; }

    @GetMapping("/js/data/food-nutrition/{name}")
    ResponseEntity<Resource> metadata(@PathVariable String name) {
        return response(null, name, CacheControl.noCache());
    }

    @GetMapping("/js/data/food-nutrition/{version}/{name}")
    ResponseEntity<Resource> versioned(@PathVariable String version, @PathVariable String name) {
        return response(version, name, CacheControl.maxAge(Duration.ofDays(7)).cachePublic());
    }

    private ResponseEntity<Resource> response(String version, String name, CacheControl cache) {
        Resource resource = catalog.resource(version, name);
        if (resource == null || !resource.exists()) return ResponseEntity.notFound().cacheControl(CacheControl.noStore()).build();
        return ResponseEntity.ok().cacheControl(cache)
                .contentType(name.endsWith(".json") ? MediaType.APPLICATION_JSON
                        : MediaType.parseMediaType("text/tab-separated-values;charset=UTF-8"))
                .body(resource);
    }
}
