package com.onrender.smartnf.health;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/me/shopping-purchase-records")
public class ShoppingPurchaseRecordController {
    public record PurchaseRecord(int entryNo, long revision, long listRevision, String ingredientName, String storeName, String storeAddress,
                                 BigDecimal quantity, Long totalWon, String unit, LocalDate purchaseDate, String productName, String listId, String purchaseChannel, String purchaseVendor) {}
    public record Change(Integer entryNo, Long revision, BigDecimal quantity, Long totalWon, String unit, LocalDate purchaseDate, String productName, String purchaseChannel, String purchaseVendor) {}
    public record Request(UUID listId, Long listRevision, String action, List<Change> entries,
                          String storeName, String storeAddress) {}

    private final CurrentHealthMember current;
    private final ShoppingListService lists;
    private final JdbcTemplate jdbc;

    public ShoppingPurchaseRecordController(CurrentHealthMember current, ShoppingListService lists,
                                            JdbcTemplate jdbc) {
        this.current = current;
        this.lists = lists;
        this.jdbc = jdbc;
    }

    @GetMapping(params = "listId")
    @Transactional(readOnly = true)
    public ResponseEntity<List<PurchaseRecord>> read(Authentication authentication, @RequestParam UUID listId,
                                                       @RequestParam(defaultValue = "false") boolean history) {
        var list = lists.get(current.id(authentication), listId);
        return response(records(list.id(), list.revision(), history));
    }

    @GetMapping(params = {"from", "to", "!listId"})
    @Transactional(readOnly = true)
    public ResponseEntity<List<PurchaseRecord>> history(Authentication authentication,
                                                        @RequestParam LocalDate from, @RequestParam LocalDate to,
                                                        @RequestParam(defaultValue = "false") boolean undated) {
        long days = ChronoUnit.DAYS.between(from, to);
        if (days < 0 || days > 62) throw HealthException.invalid();
        String dateCondition = undated ? "p.actual_purchase_date IS NULL" : "p.actual_purchase_date BETWEEN ? AND ?";
        long member = current.id(authentication);
        return response(jdbc.query("""
            SELECT p.entry_no,p.revision,p.list_revision,p.ingredient_name,p.store_name,p.store_address,
                   p.actual_quantity,p.actual_total_won,p.actual_unit,p.actual_purchase_date,p.actual_product_name,p.list_id,p.actual_purchase_channel,p.actual_purchase_vendor
            FROM shopping_purchase_records p JOIN shopping_lists l ON l.id=p.list_id
            WHERE l.member_id=? AND p.actual_quantity IS NOT NULL AND
            """ + dateCondition + " ORDER BY p.actual_purchase_date DESC, p.list_id, p.list_revision DESC, p.entry_no",
            this::purchaseRecord, undated ? new Object[]{member} : new Object[]{member, from, to}));
    }

    @PostMapping
    @Transactional
    public ResponseEntity<List<PurchaseRecord>> change(Authentication authentication, @RequestBody Request request) {
        long member = current.id(authentication);
        if (request == null || request.listId() == null || request.listRevision() == null
                || request.action() == null || !Set.of("ADD","STORE","REMOVE","ACTUAL").contains(request.action())
                || request.entries() == null || request.entries().isEmpty() || request.entries().size() > 1000) {
            throw HealthException.invalid();
        }
        if (jdbc.queryForList("SELECT id FROM members WHERE id=? FOR UPDATE", Long.class, member).isEmpty()) {
            throw HealthException.invalid();
        }
        var list = lists.get(member, request.listId());
        if (list.revision() != request.listRevision()) throw HealthException.conflict();
        String storeName = text(request.storeName(), 120);
        String storeAddress = text(request.storeAddress(), 180);
        if ("STORE".equals(request.action()) && storeName == null) throw HealthException.invalid();
        var seen = new HashSet<Integer>();
        for (Change entry : request.entries()) {
            if (entry == null || entry.entryNo() == null || entry.entryNo() < 0
                    || entry.entryNo() >= list.items().size() || !seen.add(entry.entryNo())) {
                throw HealthException.invalid();
            }
            apply(request.action(), list, entry, storeName, storeAddress);
        }
        return response(records(list.id(), list.revision(), false));
    }

    public record ManualItem(UUID listId, Long listRevision, UUID requestId, String name,
                             BigDecimal amount, String unit) {}

