package com.onrender.smartnf.web;

import com.onrender.smartnf.health.CurrentHealthMember;
import com.onrender.smartnf.health.DietRequirementService;
import com.onrender.smartnf.health.DietRequirements;
import com.onrender.smartnf.health.FoodPlanService;
import com.onrender.smartnf.health.MealCatalog;
import com.onrender.smartnf.health.ShoppingListService;
import com.onrender.smartnf.health.ShoppingListModels;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.transaction.annotation.Transactional;
import java.nio.charset.StandardCharsets;
import java.util.regex.Pattern;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/me/health/recipe-selection")
public class RecipeSelectionController {
    private static final int MAX_UNITS = 5;
    private static final int MAX_ALTERNATIVES = 5;
    private static final Set<String> MANAGEMENT = Set.of("bp", "diabetes", "lipid", "weight");
    private final CurrentHealthMember members;
    private final FoodPlanService plans;
    private final DietRequirementService diets;
    private final RecipeGenerationController generator;
    private final MyRecipeService recipes;
    private ShoppingListService shopping;
    private AiServiceConsentController aiConsent;
    private RecipeNutritionController nutrition;
    private volatile List<BundledRecipeRecommendation.Entry> bundledRecipes;

    private List<BundledRecipeRecommendation.Entry> bundledRecipes() {
        if (bundledRecipes == null) synchronized (this) {
            if (bundledRecipes == null) try {
                bundledRecipes = BundledRecipeRecommendation.read();
            } catch (java.io.IOException error) {
                throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,"공공 레시피를 불러올 수 없습니다.",error);
            }
        }
        return bundledRecipes;
    }

    @Autowired
    void configureShopping(ShoppingListService service, AiServiceConsentController consent, RecipeNutritionController nutritionController) {
        shopping = service;
        aiConsent = consent;
        nutrition = nutritionController;
    }
    private final Map<BatchKey, Batch> batches = new ConcurrentHashMap<>();

    public RecipeSelectionController(CurrentHealthMember members, FoodPlanService plans,
            DietRequirementService diets, RecipeGenerationController generator, MyRecipeService recipes) {
        this.members = members;
        this.plans = plans;
        this.diets = diets;
        this.generator = generator;
        this.recipes = recipes;
    }

    public record Choice(String key, String id, String name, String kind, String scope,
            List<String> management, String basis, String source, String version, Map<String,BigDecimal> nutrients) {}
    public record Day(LocalDate date, long revision, List<Choice> choices) {}
    public record ConsultationSelection(UUID id, int version, List<DietRequirements.Preference> preferences) {}
    public record Input(LocalDate date, Long revision, List<String> keys, List<String> ingredients, List<String> dishes,
            ConsultationSelection consultation, Integer count, RecipeGenerationController.RecipeRequest settings) {}
    public record Unit(String kind, List<String> names, List<Choice> choices, List<String> management) {}
    public record Preview(List<Unit> units, DietRequirements.Consultation consultation,
            List<DietRequirements.Preference> preferences) {}
    public record Generate(UUID batch, int unit, Input input, Boolean sensitiveConsent) {
        public Generate(UUID batch, int unit, Input input) { this(batch, unit, input, null); }
    }
    public record Result(int unit, Unit target, RecipeGenerationController.Recipe recipe, String provider, String referenceId) {
        public Result(int unit, Unit target, RecipeGenerationController.Recipe recipe) {
            this(unit, target, recipe, "GEMINI", "");
        }
    }
    public record Save(UUID batch, int unit, MyRecipeService.Snapshot edited) {}
    public record ConfirmItem(Save recipe, List<Integer> shoppingIndices, List<RecipeNutritionController.Ingredient> nutritionIngredients) {}
    public record Confirmation(List<ConfirmItem> items, Boolean combineShopping) {}
    public record Receipt(List<Long> numbers, List<UUID> shoppingLists) {}

    private static final Pattern PURCHASE_AMOUNT = Pattern.compile(
            "^(.+?)\\s*(\\d+(?:\\.\\d{1,3})?)\\s*(kg|g|ml|mL|L|l|개|팩|봉|병)(?:\\s*\\([^)]*\\))?$");
    public record Source(LocalDate date, Long revision, List<String> fingerprints, ConsultationSelection consultation,
            String kind, Map<String,Object> checks) {}
    public record SourceView(Source reference, List<Choice> choices, DietRequirements.Consultation consultation,
            boolean selectionUnavailable, boolean consultationUnavailable) {}
    private record BatchKey(long member, UUID id) {}
    private record Batch(Input input, long expires, Map<Integer,Result> results) {}

    @ModelAttribute
    void privateResponse(jakarta.servlet.http.HttpServletResponse response) {
        response.setHeader("Cache-Control","no-store");
    }

    @GetMapping("/choices")
    public Day choices(Authentication auth, @RequestParam(required=false) LocalDate date) {
        return day(members.id(auth), date == null ? LocalDate.now(ZoneId.of("Asia/Seoul")) : date);
    }

    private Day day(long member, LocalDate date) {
        var day = plans.day(member, date);
        var choices = new ArrayList<Choice>();
        for (int i = 0; i < day.plans().size(); i++) {
            var plan = day.plans().get(i);
            if (!"CHOICE".equals(plan.type())) continue;
            for (int n = 0; n < plan.items().size(); n++) {
                var item = plan.items().get(n);
                var nutrition=MealCatalog.bundled().get(item.foodId());
                Map<String,BigDecimal> nutrients=nutrition!=null && Objects.equals(nutrition.version(),item.version())
                    && Objects.equals(nutrition.basis(),item.basis()) ? nutrition.nutrients() : Map.of();
                choices.add(new Choice(i+":"+n,item.foodId(),item.name(),item.kind(),plan.scope(),
                        plan.management().stream().filter(MANAGEMENT::contains).distinct().toList(),
                        item.basis(),item.source(),item.version(),nutrients));
            }
        }
        return new Day(date,day.revision(),List.copyOf(choices));
    }

    @PostMapping("/preview")
    public Preview preview(Authentication auth, @RequestBody Input input) {
        return resolve(members.id(auth), input);
    }

    Preview resolvePeriod(long member,Input input) {
        return resolve(member,input,DietRequirements.Target.meal);
    }

    private Preview resolve(long member, Input input) {
        return resolve(member,input,DietRequirements.Target.recipe);
    }

    private Preview resolve(long member, Input input,DietRequirements.Target target) {
        if (input == null) throw invalid();
        List<Choice> selected = selected(member,input);
        var consultation = input.consultation();
        if (consultation!=null && (consultation.id()==null || consultation.version()<1)) throw invalid();
        DietRequirements.Consultation saved = consultation == null ? null
                : diets.consultation(member,consultation.id(),consultation.version());
        var preferences = consultation == null ? List.<DietRequirements.Preference>of() : consultation.preferences();
        if (consultation != null && (preferences == null || preferences.isEmpty() || preferences.stream().anyMatch(Objects::isNull)
                || new HashSet<>(preferences).size()!=preferences.size()
                || !saved.requirement().targets().contains(target)
                || !saved.requirement().preferences().containsAll(preferences))) throw invalid();

        var ingredients = new LinkedHashSet<>(names(input.ingredients(),12));
        var units = new ArrayList<Unit>();
        var savedIngredients = selected.stream().filter(item->item.kind().equals("ingredient")).toList();
        savedIngredients.forEach(item->ingredients.add(item.name()));
        if (ingredients.size() > 12) throw invalid();
        if (!ingredients.isEmpty()) units.add(unit("ingredients",List.copyOf(ingredients),savedIngredients));
        var dishes = new LinkedHashMap<String,List<Choice>>();
        selected.stream().filter(item->item.kind().equals("dish")).forEach(item->
                dishes.computeIfAbsent(item.id()+":"+item.version(),ignored->new ArrayList<>()).add(item));
        for (String dish : names(input.dishes(),MAX_UNITS)) {
            if (dishes.values().stream().noneMatch(items->canonical(items.getFirst().name()).equals(canonical(dish))))
                units.add(unit("dish",List.of(dish),List.of()));
        }
        dishes.values().forEach(items->units.add(unit("dish",List.of(items.getFirst().name()),items)));
        if (units.isEmpty() && saved != null && input.count()!=null && Set.of(1,2,3,5).contains(input.count())) {
            for (int i=0; i<input.count(); i++) units.add(unit("consultation",List.of(),List.of()));
        }
        if (units.isEmpty() || units.size()>MAX_UNITS) throw invalid();
        return new Preview(List.copyOf(units),saved,List.copyOf(preferences));
    }

    private List<Choice> selected(long member, Input input) {
        if (input.keys()==null || input.keys().isEmpty()) return List.of();
        if (input.date()==null || input.revision()==null || input.keys().size()>30) throw invalid();
        Day day = day(member,input.date());
        if (day.revision()!=input.revision()) throw new ResponseStatusException(HttpStatus.CONFLICT);
        var available = new HashMap<String,Choice>();
        day.choices().forEach(choice->available.put(choice.key(),choice));
        var result = new ArrayList<Choice>();
        for (String key : new LinkedHashSet<>(input.keys())) {
            Choice item = available.get(key);
            if (item==null || !Set.of("ingredient","dish").contains(item.kind())
                    || !Set.of("GENERAL","HEALTH").contains(item.scope())
                    || ("HEALTH".equals(item.scope()) && item.management().isEmpty())) throw invalid();
            result.add(item);
        }
        return List.copyOf(result);
    }

    private static List<String> names(List<String> input,int limit) {
        if (input==null) return List.of();
        if (input.size()>limit || input.stream().anyMatch(name->name==null || name.isBlank()
                || name.length()>100 || name.chars().anyMatch(Character::isISOControl) || canonical(name).isEmpty())) throw invalid();
        var names=new LinkedHashMap<String,String>();
        input.forEach(name->names.putIfAbsent(canonical(name),name.strip()));
        return List.copyOf(names.values());
    }

    static String canonical(String value) {
        return java.text.Normalizer.normalize(value,java.text.Normalizer.Form.NFKC)
                .toLowerCase(Locale.ROOT).replaceAll("[^\\p{L}\\p{N}]","");
    }

    private static Unit unit(String kind,List<String> names,List<Choice> choices) {
        return new Unit(kind,names,List.copyOf(choices),choices.stream().flatMap(c->c.management().stream()).distinct().sorted().toList());
    }

    private static String ingredientKey(String ingredient) {
        var measured = PURCHASE_AMOUNT.matcher(ingredient.strip());
        return canonical(measured.matches() ? measured.group(1) : ingredient);
    }

    private Batch batch(long member, Generate request) {
        if (request==null || request.batch()==null || request.input()==null) throw invalid();
        var key=new BatchKey(member,request.batch());
        long now=System.currentTimeMillis();
        Batch batch;
        synchronized (batches) {
            batches.entrySet().removeIf(entry->entry.getValue().expires()<now);
            if (batches.size()>=200 && !batches.containsKey(key)) throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS);
            batch=batches.computeIfAbsent(key,ignored->new Batch(request.input(),now+30*60_000L,new HashMap<>()));
        }
        return batch;
    }

    @PostMapping("/recommendations")
    public List<Result> storedRecommendations(Authentication auth, @RequestBody Generate request) {
        long member = members.id(auth);
        var batch = batch(member, request);
        synchronized (batch) {
            if (!batch.input().equals(request.input())) throw new ResponseStatusException(HttpStatus.CONFLICT);
            var preview = resolve(member, batch.input());
            if (request.unit() < 0 || request.unit() >= preview.units().size()) throw invalid();
            var target = preview.units().get(request.unit());
            if (preview.consultation() != null || !target.management().isEmpty()
                    || !generator.allowsStoredRecipeRecommendation(auth, batch.input().settings())) return List.of();
            var matched = new ArrayList<Result>();
            var seen = new HashSet<String>();
            var candidates = new ArrayList<BundledRecipeRecommendation.Entry>();
            recipes.list(member).forEach(saved -> candidates.add(new BundledRecipeRecommendation.Entry("",saved.recipe())));
            candidates.addAll(bundledRecipes());
            for (var candidate : candidates) {
                var recipe = candidate.recipe();
                var available = recipe.ingredients().stream().filter(ingredient -> target.names().stream()
                        .anyMatch(name -> ingredientKey(ingredient).equals(ingredientKey(name)))).toList();
                if ("dish".equals(target.kind()) && !canonical(recipe.name()).equals(canonical(target.names().getFirst()))
                        || "ingredients".equals(target.kind()) && !target.names().stream().allMatch(name -> available.stream()
                                .anyMatch(ingredient -> ingredientKey(ingredient).equals(ingredientKey(name)))))
                    continue;
                if (!seen.add(canonical(recipe.name()))) continue;
                int slot = (matched.size() + 1) * MAX_UNITS + request.unit();
                var additional = recipe.ingredients().stream().filter(ingredient -> !available.contains(ingredient)).toList();
                var result = batch.results().computeIfAbsent(slot, ignored -> new Result(slot, target,
                        new RecipeGenerationController.Recipe(recipe.name(), recipe.servings(), recipe.minutes(),
                                recipe.ingredients(), recipe.steps(), available, additional), "SMARTNF",candidate.id()));
                matched.add(result);
                if (matched.size() == 2) break;
            }
            return List.copyOf(matched);
        }
    }

    @PostMapping("/recommend")
    public Result recommend(Authentication auth, @RequestBody Generate request) {
        return recommend(auth, request, false).getFirst();
    }

    @PostMapping("/recommend-alternatives")
    public List<Result> recommendAlternatives(Authentication auth, @RequestBody Generate request) {
        return recommend(auth, request, true);
    }

    private List<Result> recommend(Authentication auth, Generate request, boolean alternatives) {
        if (!aiConsent.agreed(auth)) throw new ResponseStatusException(HttpStatus.FORBIDDEN, "계정의 AI 서비스 동의가 필요합니다.");
        if (request == null || request.input() == null) throw invalid();
        var preview = resolve(members.id(auth),request.input());
        if (request.unit() < 0 || request.unit() >= preview.units().size()) throw invalid();
        var settings = request.input().settings();
        if (settings == null) throw invalid();
        boolean sensitive = preview.consultation() != null || !preview.units().get(request.unit()).management().isEmpty()
                || Boolean.TRUE.equals(settings.useFoodConditions())
                || settings.dietProfile() != null && !settings.dietProfile().isBlank();
        if (sensitive && !Boolean.TRUE.equals(request.sensitiveConsent()))
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "이번 요청의 건강 조건 전달을 확인해 주세요.");
        String trace = UUID.randomUUID().toString();
        if (org.springframework.web.context.request.RequestContextHolder.getRequestAttributes()
                instanceof org.springframework.web.context.request.ServletRequestAttributes web
                && web.getResponse()!=null) web.getResponse().setHeader("X-SmartNF-Recommend-Trace",trace);
        try (var scope = org.slf4j.MDC.putCloseable("recipeRecommendTrace",trace)) {
            try {
                var result = generate(auth, request, alternatives);
                RecipeGenerationController.recommendDiagnostic("application-status",200);
                return result;
            } catch (ResponseStatusException error) {
                RecipeGenerationController.recommendDiagnostic("application-status",error.getStatusCode().value());
                throw error;
            }
        }
    }

    @PostMapping("/generate")
    public Result generate(Authentication auth,@RequestBody Generate request) {
        return generate(auth, request, false).getFirst();
    }

    // The first three slot groups are reserved for the primary and SmartNF results.
    static int alternativeSlot(int unit, int rank) {
        return rank == 0 ? unit : (rank + 2) * MAX_UNITS + unit;
    }

    private List<Result> generate(Authentication auth, Generate request, boolean alternatives) {
        long member=members.id(auth);
        var batch=batch(member,request);
        synchronized (batch) {
            if (!batch.input().equals(request.input())) throw new ResponseStatusException(HttpStatus.CONFLICT);
            Preview preview=resolve(member,batch.input());
            if (request.unit()<0 || request.unit()>=preview.units().size()) throw invalid();
            var unit=preview.units().get(request.unit());
            int limit = alternatives && preview.units().size() == 1 && !"consultation".equals(unit.kind())
                    ? MAX_ALTERNATIVES : 1;
            if (batch.results().containsKey(request.unit())) {
                return java.util.stream.IntStream.range(0, limit)
                        .mapToObj(rank -> batch.results().get(alternativeSlot(request.unit(), rank)))
                        .filter(Objects::nonNull).toList();
            }
            var exclusions=batch.results().values().stream().filter(value -> "GEMINI".equals(value.provider())).map(value->value.recipe().name()).limit(MAX_UNITS).toList();
            List<RecipeGenerationController.Recipe> candidates;
            try {
                candidates = generator.generateSelection(auth,batch.input().settings(),unit,preview.preferences(),exclusions,limit);
            } catch(RecipeGenerationController.GenerationFailure failure) {
                RecipeGenerationController.recommendDiagnostic("provider-problem",failure.problem());
                throw new ResponseStatusException(failure.getStatusCode(),"Gemini "+failure.problem().name());
            }
            resolve(member,batch.input());
            var results = new ArrayList<Result>();
            for (int rank = 0; rank < candidates.size(); rank++) {
                int slot = alternativeSlot(request.unit(), rank);
                var result = new Result(slot, unit, candidates.get(rank));
                batch.results().put(slot, result);
                results.add(result);
            }
            return List.copyOf(results);
        }
    }

    @PostMapping("/save")
    public Map<String,Long> save(Authentication auth,@RequestBody Save request) {
        long member=members.id(auth);
        return Map.of("number", persist(member, prepare(member, request)));
    }

    private record Prepared(UUID key, MyRecipeService.Snapshot snapshot, MyRecipeService.Snapshot edited,
            Source source, LocalDate date) {}

    private Prepared prepare(long member, Save request) {
        if (request==null || request.batch()==null) throw invalid();
        Batch batch=batches.get(new BatchKey(member,request.batch()));
        if (batch==null || batch.expires()<System.currentTimeMillis()) throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        synchronized(batch) {
            Result result=batch.results().get(request.unit());
            if (result==null) throw new ResponseStatusException(HttpStatus.NOT_FOUND);
            resolve(member,batch.input());
            var input=batch.input();
            var source=new Source(result.target().choices().isEmpty()?null:input.date(),
                    result.target().choices().isEmpty()?null:input.revision(),
                    result.target().choices().stream().map(RecipeSelectionController::fingerprint).toList(),input.consultation(),
                    result.target().kind(),Map.of("targetCount",result.target().names().size(),"provider",result.provider(),"referenceId",result.referenceId()));
            var recipe=result.recipe();
            var snapshot=new MyRecipeService.Snapshot(recipe.name(),recipe.servings(),recipe.minutes(),recipe.ingredients(),recipe.steps());
            var key=UUID.nameUUIDFromBytes((request.batch()+":"+request.unit()).getBytes(java.nio.charset.StandardCharsets.UTF_8));
            var date = java.time.Instant.ofEpochMilli(batch.expires() - 30*60_000L)
                    .atZone(ZoneId.of("Asia/Seoul")).toLocalDate();
            return new Prepared(key,snapshot,request.edited(),source,date);
        }
    }

    private long persist(long member, Prepared prepared) {
        return recipes.saveWithSource(member, prepared.key(), prepared.snapshot(), prepared.edited(), prepared.source());
    }

    @PostMapping("/confirm")
    @Transactional
    public Receipt confirm(Authentication auth, @RequestBody Confirmation input) {
        long member = members.id(auth);
        if (input == null || input.items() == null || input.items().isEmpty() || input.items().size() > MAX_UNITS*3)
            throw invalid();
        var numbers = new ArrayList<Long>();
        var lists = new ArrayList<UUID>();
        var distinct = new HashSet<String>();
        var preparedItems = new ArrayList<Prepared>();
        var shoppingItems = new ArrayList<List<ShoppingListModels.Item>>();
        for (ConfirmItem item : input.items()) {
            if (item == null || item.recipe() == null || item.recipe().edited() == null || item.shoppingIndices() == null)
                throw invalid();
            Save recipe = item.recipe();
            if (!distinct.add(recipe.batch() + ":" + recipe.unit())) throw invalid();
            var ingredients = recipe.edited().ingredients();
            if (ingredients == null || new HashSet<>(item.shoppingIndices()).size() != item.shoppingIndices().size())
                throw invalid();
            var quantities = new LinkedHashMap<String,ShoppingListModels.Item>();
            for (Integer index : item.shoppingIndices()) {
                if (index == null || index < 0 || index >= ingredients.size() || ingredients.get(index) == null)
                    throw invalid();
                var match = PURCHASE_AMOUNT.matcher(ingredients.get(index).strip());
                if (!match.matches()) throw invalid();
                String name = match.group(1).strip();
                BigDecimal amount = new BigDecimal(match.group(2));
                String unit = switch (match.group(3).toLowerCase(Locale.ROOT)) {
                    case "kg" -> "g";
                    case "l" -> "ml";
                    case "개" -> "ea";
                    case "팩" -> "pack";
                    case "봉" -> "bag";
                    case "병" -> "bottle";
                    default -> match.group(3).toLowerCase(Locale.ROOT);
                };
                if (Set.of("kg","l").contains(match.group(3).toLowerCase(Locale.ROOT))) amount = amount.movePointRight(3);
                if (canonical(name).isEmpty() || !ShoppingListModels.positive(amount)) throw invalid();
                String key = canonical(name) + ":" + unit;
                var previous = quantities.get(key);
                if (previous != null) amount = amount.add(previous.quantities().getFirst().amount());
                var measure = new ShoppingListModels.Measure(amount, unit, "MyRecipe · " + recipe.edited().name());
                quantities.put(key, new ShoppingListModels.Item(null, name, "g".equals(unit) ? amount : null, List.of(measure)));
            }
            var prepared = prepare(member, recipe);
            if (item.nutritionIngredients() != null && item.nutritionIngredients().size() == ingredients.size()) {
                var meal = new RecipeNutritionController.Meal(recipe.edited().name(),recipe.edited().servings(),item.nutritionIngredients());
                try {
                    var analysis = nutrition.analyze(auth,new RecipeNutritionController.Request(List.of(meal),true)).getBody().getFirst();
                    if (analysis.matched()>0) {
                        var source = prepared.source();
                        var checks = new LinkedHashMap<>(source.checks());
                        checks.put("nutrition",analysis);
                        prepared = new Prepared(prepared.key(),prepared.snapshot(),prepared.edited(),new Source(source.date(),
                                source.revision(),source.fingerprints(),source.consultation(),source.kind(),checks),prepared.date());
                    }
                } catch (ResponseStatusException unavailable) {
                    if (!unavailable.getStatusCode().equals(HttpStatus.BAD_REQUEST)) throw unavailable;
                }
            }
            preparedItems.add(prepared);
            shoppingItems.add(List.copyOf(quantities.values()));
        }
        boolean combine = Boolean.TRUE.equals(input.combineShopping()) && preparedItems.size()>1;
        var combined = new LinkedHashMap<String,ShoppingListModels.Item>();
        for (int index = 0; index < preparedItems.size(); index++) {
            var prepared = preparedItems.get(index);
            var quantities = shoppingItems.get(index);
            LocalDate today = prepared.date();
            long number = persist(member, prepared);
            numbers.add(number);
            if (combine) {
                for (var item : quantities) {
                    var measure = item.quantities().getFirst();
                    combined.merge(canonical(item.name())+":"+measure.unit(),item,(first,next) -> {
                        var original = first.quantities().getFirst();
                        var amount = original.amount().add(measure.amount());
                        String evidence = original.evidence() + " / " + measure.evidence();
                        if (evidence.length()>300) evidence="MyRecipe 선택 레시피 합산";
                        return new ShoppingListModels.Item(null,first.name(),"g".equals(measure.unit())?amount:null,
                                List.of(new ShoppingListModels.Measure(amount,measure.unit(),evidence)));
                    });
                }
            } else if (!quantities.isEmpty()) {
                UUID id = UUID.nameUUIDFromBytes(("recipe-shopping:" + member + ":" + number).getBytes(StandardCharsets.UTF_8));
                var saved = shopping.save(member, new ShoppingListModels.Save(id, id, 0L, today, today, today,
                        "IMPORT", quantities));
                lists.add(saved.id());
            }
        }
        if (!combined.isEmpty()) {
            UUID id = UUID.nameUUIDFromBytes(("recipe-shopping-group:"+member+":"+numbers.stream().sorted().toList())
                    .getBytes(StandardCharsets.UTF_8));
            LocalDate date = preparedItems.getFirst().date();
            lists.add(shopping.save(member,new ShoppingListModels.Save(id,id,0L,date,date,date,"IMPORT",
                    List.copyOf(combined.values()))).id());
        }
        return new Receipt(List.copyOf(numbers), List.copyOf(lists));
    }

    @GetMapping("/source/{number}")
    public SourceView source(Authentication auth,@PathVariable long number) {
        long member=members.id(auth);
        Source source=recipes.source(member,number);
        List<Choice> choices=List.of();
        boolean selectionUnavailable=false,consultationUnavailable=false;
        DietRequirements.Consultation consultation=null;
        if (source.date()!=null) {
            try {
                var current=day(member,source.date());
                var records=new LinkedHashMap<String,Choice>();
                current.choices().forEach(choice->records.putIfAbsent(fingerprint(choice),choice));
                choices=source.fingerprints().stream().map(records::get).filter(Objects::nonNull).toList();
                selectionUnavailable=choices.size()!=source.fingerprints().size();
            }
            catch(com.onrender.smartnf.health.HealthException | ResponseStatusException unavailable) { selectionUnavailable=true; }
        }
        if (source.consultation()!=null) {
            try { consultation=diets.consultation(member,source.consultation().id(),source.consultation().version()); }
            catch(com.onrender.smartnf.health.HealthException unavailable) { consultationUnavailable=true; }
        }
        // Return live, account-owned data only. Do not expose references to revoked records.
        var visible=new Source(choices.isEmpty()?null:source.date(),null,List.of(),
                consultationUnavailable?null:source.consultation(),source.kind(),source.checks());
        return new SourceView(visible,choices,consultation,selectionUnavailable,consultationUnavailable);
    }

    private static String fingerprint(Choice choice) {
        return MyRecipeService.fingerprint(String.join("\n",choice.id(),choice.version(),choice.scope(),
                String.join(",",choice.management().stream().sorted().toList())));
    }

    private static ResponseStatusException invalid() {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST);
    }
}
