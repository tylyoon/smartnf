package com.onrender.smartnf.health;

import java.math.BigDecimal;
import java.util.*;

/** Meal design preferences supplied when saving. No health profile is read. */
public record MealPlanCriteria(
        String version, String saveNotice, boolean general, boolean special, boolean lowerSodium, boolean fiber,
        BigDecimal energy, BigDecimal sodium, String targetSource,
        Map<String, BigDecimal> personal, List<String> excluded, String ageBand, String sex) {
    public static final String VERSION = "SmartNF-period-20261111-v3";
    public static final String SAVE_NOTICE = "meal-criteria-save-307";
    private static final Set<String> NUTRIENTS = Set.of(
        "carbohydrate", "protein", "fat", "saturated_fat", "sugars", "fiber");

    public static MealPlanCriteria validate(MealPlanCriteria input) {
        if (input == null) return null;
        if (!VERSION.equals(input.version()) || !SAVE_NOTICE.equals(input.saveNotice()) || input.excluded() == null || input.excluded().size() > 30
                || input.personal() == null || input.personal().size() > NUTRIENTS.size()) throw HealthException.invalid();
        var goals = new TreeMap<String, BigDecimal>();
        input.personal().forEach((key, value) -> {
            if (!NUTRIENTS.contains(key) || value == null) throw HealthException.invalid();
            goals.put(key, amount(value, 0, switch (key) {
                case "carbohydrate" -> 1500;
                case "saturated_fat" -> 200;
                case "fiber" -> 150;
                default -> 500;
            }));
        });
        var foods = new LinkedHashSet<String>();
        for (String item : input.excluded()) {
            if (item == null || item.isBlank() || item.length() > 40
                    || item.chars().anyMatch(Character::isISOControl)) throw HealthException.invalid();
            foods.add(item.strip());
        }
        String source = input.targetSource() == null ? "" : input.targetSource();
        if (!Set.of("", "personal", "clinician").contains(source)
                || (input.energy() != null || input.sodium() != null || !goals.isEmpty()) && source.isEmpty())
            throw HealthException.invalid();
        String age = input.ageBand() == null ? "" : input.ageBand();
        String sex = input.sex() == null ? "" : input.sex();
        if (!Set.of("", "19-29", "30-49", "50-64", "65-74", "75+").contains(age) || !Set.of("", "female", "male").contains(sex))
            throw HealthException.invalid();
        return new MealPlanCriteria(VERSION, SAVE_NOTICE, input.general(), input.special(), input.lowerSodium(), input.fiber(),
            amount(input.energy(), 500, 6000), amount(input.sodium(), 100, 10000), source,
            Collections.unmodifiableMap(goals), List.copyOf(foods), age, sex);
    }

    public record Evidence(String id,String name,String checkedOn){}
    public List<Evidence> evidence() {
        var entries = new ArrayList<Evidence>();
        if (general) entries.add(new Evidence("KDRI2025","2025 한국인 영양소 섭취기준","2026-11-11"));
        if (lowerSodium) entries.add(new Evidence("KDCA-BP","질병관리청 · 고혈압 환자의 식이요법","2026-11-11"));
        if (fiber) entries.add(new Evidence("KDA2025","대한당뇨병학회 · 2025 당뇨병 진료지침","2026-11-11"));
        return List.copyOf(entries);
    }

    private static BigDecimal amount(BigDecimal number, int min, int max) {
        if (number == null) return null;
        var normalized = number.stripTrailingZeros();
        if (normalized.scale() > 3 || number.compareTo(BigDecimal.valueOf(min)) < 0
                || number.compareTo(BigDecimal.valueOf(max)) > 0) throw HealthException.invalid();
        return normalized;
    }
}