    @PostMapping("/item")
    @Transactional
    public ResponseEntity<ShoppingListModels.Saved> addItem(Authentication authentication, @RequestBody ManualItem input) {
        long member = current.id(authentication);
        if (input == null || input.listId() == null || input.listRevision() == null
                || input.requestId() == null || !ShoppingListModels.positive(input.amount())
                || input.unit() == null || !Set.of("g","ml","ea","pack","bag","bottle").contains(input.unit())) {
            throw HealthException.invalid();
        }
        String name = text(input.name(), 200);
        if (name == null) throw HealthException.invalid();
        if (jdbc.queryForList("SELECT id FROM members WHERE id=? FOR UPDATE", Long.class, member).isEmpty()) {
            throw HealthException.invalid();
        }
        var original = lists.get(member, input.listId());
        boolean replay = original.revision() == input.listRevision()+1
            && !jdbc.queryForList("SELECT id FROM shopping_lists WHERE id=? AND member_id=? AND last_request_id=?",
                String.class, original.id().toString(), member, input.requestId().toString()).isEmpty();
        if (original.revision() != input.listRevision() && !replay) throw HealthException.conflict();
        var items = new java.util.ArrayList<>(original.items());
        if (replay) items.removeLast();
        items.add(new ShoppingListModels.Item("",name,"g".equals(input.unit())?input.amount():null,
            List.of(new ShoppingListModels.Measure(input.amount(),input.unit(),"사용자 직접 입력"))));
        var saved = lists.save(member,new ShoppingListModels.Save(original.id(),input.requestId(),input.listRevision(),
            original.shoppingDate(),original.sourceFrom(),original.sourceTo(),original.sourceKind(),items));
        if (!replay) {
            jdbc.update("UPDATE shopping_purchase_records SET list_revision=? WHERE list_id=? AND list_revision=?",
                saved.revision(),saved.id().toString(),input.listRevision());
            jdbc.update("UPDATE shopping_product_choices SET list_revision=? WHERE list_id=? AND list_revision=?",
                saved.revision(),saved.id().toString(),input.listRevision());
        }
        return ResponseEntity.ok().header("Cache-Control","no-store").body(saved);
    }

    public record ItemEdit(UUID listId, Long listRevision, Integer entryNo, UUID requestId,
                           Boolean remove, String name, BigDecimal amount, String unit, String previousUnit) {}

    @PostMapping("/item/edit")
    @Transactional
    public ResponseEntity<ShoppingListModels.Saved> editItem(Authentication authentication, @RequestBody ItemEdit input) {
        if (input == null || input.listId() == null || input.listRevision() == null || input.entryNo() == null
                || input.requestId() == null) throw HealthException.invalid();
        long member = current.id(authentication);
        if (jdbc.queryForList("SELECT id FROM members WHERE id=? FOR UPDATE", Long.class, member).isEmpty()) {
            throw HealthException.invalid();
        }
        var original = lists.get(member,input.listId());
        int index = input.entryNo();
        String id = original.id().toString();
        String requestId = input.requestId().toString();
        String hash = editHash(input);
        if (!jdbc.queryForList("""
            SELECT id FROM shopping_lists WHERE id=? AND member_id=? AND last_request_id=? AND last_request_hash=?
            """, String.class,id,member,requestId,hash).isEmpty()) return savedList(original);

        if (original.revision()!=input.listRevision() || original.revision()==Long.MAX_VALUE) throw HealthException.conflict();
        if (index<0 || index>=original.items().size()) throw HealthException.invalid();
        if (!jdbc.queryForList("""
            SELECT entry_no FROM shopping_purchase_records
            WHERE list_id=? AND list_revision=? AND entry_no=? AND actual_quantity IS NOT NULL
            """, Integer.class,id,original.revision(),index).isEmpty()) {
            throw new HealthException(409,"구매 완료한 재료는 장바구니에서 변경할 수 없습니다.");
        }

        long nextRevision = original.revision()+1;
        if (Boolean.TRUE.equals(input.remove())) {
            if (original.items().size()==1) throw new HealthException(400,"마지막 재료는 MyPage에서 목록 단위로 삭제해 주세요.");
            removeEntry(id,original.revision(),index);
            jdbc.update("UPDATE shopping_product_choices SET list_revision=? WHERE list_id=? AND list_revision=?",
                nextRevision,id,original.revision());
        } else {
            var old = original.items().get(index);
            var updated = editedItem(old,input);
            BigDecimal previousAmount = ShoppingListModels.required(old,input.previousUnit());
            if (old.name().equals(updated.name()) && input.previousUnit().equals(input.unit())
                    && previousAmount.compareTo(input.amount())==0) return savedList(original);

            jdbc.update("UPDATE shopping_list_items SET food_id=?,food_name=?,grams=? WHERE list_id=? AND entry_no=?",
                updated.foodId(),updated.name(),updated.grams(),id,index);
            jdbc.update("DELETE FROM shopping_item_quantities WHERE list_id=? AND entry_no=? AND unit=?",
                id,index,input.previousUnit());
            jdbc.update("INSERT INTO shopping_item_quantities (list_id,entry_no,unit,amount,evidence) VALUES (?,?,?,?,?)",
                id,index,input.unit(),input.amount(),"사용자 직접 수정");
            jdbc.update("UPDATE shopping_purchase_records SET ingredient_name=? WHERE list_id=? AND list_revision=? AND entry_no=?",
                updated.name(),id,original.revision(),index);
            jdbc.update("UPDATE shopping_product_choices SET list_revision=? WHERE list_id=? AND list_revision=? AND entry_no<>?",
                nextRevision,id,original.revision(),index);
        }
        jdbc.update("UPDATE shopping_purchase_records SET list_revision=? WHERE list_id=? AND list_revision=?",
            nextRevision,id,original.revision());
        if (jdbc.update("""
            UPDATE shopping_lists SET revision=?, last_request_id=?, last_request_hash=?, updated_at=CURRENT_TIMESTAMP
            WHERE id=? AND member_id=? AND revision=? AND deleted=FALSE
            """,nextRevision,requestId,hash,id,member,original.revision())!=1) throw HealthException.conflict();
        return savedList(lists.get(member,input.listId()));
    }

