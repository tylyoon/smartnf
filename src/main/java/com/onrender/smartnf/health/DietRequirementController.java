package com.onrender.smartnf.health;

import static com.onrender.smartnf.health.DietRequirements.*;

import com.onrender.smartnf.web.DietDialogue;
import java.util.List;
import java.util.UUID;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/me/health/diet-requirements")
public class DietRequirementController {
    private final CurrentHealthMember current;
    private final DietRequirementService service;
    private final DietDialogue dialogue;
    private final DietPurchaseDrafts purchases;

    public DietRequirementController(CurrentHealthMember current, DietRequirementService service,
                                     DietDialogue dialogue, DietPurchaseDrafts purchases) {
        this.current = current;
        this.service = service;
        this.dialogue = dialogue;
        this.purchases = purchases;
    }

    @GetMapping
    public List<Version> history(Authentication auth) {
        return service.history(current.id(auth));
    }

    @PostMapping
    public Version confirm(Authentication auth, @RequestBody Confirm command) {
        return service.confirm(current.id(auth), command);
    }

    @GetMapping("/consultations")
    public List<Consultation> consultations(Authentication auth, @RequestParam(required=false) java.time.LocalDate date) {
        return service.consultations(current.id(auth),date);
    }

    @GetMapping("/consultations/counts")
    public List<ConsultationCount> consultationCounts(Authentication auth,
            @RequestParam java.time.LocalDate from, @RequestParam java.time.LocalDate to) {
        return service.consultationCounts(current.id(auth),from,to);
    }

    @GetMapping("/consultations/{id}/{version}")
    public Consultation consultation(Authentication auth,@PathVariable UUID id,@PathVariable int version) {
        return service.consultation(current.id(auth),id,version);
    }

    @PostMapping("/consultations")
    public Consultation saveConsultation(Authentication auth,@RequestBody Confirm command) {
        return service.saveConsultation(current.id(auth),command);
    }

    @GetMapping("/{id}/versions/{version}")
    public Track track(Authentication auth, @PathVariable UUID id, @PathVariable int version) {
        return service.track(current.id(auth), id, version);
    }

    @GetMapping("/available")
    public List<Available> available(Authentication auth, @RequestParam Source type) {
        return service.available(current.id(auth), type);
    }

    @PostMapping("/{id}/versions/{version}/links")
    public Track attach(Authentication auth, @PathVariable UUID id, @PathVariable int version, @RequestBody Attach command) {
        return service.attach(current.id(auth), id, version, command);
    }

    @PostMapping("/resolve")
    public Resolved resolve(Authentication auth, @RequestBody Resolve command) {
        return service.resolve(current.id(auth), command);
    }

    @PostMapping("/dialogue")
    public DietDialogue.Turn dialogue(Authentication auth, @RequestBody DietDialogue.Input input) {
        current.id(auth);
        return dialogue.respond(input);
    }

    @PostMapping("/analysis")
    public DietDialogue.Analysis analysis(Authentication auth, @RequestBody DietDialogue.AnalysisInput input) {
        current.id(auth);
        return dialogue.analyze(input);
    }

    @PostMapping("/evidence-focus/{topic}")
    public DietDialogue.EvidenceFocus evidenceFocus(Authentication auth, @PathVariable DietDialogue.EvidenceTopic topic) {
        current.id(auth);
        return dialogue.evidenceFocus(topic);
    }

    @PostMapping("/purchase-draft")
    public DietPurchaseDrafts.Draft purchase(Authentication auth, @RequestBody DietPurchaseDrafts.Input input) {
        return purchases.preview(current.id(auth), input);
    }

    @GetMapping("/evidence")
    public List<DietClinicalPolicy.Evidence> evidence(Authentication auth) {
        current.id(auth);
        return DietClinicalPolicy.evidence();
    }
}
