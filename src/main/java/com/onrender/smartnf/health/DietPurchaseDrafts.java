package com.onrender.smartnf.health;

import com.onrender.smartnf.nutrition.NutritionCatalogVersions;
import com.onrender.smartnf.web.MyRecipeService;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.regex.Pattern;
import org.springframework.stereotype.Service;

@Service
public class DietPurchaseDrafts {
    private static final Pattern MEASURE = Pattern.compile("^(.+?)\\s+(\\d{1,7}(?:\\.\\d{1,3})?)\\s*(g|mL|개)$");
    private final FoodPlanService plans;
    private final MyRecipeService recipes;
    private final NutritionCatalogVersions catalog;

    public record PlanRef(LocalDate date, long revision, String meal) {}
    public record RecipeRef(long number, long revision) {}
    public record Input(List<PlanRef> plans, List<RecipeRef> recipes) {}
    public record Line(String source, String foodId, String name, BigDecimal amount, String unit) {}
    public record Draft(List<Line> items, int unresolved, String status) {}

    public DietPurchaseDrafts(FoodPlanService plans, MyRecipeService recipes, NutritionCatalogVersions catalog) {
        this.plans = plans;
        this.recipes = recipes;
        this.catalog = catalog;
    }

    public Draft preview(long member, Input input) {
        var planRefs = input.plans() == null ? List.<PlanRef>of() : input.plans();
        var recipeRefs = input.recipes() == null ? List.<RecipeRef>of() : input.recipes();
        if (planRefs.size() + recipeRefs.size() < 1 || planRefs.size() + recipeRefs.size() > 8
                || new HashSet<>(planRefs).size() != planRefs.size() || new HashSet<>(recipeRefs).size() != recipeRefs.size())
            throw HealthException.invalid();
        var lines = new ArrayList<Line>();
        int unresolved = 0;
        var references = catalog.foods();
        for (PlanRef ref : planRefs) {
            if (ref == null || ref.date() == null || ref.meal() == null) throw HealthException.invalid();
            var day = plans.day(member, ref.date());
            if (day.revision() != ref.revision()) throw HealthException.conflict();
            var matching = day.plans().stream().filter(plan -> plan.simulation() != null
                    && ref.meal().equals(plan.simulation().input().meal())).findFirst()
                    .orElseThrow(() -> new HealthException(404, "저장된 해당 끼니를 찾을 수 없습니다."));
            for (var dish : matching.simulation().dishes()) for (var ingredient : dish.ingredients()) {
                if (!references.containsKey(ingredient.foodId())) { unresolved++; continue; }
                int before = lines.size();
                var measures = ingredient.quantities();
                String source = "plan:" + ref.date() + ":" + ref.meal();
                if (ShoppingListModels.positive(ingredient.grams())
                        && (measures == null || measures.stream().noneMatch(q -> "g".equals(q.unit()))))
                    lines.add(new Line(source, ingredient.foodId(), ingredient.name(), ingredient.grams(), "g"));
                if (measures != null) for (var quantity : measures) {
                    if (ShoppingListModels.positive(quantity.amount()))
                        lines.add(new Line(source, ingredient.foodId(), ingredient.name(), quantity.amount(), quantity.unit()));
                }
                if (before == lines.size()) unresolved++;
            }
        }
        var owned = recipeRefs.isEmpty() ? List.<MyRecipeService.Saved>of() : recipes.list(member);
        for (RecipeRef ref : recipeRefs) {
            if (ref == null || ref.number() < 1) throw HealthException.invalid();
            var recipe = owned.stream().filter(row -> row.number() == ref.number()).findFirst()
                    .orElseThrow(() -> new HealthException(404, "저장된 레시피를 찾을 수 없습니다."));
            if (recipe.contentRevision() != ref.revision()) throw HealthException.conflict();
            for (String text : recipe.recipe().ingredients()) {
                var parsed = MEASURE.matcher(text.strip());
                if (!parsed.matches()) { unresolved++; continue; }
                var amount = new BigDecimal(parsed.group(2));
                String name = parsed.group(1).strip();
                var exact = references.values().stream().filter(food -> food.name().equals(name)).limit(2).toList();
                if (exact.size() != 1 || !ShoppingListModels.positive(amount)) { unresolved++; continue; }
                var food = exact.getFirst();
                lines.add(new Line("recipe:" + ref.number(), food.id(), food.name(), amount,
                        "mL".equals(parsed.group(3)) ? "ml" : "개".equals(parsed.group(3)) ? "ea" : "g"));
            }
        }
        return new Draft(lines, unresolved, "REVIEW_REQUIRED");
    }
}