    private void removeEntry(String id, long revision, int index) {
        jdbc.update("DELETE FROM shopping_item_quantities WHERE list_id=? AND entry_no=?",id,index);
        jdbc.update("DELETE FROM shopping_list_items WHERE list_id=? AND entry_no=?",id,index);
        jdbc.update("DELETE FROM shopping_purchase_records WHERE list_id=? AND list_revision=? AND entry_no=?",id,revision,index);
        jdbc.update("DELETE FROM shopping_product_choices WHERE list_id=? AND entry_no=?",id,index);
        // The temporary range avoids collisions with existing entry numbers.
        for (String table : List.of("shopping_item_quantities","shopping_list_items","shopping_product_choices")) {
            jdbc.update("UPDATE "+table+" SET entry_no=entry_no+1000 WHERE list_id=? AND entry_no>?",id,index);
            jdbc.update("UPDATE "+table+" SET entry_no=entry_no-1001 WHERE list_id=? AND entry_no>=1000",id);
        }
        jdbc.update("UPDATE shopping_purchase_records SET entry_no=entry_no+1000 WHERE list_id=? AND list_revision=? AND entry_no>?",
            id,revision,index);
        jdbc.update("UPDATE shopping_purchase_records SET entry_no=entry_no-1001 WHERE list_id=? AND list_revision=? AND entry_no>=1000",
            id,revision);
    }

    private static ResponseEntity<ShoppingListModels.Saved> savedList(ShoppingListModels.Saved list) {
        return ResponseEntity.ok().header("Cache-Control","no-store").body(list);
    }

    private static String editHash(ItemEdit input) {
        try {
            var hash = java.security.MessageDigest.getInstance("SHA-256").digest(
                ("EDIT_ENTRY:"+input).getBytes(java.nio.charset.StandardCharsets.UTF_8));
            return java.util.HexFormat.of().formatHex(hash);
        } catch (java.security.NoSuchAlgorithmException exception) {
            throw new IllegalStateException(exception);
        }
    }

    private static ShoppingListModels.Item editedItem(ShoppingListModels.Item old, ItemEdit input) {
        String name = text(input.name(),200);
        Set<String> units = Set.of("g","ml","ea","pack","bag","bottle");
        if (name==null || !ShoppingListModels.positive(input.amount()) || input.unit()==null
                || input.previousUnit()==null || !units.contains(input.unit()) || !units.contains(input.previousUnit())
                || ShoppingListModels.required(old,input.previousUnit())==null) throw HealthException.invalid();
        if (!input.previousUnit().equals(input.unit()) && ShoppingListModels.required(old,input.unit())!=null) {
            throw new HealthException(400,"이미 등록된 단위입니다. 그 단위를 선택해 수량을 수정하세요.");
        }
        var quantities = new java.util.ArrayList<>(old.quantities());
        quantities.removeIf(q->q.unit().equals(input.previousUnit()));
        quantities.add(new ShoppingListModels.Measure(input.amount(),input.unit(),"사용자 직접 수정"));
        BigDecimal grams = "g".equals(input.unit()) ? input.amount()
            : "g".equals(input.previousUnit()) ? null : old.grams();
        return new ShoppingListModels.Item(name.equals(old.name())?old.foodId():"",name,grams,quantities);
    }

