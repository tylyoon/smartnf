package com.onrender.smartnf.web;

import com.onrender.smartnf.nutrition.NutritionCatalogVersions;
import org.springframework.beans.factory.annotation.Autowired;
import com.onrender.smartnf.health.*;
import java.util.*;
import org.springframework.stereotype.Component;
import tools.jackson.databind.json.JsonMapper;
@Component
public class SimulatorMealCodec {
 private final AiNutritionService ai;private final JsonMapper json=JsonMapper.builder().build();
 private final NutritionCatalogVersions catalogs;
 public SimulatorMealCodec(AiNutritionService ai){this(ai,null);}
 @Autowired
 public SimulatorMealCodec(AiNutritionService ai,NutritionCatalogVersions catalogs){this.ai=ai;this.catalogs=catalogs;}
 public SimulatorPlanModels.Saved capture(long member,SimulatorPlanModels.Input input){
  return capture(member,input,catalogs==null?MealCatalog.bundled():catalogs.foods());
 }
 public SimulatorPlanModels.Saved capture(long member,SimulatorPlanModels.Input input,Map<String,MealCatalog.Food> references){
  input=SimulatorPlanModels.validate(input);var ids=input.dishes().stream().flatMap(d->d.ingredients().stream()).map(SimulatorPlanModels.IngredientInput::foodId).filter(id->id.startsWith("ai:")).toList();
  var confirmed=ai.confirmed(member,ids,references);var dishes=new ArrayList<SimulatorPlanModels.Dish>();var amounts=new ArrayList<RecipeNutritionController.Ingredient>();
  for(var dish:input.dishes()){
   var ingredients=new ArrayList<SimulatorPlanModels.Ingredient>();
   for(var item:dish.ingredients()){
    if(item.foodId().startsWith("ai:")){
     var e=confirmed.get(item.foodId());if(e==null)throw new HealthException(400,"이 계정에서 사용 중인 AI 보완 자료를 확인한 뒤 다시 저장해 주세요.");
     ingredients.add(new SimulatorPlanModels.Ingredient(e.id(),e.name(),item.grams(),e.aiKeys().isEmpty()?"공공 DB 연결 기준":"AI 추정 자료 포함",e.model(),e.model(),e.createdAt(),e.referenceFoodId(),e.aiKeys(),e.nutrients(),item.quantities()));
    }else{
     var food=MealCatalog.find(references,item.foodId());if(!food.basis().startsWith("100g"))throw HealthException.invalid();
     ingredients.add(new SimulatorPlanModels.Ingredient(food.id(),food.name(),item.grams(),food.source(),food.version(),"","",food.id(),List.of(),food.nutrients(),item.quantities()));
    }
    amounts.add(new RecipeNutritionController.Ingredient(item.foodId(),item.grams()));
   }dishes.add(new SimulatorPlanModels.Dish(dish.name(),dish.servings(),List.copyOf(ingredients)));
  }
  var result=RecipeNutritionController.calculate(new RecipeNutritionController.Meal("저장한 한 끼",1,amounts),true,confirmed,references);
  return new SimulatorPlanModels.Saved(input,List.copyOf(dishes),result.nutrients(),result.coverage(),result.aiCoverage(),result.total(),java.time.Instant.now().toString(),
   input.criteria()==null?null:input.criteria().evidence());
 }
 public String encode(SimulatorPlanModels.Saved value){return json.writeValueAsString(value);}
 public SimulatorPlanModels.Saved decode(String value){return json.readValue(value,SimulatorPlanModels.Saved.class);}
 private record LegacyInput(String meal,List<SimulatorPlanModels.DishInput> dishes){}
 public static String inputHash(SimulatorPlanModels.Input value){
  Object canonical=value.criteria()==null?new LegacyInput(value.meal(),value.dishes()):value;
  if(value.dishes().stream().flatMap(d->d.ingredients().stream()).allMatch(i->i.quantities()==null||i.quantities().isEmpty())){
   var body=new LinkedHashMap<String,Object>();body.put("meal",value.meal());var dishes=new ArrayList<Object>();for(var d:value.dishes()){var dish=new LinkedHashMap<String,Object>();dish.put("name",d.name());dish.put("servings",d.servings());var items=new ArrayList<Object>();for(var i:d.ingredients()){var item=new LinkedHashMap<String,Object>();item.put("foodId",i.foodId());item.put("grams",i.grams());items.add(item);}dish.put("ingredients",items);dishes.add(dish);}body.put("dishes",dishes);if(value.criteria()!=null)body.put("criteria",value.criteria());canonical=body;
  }return MyRecipeService.fingerprint(JsonMapper.builder().build().writeValueAsString(canonical));}
}
