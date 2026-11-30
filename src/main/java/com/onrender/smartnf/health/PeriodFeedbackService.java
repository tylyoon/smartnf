package com.onrender.smartnf.health;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class PeriodFeedbackService {
    public static final String VERSION = "SMARTNF-RECORD-COVERAGE-1";
    private final HealthService health;
    private final HealthDailyService daily;
    private final MealService meals;
    private final FoodPlanService plans;

    public record Weight(LocalDate firstDate, BigDecimal first, LocalDate lastDate, BigDecimal last,
                         BigDecimal change, long measurements) {}
    public record Summary(int days, int dailyDays, int mealDays, int mealEntries, int referencedMeals,
                          int planDays, int simulatedMeals, int plansWithCriteria, Weight weight,
                          boolean healthAgreed, boolean planAgreed, String evidenceVersion) {}

    public PeriodFeedbackService(HealthService health, HealthDailyService daily, MealService meals, FoodPlanService plans) {
        this.health = health;
        this.daily = daily;
        this.meals = meals;
        this.plans = plans;
    }

    @Transactional
    public Summary summarize(long member, LocalDate from, LocalDate to) {
        HealthDailyModels.date(from);
        HealthDailyModels.date(to);
        long length = java.time.temporal.ChronoUnit.DAYS.between(from, to) + 1;
        if(length < 1 || length > 31)throw HealthException.invalid();
        int days = (int) length;
        boolean healthAgreed = health.consent(member).agreed();
        boolean planAgreed = plans.consent(member).agreed();
        var dailyRows = healthAgreed ? daily.range(member, from, to) : List.<HealthDailyModels.Entry>of();
        var mealRows = healthAgreed ? meals.range(member, from, to) : List.<MealModels.Day>of();
        var entries = mealRows.stream().flatMap(day -> day.items().stream()).toList();
        int confirmed = (int) entries.stream().filter(item -> item.ingredientsConfirmed() && !item.ingredients().isEmpty()).count();
        var weights = dailyRows.stream().filter(entry -> entry.input().weight() != null).toList();
        Weight weight = null;
        if (weights.size() >= 2) {
            var first = weights.getFirst();
            var last = weights.getLast();
            weight = new Weight(first.date(), first.input().weight(), last.date(), last.input().weight(),
                last.input().weight().subtract(first.input().weight()), weights.size());
        }
        var planCoverage = planAgreed ? plans.simulationCoverage(member, from, to) : new FoodPlanService.SimulationCoverage(0, 0, 0);
        return new Summary(days, dailyRows.size(), mealRows.size(), entries.size(), confirmed,
            planCoverage.days(), planCoverage.meals(), planCoverage.withCriteria(), weight, healthAgreed, planAgreed, VERSION);
    }
}