    private void apply(String action, ShoppingListModels.Saved list, Change entry,
                       String storeName, String storeAddress) {
        String id = list.id().toString();
        long revision = list.revision();
        int index = entry.entryNo();
        switch (action) {
            case "ADD", "STORE" -> {
                jdbc.update("""
                    INSERT INTO shopping_purchase_records (list_id,list_revision,entry_no,ingredient_name)
                    VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE entry_no=entry_no
                    """, id, revision, index, list.items().get(index).name());
                if ("STORE".equals(action)) {
                    jdbc.update("""
                        UPDATE shopping_purchase_records
                        SET store_name=?,store_address=?,revision=revision+1
                        WHERE list_id=? AND list_revision=? AND entry_no=?
                        """, storeName, storeAddress, id, revision, index);
                }
            }
            case "REMOVE" -> {
                if (entry.revision() == null || jdbc.update("""
                    DELETE FROM shopping_purchase_records
                    WHERE list_id=? AND list_revision=? AND entry_no=? AND revision=?
                    """, id, revision, index, entry.revision()) != 1) throw HealthException.conflict();
            }
            case "ACTUAL" -> {
                if (!ShoppingListModels.positive(entry.quantity())
                        || entry.totalWon() == null || entry.totalWon() < 0 || entry.totalWon() > 100_000_000L
                        || entry.unit() == null || !Set.of("g","ml","ea","pack","bag","bottle").contains(entry.unit())) {
                    throw HealthException.invalid();
                }
                String name = list.items().get(index).name();
                if (name.replaceAll("\\s+", "").matches("물|조리용물|수돗물|정수된물|정수물|물\\(조리용\\)")) {
                    throw HealthException.invalid();
                }
                LocalDate today = LocalDate.now(ZoneId.of("Asia/Seoul"));
                LocalDate purchaseDate = entry.purchaseDate() == null ? today : entry.purchaseDate();
                if (purchaseDate.isBefore(LocalDate.of(1900, 1, 1)) || purchaseDate.isAfter(today)) {
                    throw new HealthException(400,"구매일은 오늘 또는 이전 날짜를 선택하세요.");
                }
                String channel = entry.purchaseChannel();
                if (channel != null && !Set.of("ONLINE", "STORE").contains(channel)) throw HealthException.invalid();
                String vendor = text(entry.purchaseVendor(), 120);
                if (channel != null && vendor == null) throw new HealthException(400, "구매처를 입력하세요.");
                long expectedRevision;
                if (entry.revision() == null) {
                    if (!jdbc.queryForList("""
                        SELECT revision FROM shopping_purchase_records
                        WHERE list_id=? AND list_revision=? AND entry_no=?
                        """, Long.class, id, revision, index).isEmpty()) throw HealthException.conflict();
                    jdbc.update("""
                        INSERT INTO shopping_purchase_records (list_id,list_revision,entry_no,ingredient_name)
                        VALUES (?,?,?,?)
                        """, id, revision, index, name);
                    expectedRevision = 0;
                } else {
                    expectedRevision = entry.revision();
                }
                if (jdbc.update("""
                    UPDATE shopping_purchase_records
                    SET actual_quantity=?,actual_total_won=?,actual_unit=?,actual_purchase_date=?,actual_product_name=?,actual_purchase_channel=?,actual_purchase_vendor=?,revision=revision+1
                    WHERE list_id=? AND list_revision=? AND entry_no=? AND revision=?
                    """, entry.quantity(), entry.totalWon(), entry.unit(), purchaseDate, text(entry.productName(), 300), channel, vendor, id, revision, index, expectedRevision) != 1) {
                    throw HealthException.conflict();
                }
            }
            default -> throw HealthException.invalid();
        }
    }

    private List<PurchaseRecord> records(UUID listId, long revision, boolean history) {
        String condition = history ? "actual_quantity IS NOT NULL" : "list_revision=?";
        return jdbc.query("""
            SELECT entry_no,revision,list_revision,ingredient_name,store_name,store_address,
                   actual_quantity,actual_total_won,actual_unit,actual_purchase_date,actual_product_name,list_id,actual_purchase_channel,actual_purchase_vendor
            FROM shopping_purchase_records WHERE list_id=? AND
            """ + condition + " ORDER BY list_revision DESC, entry_no",
            this::purchaseRecord,
            history ? new Object[]{listId.toString()} : new Object[]{listId.toString(), revision});
    }

    private PurchaseRecord purchaseRecord(java.sql.ResultSet row, int index) throws java.sql.SQLException {
        return new PurchaseRecord(row.getInt(1), row.getLong(2), row.getLong(3),
            row.getString(4), row.getString(5), row.getString(6), row.getBigDecimal(7),
            row.getObject(8, Long.class), row.getString(9), row.getObject(10, LocalDate.class), row.getString(11), row.getString(12), row.getString(13), row.getString(14));
    }

    private static String text(String value, int limit) {
        if (value == null || value.isBlank()) return null;
        String cleaned = value.strip();
        if (cleaned.length() > limit || cleaned.chars().anyMatch(Character::isISOControl)) throw HealthException.invalid();
        return cleaned;
    }

    private static ResponseEntity<List<PurchaseRecord>> response(List<PurchaseRecord> rows) {
        return ResponseEntity.ok().header("Cache-Control", "no-store").body(rows);
    }
}
