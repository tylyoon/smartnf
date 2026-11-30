package com.onrender.smartnf.health;

import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.List;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class HealthPrivacyActivity {
    public enum Kind {
        PROFILE_VIEW("건강정보 조회"), PROFILE_SAVE("건강정보 저장"),
        STORAGE_AGREE("건강정보 저장 동의"), STORAGE_WITHDRAW("건강정보 저장 동의 철회");

        private final String label;
        Kind(String label){this.label=label;}
        String label(){return label;}
    }
    public record Event(String label, LocalDateTime time) {}

    private final JdbcTemplate jdbc;
    private final HealthRepository members;

    public HealthPrivacyActivity(JdbcTemplate jdbc,HealthRepository members){
        this.jdbc=jdbc;
        this.members=members;
    }

    @Transactional
    public List<Event> recent(long member){
        members.lockMember(member);
        return jdbc.query("""
            SELECT event_type, recorded_at FROM member_privacy_events
            WHERE member_id=? ORDER BY id DESC LIMIT 30
            """,(row,index)->new Event(Kind.valueOf(row.getString(1)).label(),
             row.getTimestamp(2).toLocalDateTime().plusHours(9)),member);
    }

    static void record(JdbcTemplate jdbc,long member,Kind kind) {
        jdbc.update("INSERT INTO member_privacy_events(member_id,event_type,recorded_at) VALUES (?,?,?)",
            member,kind.name(),LocalDateTime.now(ZoneOffset.UTC));
        // Keep a bounded history while serializing all changes with the existing member lock.
        var previous=jdbc.queryForList("""
            SELECT id FROM member_privacy_events WHERE member_id=? ORDER BY id DESC LIMIT 1 OFFSET 29
            """,Long.class,member);
        if(!previous.isEmpty())jdbc.update("DELETE FROM member_privacy_events WHERE member_id=? AND id<?",member,previous.getFirst());
    }
}
