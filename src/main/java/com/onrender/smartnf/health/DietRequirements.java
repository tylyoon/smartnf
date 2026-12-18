package com.onrender.smartnf.health;

import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

public final class DietRequirements {
    private DietRequirements() {}

    public enum Preference { vegetables, legumes, lunch, dinner, portions, quickPrep, mealRhythm, lessSweet, weightTrend }
    public enum Target { recipe, meal }
    public enum Source { recipe, plan, shopping }
    public enum Scope { GENERAL, HEALTH }

    public record Confirm(UUID requestKey, UUID id, Integer expectedVersion,
                          List<Preference> preferences, List<Target> targets) {}
    public record Version(UUID id, int version, List<Preference> preferences, List<Target> targets) {}
    public record ConsultationCount(LocalDate date, long count) {}
    public record Consultation(Version requirement, LocalDate date, java.time.LocalDateTime savedAt, List<String> problems, List<String> goals) {}
    public record Attach(Source type, String id, Long revision) {}
    public record Link(Source type, String id, long revision, String status) {}
    public record Available(Source type, String id, long revision, String label) {}
    public record Track(Version requirement, List<Link> links) {}
    public record SavedChoice(LocalDate date, Long revision, Scope scope, String foodId, String originalVersion) {}
    public record Resolve(UUID requirementId, Integer version, Target target,
                          List<SavedChoice> choices, List<String> directFoodIds) {}
    public record InputFood(String id, List<String> sources, String name, String kind,
                            String basis, String provenance, String version) {}
    public record Resolved(Version requirement, List<InputFood> foods, String status) {}
    public record Reference(UUID id, Integer version) {}
}
